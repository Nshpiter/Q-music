import { handlePlaybackFailure, setMusicUrl } from '@/core/player/player'
import { setStatusText, setIsPlayPending } from '@/core/player/playStatus'
import { playbackRecovery } from '@/core/player/recovery'
import { getPosition, isEmpty, setPause } from '@/plugins/player'
import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import { setMusicInfo } from '@/core/player/playInfo'
import { excludeFailedUserApiUrl } from '@/core/music/userApiFallback'
import { removeMusicUrl } from '@/utils/data'
import { parseIntervalSeconds, probeRemoteAudioStream, reconcileProbedQuality } from '@/utils/audioStreamProbe'
import { readAudioHeader } from '@/utils/nativeModules/utils'
import { withMusicRequestTimeout } from '@/utils/musicRequest'

const evictFailedPlaybackCache = () => {
  const current = playerState.playMusicInfo.musicInfo
  const quality = playerState.musicInfo.quality
  const providerId = playerState.musicInfo.apiSourceId ? playerState.musicInfo.apiSourceId : undefined
  const streamUrl = playerState.musicInfo.streamUrl ?? ''
  if (/^https?:\/\//i.test(streamUrl)) excludeFailedUserApiUrl(streamUrl, providerId)
  if (!current || 'progress' in current || current.source === 'local' || !quality) return
  const target = current.meta.toggleMusicInfo ?? current
  void removeMusicUrl(target, quality, providerId)
  if (providerId) void removeMusicUrl(target, quality)
}


export default () => {
  const failedStreams = new Set<string>()
  let retryDeadline = 0
  let recoveryToken = playbackRecovery.token()
  let interrupted = false
  let currentResource: (() => boolean) | undefined
  let bufferStarted: number | undefined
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
  const clearLoadingTimeout = () => {
    if (loadingTimeout == null) return
    BackgroundTimer.clearTimeout(loadingTimeout)
    loadingTimeout = null
  }

  let stabilityTimer: number | null = null
  let playbackRun = 0
  const endPlaybackRun = () => {
    playbackRun++
    if (stabilityTimer != null) BackgroundTimer.clearTimeout(stabilityTimer)
    stabilityTimer = null
  }

  const checkStablePlayback = (checksLeft = 3) => {
    if (stabilityTimer != null) return
    const run = playbackRun
    const start = playerState.progress.nowPlayTime
    stabilityTimer = BackgroundTimer.setTimeout(() => {
      if (run != playbackRun || playbackRecovery.isCancelled() || (currentResource && !currentResource())) return
      const confirm = (position: number) => {
        if (run != playbackRun || playbackRecovery.isCancelled() || (currentResource && !currentResource())) return
        if (!Number.isFinite(position) || position < start + 1) {
          stabilityTimer = null
          // 原生可能先报告 Playing，随后既不推进进度也不再通知缓冲。
          if (checksLeft > 1) checkStablePlayback(checksLeft - 1)
          else handleError()
          return
        }
        failedStreams.clear()
        retryDeadline = 0
        playbackRecovery.resetFailures()
      }
      // 熄屏时界面不轮询进度，需要用原生进度确认这一次确实恢复了播放。
      const progress = playerState.progress.nowPlayTime
      if (progress >= start + 1) confirm(progress)
      else {
        void withMusicRequestTimeout(getPosition(), 2000, 'position timeout')
          .then(confirm, () => { confirm(playerState.progress.nowPlayTime) })
      }
    }, 5000)
  }

  const handleError = () => {
    if (interrupted || (currentResource && !currentResource())) return
    if (global.lx.isPlayedStop || playbackRecovery.isCancelled() || global.lx.gettingUrlId) return
    const music = playerState.playMusicInfo.musicInfo
    if (!music) return
    endPlaybackRun()
    clearLoadingTimeout()
    if (!('progress' in music) && music.offlinePlayback) {
      if (!isEmpty()) void setPause().catch(() => {})
      handlePlaybackFailure(global.i18n.t('play_history_offline_missing'))
      return
    }
    evictFailedPlaybackCache()
    const stream = playerState.musicInfo.streamUrl ?? ''
    const now = Date.now()
    if (!retryDeadline) retryDeadline = now + 100_000
    // 同一地址只刷新一次；其余候选共享时限，允许依次检查第 4 个及后续音源。
    if (!failedStreams.has(stream) && now < retryDeadline) {
      failedStreams.add(stream)
      // 已有的播放进度可用于恢复。失效播放器的 getPosition 可能永远不返回。
      setMusicUrl(music, true)
    } else {
      if (!isEmpty()) void setPause().catch(() => {})
      handlePlaybackFailure()
    }
  }

  const startLoadingTimeout = () => {
    if (loadingTimeout != null) return
    const token = playbackRecovery.token()
    const timer = BackgroundTimer.setTimeout(() => {
      if (loadingTimeout != timer) return
      loadingTimeout = null
      if (playbackRecovery.isCurrent(token)) handleError()
    }, 14000)
    loadingTimeout = timer
  }

  const handleLoadstart = (isCurrent?: () => boolean, resume = false) => {
    if (isCurrent) {
      if (!isCurrent()) return
      // 只从提交新资源计到首次 Playing，不计恢复播放和中途重新缓冲。
      bufferStarted = resume ? undefined : Date.now()
      endPlaybackRun()
      clearLoadingTimeout()
      interrupted = false
      currentResource = isCurrent
      const token = playbackRecovery.token()
      if (token != recoveryToken) {
        recoveryToken = token
        failedStreams.clear()
        retryDeadline = 0
      }
    }
    if (interrupted || global.lx.isPlayedStop || playbackRecovery.isCancelled() || (currentResource && !currentResource())) return
    setIsPlayPending(true)
    startLoadingTimeout()
    setStatusText(global.i18n.t('player__loading'))
  }

  const handlePlaying = () => {
    if (playbackRecovery.isCancelled() || (currentResource && !currentResource())) return
    if (bufferStarted != null) {
      const elapsed = Date.now() - bufferStarted
      bufferStarted = undefined
      setMusicInfo({ routeBufferMs: Math.max(0, elapsed) })
    }
    interrupted = false
    setIsPlayPending(false)
    checkStablePlayback()
    setStatusText('')
    clearLoadingTimeout()
    runStreamQualityProbe()
  }

  const handleWaiting = () => {
    if (interrupted || global.lx.isPlayedStop || playbackRecovery.isCancelled() || (currentResource && !currentResource())) return
    setIsPlayPending(true)
    startLoadingTimeout()
    endPlaybackRun()
    setStatusText(global.i18n.t('player__buffering'))
  }

  const handlePause = (audioInterrupted: boolean) => {
    endPlaybackRun()
    if (audioInterrupted || playbackRecovery.isCancelled()) bufferStarted = undefined
    if (audioInterrupted) {
      interrupted = true
      setIsPlayPending(false)
    }
    // 切换资源时原生会短暂上报 Ready/Paused，只有真正暂停才撤销等待。
    if (interrupted || playbackRecovery.isCancelled() || !playerState.isPlayPending) clearLoadingTimeout()
  }

  const handleSetPlayInfo = () => {
    endPlaybackRun()
    failedStreams.clear()
    retryDeadline = 0
    currentResource = undefined
    bufferStarted = undefined
    interrupted = false
    probedStreamUrl = ''
    cancelStreamProbe()
    clearLoadingTimeout()
  }

  const handleRetainedResource = (isCurrent: () => boolean) => {
    if (!isCurrent()) return
    bufferStarted = undefined
    currentResource = isCurrent
    clearLoadingTimeout()
  }

  // const handlePlayedStop = () => {
  //   clearDelayNextTimeout()
  //   clearLoadingTimeout()
  // }


  global.app_event.on('playerLoadstart', handleLoadstart)
  global.app_event.on('playerResourceRetained', handleRetainedResource)
  // global.app_event.on('playerLoadeddata', handleLoadeddata)
  // global.app_event.on('playerCanplay', handleCanplay)
  global.app_event.on('playerPlaying', handlePlaying)
  global.app_event.on('playerWaiting', handleWaiting)
  global.app_event.on('playerPause', handlePause)
  global.app_event.on('playerError', handleError)
  global.app_event.on('musicToggled', handleSetPlayInfo)
}
