import { playbackSession } from './session'
import { isMusicUrlExpired } from '@common/utils/userApiFallback'
import { beginCrossfade, getCurrentTime, isEmpty, setPause, setPlay, setResource, setStop } from '@renderer/plugins/player'
import { originalReportIdentity } from '@renderer/core/music/playbackReport'
import { isPlay, isPlayPending, playedList, playInfo, playMusicInfo, playbackSourceInfo, tempPlayList, musicInfo as _musicInfo } from '@renderer/store/player/state'
import { playbackRecovery } from './recovery'
import {
  getList,
  getSourceList,
  updatePlayIndex,
  clearPlayedList,
  clearTempPlayeList,
  setPlayMusicInfo,
  addPlayedList,
  setMusicInfo,
  setAllStatus,
  setStatusText,
  removeTempPlayList,
  setPlayListId,
  removePlayedList,
} from '@renderer/store/player/action'
import { appSetting } from '@renderer/store/setting'
import { getMusicUrl, getPicPath, getLyricInfo } from '../music/index'
import { findMatchedTranslation } from '../music/translation'
import type { MusicUrlRequestOptions, MusicUrlResolvedInfo } from '../music/index'
import { filterList } from './utils'
import { requestMsg } from '@renderer/utils/message'
import { withMusicRequestTimeout } from '@renderer/utils/musicRequest'
import { getRandom } from '@renderer/utils/index'
import { addListMusics, removeListMusics } from '@renderer/store/list/action'
import { getFavoriteListId } from '@renderer/core/localFavorite'
import { addDislikeInfo } from '@renderer/core/dislikeList'
import { removeMusicUrl as removeStoreMusicUrl } from '@renderer/utils/ipc'
// import { checkMusicFileAvailable } from '@renderer/utils/music'

let gettingUrlId = ''
let refreshOnResumeId = ''
let reloadPosition = 0
let unidentifiedMediaFailures = 0
let musicUrlRequestId = 0
let musicUrlAbortController: AbortController | null = null
const createGettingUrlId = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem) => {
  const originalMusicInfo = 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
  const tInfo = originalMusicInfo.meta.toggleMusicInfo
  return `${originalMusicInfo.source}:${originalMusicInfo.id}:${musicInfo.id}:${tInfo?.source ?? ''}:${tInfo?.id ?? ''}`
}

// 仅交接已通过 canplay 的下一首脚本地址。切歌会重置预听播放器，不能依赖它保存线路。
let preparedTrack: { key: string, url: string, info: MusicUrlResolvedInfo, readyAt: number } | undefined
const preloadKey = (track: LX.Music.MusicInfo | LX.Download.ListItem) => JSON.stringify([
  createGettingUrlId(track), appSetting['player.playQuality'], appSetting['player.preferLocal'],
  appSetting['player.autoSourceFallback'], appSetting['player.autoQualityFallback'],
  appSetting['player.fallbackOrder'], appSetting['player.fallbackPlatforms'],
  appSetting['common.apiSource'], appSetting['common.apiBackupSources'], appSetting['common.apiPreferQuality'],
])
export const preparePlaybackHandoff = (track: LX.Music.MusicInfo | LX.Download.ListItem) => {
  const key = preloadKey(track)
  return (url: string, info?: MusicUrlResolvedInfo) => {
    if ('progress' in track || track.source == 'local' || !info?.cacheProviderId || !['api', 'cache'].includes(info.mode)) return
    if (key == preloadKey(track)) preparedTrack = { key, url, info, readyAt: Date.now() }
  }
}

const applyLyricInfo = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, lyricInfo: LX.Player.LyricInfo) => {
  setMusicInfo({
    lrc: lyricInfo.lyric,
    tlrc: lyricInfo.tlyric,
    lxlrc: lyricInfo.lxlyric,
    rlrc: lyricInfo.rlyric,
    rawlrc: lyricInfo.rawlrcInfo.lyric,
  })
  window.app_event.lyricUpdated()
  if ('progress' in musicInfo || musicInfo.source == 'local') return
  void findMatchedTranslation(musicInfo, lyricInfo).then(translation => {
    if (!translation || musicInfo.id != playMusicInfo.musicInfo?.id || _musicInfo.lrc != lyricInfo.lyric || _musicInfo.tlrc === translation) return
    setMusicInfo({ tlrc: translation })
    window.app_event.lyricUpdated()
  })
}

interface PlaybackRouteState {
  musicId: string
  selectedVersion?: LX.Music.MusicInfoOnline | null
  failedUrls: Set<string>
  failedRouteKeys: Set<string>
  rateLimitedRouteKeys: Map<string, number>
  refreshRouteKeys: Set<string>
  currentUrl: string
  currentResolvedInfo: MusicUrlResolvedInfo | null
}

const createRouteState = (musicId = ''): PlaybackRouteState => ({
  musicId,
  failedUrls: new Set(),
  failedRouteKeys: new Set(),
  rateLimitedRouteKeys: new Map(),
  refreshRouteKeys: new Set(),
  currentUrl: '',
  currentResolvedInfo: null,
})

let playbackRouteState = createRouteState()
let replacementRoute: PlaybackRouteState | null = null

const resetPlaybackRouteState = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem) => {
  unidentifiedMediaFailures = 0
  playbackRouteState = createRouteState(createGettingUrlId(musicInfo))
}

const invalidateCurrentPlaybackRoute = () => {
  if (playbackRouteState.currentUrl) playbackRouteState.failedUrls.add(playbackRouteState.currentUrl)
  const resolvedInfo = playbackRouteState.currentResolvedInfo
  if (resolvedInfo?.routeKey) {
    if (
      playbackRouteState.refreshRouteKeys.has(resolvedInfo.routeKey) ||
      /^(cache|local|download):/.test(resolvedInfo.routeKey)
    ) {
      playbackRouteState.failedRouteKeys.add(resolvedInfo.routeKey)
      playbackRouteState.refreshRouteKeys.delete(resolvedInfo.routeKey)
    } else {
      playbackRouteState.refreshRouteKeys.add(resolvedInfo.routeKey)
    }
  }
  if (
    resolvedInfo?.resolvedMusicInfo &&
    resolvedInfo.quality &&
    resolvedInfo.cacheProviderId &&
    /^(cache|api):/.test(resolvedInfo.routeKey ?? '')
  ) {
    void removeStoreMusicUrl(resolvedInfo.resolvedMusicInfo, resolvedInfo.quality, resolvedInfo.cacheProviderId)
  }
  playbackRouteState.currentUrl = ''
  playbackRouteState.currentResolvedInfo = null
}

