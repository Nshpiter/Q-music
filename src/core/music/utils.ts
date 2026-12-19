import { orderFallbackCandidates, resolvePlaybackRoutes, resolveWithSlowBackup } from '@/utils/playbackPolicy'
import { isFailedPlaybackUrl, resolveCustomMusicUrl } from './userApiFallback'
import type { UserApiProviderScope } from '@/utils/userApiFallback'
import musicSdk, { findMusic } from '@/utils/musicSdk'
import {
  // getOtherSource as getOtherSourceFromStore,
  // saveOtherSource as saveOtherSourceFromStore,
  getMusicUrl as getStoreMusicUrl,
  getPlayerLyric as getStoreLyric,
} from '@/utils/data'
import { langS2T, toNewMusicInfo, toOldMusicInfo } from '@/utils'
import { assertApiSupport } from '@/utils/tools'
import settingState from '@/store/setting/state'
import { requestMsg } from '@/utils/message'
import { withMusicRequestTimeout as withTimeout } from '@/utils/musicRequest'
import { apis } from '@/utils/musicSdk/api-source'
import * as officialModule from './official'
import { createSourceMemory, getSourceMemoryKey } from './sourceMemory'
const { getOfficialMusicUrl } = officialModule


const URL_TIMEOUT_MS = 12_000
const METADATA_TIMEOUT_MS = 1_500
type SourceMatches = LX.Music.MusicInfoOnline[]
const getOtherSourcePromises = new Map<string, { first: Promise<SourceMatches>, full: Promise<SourceMatches> }>()
export const existTimeExp = /\[\d{1,2}:.*\d{1,4}\]/
// 换源搜索结果与自动换源命中的歌曲只在本次运行内记忆，不写入歌单（自动匹配的版本可能不准）。
const OTHER_SOURCE_CACHE_LIMIT = 50
const RESOLVED_SOURCE_LIMIT = 100
const otherSourceCache = createSourceMemory<LX.Music.MusicInfoOnline[]>(OTHER_SOURCE_CACHE_LIMIT)
const resolvedSourceMemory = createSourceMemory<LX.Music.MusicInfoOnline>(RESOLVED_SOURCE_LIMIT)

/** 本次运行中这首歌上一次自动换源成功的歌曲，供切音质、预加载沿用实际在播的平台。 */
export const getRememberedSource = (musicInfo: LX.Music.MusicInfoOnline): LX.Music.MusicInfoOnline | undefined => {
  return resolvedSourceMemory.get(getSourceMemoryKey(musicInfo))
}

export const getOtherSource = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, isRefresh = false, signal?: AbortSignal, onCandidates?: (items: SourceMatches) => void): Promise<SourceMatches> => {
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  // if (!isRefresh) {
  //   const cachedInfo = await getOtherSourceFromStore(musicInfo.id)
  //   if (cachedInfo.length) return cachedInfo
  // }
  let key: string
  let searchMusicInfo: {
    name: string
    singer: string
    source: string
    albumName: string
    interval: string
  }
  if ('progress' in musicInfo) {
    key = `local_${musicInfo.id}`
    searchMusicInfo = {
      name: musicInfo.metadata.musicInfo.name,
      singer: musicInfo.metadata.musicInfo.singer,
      source: musicInfo.metadata.musicInfo.source,
      albumName: musicInfo.metadata.musicInfo.meta.albumName,
      interval: musicInfo.metadata.musicInfo.interval ?? '',
    }
  } else {
    key = `${musicInfo.source}_${musicInfo.id}`
    searchMusicInfo = {
      name: musicInfo.name,
      singer: musicInfo.singer,
      source: musicInfo.source,
      albumName: musicInfo.meta.albumName,
      interval: musicInfo.interval ?? '',
    }
  }
  key = JSON.stringify([key, searchMusicInfo.name, searchMusicInfo.singer, searchMusicInfo.albumName, searchMusicInfo.interval])
  const cached = !isRefresh && otherSourceCache.get(key)
  if (cached) return cached
  let pending = getOtherSourcePromises.get(key)
  if (!pending) {
    // 首批只供自动切源抢先尝试，不写入完整候选缓存。中途加入的播放也能复用首批。
    let publishFirst!: (items: SourceMatches) => void
    const first = new Promise<SourceMatches>(resolve => { publishFirst = resolve })
    const full = withTimeout(findMusic(searchMusicInfo, {
      onCandidates: items => { publishFirst(items.map(toNewMusicInfo) as SourceMatches) },
    }), URL_TIMEOUT_MS, 'find music timeout').then(items => {
      const source = items.map(toNewMusicInfo) as LX.Music.MusicInfoOnline[]
      if (source.length) otherSourceCache.set(key, source)
      else otherSourceCache.delete(key)
      return source
    }).finally(() => {
      publishFirst([])
      getOtherSourcePromises.delete(key)
    })
    pending = { first, full }
    getOtherSourcePromises.set(key, pending)
  }
  // 封面和播放可能共享搜索，只取消当前调用者的等待。
  if (onCandidates) {
    void pending.first.then(items => {
      if (items.length && !signal?.aborted) onCandidates(items.slice())
    }).catch(() => {})
  }
  return signal ? withTimeout(pending.full, URL_TIMEOUT_MS, requestMsg.timeout, { signal }) : pending.full
}


