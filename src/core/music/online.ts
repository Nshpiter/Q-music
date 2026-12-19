import { isFailedPlaybackUrl } from './userApiFallback'
import { withMusicRequestTimeout } from '@/utils/musicRequest'
import { requestMsg } from '@/utils/message'
import { alignTranslation, needsTranslationSupplement, translationCoverage } from '@/utils/musicSdk/alignLyricExtras'
import { bilibiliClient } from '@/utils/musicSdk/bi'
import {
  saveLyric,
  saveMusicUrl,
  getMusicUrl as getStoreMusicUrl,
} from '@/utils/data'
import { updateListMusics } from '@/core/list'
import settingState from '@/store/setting/state'

import {
  buildLyricInfo,
  getOtherSource,
  getPlayQuality,
  isCustomApiSource,
  handleGetOnlineLyricInfo,
  handleGetOnlineMusicUrl,
  handleGetOnlinePicUrl,
  getCachedLyricInfo,
} from './utils'
import musicSdk from '@/utils/musicSdk'
import { toNewMusicInfo, toOldMusicInfo } from '@/utils'

const translationAttempts = new Map<string, number>()
const lyricUpgradeAttempts = new Map<string, number>()
const shortRetry = 30 * 60_000
const hasWords = (info: LX.Music.LyricInfo) => /<\d+,\d+>/.test(info.lxlyric ?? '')

const setTimingRetry = (source: string, info: LX.Music.LyricInfo) => {
  if (hasWords(info) || info.wordTimingRetryAfter != null || !['tx', 'kg', 'wy'].includes(source)) return info
  return { ...info, wordTimingRetryAfter: Date.now() + (source === 'tx' ? shortRetry : 7 * 86400_000) }
}
const normalized = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .normalize('NFKC')
  .toLowerCase()
  .replace(/[\s.,!?，。！？、・「」『』《》()（）[\]【】·'"—–…：:；;~～-]/g, '')
const stripTitleSuffix = (value: string) => value
  .replace(/\s*[（([【](?:[\u3400-\u9fff\s《》「」『』·\-:：]+|(?:feat|ft|prod|ver|version|edit|mix|remix|live|tv\s*size|full|short|remaster(?:ed)?|explicit|clean|deluxe|bonus|single|album|acoustic|instrumental|off\s*vocal)[^）)\]]*)[）)\]]\s*$/gi, '')
  .replace(/\s+[-–—]\s+(?:remaster(?:ed)?|live|single|album|radio\s*edit|acoustic|remix|version|ver\.?|feat\.?|ft\.?|tv\s*size|short\s*ver|full\s*ver)[^-–—]*$/gi, '')
  .trim()
const cleanTitle = (value: string) => {
  let cur = value.trim()
  for (let i = 0; i < 3; i++) {
    const next = stripTitleSuffix(cur)
    if (next === cur) break
    cur = next
  }
  return cur
}
const baseTitle = (value: string) => normalized(cleanTitle(value))
const seconds = (value?: string | null) => value ? value.split(':').reduce((time, part) => time * 60 + Number(part), 0) : 0
const isPlaceholderTranslation = (value: string) => /^\/+$/.test(value.trim())
const lyricRows = (value: string, skipPlaceholder = false) => value.split(/\r?\n/).flatMap(line => {
  const match = /^((?:\[\d+:\d+(?:[.:]\d{1,3})?\])+)(.*)$/.exec(line.trim())
  if (!match) return []
  const rawValue = match[2].trim()
  if (!rawValue || (skipPlaceholder && isPlaceholderTranslation(rawValue))) return []
  const text = normalized(rawValue)
  if (!text) return []
  return Array.from(match[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d{1,3}))?\]/g), tag => ({
    stamp: tag[0],
    time: Number(tag[1]) * 60 + Number(tag[2]) + Number((tag[3] ?? '').padEnd(3, '0')) / 1000,
    text,
    value: rawValue,
  }))
})
const lyricSimilarity = (left: string, right: string) => {
  if (left == right) return 1
  if (left.includes(right) || right.includes(left)) {
    return Math.min(left.length, right.length) / Math.max(left.length, right.length) >= 0.45 ? 1 : 0
  }
  const pairs = new Set(Array.from({ length: Math.max(left.length - 1, 0) }, (_, index) => left.slice(index, index + 2)))
  const otherPairs = new Set(Array.from({ length: Math.max(right.length - 1, 0) }, (_, index) => right.slice(index, index + 2)))
  let shared = 0
  for (const pair of pairs) if (otherPairs.has(pair)) shared++
  return shared / Math.max(1, Math.min(pairs.size, otherPairs.size))
}
const lookupTranslationByTime = (rows: Array<{ time: number, value: string }>, exact: Map<number, string>, time: number) => {
  const direct = exact.get(time)
  if (direct) return direct
  const near = rows.filter(row => Math.abs(row.time - time) <= 0.12)
  return near.length === 1 ? near[0].value : ''
}
const primarySinger = (singer?: string | null) => (singer ?? '').split(/[、/,&]+/)[0]?.trim() ?? ''

