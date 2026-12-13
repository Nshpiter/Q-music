import { handlePlaybackFailure, setMusicUrl } from '@/core/player/player'
import { setStatusText, setIsPlayPending } from '@/core/player/playStatus'
import { playbackRecovery } from '@/core/player/recovery'
import { getPosition, isEmpty, setStop } from '@/plugins/player'
import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import { setNowPlayTime } from '@/core/player/progress'
import { setMusicInfo } from '@/core/player/playInfo'
import { excludeFailedUserApiUrl } from '@/core/music/userApiFallback'
import { removeMusicUrl } from '@/utils/data'
import { parseIntervalSeconds, probeRemoteAudioStream, reconcileProbedQuality } from '@/utils/audioStreamProbe'
import { readAudioHeader } from '@/utils/nativeModules/utils'

const evictFailedPlaybackCache = () => {
  const current = playerState.playMusicInfo.musicInfo
  const quality = playerState.musicInfo.quality
  const providerId = playerState.musicInfo.apiSourceId ? playerState.musicInfo.apiSourceId : undefined
  excludeFailedUserApiUrl(playerState.musicInfo.apiSourceUrl ?? '', providerId)
  if (!current || 'progress' in current || current.source === 'local' || !quality) return
  const target = current.meta.toggleMusicInfo ?? current
  void removeMusicUrl(target, quality, providerId)
  if (providerId) void removeMusicUrl(target, quality)
}


export default () => {
  let retryNum = 0
  let prevTimeoutId: string | null = null
  let probeController: AbortController | null = null
  let probedStreamUrl = ''

  const cancelStreamProbe = () => {
    probeController?.abort()
    probeController = null
  }

  const runStreamQualityProbe = () => {
    const streamUrl = playerState.musicInfo.streamUrl ?? ''
    const currentId = playerState.musicInfo.id
    if (!currentId || !/^https?:\/\//i.test(streamUrl) || probedStreamUrl === `${currentId}:${streamUrl}`) return
    const playTrack = playerState.playMusicInfo.musicInfo
    if (!playTrack || 'progress' in playTrack || playTrack.source === 'local') return
    cancelStreamProbe()
    probedStreamUrl = `${currentId}:${streamUrl}`
    const controller = new AbortController()
    probeController = controller
    void probeRemoteAudioStream(streamUrl, {
      readHeader: readAudioHeader,
      durationSec: parseIntervalSeconds(playTrack.interval) ?? (playerState.progress.maxPlayTime > 0 ? playerState.progress.maxPlayTime : undefined),
      fallbackQuality: playerState.musicInfo.quality ?? undefined,
      signal: controller.signal,
    }).then(inspected => {
      if (controller.signal.aborted || playerState.musicInfo.id !== currentId || playerState.musicInfo.streamUrl !== streamUrl || !inspected) return
      setMusicInfo({
        streamSpec: inspected.spec,
        quality: reconcileProbedQuality(inspected.quality, playerState.musicInfo.quality),
      })
    })
  }

  let loadingTimeout: number | null = null
  const startLoadingTimeout = () => {
    // console.log('start load timeout')
    clearLoadingTimeout()
    const token = playbackRecovery.token()
    loadingTimeout = BackgroundTimer.setTimeout(() => {
      if (!playbackRecovery.isCurrent(token) || global.lx.isPlayedStop) return
      // if (global.lx.isPlayedStop) {
      //   prevTimeoutId = null
      //   setStatusText('')
      //   return
      // }

      // 如果加载超时，则拉黑并清掉失效缓存后刷新URL
      evictFailedPlaybackCache()
      if (prevTimeoutId == playerState.musicInfo.id) {
        prevTimeoutId = null
        handlePlaybackFailure()
      } else {
        prevTimeoutId = playerState.musicInfo.id
        if (playerState.playMusicInfo.musicInfo) setMusicUrl(playerState.playMusicInfo.musicInfo, true)
      }
    }, 14000)
  }
  const clearLoadingTimeout = () => {
    if (!loadingTimeout) return
    // console.log('clear load timeout')
    BackgroundTimer.clearTimeout(loadingTimeout)
    loadingTimeout = null
  }

  const handleLoadstart = () => {
    console.log('handleLoadstart', playerState.isPlay)
    if (global.lx.isPlayedStop || playbackRecovery.isCancelled()) return
    setIsPlayPending(true)
    startLoadingTimeout()
    setStatusText(global.i18n.t('player__loading'))
  }

  // const handleLoadeddata = () => {
  //   setStatusText(global.i18n.t('player__loading'))
  // }

  // const handleCanplay = () => {
  //   setStatusText('')
  // }

  const handlePlaying = () => {
    if (playbackRecovery.isCancelled()) return
    setIsPlayPending(false)
    playbackRecovery.resetFailures()
    setStatusText('')
    clearLoadingTimeout()
    runStreamQualityProbe()
  }

  const handleEmpied = () => {
    clearLoadingTimeout()
  }

  const handleWating = () => {
    if (playbackRecovery.isCancelled()) return
    setIsPlayPending(true)
    startLoadingTimeout()
    setStatusText(global.i18n.t('player__buffering'))
  }

  const handleError = () => {
    if (!playerState.musicInfo.id) return
    clearLoadingTimeout()
    if (global.lx.isPlayedStop || playbackRecovery.isCancelled()) return
    if (playerState.playMusicInfo.musicInfo && retryNum < 2) { // 若音频URL无效则拉黑死链并无感换源重取
      evictFailedPlaybackCache()
      let musicInfo = playerState.playMusicInfo.musicInfo
      const token = playbackRecovery.token()
      retryNum++
      void getPosition().then((position) => {
        if (playbackRecovery.isCurrent(token) && position) setNowPlayTime(position)
      }).catch(() => {}).finally(() => {
        // console.log(this.retryNum)
        if (!playbackRecovery.isCurrent(token) || playerState.playMusicInfo.musicInfo !== musicInfo) return
        setMusicUrl(playerState.playMusicInfo.musicInfo, true)
        setStatusText(global.i18n.t('player__refresh_url'))
      })
      return
    }
    if (!isEmpty()) void setStop()

    handlePlaybackFailure()
  }

  const handleSetPlayInfo = () => {
    retryNum = 0
    prevTimeoutId = null
    probedStreamUrl = ''
    cancelStreamProbe()
    clearLoadingTimeout()
  }

  // const handlePlayedStop = () => {
  //   clearDelayNextTimeout()
  //   clearLoadingTimeout()
  // }


  global.app_event.on('playerLoadstart', handleLoadstart)
  // global.app_event.on('playerLoadeddata', handleLoadeddata)
  // global.app_event.on('playerCanplay', handleCanplay)
  global.app_event.on('playerPlaying', handlePlaying)
  global.app_event.on('playerWaiting', handleWating)
  global.app_event.on('playerEmptied', handleEmpied)
  global.app_event.on('playerPause', clearLoadingTimeout)
  global.app_event.on('playerError', handleError)
  global.app_event.on('musicToggled', handleSetPlayInfo)
}