const createDelayNextTimeout = (delay: number) => {
  let timeout: NodeJS.Timeout | null
  const clearDelayNextTimeout = () => {
    // console.log(this.timeout)
    if (timeout) {
      clearTimeout(timeout)
      timeout = null
    }
  }

  const addDelayNextTimeout = () => {
    clearDelayNextTimeout()
    const token = playbackRecovery.token()
    timeout = setTimeout(() => {
      timeout = null
      if (window.lx.isPlayedStop || !playbackRecovery.isCurrent(token)) return
      console.warn('delay next timeout timeout', delay)
      void playNext(true)
    }, delay)
  }

  return {
    clearDelayNextTimeout,
    addDelayNextTimeout,
  }
}
const { addDelayNextTimeout, clearDelayNextTimeout } = createDelayNextTimeout(5000)

const cancelPendingPlayback = () => {
  playbackRecovery.cancel()
  ++musicUrlRequestId
  musicUrlAbortController?.abort()
  musicUrlAbortController = null
  replacementRoute = null
  cancelDelayRetry?.()
  clearDelayNextTimeout()
  gettingUrlId = ''
  isPlayPending.value = false
}

export const handlePlaybackFailure = (message = window.i18n.t('play_queue__play_error')) => {
  if (playbackRecovery.isCancelled() || window.lx.isPlayedStop) return
  window.app_event.playbackFailed()
  clearDelayNextTimeout()
  const music = playMusicInfo.musicInfo
  const canSkip = music && playbackRecovery.canSkip(createGettingUrlId(music))
  if (!appSetting['player.autoSkipOnError'] || !canSkip) {
    pause()
    if (canSkip) setAllStatus(message, window.i18n.t('play_queue__play_error'))
    else setAllStatus(window.i18n.t('player__errors_stopped'))
    return
  }
  isPlayPending.value = true
  setAllStatus(message, window.i18n.t('player__skipping_failed'))
  addDelayNextTimeout()
}

const RATE_LIMIT_COOLDOWN = 15_000
const releaseRateLimitedRoutes = () => {
  const now = Date.now()
  for (const [routeKey, expiresAt] of playbackRouteState.rateLimitedRouteKeys) {
    if (expiresAt > now) continue
    playbackRouteState.failedRouteKeys.delete(routeKey)
    playbackRouteState.rateLimitedRouteKeys.delete(routeKey)
  }
}

const getRateLimitRetryDelay = () => {
  const now = Date.now()
  let retryAt = now + 1_000
  for (const expiresAt of playbackRouteState.rateLimitedRouteKeys.values()) {
    retryAt = Math.max(retryAt, expiresAt)
  }
  return Math.max(1_000, retryAt - now)
}

/**
 * 检查音乐信息是否已更改
 */
const diffCurrentMusicInfo = (curMusicInfo: LX.Music.MusicInfo | LX.Download.ListItem): boolean => {
  return gettingUrlId != createGettingUrlId(curMusicInfo) || curMusicInfo.id != playMusicInfo.musicInfo?.id
}

// 手选的是歌曲版本，不是官方线路。预加载和正式播放共用相同的平台、回退和音源策略。
export const getPlaybackTarget = (track: LX.Music.MusicInfo | LX.Download.ListItem, preferred?: LX.Music.MusicInfoOnline) => {
  const online = 'progress' in track || track.source == 'local' ? undefined : track
  const allowToggleSource = appSetting['player.autoSourceFallback'] !== false
  const toggle = online?.meta.toggleMusicInfo ?? (allowToggleSource ? preferred : undefined)
  const selected = online && toggle && (toggle.id != online.id || toggle.source != online.source) ? toggle : undefined
  return {
    musicInfo: selected ?? track,
    allowToggleSource,
    requestOptions: {
      routeStrategy: 'all' as const,
      originalMusicInfo: selected && allowToggleSource ? online : undefined,
    },
  }
}