const searchPlatformCandidates = async(target: 'tx' | 'wy' | 'kg', keyword: string): Promise<LX.Music.MusicInfoOnline[]> => {
  const provider = musicSdk[target]?.musicSearch
  if (!provider?.search || !keyword) return []
  try {
    const result = await provider.search(keyword, 1, 40)
    const rows = (result?.list ?? []) as LX.Music.MusicInfo[]
    return rows.map(item => toNewMusicInfo(item) as LX.Music.MusicInfoOnline)
  } catch {
    return []
  }
}

const getTranslationCandidateBatches = (musicInfo: LX.Music.MusicInfoOnline): Array<() => Promise<LX.Music.MusicInfoOnline[]>> => {
  if (!['tx', 'wy', 'kg'].includes(musicInfo.source)) return []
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
  if (!lyricInfo.lyric || !needsTranslationSupplement(lyricInfo.lyric, lyricInfo.tlyric)) return ''
  const lastAttempt = translationAttempts.get(musicInfo.id)
  if (lastAttempt && Date.now() - lastAttempt < 30 * 60_000) return ''
  translationAttempts.set(musicInfo.id, Date.now())
  if (translationAttempts.size > 60) translationAttempts.delete(translationAttempts.keys().next().value!)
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
      const fresh = await musicSdk[musicInfo.source].getLyric(toOldMusicInfo(musicInfo)).promise as LX.Music.LyricInfo
      if (fresh.lyric === lyricInfo.lyric && fresh.tlyric && supplement(fresh.tlyric)) return saveBest()
    } catch {}
  }
  try {
    const originals = lyricRows(lyricInfo.lyric)
    if (originals.length < 4) return saveBest()
    const checked = new Set<string>()
    const tryCandidates = async(candidates: LX.Music.MusicInfoOnline[]): Promise<boolean> => {
      const matching = candidates.filter(item =>
        item.source != musicInfo.source &&
        baseTitle(item.name) == baseTitle(musicInfo.name) &&
        (!seconds(item.interval) || !seconds(musicInfo.interval) || Math.abs(seconds(item.interval) - seconds(musicInfo.interval)) <= 8),
      ).slice(0, 8)
      for (const candidate of matching) {
        if (checked.has(candidate.id)) continue
        checked.add(candidate.id)
        try {
          const alternate = await (musicSdk[candidate.source].getLyric(toOldMusicInfo(candidate))).promise as LX.Music.LyricInfo
          if (!alternate.lyric || !alternate.tlyric) continue
          const otherOriginals = lyricRows(alternate.lyric)
          const translatedRows = lyricRows(alternate.tlyric, true)
          if (translatedRows.length < 4) continue
          const translationsByTime = new Map(translatedRows.map(row => [row.time, row.value]))
          const assigned = new Set<number>()
          const matchedRows = new Map<typeof originals[number], typeof otherOriginals[number]>()
          for (const row of originals) {
            if (row.text.length < 4) continue
            const options = otherOriginals.filter(other => other.text.length >= 4 &&
              lyricSimilarity(other.text, row.text) >= 0.78 && Math.abs(other.time - row.time) <= 12,
            ).sort((a, b) => Math.abs(a.time - row.time) - Math.abs(b.time - row.time))
            const original = options.find(other => !assigned.has(other.time))
            if (original) {
              assigned.add(original.time)
              matchedRows.set(row, original)
            }
          }
          const covered = Array.from(matchedRows.keys()).reduce((total, row) => total + row.text.length, 0)
          const total = originals.reduce((sum, row) => sum + row.text.length, 0)
          if (matchedRows.size < 4 || covered / total < 0.45) continue

          // 用强匹配行计算中位时间偏移，再补配短句（如 "Hey"、"好き" 等 < 4 字符的歌词行）。
          const deltas = Array.from(matchedRows.entries()).map(([row, orig]) => orig.time - row.time).sort((a, b) => a - b)
          const medianDelta = deltas[Math.floor(deltas.length / 2)] ?? 0
          for (const row of originals) {
            if (matchedRows.has(row) || row.text.length >= 4) continue
            const options = otherOriginals.filter(other => !assigned.has(other.time) &&
              Math.abs((other.time - medianDelta) - row.time) <= 1.5 &&
              (other.text === row.text || (row.text.length >= 2 && other.text.length >= 2 && lyricSimilarity(other.text, row.text) >= 0.8)),
            ).sort((a, b) => Math.abs((a.time - medianDelta) - row.time) - Math.abs((b.time - medianDelta) - row.time))
            const original = options[0]
            if (original) {
              assigned.add(original.time)
              matchedRows.set(row, original)
            }
          }

          const aligned = originals.flatMap(row => {
            const original = matchedRows.get(row)
            if (!original) return []
            // 先用同一来源的时间戳配对，再换成当前版本的时间戳。
            const translation = lookupTranslationByTime(translatedRows, translationsByTime, original.time)
            return translation ? [`${row.stamp}${translation}`] : []
          })
          if (aligned.length < 4) continue
          if (supplement(aligned.join('\n'))) return true
        } catch {}
      }
      return false
    }
    for (const fetchBatch of getTranslationCandidateBatches(musicInfo)) {
      if (await tryCandidates(await fetchBatch())) return saveBest()
    }
    await tryCandidates(await getOtherSource(musicInfo))
  } catch {}
  return saveBest()
}

