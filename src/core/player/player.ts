import { getFavoriteListId } from '@/core/localFavorite'
import { playbackSession } from './session'
import { getPosition, isInitialized, initial as playerInitial, isEmpty, setPause, setPlay, setResource, setStop, initTrackInfo } from '@/plugins/player'
import {
  setStatusText,
  setIsPlay,
  setIsPlayPending,
} from '@/core/player/playStatus'
import { playbackRecovery } from './recovery'
import playerActions from '@/store/player/action'
import { savePlayInfo } from '@/utils/data'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import {
  getList,
  getSourceList,
  updatePlayIndex,
  setPlayMusicInfo,
  setMusicInfo,
  setPlayListId,
} from '@/core/player/playInfo'
import {
  clearPlayedList,
  addPlayedList,
  removePlayedList,
} from '@/core/player/playedList'
import {
  clearTempPlayeList,
  removeTempPlayList,
} from '@/core/player/tempPlayList'
import { getMusicPlayUrlInfo, getPicPath, getLyricInfo, getRememberedSource, type MusicPlayUrlResult } from '@/core/music'
import { findMatchedTranslation } from '@/core/music/online'
import { requestMsg } from '@/utils/message'
import { withMusicRequestTimeout } from '@/utils/musicRequest'
import { isTransportFailureError } from '@/utils/userApiFallback'
import { getRandom } from '@/utils/common'
import { filterList } from './utils'
import BackgroundTimer from 'react-native-background-timer'
import { checkIgnoringBatteryOptimization, checkNotificationPermission, debounceBackgroundTimer, requestStoragePermission } from '@/utils/tools'
import { needsSharedFileAccess } from '@/utils/nativeModules/utils'
import { addListMusics, removeListMusics, updateListMusics } from '@/core/list'
import { addDislikeInfo } from '@/core/dislikeList'

// import { checkMusicFileAvailable } from '@renderer/utils/music'

const sourceLookupTimeout = 100_000

const createDelayNextTimeout = (delay: number) => {
  let timeout: number | null
  const clearDelayNextTimeout = () => {
    // console.log(this.timeout)
    if (timeout) {
      BackgroundTimer.clearTimeout(timeout)
      timeout = null
    }
  }

  const addDelayNextTimeout = () => {
    clearDelayNextTimeout()
    const token = playbackRecovery.token()
    const timer = BackgroundTimer.setTimeout(() => {
      if (timer != timeout) return
      timeout = null
      if (global.lx.isPlayedStop || !playbackRecovery.isCurrent(token)) return
      console.log('delay next timeout timeout', delay)
      if (delay == 5000) void playNext(true, true)
      else handlePlaybackFailure()
    }, delay)
    timeout = timer
  }

  return {
    clearDelayNextTimeout,
    addDelayNextTimeout,
  }
}
const { addDelayNextTimeout, clearDelayNextTimeout } = createDelayNextTimeout(5000)
const { addDelayNextTimeout: addLoadTimeout, clearDelayNextTimeout: clearLoadTimeout } = createDelayNextTimeout(sourceLookupTimeout)
let musicUrlRequestId = 0
let qualityRequestPending = false
let pendingPlatform: { track: LX.Music.MusicInfoOnline, target: LX.Music.MusicInfoOnline | null } | null = null
let musicUrlAbortController = new AbortController()
let activeRoute = ''

const routeKey = () => JSON.stringify([
  settingState.setting['common.apiSource'],
  settingState.setting['common.apiBackupSources'],
  settingState.setting['common.apiPreferQuality'],
])

const beginUrlRequest = () => {
  const id = ++musicUrlRequestId
  musicUrlAbortController.abort()
  musicUrlAbortController = new AbortController()
  activeRoute = routeKey()
  clearLoadTimeout()
  clearDelayNextTimeout()
  cancelDelayRetry?.()
  global.lx.gettingUrlId = ''
  setIsPlayPending(true)
  return id
}

const cancelPendingPlayback = (paused = false) => {
  if (!paused) {
    activeRoute = ''
    pendingPlatform = null
  }
  qualityRequestPending = false
  playbackRecovery.cancel()
  ++musicUrlRequestId
  musicUrlAbortController.abort()
  ++playRequest
  cancelDelayRetry?.()
  clearDelayNextTimeout()
  clearLoadTimeout()
  global.lx.gettingUrlId = ''
  setIsPlayPending(false)
}

export const handlePlaybackFailure = (message = global.i18n.t('player__error')) => {
  if (playbackRecovery.isCancelled() || global.lx.isPlayedStop) return
  global.app_event.playbackFailed()
  ++musicUrlRequestId
  musicUrlAbortController.abort()
  global.lx.gettingUrlId = ''
  cancelDelayRetry?.()
  clearLoadTimeout()
  clearDelayNextTimeout()
  const music = playerState.playMusicInfo.musicInfo
  if (!music || !playbackRecovery.canSkip(createGettingUrlId(music))) {
    void pause()
    setStatusText(global.i18n.t('player__errors_stopped'))
    return
  }
  setIsPlayPending(true)
  setStatusText(message)
  addDelayNextTimeout()
}