let cancelDelayRetry: (() => void) | null = null
const delayRetry = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, requestId: number, signal: AbortSignal, isRefresh = false, quality?: LX.Quality): Promise<string | null> => {
  // if (cancelDelayRetry) cancelDelayRetry()
  return new Promise<string | null>((resolve, reject) => {
    const delay = getRateLimitRetryDelay()
    const time = Math.ceil(delay / 1_000)
    setAllStatus(window.i18n.t('player__getting_url_delay_retry', { time }))
    const tiemout = setTimeout(() => {
      releaseRateLimitedRoutes()
      getMusicPlayUrl(musicInfo, requestId, signal, isRefresh, true, quality).then((result) => {
        cancelDelayRetry = null
        resolve(result)
      }).catch(async(err: any) => {
        cancelDelayRetry = null
        reject(err)
      })
    }, delay)
    cancelDelayRetry = () => {
      clearTimeout(tiemout)
      cancelDelayRetry = null
      resolve(null)
    }
  })
}
const getMusicPlayUrl = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, requestId: number, signal: AbortSignal, isRefresh = false, isRateLimitRetry = false, quality?: LX.Quality, route = playbackRouteState, preferred?: LX.Music.MusicInfoOnline): Promise<string | null> => {
  // this.musicInfo.url = await getMusicPlayUrl(targetSong, type)
  setAllStatus(window.i18n.t('player__getting_url'))
  releaseRateLimitedRoutes()

  const originalMusicInfo = 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
  const target = getPlaybackTarget(originalMusicInfo, preferred)
  const requestedSource = originalMusicInfo.meta.toggleMusicInfo?.source ?? originalMusicInfo.source
  const blockedApiProviders = new Map<string, Error>()
  for (const routeKey of route.rateLimitedRouteKeys.keys()) {
    if (routeKey.startsWith('api-provider:')) {
      blockedApiProviders.set(routeKey.slice('api-provider:'.length), new Error(requestMsg.tooManyRequests))
    }
  }
  const requestOptions: MusicUrlRequestOptions = {
    excludedUrls: route.failedUrls,
    excludedRouteKeys: route.failedRouteKeys,
    refreshRouteKeys: route.refreshRouteKeys,
    blockedApiProviders,
    signal,
    onRouteFailed(routeKey, url) {
      if (requestId != musicUrlRequestId) return
      route.failedRouteKeys.add(routeKey)
      route.refreshRouteKeys.delete(routeKey)
      if (url) route.failedUrls.add(url)
    },
    onRouteRateLimited(routeKey) {
      if (requestId != musicUrlRequestId) return
      route.failedRouteKeys.add(routeKey)
      route.rateLimitedRouteKeys.set(routeKey, Date.now() + RATE_LIMIT_COOLDOWN)
    },
    onSwitchBackup() {
      if (requestId != musicUrlRequestId || diffCurrentMusicInfo(musicInfo)) return
      setAllStatus(window.i18n.t('player__trying_backup_source'))
    },
  }
  const handleResolved = (info: MusicUrlResolvedInfo) => {
    if (requestId != musicUrlRequestId) return
    // requestedSource 是用户本次播放真正选择的平台。解析器内部可能会
    // 尝试多个候选平台，不能用 info.requestedSource 覆盖用户的选择，
    // 否则切换平台失败后回到原平台时会被误报为“未回退”。
    const isFallback = !!info.isFallback || info.resolvedSource != requestedSource
    route.currentResolvedInfo = { ...info, requestedSource, isFallback }
    const resolvedMusicInfo = info.resolvedMusicInfo
    playbackSourceInfo.value = {
      musicKey: `${originalMusicInfo.source}:${originalMusicInfo.id}`,
      requestedSource,
      resolvedSource: info.resolvedSource,
      quality: info.quality,
      initialRequestedQuality: quality ?? appSetting['player.playQuality'],
      mode: info.mode,
      isFallback,
      resolvedSongId: info.officialReportSongId ?? (resolvedMusicInfo?.source == 'tx'
        ? String(resolvedMusicInfo.meta.id ?? '')
        : (resolvedMusicInfo ? String(resolvedMusicInfo.meta.songId ?? '') : '')),
      resolvedMediaId: resolvedMusicInfo?.source == 'tx' ? (resolvedMusicInfo.meta.strMediaMid ?? '') : '',
      resolvedSongName: resolvedMusicInfo?.name ?? '',
      resolvedSinger: resolvedMusicInfo?.singer ?? '',
      officialSourceId: resolvedMusicInfo?.source == 'wy' ? String(resolvedMusicInfo.meta.albumId ?? '') : '',
      reportIdentity: originalReportIdentity(originalMusicInfo),
      cacheProviderId: info.cacheProviderId,
    }
  }

  if (preparedTrack && !isRefresh && !quality && !isRateLimitRetry && !route.failedUrls.size) {
    const ready = preparedTrack
    preparedTrack = undefined
    const age = Date.now() - ready.readyAt
    if (age >= 0 && age < 20_000 && ready.key == preloadKey(musicInfo) && !isMusicUrlExpired(ready.url) &&
      !signal.aborted && !diffCurrentMusicInfo(musicInfo) && !window.lx.isPlayedStop) {
      handleResolved(ready.info)
      return ready.url
    }
  }
  const attempts = 'progress' in musicInfo
    ? [{ musicInfo, allowToggleSource: false, requestOptions: { directOnly: true } }, target]
    : [target]

  let lastError: unknown = new Error('music URL unavailable')
  let rateLimitError: Error | null = null
  for (const attempt of attempts) {
    if (signal.aborted || requestId != musicUrlRequestId) return null
    try {
      let resolved: MusicUrlResolvedInfo | undefined
      const url = await getMusicUrl({
        musicInfo: attempt.musicInfo,
        quality,
        isRefresh,
        allowToggleSource: attempt.allowToggleSource,
        requestOptions: { ...requestOptions, ...attempt.requestOptions },
        onResolved(info) { resolved = info },
        onToggleSource() {
          if (requestId != musicUrlRequestId || diffCurrentMusicInfo(musicInfo)) return
          setAllStatus(window.i18n.t('toggle_source_try'))
        },
      })
      if (requestId != musicUrlRequestId) return null
      if (window.lx.isPlayedStop || diffCurrentMusicInfo(musicInfo)) return null
      if (!url || route.failedUrls.has(url)) throw new Error(window.i18n.t('play_queue__play_error'))
      if (resolved) handleResolved(resolved)
      return url
    } catch (err: any) {
      if (err.message == requestMsg.cancelRequest) throw err
      lastError = err
      if (err.message == requestMsg.tooManyRequests) rateLimitError = err
    }
  }

  const error = rateLimitError ?? (lastError instanceof Error ? lastError : new Error('music URL unavailable'))
  if (requestId != musicUrlRequestId) return null
  if (window.lx.isPlayedStop || diffCurrentMusicInfo(musicInfo)) return null
  if (error.message == requestMsg.tooManyRequests && !isRateLimitRetry && route === playbackRouteState) return delayRetry(musicInfo, requestId, signal, isRefresh, quality)
  throw error
}