export const buildLyricInfo = async(lyricInfo: MakeOptional<LX.Player.LyricInfo, 'rawlrcInfo'>): Promise<LX.Player.LyricInfo> => {
  if (!settingState.setting['player.isS2t']) {
    // @ts-expect-error
    if (lyricInfo.rawlrcInfo) return lyricInfo
    return { ...lyricInfo, rawlrcInfo: { ...lyricInfo } }
  }

  if (settingState.setting['player.isS2t']) {
    const tasks = [
      lyricInfo.lyric ? langS2T(lyricInfo.lyric) : Promise.resolve(''),
      lyricInfo.tlyric ? langS2T(lyricInfo.tlyric) : Promise.resolve(''),
      lyricInfo.rlyric ? langS2T(lyricInfo.rlyric) : Promise.resolve(''),
      lyricInfo.lxlyric ? langS2T(lyricInfo.lxlyric) : Promise.resolve(''),
    ]
    if (lyricInfo.rawlrcInfo) {
      tasks.push(lyricInfo.lyric ? langS2T(lyricInfo.lyric) : Promise.resolve(''))
      tasks.push(lyricInfo.tlyric ? langS2T(lyricInfo.tlyric) : Promise.resolve(''))
      tasks.push(lyricInfo.rlyric ? langS2T(lyricInfo.rlyric) : Promise.resolve(''))
      tasks.push(lyricInfo.lxlyric ? langS2T(lyricInfo.lxlyric) : Promise.resolve(''))
    }
    return Promise.all(tasks).then(([lyric, tlyric, rlyric, lxlyric, lyric_raw, tlyric_raw, rlyric_raw, lxlyric_raw]) => {
      const rawlrcInfo = lyric_raw ? {
        lyric: lyric_raw,
        tlyric: tlyric_raw,
        rlyric: rlyric_raw,
        lxlyric: lxlyric_raw,
      } : {
        lyric,
        tlyric,
        rlyric,
        lxlyric,
      }
      return {
        qqPlayLyric: lyricInfo.qqPlayLyric,
        wordTimingRetryAfter: lyricInfo.wordTimingRetryAfter,
        lyric,
        tlyric,
        rlyric,
        lxlyric,
        rawlrcInfo,
      }
    })
  }

  // @ts-expect-error
  return lyricInfo.rawlrcInfo ? lyricInfo : { ...lyricInfo, rawlrcInfo: { ...lyricInfo } }
}

