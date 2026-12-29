import { onBeforeUnmount } from '@common/utils/vueTools'
import { playHistory } from '@renderer/core/playHistory'
import { musicInfo, playMusicInfo } from '@renderer/store/player/state'

export default () => {
  let lastPlay: { key: string, failed: boolean } | null = null
  const changed = () => { lastPlay = null }
  const record = (failed: boolean) => {
    const current = playMusicInfo.musicInfo
    if (!current || current.id != musicInfo.id) return
    const track = 'progress' in current ? current.metadata.musicInfo : current.source == 'local' ? current.offlineOrigin ?? current : current
    const key = `${track.source}:${track.id}`
    if (lastPlay?.key == key && (!lastPlay.failed || failed)) return
    const currentPlay = { key, failed }
    lastPlay = currentPlay
    const save = failed ? playHistory.recordFailure(track) : playHistory.record(track)
    void save.catch(() => { if (lastPlay === currentPlay) changed() })
  }
  const playing = () => { record(false) }
  const failed = () => { record(true) }
  window.app_event.on('musicToggled', changed)
  window.app_event.on('playerEnded', changed)
  window.app_event.on('playerPlaying', playing)
  window.app_event.on('playbackFailed', failed)
  onBeforeUnmount(() => {
    window.app_event.off('musicToggled', changed)
    window.app_event.off('playerEnded', changed)
    window.app_event.off('playerPlaying', playing)
    window.app_event.off('playbackFailed', failed)
  })
}
