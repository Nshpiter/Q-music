import { onBeforeUnmount } from '@common/utils/vueTools'
import { parseIntervalSeconds, probeRemoteAudioStream } from '@common/utils/audioStreamProbe'
import { useI18n } from '@renderer/plugins/i18n'
import { musicInfo, playMusicInfo, isPlayPending, playbackSourceInfo } from '@renderer/store/player/state'
import { playProgress } from '@renderer/store/player/playProgress'
import { setStop, isEmpty } from '@renderer/plugins/player'
import { retryMusicUrl, handlePlaybackFailure } from '@renderer/core/player'
import { playbackRecovery } from '@renderer/core/player/recovery'
import { setAllStatus } from '@renderer/store/player/action'

export default () => {
  const t = useI18n()
  let loadingToken: number | null = null
  let loadingUrl: string | undefined
  let loadingTimeout: NodeJS.Timeout | null = null
  let probeController: AbortController | null = null
  let probedStreamKey = ''

  const cancelStreamProbe = () => {
    probeController?.abort()
    probeController = null
  }

  const runStreamQualityProbe = () => {
    const sourceSnapshot = playbackSourceInfo.value
    const streamUrl = sourceSnapshot?.streamUrl ?? ''
    if (!sourceSnapshot || !/^https?:\/\//i.test(streamUrl)) return
    const streamKey = `${sourceSnapshot.musicKey}:${streamUrl}`
    if (probedStreamKey === streamKey) return
    const currentTrack = playMusicInfo.musicInfo
    const baseTrack = currentTrack ? ('progress' in currentTrack ? currentTrack.metadata.musicInfo : currentTrack) : null
    if (!baseTrack || baseTrack.source === 'local') return
    cancelStreamProbe()
    probedStreamKey = streamKey
    const controller = new AbortController()
    probeController = controller
    void probeRemoteAudioStream(streamUrl, {
      durationSec: parseIntervalSeconds(baseTrack.interval) ?? (playProgress.maxPlayTime > 0 ? playProgress.maxPlayTime : undefined),
      fallbackQuality: sourceSnapshot.quality ?? undefined,
      signal: controller.signal,
    }).then(inspected => {
      const latest = playbackSourceInfo.value
      if (controller.signal.aborted || !latest || latest.musicKey !== sourceSnapshot.musicKey || latest.streamUrl !== streamUrl || !inspected) return
      playbackSourceInfo.value = {
        ...latest,
        quality: inspected.quality,
        streamSpec: inspected.spec,
      }
    })
  }

  const clearLoadingTimeout = () => {
    if (loadingTimeout != null) clearTimeout(loadingTimeout)
    loadingTimeout = null
    loadingToken = null
    loadingUrl = undefined
  }

  const startLoadingTimeout = (networkTimeout: number) => {
    const token = playbackRecovery.token()
    const url = playbackSourceInfo.value?.streamUrl
    // 同一地址重复上报 waiting 时不延长等待，换到新地址则重新计时。
    if (loadingTimeout != null && loadingToken == token && loadingUrl == url) return
    clearLoadingTimeout()
    loadingToken = token
    loadingUrl = url
    const timeout = /^https?:\/\//i.test(url ?? '') ? networkTimeout : 25_000
    const timer = setTimeout(() => {
      if (timer !== loadingTimeout) return
      clearLoadingTimeout()
      if (window.lx.isPlayedStop || !playbackRecovery.isCurrent(token) || isEmpty() || url != playbackSourceInfo.value?.streamUrl) return
      if (playMusicInfo.musicInfo) retryMusicUrl(playMusicInfo.musicInfo)
    }, timeout)
    loadingTimeout = timer
  }

  const handleLoadstart = () => {
    if (window.lx.isPlayedStop || playbackRecovery.isCancelled() || isEmpty()) return
    isPlayPending.value = true
    startLoadingTimeout(10_000)
    setAllStatus(t('player__loading'))
  }

  const handleLoadeddata = () => {
    if (playbackRecovery.isCancelled()) return
    setAllStatus(t('player__loading'))
  }

  const discardPendingTiming = () => {
    const source = playbackSourceInfo.value
    if (source?.startupTiming && source.startupTiming.bufferMs == null) source.startupTiming = undefined
  }

  const handlePlaying = () => {
    if (playbackRecovery.isCancelled()) return
    const timing = playbackSourceInfo.value?.startupTiming
    if (timing && timing.bufferMs == null && playbackRecovery.isCurrent(timing.token) && !isEmpty()) {
      timing.bufferMs = Math.max(0, Date.now() - timing.resolvedAt)
    }
    isPlayPending.value = false
    playbackRecovery.resetFailures()
    setAllStatus('')
    clearLoadingTimeout()
    runStreamQualityProbe()
  }

  const handleMediaReset = () => {
    // 换地址也会异步派发旧资源的 pause/emptied，保留新资源的加载期限。
    if (isEmpty() || playbackRecovery.isCancelled()) clearLoadingTimeout()
  }

  const handleWaiting = () => {
    if (window.lx.isPlayedStop || playbackRecovery.isCancelled() || isEmpty()) return
    isPlayPending.value = true
    startLoadingTimeout(14_000)
    setAllStatus(t('player__buffering'))
  }

  const handleError = (errCode?: number) => {
    if (!musicInfo.id || isEmpty()) return
    discardPendingTiming()
    clearLoadingTimeout()
    if (window.lx.isPlayedStop || playbackRecovery.isCancelled()) return
    if (errCode !== 1 && playMusicInfo.musicInfo) {
      setAllStatus(t('player__refresh_url'))
      retryMusicUrl(playMusicInfo.musicInfo)
      return
    }

    setStop()
    handlePlaybackFailure()
  }

  const handleSetPlayInfo = () => {
    probedStreamKey = ''
    cancelStreamProbe()
    clearLoadingTimeout()
  }

  // const handlePlayedStop = () => {
  //   clearDelayNextTimeout()
  //   clearLoadingTimeout()
  // }


  window.app_event.on('playerLoadstart', handleLoadstart)
  window.app_event.on('playerLoadeddata', handleLoadeddata)
  window.app_event.on('playerPlaying', handlePlaying)
  window.app_event.on('playerWaiting', handleWaiting)
  window.app_event.on('playerEmptied', handleMediaReset)
  window.app_event.on('playerPause', handleMediaReset)
  window.app_event.on('playerError', handleError)
  window.app_event.on('setProgress', discardPendingTiming)
  window.app_event.on('musicToggled', handleSetPlayInfo)

  onBeforeUnmount(() => {
    cancelStreamProbe()
    clearLoadingTimeout()
    window.app_event.off('playerLoadstart', handleLoadstart)
    window.app_event.off('playerLoadeddata', handleLoadeddata)
    window.app_event.off('playerPlaying', handlePlaying)
    window.app_event.off('playerWaiting', handleWaiting)
    window.app_event.off('playerEmptied', handleMediaReset)
    window.app_event.off('playerPause', handleMediaReset)
    window.app_event.off('playerError', handleError)
    window.app_event.off('setProgress', discardPendingTiming)
    window.app_event.off('musicToggled', handleSetPlayInfo)
  })
}