const createGettingUrlId = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem) => {
  const tInfo = 'progress' in musicInfo ? musicInfo.metadata.musicInfo.meta.toggleMusicInfo : musicInfo.meta.toggleMusicInfo
  return `${musicInfo.id}_${tInfo?.id ?? ''}`
}
const applyLyricInfo = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, lyricInfo: LX.Player.LyricInfo) => {
  setMusicInfo({
    lrc: lyricInfo.lyric,
    tlrc: lyricInfo.tlyric,
    lxlrc: lyricInfo.lxlyric,
    rlrc: lyricInfo.rlyric,
    rawlrc: lyricInfo.rawlrcInfo.lyric,
  })
  global.app_event.lyricUpdated()
  if ('progress' in musicInfo || musicInfo.source == 'local') return
  void findMatchedTranslation(musicInfo, lyricInfo).then(translation => {
    if (!translation || musicInfo.id != playerState.playMusicInfo.musicInfo?.id || playerState.musicInfo.lrc != lyricInfo.lyric || playerState.musicInfo.tlrc === translation) return
    setMusicInfo({ tlrc: translation })
    global.app_event.lyricUpdated()
  })
}
/**
 * 检查音乐信息是否已更改
 */
const diffCurrentMusicInfo = (curMusicInfo: LX.Music.MusicInfo | LX.Download.ListItem): boolean => {
  return createGettingUrlId(curMusicInfo) != global.lx.gettingUrlId || curMusicInfo.id != playerState.playMusicInfo.musicInfo?.id
}

// 手选平台是首选歌曲版本，原曲只作为同一次路由查询的候选，不能另开一轮回退。
export const getPlaybackTarget = (track: LX.Music.MusicInfo | LX.Download.ListItem, remembered?: LX.Music.MusicInfoOnline) => {
  const original = 'progress' in track ? track.metadata.musicInfo : track
  const online = original.source == 'local' ? undefined : original
  const allowToggleSource = settingState.setting['player.autoSourceFallback']
  const toggle = online?.meta.toggleMusicInfo ?? (allowToggleSource ? remembered : undefined)
  const selected = online && toggle && (toggle.id != online.id || toggle.source != online.source) ? toggle : undefined
  return {
    musicInfo: selected ?? track,
    allowToggleSource,
    originalMusicInfo: selected && allowToggleSource ? online : undefined,
  }
}

let cancelDelayRetry: (() => void) | null = null
const delayRetry = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, requestId: number): Promise<MusicPlayUrlResult | null> => {
  return new Promise<MusicPlayUrlResult | null>((resolve) => {
    const time = getRandom(2, 6)
    setStatusText(global.i18n.t('player__getting_url_delay_retry', { time }))
    const timer = setTimeout(() => {
      if (requestId == musicUrlRequestId) cancelDelayRetry = null
      resolve(getMusicPlayUrl(musicInfo, requestId, true, true))
    }, time * 1000)
    cancelDelayRetry = () => {
      clearTimeout(timer)
      cancelDelayRetry = null
      resolve(null)
    }
  })
}
const getMusicPlayUrl = async(musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, requestId: number, isRefresh = false, isRetryed = false): Promise<MusicPlayUrlResult | null> => {
  const isCurrent = () => requestId == musicUrlRequestId && !playbackRecovery.isCancelled()
  const signal = musicUrlAbortController.signal
  if (!isCurrent()) return null
  // this.musicInfo.url = await getMusicPlayUrl(targetSong, type)
  setStatusText(global.i18n.t('player__getting_url'))

  const previousQuality = isRefresh ? playerState.musicInfo.initialRequestedQuality : undefined
  const quality = playerState.musicInfo.requestedQuality ?? previousQuality ?? undefined

  return getMusicPlayUrlInfo({
    ...getPlaybackTarget(musicInfo),
    quality,
    isRefresh,
    signal,
    onToggleSource() {
      if (!isCurrent() || diffCurrentMusicInfo(musicInfo)) return
      setStatusText(global.i18n.t('toggle_source_try'))
    },
    onSwitchBackup() {
      if (!isCurrent() || diffCurrentMusicInfo(musicInfo)) return
      setStatusText(global.i18n.t('player__trying_backup_source'))
    },
  }).then((result) => {
    if (!isCurrent() || global.lx.isPlayedStop || diffCurrentMusicInfo(musicInfo)) return null

    if (!result.url) throw new Error(global.i18n.t('toggle_source_failed'))

    return result
  }).catch(async err => {
    // console.log('err', err.message)
    if (!isCurrent() || global.lx.isPlayedStop ||
      diffCurrentMusicInfo(musicInfo)) return null

    // 路由层已遍历可用线路，只有配置取消或临时网络错误才值得再取一次。
    if (err.message == requestMsg.cancelRequest && isRetryed) throw new Error(global.i18n.t('toggle_source_failed'))
    if (!isRetryed) {
      if (err.message == requestMsg.tooManyRequests) return delayRetry(musicInfo, requestId)
      if (err.message == requestMsg.cancelRequest || isTransportFailureError(err)) return getMusicPlayUrl(musicInfo, requestId, true, true)
    }

    throw err
  })
}

