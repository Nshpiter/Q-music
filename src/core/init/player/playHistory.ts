import { playHistory } from '@/core/playHistory'
import playerState from '@/store/player/state'
import { withoutOfflinePlayback } from '@/utils/music'

export default () => {
  let lastPlay: { key: string, failed: boolean } | null = null
  const changed = () => { lastPlay = null }
  const record = (failed: boolean) => {
    const current = playerState.playMusicInfo.musicInfo
    if (!current || current.id != playerState.musicInfo.id) return
    const track = withoutOfflinePlayback('progress' in current ? current.metadata.musicInfo : current)
    const key = `${track.source}:${track.id}`
    if (lastPlay?.key == key && (!lastPlay.failed || failed)) return
    const currentPlay = { key, failed }
    lastPlay = currentPlay
    const save = failed ? playHistory.recordFailure(track) : playHistory.record(track)
    void save.catch(() => { if (lastPlay === currentPlay) changed() })
  }
  global.app_event.on('musicToggled', changed)
  global.app_event.on('playerPlaying', () => { record(false) })
  global.app_event.on('playbackFailed', () => { record(true) })
}