/* export const setMusicUrl = ({ musicInfo, type, url }: {
  musicInfo: LX.Music.MusicInfo
  type: LX.Quality
  url: string
}) => {
  saveMusicUrl(musicInfo, type, url)
}

export const setPic = (datas: {
  listId: string
  musicInfo: LX.Music.MusicInfo
  url: string
}) => {
  datas.musicInfo.img = datas.url
  updateMusicInfo({
    listId: datas.listId,
    id: datas.musicInfo.songmid,
    data: { img: datas.url },
    musicInfo: datas.musicInfo,
  })
}
 */


/**
 * 获取播放 URL 并附带实际音质（音源降级/官方线路后可能与请求档位不同）
 */
export const getMusicPlayUrlInfo = async({ musicInfo, originalMusicInfo, quality, isRefresh, allowToggleSource = true, onToggleSource = () => {}, onSwitchBackup, signal }: {
  signal?: AbortSignal
  musicInfo: LX.Music.MusicInfoOnline
  originalMusicInfo?: LX.Music.MusicInfoOnline
  quality?: LX.Quality
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
  onSwitchBackup?: () => void
}): Promise<{
  url: string
  quality: LX.Quality
  requestedQuality?: LX.Quality
  providerId?: string
  resolvedSource?: LX.Source
  resolvedSongName?: string
  resolvedSinger?: string
  isOfficial?: boolean
  isFromCache?: boolean
}> => {
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  const desiredQuality = quality ?? settingState.setting['player.playQuality']
  if (musicInfo.source == 'bi') {
    const result = await bilibiliClient.playback(String(musicInfo.meta.songId), signal, desiredQuality)
    if (isFailedPlaybackUrl(result.url)) {
      if (!result.fallbackUrl || isFailedPlaybackUrl(result.fallbackUrl)) throw new Error('Bilibili: audio_unavailable')
      return {
        url: result.fallbackUrl,
        quality: '192k',
        requestedQuality: desiredQuality,
        providerId: 'bilibili:public',
        resolvedSource: 'bi',
      }
    }
    return {
      url: result.url,
      quality: result.quality,
      requestedQuality: desiredQuality,
      providerId: result.quality == '192k' ? 'bilibili:public' : 'bilibili:account',
      resolvedSource: 'bi',
    }
  }
  const targetQuality = quality ?? (!settingState.setting['player.autoQualityFallback'] || settingState.setting['player.fallbackOrder'] == 'quality' ? settingState.setting['player.playQuality'] : getPlayQuality(settingState.setting['player.playQuality'], musicInfo))
  if (!isRefresh && !isCustomApiSource() && musicInfo.source != 'tx' && musicInfo.source != 'wy') {
    const cachedUrl = await withMusicRequestTimeout(getStoreMusicUrl(musicInfo, targetQuality), 1_500, requestMsg.timeout, { signal }).catch(() => '')
    if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
    if (cachedUrl && !isFailedPlaybackUrl(cachedUrl)) return { url: cachedUrl, quality: targetQuality, requestedQuality: desiredQuality, resolvedSource: musicInfo.source, resolvedSongName: musicInfo.name, resolvedSinger: musicInfo.singer, isFromCache: true }
  }

  return handleGetOnlineMusicUrl({ musicInfo, originalMusicInfo, quality, onToggleSource, onSwitchBackup, isRefresh, allowToggleSource, signal }).then(({ url, quality: resolvedQuality, musicInfo: targetMusicInfo, isFromCache, isOfficial, providerId }) => {
    const meta = {
      url,
      quality: resolvedQuality,
      requestedQuality: desiredQuality,
      providerId,
      resolvedSource: targetMusicInfo.source,
      resolvedSongName: targetMusicInfo.name,
      resolvedSinger: targetMusicInfo.singer,
      isOfficial: Boolean(isOfficial),
      isFromCache: Boolean(isFromCache),
    }
    if (isOfficial === true || !!providerId) return meta
    if (targetMusicInfo.id != musicInfo.id && !isFromCache) void saveMusicUrl(targetMusicInfo, resolvedQuality, url)
    void saveMusicUrl(musicInfo, resolvedQuality, url)
    return meta
  })
}

