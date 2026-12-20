import { FALLBACK_PLATFORMS, orderFallbackCandidates, resolvePlaybackRoutes, resolveWithSlowBackup } from '@common/utils/playbackPolicy'
import { apiSource, qualityList } from '@renderer/store'
import { assertApiSupport } from '@renderer/store/utils'
import musicSdk from '@renderer/utils/musicSdk'
import {
  getConnectedPlaybackSources,
  getMusicAccountMusicUrl,
  getMusicUrl as getStoreMusicUrl,
  removeMusicUrl as removeStoreMusicUrl,
  getPlayerLyric as getStoreLyric,
} from '@renderer/utils/ipc'
import { appSetting } from '@renderer/store/setting'
import { langS2T, toNewMusicInfo, toOldMusicInfo } from '@renderer/utils'
import { withMusicRequestTimeout as withTimeout } from '@renderer/utils/musicRequest'
import { requestMsg } from '@renderer/utils/message'
import { apis } from '@renderer/utils/musicSdk/api-source'
import type { MusicUrlRequestOptions } from './index'
import { resolveCustomMusicUrl } from './userApiFallback'

type CandidateListener = (items: LX.Music.MusicInfoOnline[]) => void
type SubscribeToSearch = (signal?: AbortSignal, onCandidates?: CandidateListener) => Promise<LX.Music.MusicInfoOnline[]>

const OTHER_SOURCE_CACHE_LIMIT = 50
const createMatchCache = () => ({
  pendingSearches: new Map<string, SubscribeToSearch>(),
  otherSourceCache: new Map<string, LX.Music.MusicInfoOnline[]>(),
  // 只记本次会话中命中的歌曲，不复用旧音频地址，不改写用户的歌单。
  recentFallbacks: new Map<string, LX.Music.MusicInfoOnline>(),
})
let matchCache = createMatchCache()
// 整体替换，保证旧请求仍能返回给原调用方，但不会重新填入刚清理的缓存。
export const clearSourceMatchCache = () => { matchCache = createMatchCache() }
export const existTimeExp = /\[\d{1,2}:.*\d{1,4}\]/

const waitWithSignal = async<T>(promise: Promise<T>, signal?: AbortSignal, onAbort?: () => void): Promise<T> => {
  if (!signal) return promise
  if (signal.aborted) throw new Error(requestMsg.cancelRequest)

  return new Promise<T>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      signal.removeEventListener('abort', handleAbort)
    }
    const handleAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      onAbort?.()
      reject(new Error(requestMsg.cancelRequest))
    }
    signal.addEventListener('abort', handleAbort, { once: true })
    void promise.then(value => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }, error => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    })
  })
}

export const getOtherSource = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, isRefresh = false, signal?: AbortSignal, onCandidates?: CandidateListener): Promise<LX.Music.MusicInfoOnline[]> => {
  const { pendingSearches, otherSourceCache } = matchCache
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  const track = 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
  const searchMusicInfo = {
    name: track.name,
    singer: track.singer,
    source: track.source,
    albumName: track.meta.albumName,
    interval: track.interval ?? '',
  }
  // 列表、下载和预取可能持有同一首歌的不同副本。刷新只跳过缓存，不另开相同的在途搜索。
  const requestKey = JSON.stringify([track.id, searchMusicInfo])
  const cached = !isRefresh && otherSourceCache.get(requestKey)
  if (cached) {
    otherSourceCache.delete(requestKey)
    otherSourceCache.set(requestKey, cached)
    return [...cached]
  }
  const pending = pendingSearches.get(requestKey)
  if (pending) return pending(signal, onCandidates)

  const readers = new Set<CandidateListener>()
  let latest: LX.Music.MusicInfoOnline[] = []
  const normalizeMatches = (items: unknown[]) => items.flatMap(item => {
    // 各平台的旧版歌曲字段不齐全时，只跳过损坏的条目。
    try { return [toNewMusicInfo(item) as LX.Music.MusicInfoOnline] } catch { return [] }
  })
  const promise = new Promise<LX.Music.MusicInfoOnline[]>((resolve, reject) => {
    let timeout: null | NodeJS.Timeout = setTimeout(() => {
      timeout = null
      reject(new Error('find music timeout'))
    }, 15_000)
    musicSdk.findMusic(searchMusicInfo, {
      onCandidates(items: unknown[]) {
        if (!timeout) return
        const candidates = normalizeMatches(items)
        if (candidates.length <= latest.length) return
        latest = candidates
        for (const notify of [...readers]) notify(latest)
      },
    }).then((otherSource) => {
      const source = normalizeMatches(otherSource)
      if (timeout && readers.size) {
        otherSourceCache.delete(requestKey)
        if (source.length) otherSourceCache.set(requestKey, [...source])
        if (otherSourceCache.size > OTHER_SOURCE_CACHE_LIMIT) otherSourceCache.delete(otherSourceCache.keys().next().value!)
      }
      resolve(source)
    }).catch(reject).finally(() => {
      if (timeout) clearTimeout(timeout)
    })
  }).finally(() => {
    pendingSearches.delete(requestKey)
    readers.clear()
  })
  const subscribe: SubscribeToSearch = async(signal, onCandidates) => {
    const notify: CandidateListener = items => {
      if (!onCandidates || signal?.aborted) return
      try { onCandidates([...items]) } catch (error) { console.warn('[music] candidates failed', error) }
    }
    readers.add(notify)
    const result = waitWithSignal(promise, signal, () => { readers.delete(notify) })
    if (latest.length) notify(latest)
    return result
  }
  pendingSearches.set(requestKey, subscribe)
  return subscribe(signal, onCandidates)
}