const setMusicUrlInternal = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, isRefresh?: boolean, quality?: LX.Quality, preserveFailedRoutes = false, replacement?: { preferred?: LX.Music.MusicInfoOnline }) => {
  if (playbackRecovery.isCancelled()) return
  if (!preserveFailedRoutes && !isRefresh && quality == null && !diffCurrentMusicInfo(musicInfo)) return
  if (preserveFailedRoutes && musicInfo.id != playMusicInfo.musicInfo?.id) return
  if (cancelDelayRetry) cancelDelayRetry()
  musicUrlAbortController?.abort()
  const abortController = new AbortController()
  musicUrlAbortController = abortController
  // 热切期间旧音频仍在播放，先隔离新线路的失败记录，成功时才接管。
  if (!replacement && (!preserveFailedRoutes || playbackRouteState.musicId != createGettingUrlId(musicInfo))) resetPlaybackRouteState(musicInfo)
  clearDelayNextTimeout()
  if (!replacement) playbackSourceInfo.value = null
  gettingUrlId = createGettingUrlId(musicInfo)
  replacementRoute = replacement ? createRouteState(gettingUrlId) : null
  const route = replacementRoute ?? playbackRouteState
  refreshOnResumeId = isRefresh ? gettingUrlId : ''
  const requestId = ++musicUrlRequestId
  const requestedAt = Date.now()
  isPlayPending.value = true
  const resolveUrl = async() => getMusicPlayUrl(musicInfo, requestId, abortController.signal, isRefresh, false, quality, route, replacement?.preferred)
  void resolveUrl().catch(async(err: Error) => {
    // 更换主音源或备用源会取消解析器内部的请求，此时用户仍在等待这首歌。
    if (err.message != requestMsg.cancelRequest || abortController.signal.aborted || requestId != musicUrlRequestId) throw err
    return resolveUrl()
  }).then((url) => {
    if (requestId != musicUrlRequestId) return
    if (!url) return
    // 解析完成到接管之间，旧流仍可能触发断流回调。
    if (route.failedUrls.has(url)) throw new Error(window.i18n.t('play_queue__play_error'))
    const unchanged = replacement && playbackRouteState.currentUrl == url && !isEmpty()
    if (replacement) {
      if (!isEmpty()) reloadPosition = getCurrentTime()
      unidentifiedMediaFailures = 0
      playbackRouteState = route
      replacementRoute = null
    }
    refreshOnResumeId = ''
    if (!('progress' in musicInfo)) playbackRouteState.selectedVersion = musicInfo.meta.toggleMusicInfo
    playbackRouteState.currentUrl = url
    if (playbackSourceInfo.value) {
      const resolvedAt = Date.now()
      const online = !('progress' in musicInfo) && musicInfo.source != 'local' && /^https?:\/\//i.test(url)
      playbackSourceInfo.value = {
        ...playbackSourceInfo.value,
        streamUrl: url,
        streamSpec: '',
        startupTiming: online ? {
          token: playbackRecovery.token(),
          resolveMs: Math.max(0, resolvedAt - requestedAt),
          resolvedAt,
          // 地址未变时不会重新加载媒体，也就没有新的 playing 事件。
          bufferMs: unchanged ? 0 : undefined,
        } : undefined,
      }
    }
    gettingUrlId = ''
    if (unchanged) {
      isPlayPending.value = !isPlay.value
      setAllStatus(isPlay.value ? '' : window.i18n.t('player__buffering'))
      return
    }
    setResource(url, reloadPosition)
    window.app_event.playerLoadstart()
  }).catch((err: any) => {
    if (requestId != musicUrlRequestId) return
    // waiting 也会将 isPlay 置为 false；保留原流和它的缓冲期限，不能提前跳歌。
    if (replacementRoute && playbackRouteState.currentUrl && !isEmpty()) {
      // 换平台未成功时，后续切音质、断流恢复应仍以当前可播版本为准。
      if (!('progress' in musicInfo) && replacementRoute.musicId == createGettingUrlId(musicInfo) &&
        playbackRouteState.musicId != replacementRoute.musicId) {
        musicInfo.meta.toggleMusicInfo = playbackRouteState.selectedVersion
      }
      refreshOnResumeId = ''
      isPlayPending.value = !isPlay.value
      setAllStatus(window.i18n.t(isPlay.value ? 'player__keeping_source' : 'player__buffering'))
      return
    }
    console.log(err)
    playbackSourceInfo.value = null
    window.app_event.error()
    handlePlaybackFailure(err.message == requestMsg.cancelRequest ? undefined : err.message)
  }).finally(() => {
    if (musicUrlAbortController == abortController) musicUrlAbortController = null
    if (requestId == musicUrlRequestId) {
      gettingUrlId = ''
      replacementRoute = null
    }
  })
}

export const setMusicUrl = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, isRefresh?: boolean, quality?: LX.Quality) => {
  setMusicUrlInternal(musicInfo, isRefresh, quality)
}

export const retryMusicUrl = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem) => {
  const musicId = createGettingUrlId(musicInfo)
  if (gettingUrlId == musicId && replacementRoute) {
    // 正在准备替换地址时旧音频断流，不抢占新请求，也不能再回退到这个地址。
    reloadPosition = getCurrentTime() || reloadPosition
    if (playbackRouteState.currentUrl) replacementRoute.failedUrls.add(playbackRouteState.currentUrl)
    invalidateCurrentPlaybackRoute()
    setStop()
    return
  }
  if (gettingUrlId == musicId || !playbackRouteState.currentUrl) return
  const position = getCurrentTime()
  if (position > 0 && Number.isFinite(position)) reloadPosition = position
  setStop()
  const routeKey = playbackRouteState.currentResolvedInfo?.routeKey
  if (routeKey ? playbackRouteState.failedRouteKeys.has(routeKey) : unidentifiedMediaFailures++ >= 2) {
    handlePlaybackFailure()
    return
  }
  if (playbackRouteState.musicId != musicId) resetPlaybackRouteState(musicInfo)
  invalidateCurrentPlaybackRoute()
  setMusicUrlInternal(musicInfo, false, undefined, true)
}

