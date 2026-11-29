import { Platform } from 'react-native'
import { setStatusBarLyric, syncStatusBarLyricPlayback, setStatusBarLyricOptions } from './statusBarLyric'
import {
  play as lrcPlay,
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
const handleSetLyric = async(lyric: string, translation = '', romalrc = '') => {
  lrcSetLyric(lyric, translation, romalrc)
  void setStatusBarLyric(lyric, translation, romalrc)
  if (Platform.OS == 'android') await setDesktopLyric(lyric, translation, romalrc)
  if (Platform.OS == 'android' && settingState.setting['player.isShowBluetoothFullLyric']) {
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
  if (Platform.OS == 'android') void playDesktopLyric(time)
}

/**
 * pause lyric
 */
export const pause = () => {
  lyricPlayRequest++
  lrcPause()
  void syncStatusBarLyricPlayback()
  if (Platform.OS == 'android') void pauseDesktopLyric()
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
  if (Platform.OS == 'android') await setDesktopLyricPlaybackRate(playbackRate)
  if (playerState.isPlay) play()
}

/**
 * toggle show translation
 * @param isShowTranslation is show translation
 */
export const toggleTranslation = async(isShowTranslation: boolean) => {
  lrcToggleTranslation(isShowTranslation)
  setStatusBarLyricOptions()
  if (Platform.OS == 'android') await toggleDesktopLyricTranslation(isShowTranslation)
  if (playerState.isPlay) play()
}

/**
 * toggle show roma lyric
 * @param isShowLyricRoma is show roma lyric
 */
export const toggleRoma = async(isShowLyricRoma: boolean) => {
  lrcToggleRoma(isShowLyricRoma)
  setStatusBarLyricOptions()
  if (Platform.OS == 'android') await toggleDesktopLyricRoma(isShowLyricRoma)
  if (playerState.isPlay) play()
}

let lyricPlayRequest = 0
export const play = () => {
  const request = ++lyricPlayRequest
  void getPosition().then((position) => {
    if (request == lyricPlayRequest) handlePlay(position * 1000)
  }).catch(() => {})
}


export const setLyric = async() => {
  if (!playerState.musicInfo.id) return
  if (playerState.musicInfo.lrc) {
    let tlrc = ''
    let rlrc = ''
    if (playerState.musicInfo.tlrc) tlrc = playerState.musicInfo.tlrc
    if (playerState.musicInfo.rlrc) rlrc = playerState.musicInfo.rlrc
    await handleSetLyric(playerState.musicInfo.lrc, tlrc, rlrc)
  }

  if (playerState.isPlay) play()
}