export const getCachedLyricInfo = async(musicInfo: LX.Music.MusicInfo): Promise<LX.Player.LyricInfo | null> => {
  let lrcInfo = await getStoreLyric(musicInfo)
  // lrcInfo = {}
  if (existTimeExp.test(lrcInfo.lyric) && lrcInfo.tlyric != null) {
    // if (musicInfo.lrc.startsWith('\ufeff[id:$00000000]')) {
    //   let str = musicInfo.lrc.replace('\ufeff[id:$00000000]\n', '')
    //   commit('setLrc', { musicInfo, lyric: str, tlyric: musicInfo.tlrc, lxlyric: musicInfo.tlrc })
    // } else if (musicInfo.lrc.startsWith('[id:$00000000]')) {
    //   let str = musicInfo.lrc.replace('[id:$00000000]\n', '')
    //   commit('setLrc', { musicInfo, lyric: str, tlyric: musicInfo.tlrc, lxlyric: musicInfo.tlrc })
    // }

    // if (lrcInfo.lxlyric == null) {
    //   switch (musicInfo.source) {
    //     case 'kg':
    //     case 'kw':
    //     case 'mg':
    //       break
    //     default:
    //       return lrcInfo
    //   }
    // } else
    if (lrcInfo.rlyric == null) {
      if (!['wy', 'kg'].includes(musicInfo.source)) return lrcInfo
    } else return lrcInfo
  }
  return null
}

export const getOnlineOtherSourceMusicUrlByLocal = async(musicInfo: LX.Music.MusicInfoLocal, isRefresh: boolean, signal?: AbortSignal): Promise<{
  url: string
  quality: LX.Quality
  isFromCache: boolean
  providerId?: string
}> => {
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  const quality = '128k'
  if (isCustomApiSource()) return resolveCustomMusicUrl(musicInfo, quality, isRefresh, signal)
  if (!await withTimeout(global.lx.apiInitPromise[0], URL_TIMEOUT_MS, requestMsg.timeout, { signal })) throw new Error('source init failed')
  if (!isRefresh) {
    const cachedUrl = await withTimeout(getStoreMusicUrl(musicInfo, quality), METADATA_TIMEOUT_MS, requestMsg.timeout, { signal }).catch(() => '')
    if (cachedUrl && !isFailedPlaybackUrl(cachedUrl)) return { url: cachedUrl, quality, isFromCache: true }
  }
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  const request = apis('local').getMusicUrl(toOldMusicInfo(musicInfo), null)
  const { url } = await withTimeout(request.promise as Promise<{ url: string }>, URL_TIMEOUT_MS, requestMsg.timeout, {
    signal, onCancel: () => { request.canceleFn?.() },
  })
  if (!url?.trim() || isFailedPlaybackUrl(url)) throw new Error(requestMsg.unachievable)
  return { url, quality, isFromCache: false }
}

export const getOnlineOtherSourceLyricByLocal = async(musicInfo: LX.Music.MusicInfoLocal, isRefresh: boolean): Promise<{
  lyricInfo: LX.Music.LyricInfo
  isFromCache: boolean
}> => {
  if (!await global.lx.apiInitPromise[0]) throw new Error('source init failed')

  const lyricInfo = await getCachedLyricInfo(musicInfo)
  if (lyricInfo && !isRefresh) return { lyricInfo, isFromCache: true }

  let reqPromise
  try {
    reqPromise = apis('local').getLyric(toOldMusicInfo(musicInfo)).promise
  } catch (err: any) {
    reqPromise = Promise.reject(err)
  }

  return reqPromise.then((lyricInfo: LX.Music.LyricInfo) => {
    return { lyricInfo, isFromCache: false }
  })
}

export const getOnlineOtherSourcePicByLocal = async(musicInfo: LX.Music.MusicInfoLocal): Promise<{
  url: string
}> => {
  if (!await global.lx.apiInitPromise[0]) throw new Error('source init failed')

  let reqPromise
  try {
    reqPromise = apis('local').getPic(toOldMusicInfo(musicInfo)).promise
  } catch (err: any) {
    reqPromise = Promise.reject(err)
  }

  return reqPromise.then((url: string) => {
    return { url }
  })
}