// 恢复上次播放的状态
const handleRestorePlay = async(restorePlayInfo: LX.Player.SavedPlayInfo) => {
  const musicInfo = playMusicInfo.musicInfo
  if (!musicInfo) return

  setImmediate(() => {
    if (musicInfo.id != playMusicInfo.musicInfo?.id) return
    window.app_event.setProgress(appSetting['player.isSavePlayTime'] ? restorePlayInfo.time : 0, restorePlayInfo.maxTime)
    window.app_event.pause()
  })


  void getPicPath({ musicInfo, listId: playMusicInfo.listId }).then((url: string) => {
    if (musicInfo.id != playMusicInfo.musicInfo?.id || url == _musicInfo.pic) return
    setMusicInfo({ pic: url })
    window.app_event.picUpdated()
  }).catch(_ => _)

  void getLyricInfo({ musicInfo }).then((lyricInfo) => {
    if (musicInfo.id != playMusicInfo.musicInfo?.id) return
    applyLyricInfo(musicInfo, lyricInfo)
  }).catch((err) => {
    console.log(err)
    if (musicInfo.id != playMusicInfo.musicInfo?.id) return
    setStatusText(window.i18n.t('lyric__load_error'))
  })

  if (appSetting['player.togglePlayMethod'] == 'random' && !playMusicInfo.isTempPlay) addPlayedList({ ...playMusicInfo as LX.Player.PlayMusicInfo })
}


// 处理音乐播放
const handlePlay = (overlapping = false) => {
  cancelPendingPlayback()
  playbackRecovery.begin()
  window.lx.isPlayedStop &&= false

  resetRandomNextMusicInfo()
  reloadPosition = 0
  if (window.lx.restorePlayInfo) {
    void handleRestorePlay(window.lx.restorePlayInfo)
    window.lx.restorePlayInfo = null
    return
  }
  const musicInfo = playMusicInfo.musicInfo

  if (!musicInfo) return

  if (!overlapping) setStop()
  window.app_event.pause()

  clearDelayNextTimeout()


  if (appSetting['player.togglePlayMethod'] == 'random' && !playMusicInfo.isTempPlay) addPlayedList({ ...(playMusicInfo as LX.Player.PlayMusicInfo) })

  setMusicUrl(musicInfo)

  void getPicPath({ musicInfo, listId: playMusicInfo.listId }).then((url: string) => {
    if (musicInfo.id != playMusicInfo.musicInfo?.id || url == _musicInfo.pic) return
    setMusicInfo({ pic: url })
    window.app_event.picUpdated()
  }).catch(_ => _)

  void getLyricInfo({ musicInfo }).then((lyricInfo) => {
    if (musicInfo.id != playMusicInfo.musicInfo?.id) return
    applyLyricInfo(musicInfo, lyricInfo)
  }).catch((err) => {
    console.log(err)
    if (musicInfo.id != playMusicInfo.musicInfo?.id) return
    setStatusText(window.i18n.t('lyric__load_error'))
  })
}

/**
 * 播放列表内歌曲
 * @param listId 列表id
 * @param id 歌曲id
 */
export const playListById = (listId: string, id: string) => {
  const musicInfo = getSourceList(listId).find(m => m.id == id)
  if (!musicInfo) return
  playbackRecovery.resetFailures()
  playbackSession.reset()
  const prevListId = playInfo.playerListId
  setPlayListId(listId)
  // pause()
  setPlayMusicInfo(listId, musicInfo)
  playbackSession.record({ listId, musicInfo, isTempPlay: false })
  if (appSetting['player.isAutoCleanPlayedList'] || prevListId != listId) clearPlayedList()
  clearTempPlayeList()
  handlePlay()
}

/**
 * 播放列表内歌曲
 * @param listId 列表id
 * @param index 播放的歌曲位置
 */
export const playList = (listId: string, index: number, continuous = false) => {
  const selected = getSourceList(listId)[index]
  if (!selected) return
  playbackRecovery.resetFailures()
  playbackSession.reset()
  playbackSession.continuous = continuous
  resetRandomNextMusicInfo()
  const prevListId = playInfo.playerListId
  setPlayListId(listId)
  // pause()
  setPlayMusicInfo(listId, selected)
  playbackSession.record({ listId, musicInfo: selected, isTempPlay: false })
  if (continuous || appSetting['player.isAutoCleanPlayedList'] || prevListId != listId) clearPlayedList()
  clearTempPlayeList()
  handlePlay()
}

const handleToggleStop = () => {
  stop()
  const token = playbackRecovery.token()
  setTimeout(() => {
    if (token != playbackRecovery.token()) return
    setPlayMusicInfo(null, null)
  })
}

const randomNextMusicInfo = {
  info: null as LX.Player.PlayMusicInfo | null,
  // index: -1,
}
export const resetRandomNextMusicInfo = () => {
  if (randomNextMusicInfo.info) {
    randomNextMusicInfo.info = null
    // randomNextMusicInfo.index = -1
  }
}

const getForwardBeforeQueue = () => tempPlayList[0]?.isTop ? null : playbackSession.history[playbackSession.cursor + 1]

const filterQueue = async(listId: string, list: ReturnType<typeof getList>, isNext: boolean, token?: number) => {
  try {
    return await withMusicRequestTimeout(filterList({
      listId,
      list,
      playedList: playbackSession.continuous ? [] : playedList,
      playerMusicInfo: list[playInfo.playerPlayIndex],
      isNext,
    }), 5_000, 'queue filter timeout')
  } catch (error) {
    console.warn('[player] queue filter failed', error)
    // 队列不可用时继续自动跳歌会反复查询同一队列。预加载失败和过期请求不影响播放。
    if (token != null && playbackRecovery.isCurrent(token)) {
      pause()
      setAllStatus(window.i18n.t('play_queue__play_error'))
    }
    return null
  }
}

