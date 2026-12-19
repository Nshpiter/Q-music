import { alignTranslation, needsTranslationSupplement, translationCoverage } from '@renderer/utils/musicSdk/alignLyricExtras'
import musicSdk from '@renderer/utils/musicSdk'
import { toNewMusicInfo, toOldMusicInfo } from '@renderer/utils'
import { saveLyric } from '@renderer/utils/ipc'
import { getOtherSource } from './utils'
import { cleanTitle, closeDuration, matchTranslation, sameTitle } from './translationMatch'

const lastAttempts = new Map<string, number>()

const primarySinger = (singer?: string | null) => (singer ?? '').split(/[、/,&]+/)[0]?.trim() ?? ''

const searchPlatformCandidates = async(target: 'tx' | 'wy' | 'kg', keyword: string): Promise<LX.Music.MusicInfoOnline[]> => {
  const provider = musicSdk[target]?.musicSearch
  if (!provider?.search || !keyword) return []
  try {
    const result = await provider.search(keyword, 1, 40)
    return (result?.list ?? []).map(toNewMusicInfo) as LX.Music.MusicInfoOnline[]
  } catch {
    return []
  }
}

const getCandidateBatches = (musicInfo: LX.Music.MusicInfoOnline): Array<() => Promise<LX.Music.MusicInfoOnline[]>> => {
  const title = cleanTitle(musicInfo.name)
  const singer = primarySinger(musicInfo.singer)
  const primaryTarget: 'tx' | 'wy' = musicInfo.source == 'wy' ? 'tx' : 'wy'
  const batches: Array<() => Promise<LX.Music.MusicInfoOnline[]>> = [
    async() => searchPlatformCandidates(primaryTarget, title),
  ]
  if (singer) batches.push(async() => searchPlatformCandidates(primaryTarget, `${title} ${singer}`))
  if (musicInfo.source !== 'kg') {
    batches.push(async() => searchPlatformCandidates('kg', singer ? `${title} ${singer}` : title))
  }
  return batches
}

export const findMatchedTranslation = async(musicInfo: LX.Music.MusicInfoOnline, lyricInfo: LX.Player.LyricInfo): Promise<string> => {
  if (!['tx', 'wy', 'kg'].includes(musicInfo.source) || !lyricInfo.lyric ||
    !needsTranslationSupplement(lyricInfo.lyric, lyricInfo.tlyric)) return ''

  const key = `${musicInfo.source}:${musicInfo.id}`
  const lastAttempt = lastAttempts.get(key)
  if (lastAttempt && Date.now() - lastAttempt < 30 * 60_000) return ''
  lastAttempts.set(key, Date.now())
  if (lastAttempts.size > 60) lastAttempts.delete(lastAttempts.keys().next().value!)

  // 原平台与其他来源可能各有一部分译文。只填空行，最终只写一次缓存。
  const original = alignTranslation(lyricInfo.lyric, lyricInfo.tlyric)
  let best = original
  let count = translationCoverage(lyricInfo.lyric, best).translated
  const supplement = (translation: string) => {
    const merged = alignTranslation(lyricInfo.lyric, best, translation)
    const next = translationCoverage(lyricInfo.lyric, merged).translated
    if (next <= count) return false
    best = merged
    count = next
    return !needsTranslationSupplement(lyricInfo.lyric, best)
  }
  const saveBest = () => {
    if (best === original) return ''
    const raw = lyricInfo.rawlrcInfo ?? lyricInfo
    if (raw.lyric === lyricInfo.lyric) void saveLyric(musicInfo, { ...raw, tlyric: best }).catch(() => {})
    return best
  }
  if (lyricInfo.retrySourceTranslation) {
    try {
      const fresh = await (musicSdk[musicInfo.source].getLyric(toOldMusicInfo(musicInfo)) as any).promise as LX.Music.LyricInfo
      if (fresh.lyric === lyricInfo.lyric && fresh.tlyric && supplement(fresh.tlyric)) return saveBest()
    } catch {}
  }
  const checked = new Set<string>()
  const tryCandidates = async(candidates: LX.Music.MusicInfoOnline[]): Promise<boolean> => {
    const matches = candidates.filter(item => item.source != musicInfo.source &&
      sameTitle(item.name, musicInfo.name) && closeDuration(item.interval, musicInfo.interval),
    ).slice(0, 8)
    for (const candidate of matches) {
      if (checked.has(candidate.id)) continue
      checked.add(candidate.id)
      try {
        const alternate = await (musicSdk[candidate.source].getLyric(toOldMusicInfo(candidate)) as any).promise as LX.Music.LyricInfo
        if (!alternate.lyric || !alternate.tlyric) continue
        const tlyric = matchTranslation(lyricInfo.lyric, alternate.lyric, alternate.tlyric)
        if (tlyric && supplement(tlyric)) return true
      } catch {}
    }
    return false
  }

  try {
    for (const fetchBatch of getCandidateBatches(musicInfo)) {
      if (await tryCandidates(await fetchBatch())) return saveBest()
    }
    await tryCandidates(await getOtherSource(musicInfo))
  } catch {}
  return saveBest()
}
