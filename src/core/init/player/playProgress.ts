import { syncStatusBarLyricPlayback } from '@/core/statusBarLyric'
import { play as syncLyricPlayback, seek as seekLyric, syncPosition as syncLyricPosition } from '@/core/lyric'
import { updateListMusics } from '@/core/list'
import { setMaxplayTime, setNowPlayTime } from '@/core/player/progress'
import { setCurrentTime, getDuration, getPosition } from '@/plugins/player'
import { formatPlayTime2 } from '@/utils/common'
import { savePlayInfo } from '@/utils/data'
import { throttleBackgroundTimer } from '@/utils/tools'
import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import { onScreenStateChange } from '@/utils/nativeModules/utils'
import { AppState } from 'react-native'

export default () => {
  let updateTimeout: number | null = null
  let preloadTimeout: number | null = null
  let positionRequest = 0
  let trackStarted = false
  let isScreenOn = true
  let isAppActive = AppState.currentState === 'active'
  const shouldPollProgress = () => isScreenOn && isAppActive

  const saveCurrentTrack = () => {
    if (playerState.playMusicInfo.isTempPlay || !playerState.playMusicInfo.listId) return
    void savePlayInfo({
      time: playerState.progress.nowPlayTime,
      maxTime: playerState.progress.maxPlayTime,
      listId: playerState.playMusicInfo.listId,
      index: playerState.playInfo.playIndex,
    })
  }
  const persistCurrentPlayInfo = () => {
    if (settingState.setting['player.isSavePlayTime']) saveCurrentTrack()
  }
  const delaySavePlayInfo = throttleBackgroundTimer(persistCurrentPlayInfo, 2000)

  const clearPreloadTimeout = () => {
    if (preloadTimeout == null) return
    BackgroundTimer.clearTimeout(preloadTimeout)
    preloadTimeout = null
  }

  // 后台不轮询进度。仅在预计进入末 10 秒时核对位置，驱动原有的下一首预加载。
  const schedulePreloadCheck = () => {
    clearPreloadTimeout()
    if (shouldPollProgress() || !playerState.isPlay || !trackStarted) return
    const { maxPlayTime, nowPlayTime } = playerState.progress
    const remaining = maxPlayTime - nowPlayTime
    if (!(maxPlayTime > 10 && remaining > 3)) return
    // 拖动进度后，预加载器会忽略 3 秒内的更新。
    const delay = Math.max(3.1, remaining - 8) * 1000 / settingState.setting['player.playbackRate']
    preloadTimeout = BackgroundTimer.setTimeout(() => {
      preloadTimeout = null
      getCurrentTime()
    }, delay)
  }

  const getCurrentTime = () => {
    const id = playerState.musicInfo.id
    const request = ++positionRequest
    void getPosition().then(position => {
      if (request != positionRequest || id != playerState.musicInfo.id || !Number.isFinite(position) || position < 0) return
      setNowPlayTime(position)
      if (!playerState.isPlay) {
        seekLyric(position)
        persistCurrentPlayInfo()
        return
      }
      syncLyricPosition(position)
      if (shouldPollProgress()) delaySavePlayInfo()
      else if (playerState.progress.maxPlayTime - position >= 10) schedulePreloadCheck()
    }).catch(() => {})
  }
  const getMaxTime = async() => {
    const id = playerState.musicInfo.id
    const duration = await getDuration()
    if (id != playerState.musicInfo.id || !trackStarted) return
    setMaxplayTime(duration)
    schedulePreloadCheck()

    const { musicInfo, listId } = playerState.playMusicInfo
    if (listId && musicInfo && 'source' in musicInfo && !musicInfo.interval) {
      void updateListMusics([{
        id: listId,
        musicInfo: { ...musicInfo, interval: formatPlayTime2(duration) },
      }])
    }
  }

  const clearUpdateTimeout = () => {
    positionRequest++
    clearPreloadTimeout()
    if (updateTimeout == null) return
    BackgroundTimer.clearInterval(updateTimeout)
    updateTimeout = null
  }
  const startUpdateTimeout = () => {
    clearUpdateTimeout()
    if (!shouldPollProgress()) {
      schedulePreloadCheck()
      return
    }
    updateTimeout = BackgroundTimer.setInterval(getCurrentTime, 1000 / settingState.setting['player.playbackRate'])
    getCurrentTime()
  }

  const setProgress = (time: number, maxTime?: number) => {
    if (!playerState.musicInfo.id) return
    positionRequest++
    setNowPlayTime(time)
    const id = playerState.musicInfo.id
    void setCurrentTime(time).then(() => {
      if (id == playerState.musicInfo.id) {
        void syncStatusBarLyricPlayback()
        if (playerState.isPlay) syncLyricPlayback()
      }
    }).catch(() => {})
    if (maxTime != null) setMaxplayTime(maxTime)
    schedulePreloadCheck()
  }

  const handlePlay = () => {
    trackStarted = true
    void getMaxTime().catch(() => {})
    startUpdateTimeout()
    if (!shouldPollProgress()) getCurrentTime()
  }
  const handlePause = () => {
    clearUpdateTimeout()
    // 通知栏暂停时进度可能已停更数分钟，不能把初始恢复但尚未播放的进度覆盖成 0。
    if (trackStarted) getCurrentTime()
  }

  const resetTrack = () => {
    trackStarted = false
    clearUpdateTimeout()
  }
  const handleStop = () => {
    resetTrack()
    setNowPlayTime(0)
    setMaxplayTime(0)
  }

  const handleSetPlayInfo = () => {
    resetTrack()
    saveCurrentTrack()
  }

  const handleConfigUpdated: typeof global.state_event.configUpdated = keys => {
    if (keys.includes('player.playbackRate') && playerState.isPlay) {
      startUpdateTimeout()
      if (!shouldPollProgress()) getCurrentTime()
    }
  }

  const handleScreenStateChanged: Parameters<typeof onScreenStateChange>[0] = state => {
    isScreenOn = state == 'ON'
    if (playerState.isPlay) startUpdateTimeout()
  }

  AppState.addEventListener('change', state => {
    const nextActive = state == 'active'
    if (nextActive == isAppActive) return
    isAppActive = nextActive
    if (nextActive) isScreenOn = true
    if (playerState.isPlay) {
      startUpdateTimeout()
      if (!nextActive) persistCurrentPlayInfo()
    } else if (nextActive && trackStarted) {
      getCurrentTime()
    }
  })

  global.app_event.on('play', handlePlay)
  global.app_event.on('pause', handlePause)
  global.app_event.on('stop', handleStop)
  global.app_event.on('error', resetTrack)
  global.app_event.on('setProgress', setProgress)
  global.app_event.on('musicToggled', handleSetPlayInfo)
  global.state_event.on('configUpdated', handleConfigUpdated)
  onScreenStateChange(handleScreenStateChanged)
}