export const getNextPlayMusicInfo = async(): Promise<LX.Player.PlayMusicInfo | null> => {
  const forward = getForwardBeforeQueue()
  if (forward) return forward

  if (tempPlayList.length) { // 如果稍后播放列表存在歌曲则直接播放改列表的歌曲
    const playMusicInfo = tempPlayList[0]
    return playMusicInfo
  }

  if (playMusicInfo.musicInfo == null) return null

  if (randomNextMusicInfo.info) return randomNextMusicInfo.info

  // console.log(playInfo.playerListId)
  const currentListId = playInfo.playerListId
  if (!currentListId) return null
  const currentList = getList(currentListId)

  if (!playbackSession.continuous && playedList.length) { // 移除已播放列表内不存在原列表的歌曲
    let currentId: string
    if (playMusicInfo.isTempPlay) {
      const musicInfo = currentList[playInfo.playerPlayIndex]
      if (musicInfo) currentId = musicInfo.id
    } else {
      currentId = playMusicInfo.musicInfo.id
    }
    // 从已播放列表移除播放列表已删除的歌曲
    let index
    for (index = playedList.findIndex(m => m.musicInfo.id === currentId) + 1; index < playedList.length; index++) {
      const playMusicInfo = playedList[index]
      const currentId = playMusicInfo.musicInfo.id
      if (playMusicInfo.listId == currentListId && !currentList.some(m => m.id === currentId)) {
        removePlayedList(index)
        continue
      }
      break
    }

    if (index < playedList.length) return playedList[index]
  }
  const result = await filterQueue(currentListId, currentList, true)
  if (!result) return null
  let { filteredList, playerIndex } = result
  if (!filteredList.length) return null
  // 插播位于队首时，前驱是 -1，顺序播放加一后才是第一首。
  if (playerIndex == -1 && !(playMusicInfo.isTempPlay && playInfo.playerPlayIndex < 0)) playerIndex = 0
  let nextIndex = Math.max(0, playerIndex)

  let togglePlayMethod = playbackSession.continuous ? 'listLoop' : appSetting['player.togglePlayMethod']
  switch (togglePlayMethod) {
    case 'listLoop':
      nextIndex = playerIndex === filteredList.length - 1 ? 0 : playerIndex + 1
      break
    case 'random':
      nextIndex = getRandom(0, filteredList.length)
      break
    case 'list':
      nextIndex = playerIndex === filteredList.length - 1 ? -1 : playerIndex + 1
      break
    case 'singleLoop':
      break
    default:
      return null
  }
  if (nextIndex < 0) return null

  const nextPlayMusicInfo = {
    musicInfo: filteredList[nextIndex],
    listId: currentListId,
    isTempPlay: false,
  }

  if (togglePlayMethod == 'random') {
    randomNextMusicInfo.info = nextPlayMusicInfo
    // randomNextMusicInfo.index = nextIndex
  }
  return nextPlayMusicInfo
}

const getCurrentPlayMusicInfo = () => playMusicInfo

const handlePlayNext = (playMusicInfo: LX.Player.PlayMusicInfo, replay = false, crossfade = false) => {
  if (!replay) {
    const current = getCurrentPlayMusicInfo()
    if (!playbackSession.history.length && current.musicInfo) {
      const initial: LX.Player.PlayMusicInfo = { listId: current.listId, musicInfo: current.musicInfo, isTempPlay: current.isTempPlay }
      playbackSession.record(initial)
    }
    playbackSession.record(playMusicInfo, playMusicInfo.isTop)
  }
  const overlapping = crossfade && beginCrossfade()
  setPlayMusicInfo(playMusicInfo.listId, playMusicInfo.musicInfo, playMusicInfo.isTempPlay)
  handlePlay(overlapping)
}

/**
 * 播放“稍后播放”列表内的指定歌曲
 * @param index 歌曲位置
 */
export const playTempListByIndex = (index: number, isAutoToggle = false, crossfade = false) => {
  if (!isAutoToggle) playbackRecovery.resetFailures()
  const targetMusicInfo = tempPlayList[index]
  if (!targetMusicInfo) return
  removeTempPlayList(index)
  handlePlayNext(targetMusicInfo, false, crossfade)
}

/**
 * 下一曲
 * @param isAutoToggle 是否自动切换
 * @returns
 */
export const playNext = async(isAutoToggle = false, crossfade = false): Promise<void> => {
  if (isAutoToggle && (playbackRecovery.isCancelled() || window.lx.isPlayedStop)) return
  if (!isAutoToggle) playbackRecovery.resetFailures()
  cancelPendingPlayback()
  const token = playbackRecovery.begin()
  isPlayPending.value = true
  console.log('skip next', isAutoToggle)
  const forward = getForwardBeforeQueue()
  if (forward) {
    playbackSession.forward()
    handlePlayNext(forward, true, crossfade)
    return
  }
  if (tempPlayList.length) { // 如果稍后播放列表存在歌曲则直接播放改列表的歌曲
    playTempListByIndex(0, isAutoToggle, crossfade)
    console.log('play temp list')
    return
  }

  if (playMusicInfo.musicInfo == null) {
    handleToggleStop()
    console.log('musicInfo empty')
    return
  }

  // console.log(playInfo.playerListId)
  const currentListId = playInfo.playerListId
  if (!currentListId) {
    handleToggleStop()
    console.log('currentListId empty')
    return
  }
  const currentList = getList(currentListId)

  if (!playbackSession.continuous && playedList.length) { // 移除已播放列表内不存在原列表的歌曲
    let currentId: string
    if (playMusicInfo.isTempPlay) {
      const musicInfo = currentList[playInfo.playerPlayIndex]
      if (musicInfo) currentId = musicInfo.id
    } else {
      currentId = playMusicInfo.musicInfo.id
    }
    // 从已播放列表移除播放列表已删除的歌曲
    let index
    for (index = playedList.findIndex(m => m.musicInfo.id === currentId) + 1; index < playedList.length; index++) {
      const playMusicInfo = playedList[index]
      const currentId = playMusicInfo.musicInfo.id
      if (playMusicInfo.listId == currentListId && !currentList.some(m => m.id === currentId)) {
        removePlayedList(index)
        continue
      }
      break
    }

    if (index < playedList.length) {
      handlePlayNext(playedList[index], false, crossfade)
      console.log('play played list')
      return
    }
  }
  if (randomNextMusicInfo.info) {
    handlePlayNext(randomNextMusicInfo.info, false, crossfade)
    return
  }
  const result = await filterQueue(currentListId, currentList, true, token)
  if (!result || !playbackRecovery.isCurrent(token)) return
  let { filteredList, playerIndex } = result

  if (!filteredList.length) {
    handleToggleStop()
    console.log('filtered list empty')
    return
  }
  // 插播位于队首时，前驱是 -1，顺序播放加一后才是第一首。
  if (playerIndex == -1 && !(playMusicInfo.isTempPlay && playInfo.playerPlayIndex < 0)) playerIndex = 0
  let nextIndex = Math.max(0, playerIndex)

  let togglePlayMethod = playbackSession.continuous ? 'listLoop' : appSetting['player.togglePlayMethod']
  if (!isAutoToggle) {
    switch (togglePlayMethod) {
      case 'list':
      case 'singleLoop':
      case 'none':
        togglePlayMethod = 'listLoop'
    }
  }
  switch (togglePlayMethod) {
    case 'listLoop':
      nextIndex = playerIndex === filteredList.length - 1 ? 0 : playerIndex + 1
      break
    case 'random':
      nextIndex = getRandom(0, filteredList.length)
      break
    case 'list':
      nextIndex = playerIndex === filteredList.length - 1 ? -1 : playerIndex + 1
      break
    case 'singleLoop':
      break
    default:
      nextIndex = -1
      console.log('stop toggle play', togglePlayMethod, isAutoToggle)
      cancelPendingPlayback()
      return
  }
  if (nextIndex < 0) {
    cancelPendingPlayback()
    console.log('next index empty')
    return
  }

  handlePlayNext({
    musicInfo: filteredList[nextIndex],
    listId: currentListId,
    isTempPlay: false,
  }, false, crossfade)
}

