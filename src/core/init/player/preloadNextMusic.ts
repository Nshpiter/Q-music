import { getMusicUrl } from '@/core/music'
import { getNextPlayMusicInfo, resetRandomNextMusicInfo } from '@/core/player/player'
import { checkUrl } from '@/utils/request'
import playerState from '@/store/player/state'
import { isCached } from '@/plugins/player/utils'


const newPreload = () => ({ isLoading: false, preProgress: 0, info: null as LX.Player.PlayMusicInfo | null })
let preloadMusicInfo = newPreload()
const resetPreloadInfo = () => {
  preloadMusicInfo = newPreload()
}
const preloadNextMusicUrl = async(curTime: number) => {
  const task = preloadMusicInfo
  if (task.isLoading || curTime - task.preProgress < 3) return
  task.isLoading = true
  try {
    const info = await getNextPlayMusicInfo()
    if (!info || task !== preloadMusicInfo) return
    task.info = info
    // 与正式播放一致：手动换过平台的歌曲按换过的平台预加载。
    const track = info.musicInfo
    const musicInfo = 'progress' in track || track.source == 'local' ? track : (track.meta.toggleMusicInfo ?? track)
    const url = await getMusicUrl({ musicInfo })
    if (!url || task !== preloadMusicInfo) return
    const [cached, available] = await Promise.all([isCached(url), checkUrl(url).then(() => true).catch(() => false)])
    if (!cached && !available && task === preloadMusicInfo) {
      await getMusicUrl({ musicInfo, isRefresh: true })
    }
  } catch {
    task.info = null
    task.preProgress = curTime
  } finally {
    task.isLoading = false
  }
}

export default () => {
  const setProgress = (time: number) => {
    if (!playerState.musicInfo.id) return
    preloadMusicInfo.preProgress = time
  }

  const handleSetPlayInfo = () => {
    resetPreloadInfo()
  }

  const handleConfigUpdated: typeof global.state_event.configUpdated = (keys, settings) => {
    if (!keys.includes('player.togglePlayMethod')) return
    if (!preloadMusicInfo.info || preloadMusicInfo.info.isTempPlay) return
    resetRandomNextMusicInfo()
    resetPreloadInfo()
    preloadMusicInfo.preProgress = playerState.progress.nowPlayTime
  }

  const handlePlayProgressChanged: typeof global.state_event.playProgressChanged = (progress) => {
    const duration = progress.maxPlayTime
    if (duration > 10 && duration - progress.nowPlayTime < 10 && !preloadMusicInfo.info) {
      void preloadNextMusicUrl(progress.nowPlayTime)
    }
  }

  let headId = playerState.tempPlayList[0]?.tempId
  global.state_event.on('playTempPlayListChanged', list => {
    const nextId = list[0]?.tempId
    if (nextId === headId) return
    headId = nextId
    resetPreloadInfo()
  })
  global.app_event.on('setProgress', setProgress)
  global.app_event.on('musicToggled', handleSetPlayInfo)
  global.state_event.on('configUpdated', handleConfigUpdated)
  global.state_event.on('playProgressChanged', handlePlayProgressChanged)
}
