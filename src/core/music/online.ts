import { alignTranslation, needsTranslation as hasForeignLyrics } from '@/utils/musicSdk/alignLyricExtras'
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
const normalized = (value: string) => value.toLowerCase().replace(/[\s.,!?，。！？、・「」()（）·'"—…：:；;~～-]/g, '')
const baseTitle = (value: string) => normalized(value.replace(/\s*[（(][\u3400-\u9fff\s]+[）)]\s*$/, ''))
const seconds = (value?: string | null) => value ? value.split(':').reduce((time, part) => time * 60 + Number(part), 0) : 0
const lyricRows = (value: string) => value.split(/\r?\n/).flatMap(line => {
  const match = /^(\[\d+:(\d+)(?:\.(\d+))?\])(.+)$/.exec(line.trim())
  if (!match) return []
  const text = normalized(match[4])
  return text ? [{ stamp: match[1], time: Number(match[1].slice(1).split(':')[0]) * 60 + Number(match[2]) + Number(`0.${match[3] ?? 0}`), text, value: match[4].trim() }] : []
})
const lyricSimilarity = (left: string, right: string) => {
  if (left == right || left.includes(right) || right.includes(left)) return 1
  const pairs = new Set(Array.from({ length: left.length - 1 }, (_, index) => left.slice(index, index + 2)))
  const otherPairs = new Set(Array.from({ length: right.length - 1 }, (_, index) => right.slice(index, index + 2)))
  let shared = 0
  for (const pair of pairs) if (otherPairs.has(pair)) shared++
  return shared / Math.max(1, Math.min(pairs.size, otherPairs.size))
}

const getTranslationCandidates = async(musicInfo: LX.Music.MusicInfoOnline): Promise<LX.Music.MusicInfoOnline[]> => {
  if (['tx', 'wy', 'kg'].includes(musicInfo.source)) {
    try {
      const target = musicInfo.source == 'wy' ? 'tx' : 'wy'
      const title = musicInfo.name.replace(/\s*[（(][\u3400-\u9fff\s]+[）)]\s*$/, '')
      const result = await musicSdk[target].musicSearch.search(title, 1, 40)
      const rows = result.list as LX.Music.MusicInfo[]
      return rows.map(item => toNewMusicInfo(item) as LX.Music.MusicInfoOnline)
    } catch {}
  }
  return []
}

export const findMatchedTranslation = async(musicInfo: LX.Music.MusicInfoOnline, lyricInfo: LX.Player.LyricInfo): Promise<string> => {
  if ((lyricInfo.tlyric?.length ?? 0) > 0 || !lyricInfo.lyric || !hasForeignLyrics(lyricInfo.lyric)) return ''
  const lastAttempt = translationAttempts.get(musicInfo.id)
  if (lastAttempt && Date.now() - lastAttempt < 30 * 60_000) return ''
  translationAttempts.set(musicInfo.id, Date.now())
  if (translationAttempts.size > 60) translationAttempts.delete(translationAttempts.keys().next().value!)
  const saveTranslation = (translation: string) => {
    const tlyric = alignTranslation(lyricInfo.lyric, translation)
    if (!tlyric) return ''
    const raw = lyricInfo.rawlrcInfo ?? lyricInfo
    if (raw.lyric === lyricInfo.lyric) void saveLyric(musicInfo, { ...raw, tlyric }).catch(() => {})
    return tlyric
  }
  if (lyricInfo.retrySourceTranslation) {
    try {
      const fresh = await musicSdk[musicInfo.source].getLyric(toOldMusicInfo(musicInfo)).promise as LX.Music.LyricInfo
      if (fresh.lyric === lyricInfo.lyric && fresh.tlyric) return saveTranslation(fresh.tlyric)
    } catch {}
  }
  try {
    const originals = lyricRows(lyricInfo.lyric)
    if (originals.length < 4) return ''
    const checked = new Set<string>()
    const tryCandidates = async(candidates: LX.Music.MusicInfoOnline[]): Promise<string> => {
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
          const translationsByTime = new Map(lyricRows(alternate.tlyric).map(row => [row.time, row.value]))
          const assigned = new Set<number>()
          const matches = originals.flatMap(row => {
            const options = otherOriginals.filter(other => row.text.length >= 4 && other.text.length >= 4 &&
              lyricSimilarity(other.text, row.text) >= 0.78 && Math.abs(other.time - row.time) <= 12,
            ).sort((a, b) => Math.abs(a.time - row.time) - Math.abs(b.time - row.time))
            const original = options.find(other => !assigned.has(other.time))
            if (original) assigned.add(original.time)
            return original ? [{ row, original }] : []
          })
          const covered = matches.reduce((total, match) => total + match.row.text.length, 0)
          const total = originals.reduce((sum, row) => sum + row.text.length, 0)
          if (matches.length < 4 || covered / total < 0.45) continue
          const aligned = matches.flatMap(({ row, original }) => {
            // 先用同一来源的时间戳配对，再换成当前版本的时间戳。
            const translation = translationsByTime.get(original.time)
            return translation ? [`${row.stamp}${translation}`] : []
          })
          if (aligned.length < 4) continue
          const tlyric = aligned.join('\n')
          return saveTranslation(tlyric)
        } catch {}
      }
      return ''
    }
    const fromSearch = await tryCandidates(await getTranslationCandidates(musicInfo))
    if (fromSearch) return fromSearch
    return await tryCandidates(await getOtherSource(musicInfo))
  } catch {}
  return ''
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


export const getMusicUrl = async({ musicInfo, quality, isRefresh, allowToggleSource = true, onToggleSource = () => {}, signal }: {
  signal?: AbortSignal
  musicInfo: LX.Music.MusicInfoOnline
  quality?: LX.Quality
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<string> => {
  if (musicInfo.source == 'bi') {
    const result = await bilibiliClient.playback(String(musicInfo.meta.songId), signal)

    return result.url
  }
  // if (!musicInfo._types[type]) {
  //   // 兼容旧版酷我源搜索列表过滤128k音质的bug
  //   if (!(musicInfo.source == 'kw' && type == '128k')) throw new Error('该歌曲没有可播放的音频')

  //   // return Promise.reject(new Error('该歌曲没有可播放的音频'))
  // }
  const targetQuality = quality ?? (!settingState.setting['player.autoQualityFallback'] || settingState.setting['player.fallbackOrder'] == 'quality' ? settingState.setting['player.playQuality'] : getPlayQuality(settingState.setting['player.playQuality'], musicInfo))
  if (!isCustomApiSource() && musicInfo.source != 'tx' && musicInfo.source != 'wy') {
    const cachedUrl = await getStoreMusicUrl(musicInfo, targetQuality)
    if (cachedUrl && !isRefresh) return cachedUrl
  }

  return handleGetOnlineMusicUrl({ musicInfo, quality, onToggleSource, isRefresh, allowToggleSource, signal }).then(({ url, quality: targetQuality, musicInfo: targetMusicInfo, isFromCache, isOfficial, providerId }) => {
    if (isOfficial === true || !!providerId) return url
    if (targetMusicInfo.id != musicInfo.id && !isFromCache) void saveMusicUrl(targetMusicInfo, targetQuality, url)
    void saveMusicUrl(musicInfo, targetQuality, url)
    return url
  })
}

/**
 * 获取播放 URL 并附带实际音质（音源降级/官方线路后可能与请求档位不同）
 */
export const getMusicPlayUrlInfo = async({ musicInfo, quality, isRefresh, allowToggleSource = true, onToggleSource = () => {}, onSwitchBackup, signal }: {
  signal?: AbortSignal
  musicInfo: LX.Music.MusicInfoOnline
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
  if (musicInfo.source == 'bi') return { ...await bilibiliClient.playback(String(musicInfo.meta.songId), signal), providerId: 'bilibili:public', resolvedSource: 'bi' }
  const desiredQuality = quality ?? settingState.setting['player.playQuality']
  const targetQuality = quality ?? (!settingState.setting['player.autoQualityFallback'] || settingState.setting['player.fallbackOrder'] == 'quality' ? settingState.setting['player.playQuality'] : getPlayQuality(settingState.setting['player.playQuality'], musicInfo))
  if (!isCustomApiSource() && musicInfo.source != 'tx' && musicInfo.source != 'wy') {
    const cachedUrl = await getStoreMusicUrl(musicInfo, targetQuality)
    if (cachedUrl && !isRefresh) return { url: cachedUrl, quality: targetQuality, requestedQuality: desiredQuality, resolvedSource: musicInfo.source, resolvedSongName: musicInfo.name, resolvedSinger: musicInfo.singer, isFromCache: true }
  }

  return handleGetOnlineMusicUrl({ musicInfo, quality, onToggleSource, onSwitchBackup, isRefresh, allowToggleSource, signal }).then(({ url, quality: resolvedQuality, musicInfo: targetMusicInfo, isFromCache, isOfficial, providerId }) => {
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
        (!lyricInfo.tlyric || (lyricInfo.rawlrcInfo && !lyricInfo.rawlrcInfo.tlyric))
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
            if (!fresh.tlyric && fresh.lyric === lyricInfo.lyric) fresh.tlyric = lyricInfo.tlyric
            const upgraded = setTimingRetry(musicInfo.source, fresh)
            await saveLyric(musicInfo, upgraded)
            return buildLyricInfo(upgraded)
          }
          const { wordTimingRetryAfter } = setTimingRetry(musicInfo.source, fresh)
          const tlyric = !lyricInfo.tlyric && fresh.lyric === lyricInfo.lyric ? fresh.tlyric : lyricInfo.tlyric
          const updated = { ...lyricInfo, tlyric, wordTimingRetryAfter }
          await saveLyric(musicInfo, updated)
          return buildLyricInfo(updated)
        } catch {}
      }
      const cached = await buildLyricInfo(lyricInfo)
      return { ...cached, retrySourceTranslation: !cached.tlyric && !refreshSource }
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