/**
 * 上一曲
 */
export const playPrev = async(isAutoToggle = false): Promise<void> => {
  if (isAutoToggle && (playbackRecovery.isCancelled() || window.lx.isPlayedStop)) return
  if (!isAutoToggle) playbackRecovery.resetFailures()
  cancelPendingPlayback()
  const token = playbackRecovery.begin()
  isPlayPending.value = true
  const previous = playbackSession.back()
  if (previous) { handlePlayNext(previous, true); return }
  if (playMusicInfo.musicInfo == null) {
    handleToggleStop()
    return
  }

  const currentListId = playInfo.playerListId
  if (!currentListId) {
    handleToggleStop()
    return
  }
  const currentList = getList(currentListId)

  if (!playbackSession.continuous && playedList.length) {
    let currentId: string
    if (playMusicInfo.isTempPlay) {
      const musicInfo = currentList[playInfo.playerPlayIndex]
      if (musicInfo) currentId = musicInfo.id
    } else {
      currentId = playMusicInfo.musicInfo.id
    }
    // 从已播放列表移除播放列表已删除的歌曲
    let index
    for (index = playedList.findIndex(m => m.musicInfo.id === currentId) - 1; index > -1; index--) {
      const playMusicInfo = playedList[index]
      const currentId = playMusicInfo.musicInfo.id
      if (playMusicInfo.listId == currentListId && !currentList.some(m => m.id === currentId)) {
        removePlayedList(index)
        continue
      }
      break
    }

    if (index > -1) {
      handlePlayNext(playedList[index])
      return
    }
  }

  const result = await filterQueue(currentListId, currentList, false, token)
  if (!result || !playbackRecovery.isCurrent(token)) return
  let { filteredList, playerIndex } = result
  if (!filteredList.length) {
    handleToggleStop()
    return
  }

  // let currentIndex = filteredList.indexOf(currentList[playInfo.playerPlayIndex])
  if (playerIndex == -1 && filteredList.length) playerIndex = 0
  let nextIndex = playerIndex
  if (!playMusicInfo.isTempPlay) {
    let togglePlayMethod = playbackSession.continuous ? 'listLoop' : appSetting['player.togglePlayMethod']
    if (!isAutoToggle) {
      switch (togglePlayMethod) {
        case 'list':
        case 'singleLoop':
        case 'none':
          togglePlayMethod = 'listLoop'
      }
    }
    switch (togglePlayMethod) {
      case 'random':
        nextIndex = getRandom(0, filteredList.length)
        break
      case 'listLoop':
      case 'list':
        nextIndex = playerIndex === 0 ? filteredList.length - 1 : playerIndex - 1
        break
      case 'singleLoop':
        break
      default:
        nextIndex = -1
        return
    }
    if (nextIndex < 0) return
  }

  handlePlayNext({
    musicInfo: filteredList[nextIndex],
    listId: currentListId,
    isTempPlay: false,
  })
}

/**
 * 恢复播放
 */
export const play = () => {
  if (isPlay.value || isPlayPending.value) return
  playbackRecovery.begin()
  playbackRecovery.resetFailures()
  window.lx.isPlayedStop &&= false
  if (playMusicInfo.musicInfo == null) return
  const id = createGettingUrlId(playMusicInfo.musicInfo)
  if (isEmpty() || id == refreshOnResumeId) {
    if (id != gettingUrlId) {
      // 暂停时已记下进度；再次暂停、恢复也不能直接播放已放弃的旧地址。
      if (!isEmpty()) setStop()
      setMusicUrl(playMusicInfo.musicInfo, id == refreshOnResumeId)
    }
    return
  }
  setPlay()
  window.app_event.playerLoadstart()
}

export const reloadCurrentMusic = (quality: LX.Quality, reason: 'quality' | 'source' = 'quality') => {
  const track = playMusicInfo.musicInfo
  if (!track || 'progress' in track || track.source == 'local') return
  const shouldResume = !playbackRecovery.isCancelled() && (isPlay.value || isPlayPending.value)
  if (shouldResume && isPlay.value && !isEmpty() && (!isPlayPending.value || refreshOnResumeId)) {
    const resolved = playbackRouteState.currentResolvedInfo?.resolvedMusicInfo
    const preferred = reason == 'quality' && resolved?.source != 'local' ? resolved : undefined
    setMusicUrlInternal(track, true, quality, false, { preferred })
    return
  }
  if (!isEmpty()) reloadPosition = getCurrentTime()
  cancelPendingPlayback()
  setStop()
  window.app_event.pause()
  playbackSourceInfo.value = null
  if (!shouldResume) {
    // 暂停时只记录这次强制换源；恢复播放时不能命中过去的地址。
    refreshOnResumeId = createGettingUrlId(track)
    return
  }
  playbackRecovery.begin()
  setMusicUrl(track, true, quality)
}