export const buildLyricInfo = async(lyricInfo: MakeOptional<LX.Player.LyricInfo, 'rawlrcInfo'>): Promise<LX.Player.LyricInfo> => {
  if (!appSetting['player.isS2t']) {
    // @ts-expect-error
    if (lyricInfo.rawlrcInfo) return lyricInfo
    return { ...lyricInfo, rawlrcInfo: { ...lyricInfo } }
  }

  if (appSetting['player.isS2t']) {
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
  // lrcInfo = {} as unknown as LX.Player.LyricInfo
  if (existTimeExp.test(lrcInfo.lyric)) {
    if (lrcInfo.tlyric != null) {
      // if (musicInfo.lrc.startsWith('\ufeff[id:$00000000]')) {
      //   let str = musicInfo.lrc.replace('\ufeff[id:$00000000]\n', '')
      //   commit('setLrc', { musicInfo, lyric: str, tlyric: musicInfo.tlrc, lxlyric: musicInfo.tlrc })
      // } else if (musicInfo.lrc.startsWith('[id:$00000000]')) {
      //   let str = musicInfo.lrc.replace('[id:$00000000]\n', '')
      //   commit('setLrc', { musicInfo, lyric: str, tlyric: musicInfo.tlrc, lxlyric: musicInfo.tlrc })
      // }

      if (lrcInfo.lxlyric == null) {
        switch (musicInfo.source) { // 以下源支持lxlyric 重新获取
          case 'kg':
          case 'kw':
          case 'mg':
          case 'wy':
          case 'tx':
            break
          default:
            return lrcInfo
        }
      } else if (lrcInfo.rlyric == null) {
        // 以下源支持 rlyric 重新获取
        if (!['wy', 'kg', 'tx'].includes(musicInfo.source)) return lrcInfo
      } else return lrcInfo
    }
    if (musicInfo.source == 'local') return lrcInfo
  }
  return null
}

export const getOnlineOtherSourceMusicUrlByLocal = async(musicInfo: LX.Music.MusicInfoLocal, isRefresh: boolean, requestOptions: MusicUrlRequestOptions = {}): Promise<{
  url: string
  quality: LX.Quality
  isFromCache: boolean
  routeKey: string
  transportMode: 'cache' | 'api'
  cacheProviderId: string
}> => {
  const quality: LX.Quality = '128k'
  if (isCustomApiSource()) return resolveCustomMusicRoute(musicInfo, quality, isRefresh, requestOptions)
  const providerId = getMusicUrlCacheProviderId()
  const tryCachedRoute = async(targetProviderId: string) => {
    const cacheRouteKey = createMusicRouteKey('cache', musicInfo, quality, targetProviderId)
    const shouldRefreshCache = isRefresh || (requestOptions.refreshRouteKeys?.has(cacheRouteKey) ?? false)
    if (shouldRefreshCache || requestOptions.excludedRouteKeys?.has(cacheRouteKey)) return null
    const cachedUrl = await readCachedMusicUrl(musicInfo, quality, targetProviderId, requestOptions.signal)
    if (cachedUrl) {
      try {
        const url = normalizeOnlineMusicUrl(cachedUrl)
        if (!requestOptions.excludedUrls?.has(url)) return { url, quality, isFromCache: true, routeKey: cacheRouteKey, transportMode: 'cache' as const, cacheProviderId: targetProviderId }
      } catch {}
      requestOptions.onRouteFailed?.(cacheRouteKey, cachedUrl)
      void removeStoreMusicUrl(musicInfo, quality, targetProviderId)
    }
    return null
  }

  const cachedResult = await tryCachedRoute(providerId)
  if (cachedResult) return cachedResult
  const blockedProviderError = requestOptions.blockedApiProviders?.get(providerId)
  if (blockedProviderError) throw blockedProviderError
  const apiInitRouteKey = `api-init:${providerId}`
  if (requestOptions.excludedRouteKeys?.has(apiInitRouteKey)) throw new Error('source init unavailable')

  let apiProviderId = providerId
  let apiRouteKey = createMusicRouteKey('api', musicInfo, quality, apiProviderId)
  try {
    const isApiReady = await withTimeout(window.lx.apiInitPromise[0], MUSIC_URL_REQUEST_TIMEOUT, 'source init timeout', { signal: requestOptions.signal })
    if (!isApiReady) throw new Error('source init failed')
  } catch (error: any) {
    if (error.message == requestMsg.cancelRequest) throw error
    const failedProviderId = getMusicUrlCacheProviderId()
    if (failedProviderId != providerId) {
      const failedProviderCachedResult = await tryCachedRoute(failedProviderId)
      if (failedProviderCachedResult) return failedProviderCachedResult
    }
    const initError = error instanceof Error ? error : new Error('source init unavailable')
    for (const targetProviderId of new Set([providerId, failedProviderId])) {
      requestOptions.blockedApiProviders?.set(targetProviderId, initError)
      requestOptions.onRouteFailed?.(`api-init:${targetProviderId}`)
    }
    throw error
  }

  apiProviderId = getMusicUrlCacheProviderId()
  if (apiProviderId != providerId) {
    const refreshedCachedResult = await tryCachedRoute(apiProviderId)
    if (refreshedCachedResult) return refreshedCachedResult
  }
  const currentBlockedProviderError = requestOptions.blockedApiProviders?.get(apiProviderId)
  if (currentBlockedProviderError) throw currentBlockedProviderError
  apiRouteKey = createMusicRouteKey('api', musicInfo, quality, apiProviderId)
  if (requestOptions.excludedRouteKeys?.has(apiRouteKey)) throw new Error('local music API route already failed')

  try {
    const sourceApi = apis('local')
    const request = sourceApi.getMusicUrl(toOldMusicInfo(musicInfo), null)
    const { url: rawUrl } = await withTimeout(
      request.promise as Promise<{ url: string }>,
      MUSIC_URL_REQUEST_TIMEOUT,
      'local music API request timeout',
      { signal: requestOptions.signal, onCancel: request.canceleFn },
    )
    const url = normalizeOnlineMusicUrl(rawUrl)
    if (requestOptions.excludedUrls?.has(url)) {
      requestOptions.onRouteFailed?.(apiRouteKey, url)
      throw new Error('music URL already failed')
    }
    return { url, quality, isFromCache: false, routeKey: apiRouteKey, transportMode: 'api', cacheProviderId: apiProviderId }
  } catch (err: any) {
    if (err.message == requestMsg.cancelRequest) throw err
    const routeError = err instanceof Error ? err : new Error('local music API route failed')
    if (err.message == requestMsg.tooManyRequests) {
      requestOptions.blockedApiProviders?.set(apiProviderId, routeError)
      requestOptions.onRouteRateLimited?.(`api-provider:${apiProviderId}`)
      requestOptions.onRouteRateLimited?.(apiRouteKey)
    } else if (!requestOptions.excludedRouteKeys?.has(apiRouteKey)) {
      if (isMusicApiProviderTransportFailure(err)) requestOptions.blockedApiProviders?.set(apiProviderId, routeError)
      requestOptions.onRouteFailed?.(apiRouteKey)
    }
    throw err
  }
}

export const getOnlineOtherSourceLyricByLocal = async(musicInfo: LX.Music.MusicInfoLocal, isRefresh: boolean): Promise<{
  lyricInfo: LX.Music.LyricInfo
  isFromCache: boolean
}> => {
  if (!await window.lx.apiInitPromise[0]) throw new Error('source init failed')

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
  if (!await window.lx.apiInitPromise[0]) throw new Error('source init failed')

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
const QUALITY_FALLBACKS: LX.Quality[] = ['flac24bit', 'flac', 'wav', 'ape', '320k', '192k', '128k']
const OFFICIAL_QUALITYS: LX.Quality[] = ['flac24bit', 'flac', '320k', '128k']
const MUSIC_URL_REQUEST_TIMEOUT = 12_000

export const getMusicUrlCacheProviderId = () => {
  const configuredSource = appSetting['common.apiSource']
  const activeSource = apiSource.value
  // 设置变更通过 IPC 同步，activeSource 可能比设置值晚一个事件循环。
  // 切换期间使用配置中的 provider id，避免误读上一个接口留下的缓存。
  if (configuredSource && activeSource && configuredSource != activeSource) return configuredSource
  return activeSource || configuredSource || 'no_api'
}

/**
 * 自定义 API 是用户主动配置的音源，默认播放时应优先使用它。
 *
 * 这里不要用 `apiSource.value != 'temp'` 之类的白名单判断：内置接口列表
 * 会随版本变化，而用户 API 的 id 始终带有 `user_api` 前缀。
 */
export const isCustomApiSource = (source?: string | null): boolean => {
  const selectedSource = source ?? appSetting['common.apiSource'] ?? apiSource.value
  return /^user_api(?:_|$)/.test(selectedSource ?? '')
}

const getQualityFallbacks = (quality: LX.Quality) => {
  const index = QUALITY_FALLBACKS.indexOf(quality)
  return index < 0 ? ['128k'] as LX.Quality[] : QUALITY_FALLBACKS.slice(index)
}

export const getPlayQualityCandidates = (highQuality: LX.Quality, musicInfo: LX.Music.MusicInfoOnline): LX.Quality[] => {
  const supportedQualitys = qualityList.value[musicInfo.source]
  const fallbackQualitys = getQualityFallbacks(highQuality)
  const metadataQualitys = musicInfo.meta?._qualitys ?? {}
  const hasKnownMetadata = Object.keys(metadataQualitys).length > 0
  const supportsMetadata = (quality: LX.Quality) => {
    if (!hasKnownMetadata || quality == '128k') return true
    if (quality == 'flac') return !!(metadataQualitys.flac ?? metadataQualitys.ape ?? metadataQualitys.wav)
    return !!metadataQualitys[quality]
  }
  const trackFallbacks = fallbackQualitys.filter(supportsMetadata)
  const effectiveFallbacks = trackFallbacks.length ? trackFallbacks : ['128k'] as LX.Quality[]
  // 歌曲明确带有音质清单时，不能把不存在的高音质强行传给自定义源（否则脚本静默降档后会误标为高音质）。
  const isUserApi = isCustomApiSource()
  if (isUserApi && appSetting['common.apiBackupSources'].length) return effectiveFallbacks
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

const getCacheQualityCandidates = (highQuality: LX.Quality) => getQualityFallbacks(highQuality)

type MusicUrlTransportMode = 'official' | 'cache' | 'api'

interface OnlineMusicUrlResult {
  url: string
  musicInfo: LX.Music.MusicInfoOnline
  quality: LX.Quality
  isFromCache: boolean
  isOfficial: boolean
  routeKey: string
  transportMode: MusicUrlTransportMode
  cacheProviderId: string
  officialReportSongId?: string
}

const createMusicRouteKey = (mode: MusicUrlTransportMode, musicInfo: LX.Music.MusicInfo, quality: LX.Quality, providerId?: string) => {
  return mode == 'official'
    ? `${mode}:${musicInfo.source}:${musicInfo.id}:${quality}`
    : `${mode}:${providerId ?? 'no_api'}:${musicInfo.source}:${musicInfo.id}:${quality}`
}

const normalizeOnlineMusicUrl = (url: string) => {
  const normalizedUrl = typeof url == 'string' ? url.trim() : ''
  if (!normalizedUrl) throw new Error('empty music URL')
  const parsedUrl = new URL(normalizedUrl)
  if ((parsedUrl.protocol != 'http:' && parsedUrl.protocol != 'https:') || !parsedUrl.hostname) {
    throw new Error('invalid music URL')
  }
  return normalizedUrl
}

// 缓存和账号状态只用于加速或排序，本地服务失去响应时仍继续实际取址。
const METADATA_WAIT_MS = 1_500
const readCachedMusicUrl = async(musicInfo: LX.Music.MusicInfo, quality: LX.Quality, providerId: string, signal?: AbortSignal) => {
  try {
    return await withTimeout(getStoreMusicUrl(musicInfo, quality, providerId), METADATA_WAIT_MS, 'music URL cache timeout', { signal })
  } catch (error) {
    if (signal?.aborted) throw error
    return null
  }
}

const isMusicApiProviderTransportFailure = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  if ([
    'music API request timeout',
    requestMsg.timeout,
    requestMsg.notConnectNetwork,
    requestMsg.unachievable,
  ].some(item => message.includes(item))) return true

  return /(?:ECONN(?:ABORTED|REFUSED|RESET)|ETIMEDOUT|network\s*error|fetch failed|socket hang up)/i.test(message)
}

const isMusicApiTransportFailure = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return isMusicApiProviderTransportFailure(error) || ['source init timeout', 'source init failed', 'Api is not found'].includes(message)
}

const getOfficialQuality = (quality: LX.Quality) => {
  if (OFFICIAL_QUALITYS.includes(quality)) return quality
  return getQualityFallbacks(quality).find(item => OFFICIAL_QUALITYS.includes(item)) ?? '128k'
}

interface OnlineRouteOptions extends MusicUrlRequestOptions {
  cacheReads?: Map<string, ReturnType<typeof getStoreMusicUrl>>
  fastStart?: boolean
}

const resolveCustomMusicRoute = async<T extends LX.Music.MusicInfo>(musicInfo: T, quality: LX.Quality, isRefresh: boolean, requestOptions: OnlineRouteOptions, cacheOnly = false) => {
  const platformRoute = (id: string) => `${musicInfo.source}:${id}`
  const result = await resolveCustomMusicUrl(musicInfo, quality, {
    cacheOnly,
    fastStart: requestOptions.fastStart,
    allowQualityFallback: requestOptions.allowQualityFallback ?? appSetting['player.autoQualityFallback'],
    providerScope: requestOptions.userApiScope,
    signal: requestOptions.signal,
    excludedUrls: requestOptions.excludedUrls,
    isProviderBlocked: id => requestOptions.blockedApiProviders?.has(id) === true || requestOptions.blockedApiProviders?.has(platformRoute(id)) === true,
    isExcluded: (id, targetQuality, cached) => {
      const routeKey = createMusicRouteKey(cached ? 'cache' : 'api', musicInfo, targetQuality, id)
      return (requestOptions.excludedRouteKeys?.has(routeKey) ?? false) || (cached && (isRefresh || (requestOptions.refreshRouteKeys?.has(routeKey) ?? false)))
    },
    readCache: async(id, targetQuality) => {
      // 预查和正式取址共用本次读取；失败的 IPC 允许重新尝试。
      const key = createMusicRouteKey('cache', musicInfo, targetQuality, id)
      const reads = requestOptions.cacheReads
      let pending = reads?.get(key)
      if (!pending) {
        pending = getStoreMusicUrl(musicInfo, targetQuality, id).catch(error => {
          reads?.delete(key)
          throw error
        })
        reads?.set(key, pending)
      }
      const cachedUrl = await pending
      if (!cachedUrl || requestOptions.signal?.aborted) return null
      try {
        const url = normalizeOnlineMusicUrl(cachedUrl)
        if (!requestOptions.excludedUrls?.has(url)) return url
      } catch {}
      requestOptions.onRouteFailed?.(key, cachedUrl)
      void removeStoreMusicUrl(musicInfo, targetQuality, id)
      return null
    },
    onFailure: (id, targetQuality, error, url) => {
      if (error.message === requestMsg.tooManyRequests) {
        requestOptions.blockedApiProviders?.set(id, error)
        requestOptions.onRouteRateLimited?.(`api-provider:${id}`)
        if (targetQuality) requestOptions.onRouteRateLimited?.(createMusicRouteKey('api', musicInfo, targetQuality, id))
        return
      }
      requestOptions.onRouteFailed?.(targetQuality ? createMusicRouteKey('api', musicInfo, targetQuality, id) : `api-init:${id}`, url)
      // 初始化错误影响整个脚本，但某个平台的取址故障不代表其他平台也不可用。
      if (isMusicApiTransportFailure(error)) requestOptions.blockedApiProviders?.set(targetQuality ? platformRoute(id) : id, error)
    },
  })
  const mode = result.isFromCache ? 'cache' : 'api'
  return {
    musicInfo,
    url: result.url,
    quality: result.quality,
    isFromCache: result.isFromCache,
    isOfficial: false,
    routeKey: createMusicRouteKey(mode, musicInfo, result.quality, result.providerId),
    transportMode: mode as 'cache' | 'api',
    cacheProviderId: result.providerId,
  }
}

const resolveOnlineMusicUrl = async({ musicInfo, quality, isRefresh, requestOptions = {} }: {
  musicInfo: LX.Music.MusicInfoOnline
  quality: LX.Quality
  isRefresh: boolean
  requestOptions?: OnlineRouteOptions
}): Promise<OnlineMusicUrlResult> => {
  const allowQualityFallback = requestOptions.allowQualityFallback ?? (appSetting['player.autoQualityFallback'] !== false)
  const routeStrategy = requestOptions.routeStrategy ?? 'all'
  let cacheProviderId = getMusicUrlCacheProviderId()
  const isUrlExcluded = (url: string) => requestOptions.excludedUrls?.has(url) ?? false
  const isRouteExcluded = (routeKey: string) => requestOptions.excludedRouteKeys?.has(routeKey) ?? false
  const shouldRefreshRoute = (routeKey: string) => isRefresh || (requestOptions.refreshRouteKeys?.has(routeKey) ?? false)
  const checkedCacheRoutes = new Set<string>()
  const tryCachedRoutes = async(providerId: string, targetQualitys: LX.Quality[]): Promise<OnlineMusicUrlResult | null> => {
    for (const targetQuality of targetQualitys) {
      const cacheRouteKey = createMusicRouteKey('cache', musicInfo, targetQuality, providerId)
      if (checkedCacheRoutes.has(cacheRouteKey)) continue
      checkedCacheRoutes.add(cacheRouteKey)
      if (shouldRefreshRoute(cacheRouteKey) || isRouteExcluded(cacheRouteKey)) continue
      const cachedUrl = await readCachedMusicUrl(musicInfo, targetQuality, providerId, requestOptions.signal)
      if (!cachedUrl) continue
      try {
        const url = normalizeOnlineMusicUrl(cachedUrl)
        if (!isUrlExcluded(url)) {
          return {
            musicInfo,
            url,
            quality: targetQuality,
            isFromCache: true,
            isOfficial: false,
            routeKey: cacheRouteKey,
            transportMode: 'cache',
            cacheProviderId: providerId,
          }
        }
      } catch {
        // Invalid cached URLs are removed below.
      }
      requestOptions.onRouteFailed?.(cacheRouteKey, cachedUrl)
      void removeStoreMusicUrl(musicInfo, targetQuality, providerId)
    }
    return null
  }

  const preferCustomApi = isCustomApiSource() && routeStrategy == 'all'
  const tryOfficialRoute = async(signal = requestOptions.signal): Promise<OnlineMusicUrlResult | null> => {
    if ((musicInfo.source != 'tx' && musicInfo.source != 'wy') || routeStrategy == 'api') return null
    if (requestOptions.timedOutOfficialSources?.has(musicInfo.source)) return null
    if (!allowQualityFallback && !OFFICIAL_QUALITYS.includes(quality)) return null
    const officialQuality = getOfficialQuality(quality)
    const routeKey = createMusicRouteKey('official', musicInfo, officialQuality)
    if (!isRouteExcluded(routeKey)) {
      let failedUrl = ''
      try {
        const officialResult = await withTimeout(
          getMusicAccountMusicUrl(musicInfo, officialQuality, shouldRefreshRoute(routeKey), allowQualityFallback),
          preferCustomApi ? 3_500 : 10_000,
          'official music URL timeout',
          { signal },
        )
        if (officialResult?.status == 'available' && officialResult.url && (allowQualityFallback || officialResult.quality == quality)) {
          const url = normalizeOnlineMusicUrl(officialResult.url)
          failedUrl = url
          if (!isUrlExcluded(url)) {
            return {
              musicInfo,
              url,
              quality: officialResult.quality,
              isFromCache: false,
              isOfficial: true,
              routeKey,
              transportMode: 'official',
              cacheProviderId,
              officialReportSongId: officialResult.reportSongId || undefined,
            }
          }
        }
      } catch (error: any) {
        if (error.message == requestMsg.cancelRequest) throw error
        if (error.message == 'official music URL timeout') requestOptions.timedOutOfficialSources?.add(musicInfo.source)
        console.warn('[music] official URL request failed', error)
      }
      requestOptions.onRouteFailed?.(routeKey, failedUrl || undefined)
    }
    return null
  }

  // 未选择自定义 API 时仍优先官方。
  if (!preferCustomApi) {
    const officialResult = await tryOfficialRoute()
    if (officialResult) return officialResult
  }

  if (routeStrategy == 'official') throw new Error('official music URL unavailable')
  const splitBackup = !appSetting['common.apiPreferQuality'] && appSetting['common.apiBackupSources']?.length
  const assistOfficial = requestOptions.fastStart && isOfficialSource(musicInfo.source)
  if (preferCustomApi && (splitBackup || assistOfficial)) {
    return resolveWithSlowBackup<OnlineMusicUrlResult>({
      signal: requestOptions.signal,
      cancelledMessage: requestMsg.cancelRequest,
      onBackup: () => { requestOptions.onSwitchBackup?.() },
      backupDelayMs: requestOptions.fastStart ? 560 : undefined,
      primary: async signal => resolveCustomMusicRoute(musicInfo, quality, isRefresh, {
        ...requestOptions, signal, userApiScope: appSetting['common.apiPreferQuality'] ? 'all' : 'primary',
      }),
      cachedBackup: isRefresh || !splitBackup ? undefined : async signal => resolveCustomMusicRoute(musicInfo, quality, false, {
        ...requestOptions, signal, userApiScope: 'backup', allowQualityFallback: false,
      }, true),
      official: tryOfficialRoute,
      acceptEarlyOfficial: assistOfficial ? result => result.quality == quality : undefined,
      backup: splitBackup ? async signal => resolveCustomMusicRoute(musicInfo, quality, isRefresh, { ...requestOptions, signal, userApiScope: 'backup' }) : undefined,
    })
  }
  try {
    if (isCustomApiSource()) {
      // 优先音质时由解析器在每一档内遍历勾选的脚本。
      return await resolveCustomMusicRoute(musicInfo, quality, isRefresh, preferCustomApi
        ? { ...requestOptions, userApiScope: appSetting['common.apiPreferQuality'] ? 'all' : 'primary' }
        : requestOptions)
    }
    const initialProviderId = getMusicUrlCacheProviderId()
    const initialQualitys = allowQualityFallback ? getCacheQualityCandidates(quality) : [quality]
    const initialCachedResult = await tryCachedRoutes(initialProviderId, initialQualitys)
    if (initialCachedResult) return initialCachedResult

    const blockedProviderError = requestOptions.blockedApiProviders?.get(initialProviderId)
    if (blockedProviderError) throw blockedProviderError
    const apiInitRouteKey = `api-init:${initialProviderId}`
    if (isRouteExcluded(apiInitRouteKey)) throw new Error('source init unavailable')
    try {
      const isApiReady = await withTimeout(window.lx.apiInitPromise[0], MUSIC_URL_REQUEST_TIMEOUT, 'source init timeout', { signal: requestOptions.signal })
      if (!isApiReady) throw new Error('source init failed')
    } catch (error: any) {
      if (error.message == requestMsg.cancelRequest) throw error
      const failedProviderId = getMusicUrlCacheProviderId()
      if (failedProviderId != initialProviderId) {
        const failedProviderCachedResult = await tryCachedRoutes(failedProviderId, initialQualitys)
        if (failedProviderCachedResult) return failedProviderCachedResult
      }
      const initError = error instanceof Error ? error : new Error('source init unavailable')
      for (const targetProviderId of new Set([initialProviderId, failedProviderId])) {
        requestOptions.blockedApiProviders?.set(targetProviderId, initError)
        requestOptions.onRouteFailed?.(`api-init:${targetProviderId}`)
      }
      throw error
    }

    cacheProviderId = getMusicUrlCacheProviderId()
    const targetQualitys = allowQualityFallback ? getPlayQualityCandidates(quality, musicInfo) : [quality]
    const apiProviderId = cacheProviderId
    const cachedResult = await tryCachedRoutes(apiProviderId, targetQualitys)
    if (cachedResult) return cachedResult

    const currentBlockedProviderError = requestOptions.blockedApiProviders?.get(apiProviderId)
    if (currentBlockedProviderError) throw currentBlockedProviderError
    if (targetQualitys.every(targetQuality => isRouteExcluded(createMusicRouteKey('api', musicInfo, targetQuality, apiProviderId)))) {
      throw new Error('music API routes exhausted')
    }
    let sourceApi: ReturnType<typeof apis>
    try {
      if (!assertApiSupport(musicInfo.source)) throw new Error('source not supported by current API')
      sourceApi = apis(musicInfo.source)
    } catch (error: any) {
      if (error.message == requestMsg.cancelRequest) throw error
      for (const targetQuality of targetQualitys) {
        requestOptions.onRouteFailed?.(createMusicRouteKey('api', musicInfo, targetQuality, apiProviderId))
      }
      throw error
    }
    let lastError: Error | null = null
    let rateLimitError: Error | null = null
    for (const targetQuality of targetQualitys) {
      const apiRouteKey = createMusicRouteKey('api', musicInfo, targetQuality, apiProviderId)
      let failedUrl = ''
      try {
        if (isRouteExcluded(apiRouteKey)) continue
        const request = sourceApi.getMusicUrl(toOldMusicInfo(musicInfo), targetQuality)
        const { url: rawUrl, type } = await withTimeout(
          request.promise as Promise<{ url: string, type: LX.Quality }>,
          MUSIC_URL_REQUEST_TIMEOUT,
          'music API request timeout',
          { signal: requestOptions.signal, onCancel: request.canceleFn },
        )
        if (!allowQualityFallback && type != quality) throw new Error('requested quality unavailable')
        const url = normalizeOnlineMusicUrl(rawUrl)
        failedUrl = url
        if (isUrlExcluded(url)) throw new Error('music URL already failed')
        return {
          musicInfo,
          url,
          quality: type,
          isFromCache: false,
          isOfficial: false,
          routeKey: apiRouteKey,
          transportMode: 'api',
          cacheProviderId: apiProviderId,
        }
      } catch (err: any) {
        if (err.message == requestMsg.cancelRequest) throw err
        lastError = err instanceof Error ? err : new Error('music API route failed')
        if (err.message == requestMsg.tooManyRequests) {
          rateLimitError = lastError
          requestOptions.blockedApiProviders?.set(apiProviderId, lastError)
          requestOptions.onRouteRateLimited?.(`api-provider:${apiProviderId}`)
          for (const fallbackQuality of targetQualitys) {
            requestOptions.onRouteRateLimited?.(createMusicRouteKey('api', musicInfo, fallbackQuality, apiProviderId))
          }
        } else {
          requestOptions.onRouteFailed?.(apiRouteKey, failedUrl || undefined)
          if (isMusicApiTransportFailure(err)) {
            if (isMusicApiProviderTransportFailure(err)) requestOptions.blockedApiProviders?.set(apiProviderId, lastError)
            for (const fallbackQuality of targetQualitys) {
              requestOptions.onRouteFailed?.(createMusicRouteKey('api', musicInfo, fallbackQuality, apiProviderId))
            }
            break
          }
        }
      }
    }
    throw rateLimitError ?? lastError ?? new Error('music API routes exhausted')
  } catch (error: any) {
    // 不开启备用或按音质合并解析时，同样在自定义线路用尽后才使用官方。
    if (preferCustomApi && error.message != requestMsg.cancelRequest) {
      const officialResult = await tryOfficialRoute()
      if (officialResult) return officialResult
    }
    throw error
  }
}

const isOfficialSource = (source: LX.Source) => source == 'tx' || source == 'wy'
const createMusicCandidateKey = (musicInfo: LX.Music.MusicInfoOnline) => `${musicInfo.source}:${musicInfo.id}`

const orderPlaybackCandidates = (items: LX.Music.MusicInfoOnline[]) =>
  orderFallbackCandidates(items, appSetting['player.fallbackPlatforms'] ?? '', isCustomApiSource() ? undefined : getConnectedPlaybackSources())

export const getOnlineOtherSourceMusicUrl = async({ musicInfos, quality, onToggleSource, isRefresh, retryedMusic = [], requestOptions }: {
  musicInfos: LX.Music.MusicInfoOnline[]
  quality?: LX.Quality
  onToggleSource: (musicInfo?: LX.Music.MusicInfoOnline) => void
  isRefresh: boolean
  retryedMusic?: string[]
  requestOptions?: MusicUrlRequestOptions
}): Promise<OnlineMusicUrlResult> => {
  const desiredQuality = quality ?? appSetting['player.playQuality']
  let rateLimitMessage = ''
  const candidates = orderPlaybackCandidates(musicInfos).filter((musicInfo, index, list) => {
    const key = createMusicCandidateKey(musicInfo)
    return !retryedMusic.includes(key) && list.findIndex(item => createMusicCandidateKey(item) == key) == index
  })
  // 按用户的平台顺序逐个平台尝试，每个平台都先用已选的自定义线路。
  for (const musicInfo of candidates) {
    if (requestOptions?.signal?.aborted) throw new Error(requestMsg.cancelRequest)
    if (requestOptions?.routeStrategy == 'official' && !isOfficialSource(musicInfo.source)) continue
    onToggleSource(musicInfo)
    try {
      return await resolveOnlineMusicUrl({ musicInfo, quality: desiredQuality, isRefresh, requestOptions })
    } catch (err: any) {
      if (err.message == requestMsg.cancelRequest) throw err
      if (err.message == requestMsg.tooManyRequests) rateLimitMessage = err.message
      else console.warn('[music] fallback route failed', createMusicCandidateKey(musicInfo), err)
    }
  }
  if (rateLimitMessage) throw new Error(rateLimitMessage)
  throw new Error(window.i18n.t('toggle_source_failed'))
}

/**
 * 获取在线音乐URL
 */
export const handleGetOnlineMusicUrl = async({ musicInfo, quality, onToggleSource, isRefresh, allowToggleSource, requestOptions }: {
  musicInfo: LX.Music.MusicInfoOnline
  quality?: LX.Quality
  isRefresh: boolean
  allowToggleSource: boolean
  onToggleSource: (musicInfo?: LX.Music.MusicInfoOnline) => void
  requestOptions?: MusicUrlRequestOptions
}): Promise<OnlineMusicUrlResult> => {
  const targetQuality = quality ?? appSetting['player.playQuality']
  allowToggleSource = allowToggleSource && appSetting['player.autoSourceFallback'] !== false
  const { recentFallbacks } = matchCache
  const candidate = requestOptions?.originalMusicInfo
  const original = allowToggleSource && candidate && createMusicCandidateKey(candidate) != createMusicCandidateKey(musicInfo) ? candidate : undefined
  const byQuality = !requestOptions?.exact && appSetting['player.fallbackOrder'] == 'quality' && (!requestOptions?.routeStrategy || requestOptions.routeStrategy == 'all')
  const options = {
    ...requestOptions,
    allowQualityFallback: byQuality ? false : requestOptions?.allowQualityFallback,
    cacheReads: new Map<string, ReturnType<typeof getStoreMusicUrl>>(),
    timedOutOfficialSources: new Set<LX.Source>(),
    blockedApiProviders: requestOptions?.blockedApiProviders ?? new Map<string, Error>(),
  }
  const custom = isCustomApiSource() && (requestOptions?.routeStrategy ?? 'all') == 'all'
  const hasBackup = custom && appSetting['common.apiBackupSources']?.length
  // 仅正常播放与预取加速。下载、强制刷新以及显式指定脚本仍使用原有节奏。
  const fastPlayback = custom && requestOptions?.routeStrategy == 'all' && !requestOptions.userApiScope && !isRefresh
  const memoryKey = allowToggleSource && !byQuality && !original && !isRefresh && custom && !requestOptions?.userApiScope
    ? JSON.stringify([
      musicInfo.source, musicInfo.id, musicInfo.name, musicInfo.singer, musicInfo.meta.albumName, musicInfo.interval, targetQuality,
      appSetting['common.apiSource'], appSetting['common.apiBackupSources'], appSetting['common.apiPreferQuality'], appSetting['player.fallbackPlatforms'],
    ])
    : undefined
  const remembered = memoryKey ? recentFallbacks.get(memoryKey) : undefined
  const initial = original ? [musicInfo, original] : [musicInfo]
  if (remembered) initial.push(remembered)
  const result = await resolvePlaybackRoutes<LX.Music.MusicInfoOnline, OnlineMusicUrlResult>({
    initial,
    quality: targetQuality,
    downgrade: byQuality && (requestOptions?.allowQualityFallback ?? (appSetting['player.autoQualityFallback'] !== false)),
    signal: requestOptions?.signal,
    cancelledMessage: requestMsg.cancelRequest,
    rateLimitMessage: requestMsg.tooManyRequests,
    // 先给原曲取址时间。仅持续无响应时逐个放行，避免前三个平台占满名额后堵住酷我和咪咕。
    firstDelayMs: remembered ? 120 : fastPlayback ? 650 : custom ? (hasBackup ? 1100 : 800) : 1200,
    nextDelayMs: fastPlayback ? 400 : 850,
    recoveryDelayMs: fastPlayback ? 500 : custom ? 1250 : undefined,
    maxActive: fastPlayback ? FALLBACK_PLATFORMS.length : undefined,
    cached: memoryKey && !appSetting['common.apiPreferQuality']
      ? async(item, target, signal) => resolveCustomMusicRoute(item, target, false, { ...options, signal, allowQualityFallback: false }, true)
      : undefined,
    search: allowToggleSource ? async(emit, signal) => {
      onToggleSource()
      // 刷新音频地址时仍可沿用同一首歌的匹配结果。
      return orderPlaybackCandidates(await getOtherSource(original ?? musicInfo, false, signal, items => { emit(orderPlaybackCandidates(items)) }))
    } : undefined,
    request: async(item, target, signal) => {
      if (item !== musicInfo) onToggleSource(item)
      try {
        return await resolveOnlineMusicUrl({ musicInfo: item, quality: target, isRefresh, requestOptions: { ...options, signal, fastStart: fastPlayback && item === musicInfo } })
      } catch (error) {
        if (memoryKey && remembered === item && !signal.aborted && recentFallbacks.get(memoryKey) === item) recentFallbacks.delete(memoryKey)
        throw error
      }
    },
  })
  if (memoryKey && result.musicInfo.source !== musicInfo.source && !requestOptions?.signal?.aborted) {
    recentFallbacks.delete(memoryKey)
    recentFallbacks.set(memoryKey, result.musicInfo)
    if (recentFallbacks.size > OTHER_SOURCE_CACHE_LIMIT) recentFallbacks.delete(recentFallbacks.keys().next().value!)
  }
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
  if (!musicInfo) throw new Error(window.i18n.t('toggle_source_failed'))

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
      console.log('find otherSource', otherSource)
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
  if (!musicInfo) throw new Error(window.i18n.t('toggle_source_failed'))

  if (!isRefresh) {
    const lyricInfo = await getCachedLyricInfo(musicInfo)
    if (lyricInfo) return { musicInfo, lyricInfo, isFromCache: true }
  }

  let reqPromise
  try {
    // TODO: remove any type
    reqPromise = (musicSdk[musicInfo.source].getLyric(toOldMusicInfo(musicInfo)) as any).promise
  } catch (err: any) {
    reqPromise = Promise.reject(err)
  }
  // retryedSource.includes(musicInfo.source)
  // eslint-disable-next-line @typescript-eslint/promise-function-async
  return reqPromise.then((lyricInfo: LX.Music.LyricInfo) => {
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
    reqPromise = (musicSdk[musicInfo.source].getLyric(toOldMusicInfo(musicInfo)) as any).promise
  } catch (err) {
    reqPromise = Promise.reject(err)
  }
  // eslint-disable-next-line @typescript-eslint/promise-function-async
  return reqPromise.then((lyricInfo: LX.Music.LyricInfo) => {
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
      console.log('find otherSource', otherSource)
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