export const TRY_QUALITYS_LIST = ['flac24bit', 'flac', '320k'] as const
const QUALITY_FALLBACKS: LX.Quality[] = ['flac24bit', 'flac', '320k', '128k']

export const isCustomApiSource = (source = settingState.setting['common.apiSource']): boolean => {
  return /^user_api(?:_|$)/.test(source ?? '')
}

export const getPlayQualityCandidates = (highQuality: LX.Quality, musicInfo: LX.Music.MusicInfoOnline): LX.Quality[] => {
  const index = QUALITY_FALLBACKS.indexOf(highQuality)
  const fallbacks = index < 0 ? ['128k'] as LX.Quality[] : QUALITY_FALLBACKS.slice(index)
  const supportedQualitys = global.lx.qualityList[musicInfo.source]
  const metadataQualitys = musicInfo.meta?._qualitys ?? {}
  const hasKnownMetadata = Object.keys(metadataQualitys).length > 0
  const supportsMetadata = (quality: LX.Quality) => {
    if (!hasKnownMetadata || quality == '128k') return true
    if (quality == 'flac') return !!(metadataQualitys.flac ?? metadataQualitys.ape ?? metadataQualitys.wav)
    return !!metadataQualitys[quality]
  }
  const trackFallbacks = fallbacks.filter(supportsMetadata)
  const effectiveFallbacks = trackFallbacks.length ? trackFallbacks : ['128k'] as LX.Quality[]
  const isUserApi = isCustomApiSource()

  if (isUserApi && (settingState.setting['common.apiPreferQuality'] || settingState.setting['common.apiBackupSources']?.length)) {
    return effectiveFallbacks
  }
  if (!supportedQualitys?.length) {
    return effectiveFallbacks
  }

  const candidates = effectiveFallbacks.filter(quality => supportedQualitys.includes(quality))
  if (candidates.length) return candidates

  const lowestSupportedQuality = [...effectiveFallbacks].reverse().find(quality => supportedQualitys.includes(quality))
  return [lowestSupportedQuality ?? '128k']
}

export const getPlayQuality = (highQuality: LX.Quality, musicInfo: LX.Music.MusicInfoOnline): LX.Quality => {
  return getPlayQualityCandidates(highQuality, musicInfo)[0]
}

const getApiMusicUrl = async(musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality, isRefresh: boolean, signal?: AbortSignal, providerScope: UserApiProviderScope = 'all', allowQualityFallback = settingState.setting['player.autoQualityFallback'], unavailableProviders?: Set<string>) => {
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  if (isCustomApiSource()) return resolveCustomMusicUrl(musicInfo, quality, isRefresh, signal, providerScope, allowQualityFallback, unavailableProviders)
  if (!await withTimeout(global.lx.apiInitPromise[0], URL_TIMEOUT_MS, requestMsg.timeout, { signal })) throw new Error('source init failed')
  if (!assertApiSupport(musicInfo.source)) throw new Error('source not supported by current API')

  let lastError: unknown
  for (const targetQuality of (allowQualityFallback ? getPlayQualityCandidates(quality, musicInfo) : [quality])) {
    if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
    if (!isRefresh) {
      const cachedUrl = await withTimeout(getStoreMusicUrl(musicInfo, targetQuality), METADATA_TIMEOUT_MS, requestMsg.timeout, { signal }).catch(() => '')
      if (cachedUrl && !isFailedPlaybackUrl(cachedUrl)) {
        return { url: cachedUrl, quality: targetQuality, isFromCache: true }
      }
    }

    try {
      if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
      const request = musicSdk[musicInfo.source].getMusicUrl(toOldMusicInfo(musicInfo), targetQuality)
      const { url, type } = await withTimeout(request.promise as Promise<{ url: string, type: LX.Quality }>, URL_TIMEOUT_MS, requestMsg.timeout, {
        signal, onCancel: () => { request.canceleFn?.() },
      })
      if (!allowQualityFallback && type != quality) throw new Error('requested quality unavailable')
      if (!url?.trim() || isFailedPlaybackUrl(url)) throw new Error(requestMsg.unachievable)
      return { url, quality: type, isFromCache: false }
    } catch (error: any) {
      if (error.message == requestMsg.tooManyRequests) throw error
      if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
      lastError = error.message == requestMsg.cancelRequest ? new Error(requestMsg.unachievable) : error
      console.warn('[music] API quality unavailable', musicInfo.source, targetQuality, error)
    }
  }
  throw lastError instanceof Error ? lastError : new Error('music API routes exhausted')
}