export const getMusicUrl = async(options: Parameters<typeof getMusicPlayUrlInfo>[0]): Promise<string> => (await getMusicPlayUrlInfo(options)).url

export const getPicUrl = async({ musicInfo, listId, isRefresh, allowToggleSource = true, onToggleSource = () => {} }: {
  musicInfo: LX.Music.MusicInfoOnline
  listId?: string | null
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<string> => {
  if (musicInfo.meta.picUrl && !isRefresh) return musicInfo.meta.picUrl
  return handleGetOnlinePicUrl({ musicInfo, onToggleSource, isRefresh, allowToggleSource }).then(({ url, musicInfo: targetMusicInfo, isFromCache }) => {
    // picRequest = null
    if (listId) {
      musicInfo.meta.picUrl = url
      void updateListMusics([{ id: listId, musicInfo }])
    }
    // savePic({ musicInfo, url, listId })
    return url
  })
}
export const getLyricInfo = async({ musicInfo, isRefresh, allowToggleSource = true, onToggleSource = () => {} }: {
  musicInfo: LX.Music.MusicInfoOnline
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<LX.Player.LyricInfo> => {
  if (musicInfo.source == 'bi') return buildLyricInfo({ lyric: '' })
  if (!isRefresh) {
    const stored = await getCachedLyricInfo(musicInfo)
    if (stored) {
      const lyricInfo = stored.tlyric && ['tx', 'wy', 'kg'].includes(musicInfo.source)
        ? { ...stored, tlyric: alignTranslation(stored.lyric, stored.tlyric) }
        : stored
      // 旧版补译会把原始歌词和另外匹配的译文一起缓存。
      const raw = lyricInfo.rawlrcInfo ?? lyricInfo
      const needsTranslation = musicInfo.source === 'tx' && !lyricInfo.qqPlayLyric && !raw.qqPlayLyric &&
        (needsTranslationSupplement(lyricInfo.lyric, lyricInfo.tlyric) || (lyricInfo.rawlrcInfo && !lyricInfo.rawlrcInfo.tlyric))
      const needsWords = !hasWords(lyricInfo) &&
        ['tx', 'kg', 'wy'].includes(musicInfo.source)
      const retryAfter = Math.max(lyricInfo.wordTimingRetryAfter ?? 0, raw.wordTimingRetryAfter ?? 0, lyricUpgradeAttempts.get(musicInfo.id) ?? 0)
      const refreshSource = (needsTranslation || needsWords) && Date.now() >= retryAfter
      if (refreshSource) {
        lyricUpgradeAttempts.set(musicInfo.id, Date.now() + shortRetry)
        if (lyricUpgradeAttempts.size > 128) lyricUpgradeAttempts.delete(lyricUpgradeAttempts.keys().next().value!)
        try {
          const fresh: LX.Music.LyricInfo = await musicSdk[musicInfo.source].getLyric(toOldMusicInfo(musicInfo)).promise
          if (hasWords(fresh) || (needsTranslation && fresh.qqPlayLyric && !hasWords(lyricInfo))) {
            if (fresh.lyric === lyricInfo.lyric && lyricInfo.tlyric) {
              fresh.tlyric = alignTranslation(fresh.lyric, fresh.tlyric ?? '', lyricInfo.tlyric) || lyricInfo.tlyric
            }
            const upgraded = setTimingRetry(musicInfo.source, fresh)
            await saveLyric(musicInfo, upgraded)
            return buildLyricInfo(upgraded)
          }
          const { wordTimingRetryAfter } = setTimingRetry(musicInfo.source, fresh)
          const tlyric = fresh.lyric === lyricInfo.lyric && fresh.tlyric
            ? alignTranslation(lyricInfo.lyric, lyricInfo.tlyric ?? '', fresh.tlyric) || lyricInfo.tlyric
            : lyricInfo.tlyric
          const updated = { ...lyricInfo, tlyric, wordTimingRetryAfter }
          await saveLyric(musicInfo, updated)
          return buildLyricInfo(updated)
        } catch {}
      }
      const cached = await buildLyricInfo(lyricInfo)
      return { ...cached, retrySourceTranslation: needsTranslationSupplement(cached.lyric, cached.tlyric) && !refreshSource && !lyricInfo.qqPlayLyric }
    }
  }

  // lrcRequest = music[musicInfo.source].getLyric(musicInfo)
  return handleGetOnlineLyricInfo({ musicInfo, onToggleSource, isRefresh, allowToggleSource }).then(async({ lyricInfo, musicInfo: targetMusicInfo, isFromCache }) => {
    // lrcRequest = null
    if (isFromCache) return buildLyricInfo(lyricInfo)
    const fresh = setTimingRetry(targetMusicInfo.source, lyricInfo)
    void saveLyric(targetMusicInfo, fresh)
    return buildLyricInfo(fresh)
  })
}