export const reloadForApiChange = (primaryChanged: boolean) => {
  const track = playMusicInfo.musicInfo
  if (!track || 'progress' in track || track.source == 'local' || track.source == 'bi') return
  if (window.lx.isPlayedStop || (!isPlayPending.value && isEmpty())) return
  const active = playbackRouteState.currentResolvedInfo
  if (active?.mode == 'local' || active?.mode == 'download' || active?.resolvedSource == 'bi') return
  // 当前主源播放稳定时，调整备用列表不打断音乐。官方兜底与备用流则按新配置重新取址。
  if (!primaryChanged && !isPlayPending.value && (active?.mode == 'api' || active?.mode == 'cache') &&
      active.cacheProviderId == appSetting['common.apiSource']) return
  reloadCurrentMusic(appSetting['player.playQuality'], 'source')
}

/**
 * 暂停播放
 */
export const pause = () => {
  if (refreshOnResumeId && !isEmpty()) reloadPosition = getCurrentTime()
  cancelPendingPlayback()
  setPause()
  setAllStatus('')
}

/**
 * 停止播放
 */
export const stop = () => {
  cancelPendingPlayback()
  const token = playbackRecovery.token()
  setStop()
  setTimeout(() => {
    if (token != playbackRecovery.token()) return
    window.app_event.stop()
  })
}

/**
 * 播放、暂停播放切换
 */
export const togglePlay = () => {
  if (isPlay.value || isPlayPending.value) {
    pause()
  } else {
    play()
  }
}

/**
 * 收藏当前播放的歌曲
 */
export const collectMusic = () => {
  if (!playMusicInfo.musicInfo) return
  void addListMusics(getFavoriteListId(), ['progress' in playMusicInfo.musicInfo ? playMusicInfo.musicInfo.metadata.musicInfo : playMusicInfo.musicInfo])
}

/**
 * 取消收藏当前播放的歌曲
 */
export const uncollectMusic = () => {
  if (!playMusicInfo.musicInfo) return
  void removeListMusics({ listId: getFavoriteListId(), ids: ['progress' in playMusicInfo.musicInfo ? playMusicInfo.musicInfo.metadata.musicInfo.id : playMusicInfo.musicInfo.id] })
}

/**
 * 不喜欢当前播放的歌曲
 */
export const dislikeMusic = async() => {
  if (!playMusicInfo.musicInfo) return
  const minfo = 'progress' in playMusicInfo.musicInfo ? playMusicInfo.musicInfo.metadata.musicInfo : playMusicInfo.musicInfo
  await addDislikeInfo([{ name: minfo.name, singer: minfo.singer }])
  await playNext(true)
}

// 只清理本次播放会话，不删除任何歌单或下载文件。
export const appendQueueItems = (tracks: Array<NonNullable<LX.Player.PlayMusicInfo['musicInfo']>>) => {
  if (!playMusicInfo.musicInfo || !tracks.length) return false
  const id = playInfo.playerListId || '__session_queue__'
  playbackSession.replace(id, [...getList(id), ...tracks])
  setPlayListId(id)
  clearPlayedList()
  resetRandomNextMusicInfo()
  updatePlayIndex()
  return true
}

export const clearPlayQueue = () => {
  stop()
  playbackSession.reset()
  clearPlayedList()
  clearTempPlayeList()
  resetRandomNextMusicInfo()
  setPlayMusicInfo(null, null)
}

export const removeQueueIndex = (index: number) => {
  const id = playInfo.playerListId
  if (!id) return
  const list = getList(id) as Array<LX.Player.PlayMusicInfo['musicInfo']>
  const removed = list[index]
  if (!removed || !Number.isInteger(index)) return
  const current = playMusicInfo
  const anchorIndex = playInfo.playerPlayIndex
  const removingCurrent = !current.isTempPlay && index == playInfo.playerPlayIndex
  const shouldResume = isPlay.value || isPlayPending.value
  if (list.length == 1 && !tempPlayList.length && removingCurrent) {
    clearPlayQueue()
    return
  }
  if (removingCurrent) stop()
  const token = playbackRecovery.token()
  playbackSession.remove(id, list, index)
  const remaining = getList(id) as Array<LX.Player.PlayMusicInfo['musicInfo']>
  if (!remaining.some(item => item.id == removed.id)) playbackSession.forget(item => item.listId == id && item.musicInfo.id == removed.id)
  clearPlayedList()
  resetRandomNextMusicInfo()
  if (!removingCurrent) {
    if (current.isTempPlay && index <= anchorIndex) playInfo.playerPlayIndex = anchorIndex - 1
    updatePlayIndex()
    return
  }
  if (token != playbackRecovery.token()) return
  if (tempPlayList.length) {
    const next = tempPlayList[0]
    removeTempPlayList(0)
    playInfo.playerPlayIndex = Math.min(index - 1, remaining.length - 1)
    setPlayMusicInfo(next.listId, next.musicInfo, true)
    playbackSession.record(next, next.isTop)
    if (shouldResume) handlePlay()
    return
  }
  const next = remaining[Math.min(index, remaining.length - 1)]
  if (!next) return
  const selection = { listId: id, musicInfo: next, isTempPlay: false }
  setPlayMusicInfo(id, next)
  playbackSession.record(selection)
  if (shouldResume) handlePlay()
}

export const playQueueIndex = (index: number) => {
  const id = playInfo.playerListId
  if (!id) return
  const musicInfo = getList(id)[index]
  if (!musicInfo) return
  playbackRecovery.resetFailures()
  handlePlayNext({ listId: id, musicInfo, isTempPlay: false })
}

export const playHistoryIndex = (index: number) => {
  const item = playbackSession.select(index)
  if (!item) return
  playbackRecovery.resetFailures()
  handlePlayNext(item, true)
}
