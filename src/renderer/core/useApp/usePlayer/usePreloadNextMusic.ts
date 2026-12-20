import { onBeforeUnmount, watch } from '@common/utils/vueTools'
import { onTimeupdate, getCurrentTime, getPlaybackRate, endCrossfade, canCrossfade } from '@renderer/plugins/player'
import { playProgress } from '@renderer/store/player/playProgress'
import { isPlay, musicInfo, tempPlayList } from '@renderer/store/player/state'
// import { getList } from '@renderer/store/utils'
import { getNextPlayMusicInfo, getPlaybackTarget, playNext, preparePlaybackHandoff, resetRandomNextMusicInfo } from '@renderer/core/player'
import { getMusicUrl, type MusicUrlResolvedInfo } from '@renderer/core/music'
import { appSetting } from '@renderer/store/setting'

let audio: HTMLAudioElement
let cancelProbe: (() => void) | null = null
const initAudio = () => {
  if (audio) return
  audio = new Audio()
  audio.controls = false
  audio.preload = 'auto'
  audio.crossOrigin = 'anonymous'
  audio.muted = true
  audio.volume = 0
}
type ProbeResult = 'ready' | 'invalid' | 'retry' | 'cancelled'
const checkMusicUrl = async(url: string): Promise<ProbeResult> => {
  initAudio()
  cancelProbe?.()
  return new Promise((resolve) => {
    const finish = (result: ProbeResult) => {
      clearTimeout(timer)
      cancelProbe = null
      audio.removeEventListener('error', handleErr)
      audio.removeEventListener('canplay', handlePlay)
      resolve(result)
    }
    const handleErr = () => {
      const code = audio.error?.code
      if (code === 1) finish('cancelled')
      else if (code === 2) finish('retry')
      else finish('invalid')
    }
    const handlePlay = () => { finish('ready') }
    const timer = setTimeout(() => { finish('retry') }, 8000)
    cancelProbe = () => { finish('cancelled') }
    audio.addEventListener('error', handleErr)
    audio.addEventListener('canplay', handlePlay)
    audio.src = url
  })
}

const preloadMusicInfo = {
  isLoading: false,
  preProgress: 0,
  info: null as LX.Player.PlayMusicInfo | null,
  ready: false,
}
let revision = 0
let pendingUrl: AbortController | undefined
const resetPreloadInfo = () => {
  ++revision
  pendingUrl?.abort()
  pendingUrl = undefined
  cancelProbe?.()
  if (audio?.hasAttribute('src')) {
    audio.removeAttribute('src')
    audio.load()
  }
  preloadMusicInfo.ready = false
  preloadMusicInfo.preProgress = 0
  preloadMusicInfo.info = null
  preloadMusicInfo.isLoading = false
}
const preloadNextMusicUrl = async(curTime: number) => {
  if (preloadMusicInfo.isLoading || curTime - preloadMusicInfo.preProgress < 3) return
  preloadMusicInfo.isLoading = true
  const token = revision
  console.log('preload next music url')
  preloadMusicInfo.preProgress = curTime
  const info = await getNextPlayMusicInfo().catch(() => null)
  if (token !== revision) return
  if (info) {
    preloadMusicInfo.info = info
    const target = getPlaybackTarget(info.musicInfo)
    const controller = new AbortController()
    pendingUrl = controller
    const excludedUrls = new Set<string>()
    const handoff = preparePlaybackHandoff(info.musicInfo)
    for (const isRefresh of [false, true]) {
      let resolved: MusicUrlResolvedInfo | undefined
      let saveCache: (() => void) | undefined
      const requestOptions = {
        ...target.requestOptions,
        signal: controller.signal,
        excludedUrls,
        deferCacheWrite(save: () => void) { saveCache = save },
      }
      const url = await getMusicUrl({ ...target, requestOptions, isRefresh, onResolved(info) { resolved = info } }).catch(() => '')
      if (token !== revision) return
      if (!url || excludedUrls.has(url)) break
      const result = await checkMusicUrl(url)
      if (token !== revision) return
      if (result === 'cancelled') break
      if (result === 'ready') {
        saveCache?.()
        handoff(url, resolved)
        preloadMusicInfo.ready = true
        break
      }
      // 网络中断和超时也强刷一次，但不把临时故障当成地址失效。
      if (result === 'invalid') excludedUrls.add(url)
    }
    if (pendingUrl === controller) pendingUrl = undefined
  }
  preloadMusicInfo.isLoading = false
}

export default () => {
  const setProgress = (time: number) => {
    if (!musicInfo.id) return
    preloadMusicInfo.preProgress = time
  }

  const handleSetPlayInfo = () => {
    resetPreloadInfo()
  }
  const cancelPendingPreload = () => {
    if (preloadMusicInfo.isLoading) resetPreloadInfo()
  }

  watch(() => appSetting['player.togglePlayMethod'], () => {
    if (!preloadMusicInfo.info || preloadMusicInfo.info.isTempPlay) return
    resetRandomNextMusicInfo()
    resetPreloadInfo()
    preloadMusicInfo.preProgress = playProgress.nowPlayTime
  })
  watch(() => appSetting['player.crossfadeSeconds'], seconds => { if (!seconds) endCrossfade() })
  watch(() => tempPlayList[0], resetPreloadInfo)

  window.app_event.on('setProgress', setProgress)
  window.app_event.on('musicToggled', handleSetPlayInfo)
  window.app_event.on('pause', cancelPendingPreload)

  const rOnTimeupdate = onTimeupdate(() => {
    const time = getCurrentTime()
    const duration = playProgress.maxPlayTime
    const seconds = appSetting['player.crossfadeSeconds']
    const left = (duration - time) / getPlaybackRate()
    if (seconds > 0 && duration > seconds * 2 && left <= seconds && left > 0.15 && isPlay.value && !window.lx.isPlayedStop && preloadMusicInfo.ready && preloadMusicInfo.info?.musicInfo.id !== musicInfo.id && canCrossfade()) {
      preloadMusicInfo.ready = false
      void playNext(true, true)
      return
    }
    if (isPlay.value && !window.lx.isPlayedStop && duration > 10 && left < Math.max(10, seconds + 6) && !preloadMusicInfo.info) {
      void preloadNextMusicUrl(time)
    }
  })


  onBeforeUnmount(() => {
    resetPreloadInfo()
    endCrossfade()
    rOnTimeupdate()
    window.app_event.off('setProgress', setProgress)
    window.app_event.off('musicToggled', handleSetPlayInfo)
    window.app_event.off('pause', cancelPendingPreload)
  })
  return resetPreloadInfo
}