// 首播与热切共用同一份实播信息，失败的切换不改写原线路。
const applyPlaybackRoute = (result: MusicPlayUrlResult, lookupMs: number, quality?: LX.Quality, retain = false) => {
  setMusicInfo({
    quality: result.quality,
    requestedQuality: null,
    initialRequestedQuality: result.requestedQuality ?? quality ?? null,
    resolvedSource: result.resolvedSource ?? null,
    resolvedSongName: result.resolvedSongName ?? '',
    resolvedSinger: result.resolvedSinger ?? '',
    isOfficialRoute: Boolean(result.isOfficial),
    isFromCache: Boolean(result.isFromCache),
    streamUrl: result.url,
    streamSpec: retain ? playerState.musicInfo.streamSpec : '',
    routeLookupMs: Math.max(0, lookupMs),
    routeBufferMs: null,
    apiSourceId: result.providerId ?? '',
    apiSourceUrl: result.providerId ? result.url : '',
  })
}

export const setMusicUrl = (musicInfo: LX.Music.MusicInfo | LX.Download.ListItem, isRefresh?: boolean) => {
  if (playbackRecovery.isCancelled()) return
  if (musicInfo.id != playerState.playMusicInfo.musicInfo?.id || createGettingUrlId(musicInfo) == global.lx.gettingUrlId) return
  const requestId = beginUrlRequest()
  global.lx.gettingUrlId = createGettingUrlId(musicInfo)
  const isCurrent = () => requestId == musicUrlRequestId && !playbackRecovery.isCancelled()
  addLoadTimeout()
  const started = Date.now()
  void getMusicPlayUrl(musicInfo, requestId, isRefresh).then((result) => {
    if (!result || !isCurrent() || global.lx.isPlayedStop || diffCurrentMusicInfo(musicInfo)) return
    applyPlaybackRoute(result, Date.now() - started)
    setResource(musicInfo, result.url, playerState.progress.nowPlayTime, isCurrent)
  }).catch((err: any) => {
    if (!isCurrent()) return
    console.log(err)
    global.app_event.error()
    handlePlaybackFailure(err.message as string)
  }).finally(() => {
    if (isCurrent()) {
      global.lx.gettingUrlId = ''
      clearLoadTimeout()
    }
  })
}

/**
 * 播放页手动换平台与歌单内换源一致：写回所在歌单，重启后仍沿用；选回原平台时清除。
 * 写入的是新对象，当前播放对象上的同名字段由调用方同步，供本次刷新地址使用。
 */
const savePlaybackSource = (track: LX.Music.MusicInfoOnline, target: LX.Music.MusicInfoOnline | null) => {
  const listId = playerState.playMusicInfo.listId
  if (!listId) return
  // 新建歌曲与 meta 副本写回歌单；meta 是按平台区分的联合类型，用 Object.assign 保留原有类型。
  const musicInfo: LX.Music.MusicInfoOnline = Object.assign({}, track, { meta: Object.assign({}, track.meta, { toggleMusicInfo: target }) })
  void updateListMusics([{ id: listId, musicInfo }]).catch(() => {})
}

const readSwitchPosition = async() => {
  const fallback = () => playerState.progress.nowPlayTime
  if (isEmpty()) return fallback()
  let timer: number | undefined
  try {
    return await Promise.race([
      getPosition().catch(fallback),
      new Promise<number>(resolve => { timer = BackgroundTimer.setTimeout(() => { resolve(fallback()) }, 1000) }),
    ])
  } finally {
    if (timer != null) BackgroundTimer.clearTimeout(timer)
  }
}

const resolveSwitchUrl = async(options: Parameters<typeof getMusicPlayUrlInfo>[0]) => {
  const controller = musicUrlAbortController
  return withMusicRequestTimeout(getMusicPlayUrlInfo({ ...options, signal: controller.signal }), sourceLookupTimeout, requestMsg.timeout, {
    signal: controller.signal,
    onCancel: () => { controller.abort() },
  })
}

const resumeResource = () => {
  const request = musicUrlRequestId
  const isCurrent = () => request == musicUrlRequestId && !playbackRecovery.isCancelled()
  global.app_event.playerLoadstart(isCurrent, true)
  void setPlay().catch(() => { if (isCurrent()) global.app_event.playerError() })
}

const requestedQuality = () => playerState.musicInfo.requestedQuality ?? playerState.musicInfo.initialRequestedQuality ?? settingState.setting['player.playQuality']

