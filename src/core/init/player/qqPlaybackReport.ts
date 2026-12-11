import BackgroundTimer from 'react-native-background-timer'
import playerState from '@/store/player/state'
import { getPosition } from '@/plugins/player'
import { getCurrentTrack, isTempTrack } from '@/plugins/player/playList'
import {
  QQ_MIN_REPORT_SECONDS,
  openQQPlaybackSession,
  originalQQPlaybackIdentity,
  reportQQPlaybackStart,
} from '@/core/musicAccount/qqPlaybackReport'

const MAX_ATTEMPTS = 2

const isAccountError = (error: unknown) => ['login_required', 'account_changed'].includes((error as Error)?.message)

export default () => {
  let current: {
    identity: NonNullable<ReturnType<typeof originalQQPlaybackIdentity>>
    session: ReturnType<typeof openQQPlaybackSession>
    startedAtSec: number
    seconds: number
    attempts: number
    started: boolean
    sending: boolean
    retryAt: number
    disabled: boolean
  } | null = null
  let timer: number | null = null
  let generation = 0
  const sampling = { active: false }
  let baseline: { trackId: string, position: number, at: number } | null = null

  const stop = () => {
    generation++
    baseline = null
    if (timer != null) BackgroundTimer.clearInterval(timer)
    timer = null
  }

  const sample = async() => {
    if (sampling.active) return
    sampling.active = true
    const version = generation
    try {
      const identity = originalQQPlaybackIdentity(playerState.playMusicInfo.musicInfo)
      if (!identity || identity.key != playerState.musicInfo.id) { stop(); return }
      const track = await getCurrentTrack()
      const position = await getPosition()
      const after = await getCurrentTrack()
      if (version != generation || !playerState.isPlay || identity.key != playerState.musicInfo.id) return
      if (!track || typeof track.id != 'string' || track.id != after?.id || track.musicId != identity.key || isTempTrack(track.id) || !Number.isFinite(position)) {
        baseline = null
        return
      }
      // 仅对有效在线播放回传官方记录，本地缓存不发起请求。
      if (typeof track.url != 'string' || !/^https?:\/\//i.test(track.url)) { stop(); return }
      if (!current || current.identity.key != identity.key) {
        const session = openQQPlaybackSession()
        void session.catch(() => {})
        current = {
          identity,
          session,
          startedAtSec: Math.floor(Date.now() / 1000),
          seconds: 0,
          attempts: 0,
          started: false,
          sending: false,
          retryAt: 0,
          disabled: false,
        }
      }
      const entry = current
      if (entry.disabled || entry.started || entry.attempts >= MAX_ATTEMPTS) { stop(); return }
      const now = performance.now()
      if (baseline?.trackId == track.id) {
        const elapsed = Math.max(0, (now - baseline.at) / 1000)
        const delta = position - baseline.position
        if (delta > 0 && delta <= elapsed * 4 + 1) entry.seconds += Math.min(delta, elapsed)
      }
      baseline = { trackId: track.id, position, at: now }
      if (entry.seconds < QQ_MIN_REPORT_SECONDS || entry.sending || now < entry.retryAt) return
      entry.sending = true
      entry.attempts++
      try {
        const session = await entry.session
        if (version != generation || current != entry) return
        await reportQQPlaybackStart(session, entry.identity, entry.seconds, entry.startedAtSec)
        entry.started = true
        if (current == entry) stop()
      } catch (error) {
        if (isAccountError(error)) {
          entry.disabled = true
          if (current == entry) stop()
        }
        entry.retryAt = performance.now() + 2000
      } finally {
        entry.sending = false
      }
    } catch {
      // eslint-disable-next-line require-atomic-updates
      if (version == generation) baseline = null
    } finally {
      sampling.active = false
    }
  }

  const start = () => {
    if (timer != null) return
    timer = BackgroundTimer.setInterval(() => {
      void sample()
    }, 1000)
    void sample()
  }

  const flush = () => {
    const entry = current
    if (!entry || entry.started || entry.disabled || entry.sending || entry.attempts >= MAX_ATTEMPTS || entry.seconds < QQ_MIN_REPORT_SECONDS) return
    entry.attempts++
    const seconds = entry.seconds
    void (async() => {
      const session = await entry.session
      await reportQQPlaybackStart(session, entry.identity, seconds, entry.startedAtSec)
      entry.started = true
    })().catch(() => {})
  }

  const reset = () => { flush(); stop(); current = null }
  global.app_event.on('playerPlaying', start)
  global.app_event.on('musicToggled', reset)
  global.app_event.on('playerEmptied', reset)
  global.app_event.on('stop', reset)
  global.app_event.on('playerPause', stop)
  global.app_event.on('pause', stop)
  global.app_event.on('playerWaiting', stop)
  global.app_event.on('playerError', stop)
  global.app_event.on('playerLoadstart', stop)
  global.app_event.on('playerEnded', reset)
  global.app_event.on('setProgress', () => { generation++; baseline = null })
}