const getOfficialMusicUrlWithSignal = async(musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality, isRefresh: boolean, signal?: AbortSignal, allowQualityFallback = settingState.setting['player.autoQualityFallback'], timedOutOfficialSources?: Set<LX.Source>) => {
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  if ((musicInfo.source != 'tx' && musicInfo.source != 'wy') || timedOutOfficialSources?.has(musicInfo.source)) return null
  try {
    const result = await withTimeout(getOfficialMusicUrl(musicInfo, quality, isRefresh, allowQualityFallback), isCustomApiSource() ? 3_500 : URL_TIMEOUT_MS, requestMsg.timeout, { signal })
    return result?.url && !isFailedPlaybackUrl(result.url) ? result : null
  } catch (error) {
    if (signal?.aborted) throw error
    if ((error as Error)?.message == requestMsg.timeout) timedOutOfficialSources?.add(musicInfo.source)
    return null
  }
}

interface RouteFailures {
  official: Set<LX.Source>
  scripts: Map<LX.Source, Set<string>>
}

const resolveSongRoutes = async(musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality, isRefresh: boolean, signal: AbortSignal | undefined, allowQualityFallback: boolean, onSwitchBackup?: () => void, failures?: RouteFailures) => {
  const custom = isCustomApiSource()
  const unavailable = failures?.scripts.get(musicInfo.source) ?? new Set<string>()
  failures?.scripts.set(musicInfo.source, unavailable)
  const official = async(routeSignal?: AbortSignal) => {
    const result = await getOfficialMusicUrlWithSignal(musicInfo, quality, isRefresh, routeSignal, allowQualityFallback, failures?.official)
    return result ? { musicInfo, ...result, isFromCache: false, isOfficial: true } : null
  }
  const api = async(scope: UserApiProviderScope, routeSignal?: AbortSignal) => ({
    musicInfo, ...await getApiMusicUrl(musicInfo, quality, isRefresh, routeSignal, scope, allowQualityFallback, unavailable),
  })
  if (custom && !settingState.setting['common.apiPreferQuality'] && settingState.setting['common.apiBackupSources']?.length) {
    return resolveWithSlowBackup({
      signal,
      cancelledMessage: requestMsg.cancelRequest,
      onBackup: onSwitchBackup,
      primary: async s => api('primary', s),
      official,
      backup: async s => api('backup', s),
    })
  }
  if (!custom) return await official(signal) ?? api('all', signal)
  try {
    return await api('all', signal)
  } catch (error: any) {
    if (signal?.aborted === true || error.message === requestMsg.cancelRequest) throw error
    const result = await official(signal)
    if (result) return result
    throw error
  }
}