// 配置通知异步派发。新曲已按最新配置取址时忽略旧通知，暂停则等用户点播放再切换。
const routeChanged = () => {
  const track = playerState.playMusicInfo.musicInfo
  if (!activeRoute || !track || 'progress' in track || track.source == 'local' || track.source == 'bi') return false
  const url = playerState.musicInfo.streamUrl
  if (url && !/^https?:\/\//i.test(url) && !global.lx.gettingUrlId && !qualityRequestPending) return false
  return activeRoute != routeKey()
}

export const refreshPlaybackSource = (backupOnly: boolean) => {
  if (!routeChanged()) return
  const track = playerState.playMusicInfo.musicInfo
  if (!track) return
  const { apiSourceId } = playerState.musicInfo
  if (backupOnly && !playerState.isPlayPending && apiSourceId && apiSourceId == settingState.setting['common.apiSource']) {
    activeRoute = routeKey()
    return
  }
  if (global.lx.isPlayedStop || playbackRecovery.isCancelled() || (!playerState.isPlay && !playerState.isPlayPending)) return
  playbackRecovery.resetFailures()
  if (playerState.isPlayPending && !qualityRequestPending) {
    // 取址或缓冲中的旧资源不能当作可回退的播放地址。
    global.lx.gettingUrlId = ''
    setMusicUrl(track, true)
    return
  }
  setPlayQuality(requestedQuality())
}

const beginSwitch = (track: LX.Music.MusicInfoOnline, quality: LX.Quality, resume: boolean, platform?: LX.Music.MusicInfoOnline | null) => {
  // 只有仍在正常播放的同一音频才可保留，暂停恢复和原生装载中的资源仍需重新提交。
  const stableUrl = !resume && playerState.isPlay && (!playerState.isPlayPending || qualityRequestPending) && !isEmpty()
    ? playerState.musicInfo.streamUrl : ''
  const request = beginUrlRequest()
  const started = Date.now()
  qualityRequestPending = true
  const isCurrent = () => request == musicUrlRequestId && !playbackRecovery.isCancelled() && track.id == playerState.playMusicInfo.musicInfo?.id
  const commit = async(result: MusicPlayUrlResult) => {
    if (!isCurrent()) return
    const lookupMs = Date.now() - started
    const retain = !!stableUrl && result.url === stableUrl && playerState.isPlay && !isEmpty()
    const position = retain ? undefined : await readSwitchPosition()
    if (!isCurrent()) return
    if (platform !== undefined) {
      pendingPlatform = null
      track.meta.toggleMusicInfo = platform
      savePlaybackSource(track, platform)
    }
    applyPlaybackRoute(result, lookupMs, quality, retain)
    qualityRequestPending = false
    if (retain) {
      setIsPlayPending(false)
      setStatusText('')
      global.app_event.playerResourceRetained(isCurrent)
      return
    }
    setResource(track, result.url, position, isCurrent)
  }
  return { isCurrent, commit }
}

// 暂停时保留本曲的选择；播放时先准备新地址，再替换音频。
export const setPlayQuality = (quality: LX.Quality, resume = false) => {
  const track = playerState.playMusicInfo.musicInfo
  if (!track || 'progress' in track || track.source == 'local') return
  setMusicInfo({ requestedQuality: quality })
  if (!isInitialized() || (!resume && !playerState.isPlay && !playerState.isPlayPending)) return
  if (pendingPlatform?.track === track) {
    setPlaybackSource(pendingPlatform.target, resume)
    return
  }
  // 初次装载还没有发出取址请求时，由原来的播放流程使用刚选的音质。
  if (!resume && !playerState.isPlay && isEmpty() && !global.lx.gettingUrlId && !qualityRequestPending) return
  const changingSource = routeChanged()
  const { isCurrent, commit } = beginSwitch(track, quality, resume)
  setStatusText(global.i18n.t(changingSource ? 'player__switching_source' : 'player__switching_quality'))
  // 更换音源优先重试用户选择的平台，单独切音质才沿用当前命中的跨平台歌曲。
  const remembered = changingSource ? undefined : getRememberedSource(track)
  const target = getPlaybackTarget(track, remembered?.source == playerState.musicInfo.resolvedSource ? remembered : undefined)
  void resolveSwitchUrl({ ...target, quality, isRefresh: true }).then(commit).catch(() => {
    if (!isCurrent()) return
    qualityRequestPending = false
    setMusicInfo({ requestedQuality: null })
    setIsPlayPending(false)
    setStatusText(global.i18n.t(changingSource ? 'toggle_source_failed' : 'quality_switch_failed'))
    if (isEmpty()) setMusicUrl(track, changingSource)
    else if (resume || !playerState.isPlay) resumeResource()
    else global.app_event.playerResourceRetained(isCurrent)
  })
}

export const setPlaybackSource = (selected: LX.Music.MusicInfoOnline | null, resume = false) => {
  const track = playerState.playMusicInfo.musicInfo
  if (!track || 'progress' in track || track.source == 'local') return
  const target = selected && (selected.source !== track.source || selected.id !== track.id) ? selected : null
  const quality = requestedQuality()
  pendingPlatform = { track, target }
  if (!isInitialized() || (!resume && !playerState.isPlay && !playerState.isPlayPending)) return
  const { isCurrent, commit } = beginSwitch(track, quality, resume, target)
  setStatusText(global.i18n.t('player__switching_source'))
  void resolveSwitchUrl({
    musicInfo: target ?? track,
    quality,
    isRefresh: true,
    allowToggleSource: false,
  }).then(commit).catch(() => {
    if (!isCurrent()) return
    pendingPlatform = null
    qualityRequestPending = false
    setIsPlayPending(false)
    setStatusText(global.i18n.t('toggle_source_failed'))
    if (isEmpty()) setMusicUrl(track)
    else if (resume || !playerState.isPlay) resumeResource()
    else global.app_event.playerResourceRetained(isCurrent)
  })
}

const loadTrackArtwork = async(selection: typeof playerState.playMusicInfo, retry = true) => {
  const { musicInfo, listId } = selection
  if (!musicInfo || selection !== playerState.playMusicInfo) return
  const previous = playerState.musicInfo.pic
  const url = await getPicPath({ musicInfo, listId }).catch(() => null)
  // 恢复播放和重新点播同一首歌也会产生不同的选择，旧请求不能覆盖新封面。
  if (selection !== playerState.playMusicInfo || previous !== playerState.musicInfo.pic) return
  if (!url) {
    if (retry && !previous && !('progress' in musicInfo) && musicInfo.source != 'local') {
      setTimeout(() => {
        if (!playerState.musicInfo.pic) void loadTrackArtwork(selection, false)
      }, 1000)
    }
    return
  }
  if (url === previous) return
  setMusicInfo({ pic: url })
  global.app_event.picUpdated()
}

const loadTrackLyrics = async(selection: typeof playerState.playMusicInfo) => {
  const { musicInfo } = selection
  if (!musicInfo) return
  try {
    const lyrics = await getLyricInfo({ musicInfo })
    if (selection === playerState.playMusicInfo) applyLyricInfo(musicInfo, lyrics)
  } catch {
    if (selection === playerState.playMusicInfo) setStatusText(global.i18n.t('lyric__load_error'))
  }
}

// 恢复上次播放的状态
const handleRestorePlay = async(restorePlayInfo: LX.Player.SavedPlayInfo) => {
  const musicInfo = playerState.playMusicInfo.musicInfo
  if (!musicInfo) return

  setTimeout(() => {
    global.app_event.setProgress(settingState.setting['player.isSavePlayTime'] ? restorePlayInfo.time : 0, restorePlayInfo.maxTime)
  })

  const playMusicInfo = playerState.playMusicInfo

  void initTrackInfo(musicInfo, playerState.musicInfo)

  void loadTrackArtwork(playMusicInfo)
  void loadTrackLyrics(playMusicInfo)

  if (settingState.setting['player.togglePlayMethod'] == 'random' && !playMusicInfo.isTempPlay) addPlayedList(playMusicInfo as LX.Player.PlayMusicInfo)
}


const debouncePlay = debounceBackgroundTimer((musicInfo: LX.Player.PlayMusic, request: number) => {
  if (request != playRequest || playbackRecovery.isCancelled()) return
  setMusicUrl(musicInfo)

  void loadTrackArtwork(playerState.playMusicInfo)
  void loadTrackLyrics(playerState.playMusicInfo)
}, 200)

// 处理音乐播放
let playRequest = 0
const handlePlay = async() => {
  musicUrlAbortController.abort()
  cancelPendingPlayback()
  playbackRecovery.begin()
  // 切歌后原生旧曲的暂停回调会被过滤，不能靠旧回调更新新选择的播放状态。
  setIsPlay(false)
  setIsPlayPending(true)
  const request = ++playRequest
  const selected = playerState.playMusicInfo.musicInfo
  if (selected && !('progress' in selected) && selected.source == 'local') {
    const needsPermission = await needsSharedFileAccess(selected.meta.filePath).catch(() => null)
    if (request != playRequest) return
    if (needsPermission !== false && isInitialized()) void setPause().catch(() => {})
    if (needsPermission == null || (needsPermission && !await requestStoragePermission().catch(() => false))) {
      if (request == playRequest) {
        global.lx.restorePlayInfo = null
        cancelPendingPlayback()
        setStatusText(global.i18n.t('storage_all_files_unconfirmed'))
      }
      return
    }
    if (request != playRequest) return
  }
  if (!isInitialized()) {
    try {
      await withMusicRequestTimeout(playerInitial({
        volume: settingState.setting['player.volume'],
        playRate: settingState.setting['player.playbackRate'],
        cacheSize: settingState.setting['player.cacheSize'] ? parseInt(settingState.setting['player.cacheSize']) : 0,
        isHandleAudioFocus: settingState.setting['player.isHandleAudioFocus'],
        isEnableAudioOffload: settingState.setting['player.isEnableAudioOffload'],
      }), 14000, requestMsg.timeout)
    } catch {
      if (request != playRequest) return
      // 播放器本身不可用，换歌无济于事；恢复上次的封面也不算播放尝试。
      if (selected && !global.lx.restorePlayInfo) global.app_event.playbackFailed()
      global.lx.restorePlayInfo = null
      cancelPendingPlayback()
      setStatusText(global.i18n.t('player__initialization_failed'))
      return
    }
    if (request != playRequest) return
    await checkNotificationPermission().catch(() => {})
    if (request != playRequest) return
    void checkIgnoringBatteryOptimization().catch(() => {})
  }

  if (request != playRequest) return
  global.lx.isPlayedStop &&= false
  resetRandomNextMusicInfo()

  if (global.lx.restorePlayInfo) {
    setIsPlayPending(false)
    void handleRestorePlay(global.lx.restorePlayInfo)
    global.lx.restorePlayInfo = null
    return
  }

  const playMusicInfo = playerState.playMusicInfo
  const musicInfo = playMusicInfo.musicInfo

  if (!musicInfo) { cancelPendingPlayback(); return }

  const stopRequest = musicUrlRequestId
  const isCurrentStop = () => request == playRequest && stopRequest == musicUrlRequestId
  try {
    await withMusicRequestTimeout(setStop(isCurrentStop), 14000, requestMsg.timeout)
  } catch {
    if (isCurrentStop()) handlePlaybackFailure()
    return
  }
  if (!isCurrentStop()) return
  global.app_event.pause()

  clearDelayNextTimeout()
  clearLoadTimeout()


  if (settingState.setting['player.togglePlayMethod'] == 'random' && !playMusicInfo.isTempPlay) addPlayedList(playMusicInfo as LX.Player.PlayMusicInfo)

  debouncePlay(musicInfo, request)
}

/**
 * 播放列表内歌曲
 * @param listId 列表id
 * @param id 歌曲id
 */
export const playListById = async(listId: string, id: string) => {
  const musicInfo = getSourceList(listId).find(m => m.id == id)
  if (!musicInfo) return
  playbackRecovery.resetFailures()
  playbackSession.reset()
  const prevListId = playerState.playInfo.playerListId
  setPlayListId(listId)
  setPlayMusicInfo(listId, musicInfo)
  playbackSession.record({ listId, musicInfo, isTempPlay: false })
  if (settingState.setting['player.isAutoCleanPlayedList'] || prevListId != listId) clearPlayedList()
  clearTempPlayeList()
  await handlePlay()
}

/**
 * 播放列表内歌曲
 * @param listId 列表id
 * @param index 播放的歌曲位置
 */
export const playList = async(listId: string, index: number, continuous = false) => {
  const selected = getSourceList(listId)[index]
  if (!selected) return
  playbackRecovery.resetFailures()
  playbackSession.reset()
  playbackSession.continuous = continuous
  resetRandomNextMusicInfo()
  const prevListId = playerState.playInfo.playerListId
  setPlayListId(listId)
  setPlayMusicInfo(listId, selected)
  playbackSession.record({ listId, musicInfo: selected, isTempPlay: false })
  if (continuous || settingState.setting['player.isAutoCleanPlayedList'] || prevListId != listId) clearPlayedList()
  clearTempPlayeList()
  await handlePlay()
}

const handleToggleStop = async() => {
  const stopping = stop()
  const token = playbackRecovery.token()
  await stopping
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

const getForwardTrack = () => playerState.tempPlayList[0]?.isTop ? null : playbackSession.history[playbackSession.cursor + 1]

export const getNextPlayMusicInfo = async(): Promise<LX.Player.PlayMusicInfo | null> => {
  const forward = getForwardTrack()
  if (forward) return forward

  if (playerState.tempPlayList.length) { // 如果稍后播放列表存在歌曲则直接播放改列表的歌曲
    const playMusicInfo = playerState.tempPlayList[0]
    return playMusicInfo
  }

  if (playerState.playMusicInfo.musicInfo == null) return null

  if (randomNextMusicInfo.info) return randomNextMusicInfo.info

  const playMusicInfo = playerState.playMusicInfo
  const playInfo = playerState.playInfo
  // console.log(playInfo.playerListId)
  const currentListId = playInfo.playerListId
  if (!currentListId) return null
  const currentList = getList(currentListId)

  const playedList = playbackSession.continuous ? [] : playerState.playedList
  if (playedList.length) { // 移除已播放列表内不存在原列表的歌曲
    let currentId: string
    if (playMusicInfo.isTempPlay) {
      const musicInfo = currentList[playInfo.playerPlayIndex]
      if (musicInfo) currentId = musicInfo.id
    } else {
      currentId = playMusicInfo.musicInfo!.id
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
  // const isCheckFile = findNum > 2 // 针对下载列表，如果超过两次都碰到无效歌曲，则过滤整个列表内的无效歌曲
  let { filteredList, playerIndex } = await filterList({ // 过滤已播放歌曲
    listId: currentListId,
    list: currentList,
    playedList,
    playerMusicInfo: currentList[playInfo.playerPlayIndex],
    isNext: true,
  })

  if (!filteredList.length) return null
  // 插播位于队首时，前驱是 -1，顺序播放加一后才是第一首。
  if (playerIndex == -1 && !(playMusicInfo.isTempPlay && playInfo.playerPlayIndex < 0)) playerIndex = 0
  let nextIndex = Math.max(0, playerIndex)

  let togglePlayMethod = playbackSession.continuous ? 'listLoop' : settingState.setting['player.togglePlayMethod']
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

const handlePlayNext = async(playMusicInfo: LX.Player.PlayMusicInfo, replay = false) => {
  if (!replay) {
    const current = playerState.playMusicInfo
    if (!playbackSession.history.length && current.musicInfo) {
      const initial: LX.Player.PlayMusicInfo = { listId: current.listId, musicInfo: current.musicInfo, isTempPlay: current.isTempPlay }
      playbackSession.record(initial)
    }
    playbackSession.record(playMusicInfo, playMusicInfo.isTop)
  }
  setPlayMusicInfo(playMusicInfo.listId, playMusicInfo.musicInfo, playMusicInfo.isTempPlay)
  await handlePlay()
}
/**
 * 下一曲
 * @param isAutoToggle 是否自动切换
 * @returns
 */
export const playNext = async(isAutoToggle = false, afterFailure = false): Promise<void> => {
  if (isAutoToggle && (playbackRecovery.isCancelled() || global.lx.isPlayedStop)) return
  if (!isAutoToggle) playbackRecovery.resetFailures()
  cancelPendingPlayback()
  const token = playbackRecovery.begin()
  setIsPlayPending(true)
  const forward = getForwardTrack()
  if (forward) {
    playbackSession.forward()
    await handlePlayNext(forward, true)
    return
  }
  if (playerState.tempPlayList.length) { // 如果稍后播放列表存在歌曲则直接播放改列表的歌曲
    const playMusicInfo = playerState.tempPlayList[0]
    removeTempPlayList(0)
    await handlePlayNext(playMusicInfo)
    return
  }

  const playMusicInfo = playerState.playMusicInfo
  const playInfo = playerState.playInfo
  if (playMusicInfo.musicInfo == null) return handleToggleStop()

  // console.log(playInfo.playerListId)
  const currentListId = playInfo.playerListId
  if (!currentListId) return handleToggleStop()
  const currentList = getList(currentListId)

  const playedList = playbackSession.continuous ? [] : playerState.playedList

  if (playedList.length) { // 移除已播放列表内不存在原列表的歌曲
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
      await handlePlayNext(playedList[index])
      return
    }
  }
  if (randomNextMusicInfo.info) {
    await handlePlayNext(randomNextMusicInfo.info)
    return
  }
  // const isCheckFile = findNum > 2 // 针对下载列表，如果超过两次都碰到无效歌曲，则过滤整个列表内的无效歌曲
  let { filteredList, playerIndex } = await filterList({ // 过滤已播放歌曲
    listId: currentListId,
    list: currentList,
    playedList,
    playerMusicInfo: currentList[playInfo.playerPlayIndex],
    isNext: true,
  })

  if (!playbackRecovery.isCurrent(token)) return

  if (!filteredList.length) return handleToggleStop()
  // 插播位于队首时，前驱是 -1，顺序播放加一后才是第一首。
  if (playerIndex == -1 && !(playMusicInfo.isTempPlay && playInfo.playerPlayIndex < 0)) playerIndex = 0
  let nextIndex = Math.max(0, playerIndex)

  let togglePlayMethod = playbackSession.continuous ? 'listLoop' : settingState.setting['player.togglePlayMethod']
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
  }
  if (nextIndex < 0) {
    cancelPendingPlayback()
    if (afterFailure) setStatusText(global.i18n.t('queue_play_failed'))
    return
  }

  await handlePlayNext({
    musicInfo: filteredList[nextIndex],
    listId: currentListId,
    isTempPlay: false,
  })
}

/**
 * 上一曲
 */
export const playPrev = async(isAutoToggle = false): Promise<void> => {
  if (isAutoToggle && (playbackRecovery.isCancelled() || global.lx.isPlayedStop)) return
  if (!isAutoToggle) playbackRecovery.resetFailures()
  cancelPendingPlayback()
  const token = playbackRecovery.begin()
  setIsPlayPending(true)
  const previous = playbackSession.back()
  if (previous) { await handlePlayNext(previous, true); return }
  const playMusicInfo = playerState.playMusicInfo
  if (playMusicInfo.musicInfo == null) return handleToggleStop()
  const playInfo = playerState.playInfo

  const currentListId = playInfo.playerListId
  if (!currentListId) return handleToggleStop()
  const currentList = getList(currentListId)

  const playedList = playbackSession.continuous ? [] : playerState.playedList
  if (playedList.length) {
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
      await handlePlayNext(playedList[index])
      return
    }
  }

  // const isCheckFile = findNum > 2
  let { filteredList, playerIndex } = await filterList({ // 过滤已播放歌曲
    listId: currentListId,
    list: currentList,
    playedList,
    playerMusicInfo: currentList[playInfo.playerPlayIndex],
    isNext: false,
  })
  if (!playbackRecovery.isCurrent(token)) return
  if (!filteredList.length) return handleToggleStop()

  // let currentIndex = filteredList.indexOf(currentList[playInfo.playerPlayIndex])
  if (playerIndex == -1 && filteredList.length) playerIndex = 0
  let nextIndex = playerIndex
  if (!playMusicInfo.isTempPlay) {
    let togglePlayMethod = playbackSession.continuous ? 'listLoop' : settingState.setting['player.togglePlayMethod']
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


  await handlePlayNext({
    musicInfo: filteredList[nextIndex],
    listId: currentListId,
    isTempPlay: false,
  })
}

/**
 * 恢复播放
 */
export const play = () => {
  if (playerState.isPlay || playerState.isPlayPending) return
  global.lx.isPlayedStop = false
  playbackRecovery.begin()
  playbackRecovery.resetFailures()
  if (playerState.playMusicInfo.musicInfo == null) return
  if (pendingPlatform) {
    const pending = pendingPlatform
    pendingPlatform = null
    if (pending.track === playerState.playMusicInfo.musicInfo) {
      if (isInitialized()) { setPlaybackSource(pending.target, true); return }
      pending.track.meta.toggleMusicInfo = pending.target
      savePlaybackSource(pending.track, pending.target)
    }
  }
  if (!isInitialized()) { void handlePlay(); return }
  if (playerState.musicInfo.requestedQuality != null || routeChanged()) {
    setPlayQuality(requestedQuality(), true)
    return
  }
  if (isEmpty()) {
    const selected = playerState.playMusicInfo.musicInfo
    if (!('progress' in selected) && selected.source == 'local') { void handlePlay(); return }
    if (createGettingUrlId(playerState.playMusicInfo.musicInfo) != global.lx.gettingUrlId) setMusicUrl(playerState.playMusicInfo.musicInfo)
    return
  }
  resumeResource()
}

/**
 * 暂停播放
 */
export const pause = async() => {
  cancelPendingPlayback(true)
  setIsPlay(false)
  setStatusText('')
  if (isInitialized()) await setPause()
}

/**
 * 停止播放
 */
export const stop = async() => {
  cancelPendingPlayback()
  const token = playbackRecovery.token()
  if (isInitialized()) await setStop(() => token == playbackRecovery.token())
  setTimeout(() => {
    if (token != playbackRecovery.token()) return
    global.app_event.stop()
  })
}

/**
 * 播放、暂停播放切换
 */
export const togglePlay = () => {
  if (playerState.isPlay || playerState.isPlayPending) {
    void pause()
  } else {
    play()
  }
}

/**
 * 收藏当前播放的歌曲
 */
export const collectMusic = () => {
  if (!playerState.playMusicInfo.musicInfo) return
  void addListMusics(getFavoriteListId(), [
    'progress' in playerState.playMusicInfo.musicInfo
      ? playerState.playMusicInfo.musicInfo.metadata.musicInfo
      : playerState.playMusicInfo.musicInfo,
  ], settingState.setting['list.addMusicLocationType'])
}

/**
 * 取消收藏当前播放的歌曲
 */
export const uncollectMusic = () => {
  if (!playerState.playMusicInfo.musicInfo) return
  void removeListMusics(getFavoriteListId(), [
    'progress' in playerState.playMusicInfo.musicInfo
      ? playerState.playMusicInfo.musicInfo.metadata.musicInfo.id
      : playerState.playMusicInfo.musicInfo.id,
  ])
}

/**
 * 不喜欢当前播放的歌曲
 */
export const dislikeMusic = async() => {
  if (!playerState.playMusicInfo.musicInfo) return
  const minfo = 'progress' in playerState.playMusicInfo.musicInfo ? playerState.playMusicInfo.musicInfo.metadata.musicInfo : playerState.playMusicInfo.musicInfo
  await addDislikeInfo([{ name: minfo.name, singer: minfo.singer }])
  await playNext(true)
}


// 只清理本次播放会话，不删除任何歌单或下载文件。
export const appendQueueItems = (tracks: LX.Player.PlayMusic[]) => {
  if (!playerState.playMusicInfo.musicInfo || !tracks.length) return false
  const id = playerState.playInfo.playerListId ?? '__session_queue__'
  playbackSession.replace(id, [...getList(id), ...tracks])
  setPlayListId(id)
  clearPlayedList()
  resetRandomNextMusicInfo()
  updatePlayIndex()
  return true
}

export const clearPlayQueue = async() => {
  const stopping = stop()
  playbackSession.reset()
  clearPlayedList()
  clearTempPlayeList()
  resetRandomNextMusicInfo()
  setPlayMusicInfo(null, null)
  await savePlayInfo({ time: 0, maxTime: 0, listId: '', index: -1 })
  await stopping
}

export const removeQueueIndex = async(index: number) => {
  const id = playerState.playInfo.playerListId
  if (!id) return
  const list = getList(id) as LX.Player.PlayMusic[]
  const removed = list[index]
  if (!removed || !Number.isInteger(index)) return
  const current = playerState.playMusicInfo
  const anchorIndex = playerState.playInfo.playerPlayIndex
  const removingCurrent = !current.isTempPlay && index == playerState.playInfo.playerPlayIndex
  const shouldResume = playerState.isPlay || playerState.isPlayPending
  if (list.length == 1 && !playerState.tempPlayList.length && removingCurrent) {
    await clearPlayQueue()
    return
  }
  const stopping = removingCurrent ? stop() : undefined
  const token = playbackRecovery.token()
  playbackSession.remove(id, list, index)
  const remaining = getList(id) as LX.Player.PlayMusic[]
  if (!remaining.some(item => item.id == removed.id)) playbackSession.forget(item => item.listId == id && item.musicInfo.id == removed.id)
  clearPlayedList()
  resetRandomNextMusicInfo()
  if (!removingCurrent) {
    if (current.isTempPlay && index <= anchorIndex) {
      playerActions.updatePlayIndex(playerState.playInfo.playIndex, anchorIndex - 1)
    }
    updatePlayIndex()
    return
  }
  await stopping
  if (token != playbackRecovery.token()) return
  if (playerState.tempPlayList.length) {
    const next = playerState.tempPlayList[0]
    removeTempPlayList(0)
    playerActions.updatePlayIndex(playerState.playInfo.playIndex, Math.min(index - 1, remaining.length - 1))
    setPlayMusicInfo(next.listId, next.musicInfo, true)
    playbackSession.record(next)
    if (shouldResume) await handlePlay()
    return
  }
  const next = remaining[Math.min(index, remaining.length - 1)]
  if (!next) return
  const selection = { listId: id, musicInfo: next, isTempPlay: false }
  setPlayMusicInfo(id, next)
  playbackSession.record(selection)
  if (shouldResume) await handlePlay()
}

export const playQueueIndex = async(index: number) => {
  const id = playerState.playInfo.playerListId
  if (!id) return
  const musicInfo = getList(id)[index]
  if (!musicInfo) return
  playbackRecovery.resetFailures()
  await handlePlayNext({ listId: id, musicInfo, isTempPlay: false })
}

export const playHistoryIndex = async(index: number) => {
  const item = playbackSession.select(index)
  if (!item) return
  playbackRecovery.resetFailures()
  await handlePlayNext(item, true)
}

export const playTempListByIndex = async(index: number) => {
  const item = playerState.tempPlayList[index]
  if (!item) return
  playbackRecovery.resetFailures()
  removeTempPlayList(index)
  await handlePlayNext(item)
}
