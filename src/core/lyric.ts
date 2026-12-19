import { setStatusBarLyric, syncStatusBarLyricPlayback, setStatusBarLyricOptions } from './statusBarLyric'
import {
  play as lrcPlay,
  syncClock as lrcSyncClock,
  setLyric as lrcSetLyric,
  pause as lrcPause,
  setPlaybackRate as lrcSetPlaybackRate,
  toggleTranslation as lrcToggleTranslation,
  toggleRoma as lrcToggleRoma,
  init as lrcInit,
} from '@/plugins/lyric'
import {
  playDesktopLyric,
  setDesktopLyric,
  pauseDesktopLyric,
  setDesktopLyricPlaybackRate,
  toggleDesktopLyricTranslation,
  toggleDesktopLyricRoma,
} from '@/core/desktopLyric'
import { getPosition } from '@/plugins/player'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import { updateNowPlayingTitles } from '@/plugins/player/utils'

/**
 * init lyric
 */
export const init = async() => {
  return lrcInit()
}

/**
 * set lyric
 * @param lyric lyric str
 * @param translation lyric translation
 */
const handleSetLyric = async(lyric: string, translation = '', romalrc = '', timedLyric = '') => {
  lrcSetLyric(lyric, translation, romalrc)
  void setStatusBarLyric(lyric, translation, romalrc, timedLyric)
  await setDesktopLyric(lyric, translation, romalrc)
  if (settingState.setting['player.isShowBluetoothFullLyric']) {
    void updateNowPlayingTitles({
      lyric,
    })
  }
}

/**
 * play lyric
 * @param time play time
 */
export const handlePlay = (time: number) => {
  lrcPlay(time)
  void syncStatusBarLyricPlayback()
  void playDesktopLyric(time)
}

export const syncPosition = (seconds: number) => {
  if (!playerState.isPlay || !Number.isFinite(seconds) || seconds < 0) return
  const time = seconds * 1000
  if (lrcSyncClock(time)) {
    void syncStatusBarLyricPlayback()
    void playDesktopLyric(time)
  }
}

export const seek = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return
  lyricPlayRequest++
  const time = seconds * 1000
  if (playerState.isPlay) {
    handlePlay(time)
  } else {
    // 用解析器自身的时间偏移定位并停在这一句，暂停选句后重新打开仍能读到它。
    lrcPlay(time)
    lrcPause()
  }
}

/**
 * pause lyric
 */
export const pause = () => {
  lyricPlayRequest++
  lrcPause()
  void syncStatusBarLyricPlayback()
  void pauseDesktopLyric()
}

/**
 * stop lyric
 */
export const stop = () => {
  pause()
  void handleSetLyric('')
}

/**
 * set playback rate
 * @param playbackRate playback rate
 */
export const setPlaybackRate = async(playbackRate: number) => {
  lrcSetPlaybackRate(playbackRate)
  setStatusBarLyricOptions()
  await setDesktopLyricPlaybackRate(playbackRate)
  if (playerState.isPlay) play()
}

/**
 * toggle show translation
 * @param isShowTranslation is show translation
 */
export const toggleTranslation = async(isShowTranslation: boolean) => {
  lrcToggleTranslation(isShowTranslation)
  setStatusBarLyricOptions()
  await toggleDesktopLyricTranslation(isShowTranslation)
  followPlaybackPosition()
}

/**
 * toggle show roma lyric
 * @param isShowLyricRoma is show roma lyric
 */
export const toggleRoma = async(isShowLyricRoma: boolean) => {
  lrcToggleRoma(isShowLyricRoma)
  setStatusBarLyricOptions()
  await toggleDesktopLyricRoma(isShowLyricRoma)
  followPlaybackPosition()
}

let lyricPlayRequest = 0
export const play = () => {
  const request = ++lyricPlayRequest
  void getPosition().then((position) => {
    if (request == lyricPlayRequest) handlePlay(position * 1000)
  }).catch(() => {})
}

const followPlaybackPosition = () => {
  if (playerState.isPlay) play()
  else seek(playerState.progress.nowPlayTime)
}


export const setLyric = async() => {
  if (!playerState.musicInfo.id) return
  if (playerState.musicInfo.lrc) {
    let tlrc = ''
    let rlrc = ''
    if (playerState.musicInfo.tlrc) tlrc = playerState.musicInfo.tlrc
    if (playerState.musicInfo.rlrc) rlrc = playerState.musicInfo.rlrc
    await handleSetLyric(playerState.musicInfo.lrc, tlrc, rlrc, playerState.musicInfo.lxlrc ?? '')
  }

  followPlaybackPosition()
}