export const getOnlineOtherSourceMusicUrl = async({ musicInfos, quality, onToggleSource, onSwitchBackup, isRefresh, signal, retryedSource = [], allowQualityFallback = settingState.setting['player.autoQualityFallback'], failures }: {
  failures?: RouteFailures
  musicInfos: LX.Music.MusicInfoOnline[]
  quality?: LX.Quality
  onToggleSource: (musicInfo?: LX.Music.MusicInfoOnline) => void
  onSwitchBackup?: () => void
  isRefresh: boolean
  retryedSource?: LX.OnlineSource[]
  allowQualityFallback?: boolean
  signal?: AbortSignal
}): Promise<{
  url: string
  musicInfo: LX.Music.MusicInfoOnline
  quality: LX.Quality
  isFromCache: boolean
  isOfficial?: boolean
  providerId?: string
}> => {
  let lastError: unknown
  let musicInfo: LX.Music.MusicInfoOnline | undefined
  const connectedSources = !isCustomApiSource() && typeof officialModule.getConnectedOfficialSources === 'function'
    ? await withTimeout(officialModule.getConnectedOfficialSources(), METADATA_TIMEOUT_MS, requestMsg.timeout, { signal }).catch(() => [])
    : []
  musicInfos = orderFallbackCandidates(musicInfos, settingState.setting['player.fallbackPlatforms'] ?? '', connectedSources)
  while ((musicInfo = musicInfos.shift())) {
    if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
    if (retryedSource.includes(musicInfo.source)) continue
    retryedSource.push(musicInfo.source)
    console.log('try toggle to: ', musicInfo.source, musicInfo.name, musicInfo.singer, musicInfo.interval)
    onToggleSource(musicInfo)

    try {
      return await resolveSongRoutes(musicInfo, quality ?? settingState.setting['player.playQuality'], isRefresh, signal, allowQualityFallback, onSwitchBackup, failures)
    } catch (error: any) {
      if (signal?.aborted === true || error.message === requestMsg.cancelRequest) throw new Error(requestMsg.cancelRequest)
      if (error.message === requestMsg.tooManyRequests) throw error
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error(global.i18n.t('toggle_source_failed'))
}

/**
 * 获取在线音乐URL
 */
export const handleGetOnlineMusicUrl = async({ musicInfo, originalMusicInfo, quality, onToggleSource, onSwitchBackup, isRefresh, allowToggleSource, signal, allowQualityFallback = settingState.setting['player.autoQualityFallback'], exact = false }: {
  signal?: AbortSignal
  allowQualityFallback?: boolean
  exact?: boolean
  musicInfo: LX.Music.MusicInfoOnline
  originalMusicInfo?: LX.Music.MusicInfoOnline
  quality?: LX.Quality
  isRefresh: boolean
  allowToggleSource: boolean
  onToggleSource: (musicInfo?: LX.Music.MusicInfoOnline) => void
  onSwitchBackup?: () => void
}): Promise<{
  url: string
  musicInfo: LX.Music.MusicInfoOnline
  quality: LX.Quality
  isFromCache: boolean
  isOfficial?: boolean
  providerId?: string
}> => {
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  const targetQuality = quality ?? settingState.setting['player.playQuality']
  allowToggleSource = allowToggleSource && settingState.setting['player.autoSourceFallback']
  const original = allowToggleSource && originalMusicInfo && getSourceMemoryKey(originalMusicInfo) != getSourceMemoryKey(musicInfo) ? originalMusicInfo : undefined
  const byQuality = !exact && settingState.setting['player.fallbackOrder'] == 'quality'
  const memoryKey = getSourceMemoryKey(original ?? musicInfo)
  const remembered = allowToggleSource && !byQuality ? resolvedSourceMemory.get(memoryKey) : undefined
  const initial = original ? [musicInfo, original] : [musicInfo]
  if (remembered && !initial.some(item => item.source == remembered.source)) initial.push(remembered)
  const failures: RouteFailures = { official: new Set(), scripts: new Map() }
  const hasBackup = isCustomApiSource() && settingState.setting['common.apiBackupSources']?.length
  const result = await resolvePlaybackRoutes({
    initial,
    quality: targetQuality,
    downgrade: byQuality && allowQualityFallback,
    signal,
    cancelledMessage: requestMsg.cancelRequest,
    rateLimitMessage: requestMsg.tooManyRequests,
    firstDelayMs: hasBackup ? 4200 : 1800,
    search: allowToggleSource ? async(emit, routeSignal) => {
      onToggleSource()
      const connected = !isCustomApiSource() && typeof officialModule.getConnectedOfficialSources === 'function'
        ? await withTimeout(officialModule.getConnectedOfficialSources(), METADATA_TIMEOUT_MS, requestMsg.timeout, { signal: routeSignal }).catch(() => [])
        : []
      const order = (items: LX.Music.MusicInfoOnline[]) => orderFallbackCandidates(items, settingState.setting['player.fallbackPlatforms'] ?? '', connected)
      return order(await getOtherSource(original ?? musicInfo, isRefresh, routeSignal, items => { emit(order(items)) }))
    } : undefined,
    request: async(item, target, routeSignal) => {
      if (item !== musicInfo) onToggleSource(item)
      try {
        return await resolveSongRoutes(item, target, isRefresh, routeSignal, !byQuality && allowQualityFallback, onSwitchBackup, failures)
      } catch (error) {
        if (item === remembered && !routeSignal.aborted) resolvedSourceMemory.delete(memoryKey)
        throw error
      }
    },
  })
  if (result.musicInfo !== musicInfo && result.musicInfo !== original) resolvedSourceMemory.set(memoryKey, result.musicInfo)
  return result
}


export const getOnlineOtherSourcePicUrl = async({ musicInfos, onToggleSource, isRefresh, retryedSource = [] }: {
  musicInfos: LX.Music.MusicInfoOnline[]
  onToggleSource: (musicInfo?: LX.Music.MusicInfoOnline) => void
  isRefresh: boolean
  retryedSource?: LX.OnlineSource[]
}): Promise<{
  url: string
  musicInfo: LX.Music.MusicInfoOnline
  isFromCache: boolean
}> => {
  let musicInfo: LX.Music.MusicInfoOnline | null = null
  // eslint-disable-next-line no-cond-assign
  while (musicInfo = (musicInfos.shift()!)) {
    if (retryedSource.includes(musicInfo.source)) continue
    retryedSource.push(musicInfo.source)
    // if (!assertApiSupport(musicInfo.source)) continue
    console.log('try toggle to: ', musicInfo.source, musicInfo.name, musicInfo.singer, musicInfo.interval)
    onToggleSource(musicInfo)
    break
  }
  if (!musicInfo) throw new Error(global.i18n.t('toggle_source_failed'))

  if (musicInfo.meta.picUrl && !isRefresh) return { musicInfo, url: musicInfo.meta.picUrl, isFromCache: true }

  let reqPromise
  try {
    reqPromise = musicSdk[musicInfo.source].getPic(toOldMusicInfo(musicInfo))
  } catch (err: any) {
    reqPromise = Promise.reject(err)
  }
  // retryedSource.includes(musicInfo.source)
  return reqPromise.then((url: string) => {
    return { musicInfo, url, isFromCache: false }
    // eslint-disable-next-line @typescript-eslint/promise-function-async
  }).catch((err: any) => {
    console.log(err)
    return getOnlineOtherSourcePicUrl({ musicInfos, onToggleSource, isRefresh, retryedSource })
  })
}

/**
 * 获取在线歌曲封面
 */
export const handleGetOnlinePicUrl = async({ musicInfo, isRefresh, onToggleSource, allowToggleSource }: {
  musicInfo: LX.Music.MusicInfoOnline
  onToggleSource: (musicInfo?: LX.Music.MusicInfoOnline) => void
  isRefresh: boolean
  allowToggleSource: boolean
}): Promise<{
  url: string
  musicInfo: LX.Music.MusicInfoOnline
  isFromCache: boolean
}> => {
  // console.log(musicInfo.source)
  let reqPromise
  try {
    reqPromise = musicSdk[musicInfo.source].getPic(toOldMusicInfo(musicInfo))
  } catch (err) {
    reqPromise = Promise.reject(err)
  }
  return reqPromise.then((url: string) => {
    return { musicInfo, url, isFromCache: false }
  }).catch(async(err: any) => {
    console.log(err)
    if (!allowToggleSource) throw err
    onToggleSource()
    // eslint-disable-next-line @typescript-eslint/promise-function-async
    return getOtherSource(musicInfo).then(otherSource => {
      // console.log('find otherSource', otherSource.length)
      if (otherSource.length) {
        return getOnlineOtherSourcePicUrl({
          musicInfos: [...otherSource],
          onToggleSource,
          isRefresh,
          retryedSource: [musicInfo.source],
        })
      }
      throw err
    })
  })
}


export const getOnlineOtherSourceLyricInfo = async({ musicInfos, onToggleSource, isRefresh, retryedSource = [] }: {
  musicInfos: LX.Music.MusicInfoOnline[]
  onToggleSource: (musicInfo?: LX.Music.MusicInfoOnline) => void
  isRefresh: boolean
  retryedSource?: LX.OnlineSource[]
}): Promise<{
  lyricInfo: LX.Music.LyricInfo | LX.Player.LyricInfo
  musicInfo: LX.Music.MusicInfoOnline
  isFromCache: boolean
}> => {
  let musicInfo: LX.Music.MusicInfoOnline | null = null
  // eslint-disable-next-line no-cond-assign
  while (musicInfo = (musicInfos.shift()!)) {
    if (retryedSource.includes(musicInfo.source)) continue
    retryedSource.push(musicInfo.source)
    // if (!assertApiSupport(musicInfo.source)) continue
    console.log('try toggle to: ', musicInfo.source, musicInfo.name, musicInfo.singer, musicInfo.interval)
    onToggleSource(musicInfo)
    break
  }
  if (!musicInfo) throw new Error(global.i18n.t('toggle_source_failed'))

  if (!isRefresh) {
    const lyricInfo = await getCachedLyricInfo(musicInfo)
    if (lyricInfo) return { musicInfo, lyricInfo, isFromCache: true }
  }

  let reqPromise
  try {
    // TODO: remove any type
    reqPromise = musicSdk[musicInfo.source].getLyric(toOldMusicInfo(musicInfo)).promise
  } catch (err: any) {
    reqPromise = Promise.reject(err)
  }
  // retryedSource.includes(musicInfo.source)
  return reqPromise.then(async(lyricInfo: LX.Music.LyricInfo) => {
    return existTimeExp.test(lyricInfo.lyric) ? {
      lyricInfo,
      musicInfo,
      isFromCache: false,
    } : Promise.reject(new Error('failed'))
    // eslint-disable-next-line @typescript-eslint/promise-function-async
  }).catch((err: any) => {
    console.log(err)
    return getOnlineOtherSourceLyricInfo({ musicInfos, onToggleSource, isRefresh, retryedSource })
  })
}

/**
 * 获取在线歌词信息
 */
export const handleGetOnlineLyricInfo = async({ musicInfo, onToggleSource, isRefresh, allowToggleSource }: {
  musicInfo: LX.Music.MusicInfoOnline
  onToggleSource: (musicInfo?: LX.Music.MusicInfoOnline) => void
  isRefresh: boolean
  allowToggleSource: boolean
}): Promise<{
  musicInfo: LX.Music.MusicInfoOnline
  lyricInfo: LX.Music.LyricInfo | LX.Player.LyricInfo
  isFromCache: boolean
}> => {
  // console.log(musicInfo.source)
  let reqPromise
  try {
    // TODO: remove any type
    reqPromise = musicSdk[musicInfo.source].getLyric(toOldMusicInfo(musicInfo)).promise
  } catch (err) {
    reqPromise = Promise.reject(err)
  }
  return reqPromise.then(async(lyricInfo: LX.Music.LyricInfo) => {
    return existTimeExp.test(lyricInfo.lyric) ? {
      musicInfo,
      lyricInfo,
      isFromCache: false,
    } : Promise.reject(new Error('failed'))
  }).catch(async(err: any) => {
    console.log(err)
    if (!allowToggleSource) throw err

    onToggleSource()
    // eslint-disable-next-line @typescript-eslint/promise-function-async
    return getOtherSource(musicInfo).then(otherSource => {
      // console.log('find otherSource', otherSource.length)
      if (otherSource.length) {
        return getOnlineOtherSourceLyricInfo({
          musicInfos: [...otherSource],
          onToggleSource,
          isRefresh,
          retryedSource: [musicInfo.source],
        })
      }
      throw err
    })
  })
}
