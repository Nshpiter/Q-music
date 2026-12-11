import { buildCookieHeader, getQQCredentials } from './cookies'
import { assertAccountSession, fail, openAccountSession, qqRequest, type AccountSession } from './requests'

export interface QQPlaybackIdentity {
  key: string
  songMid: string
  numericSongId: string
  mediaId: string
}

export const QQ_MIN_REPORT_SECONDS = 5
const QQ_REPORT_TIMEOUT_MS = 10_000

let qqPlaybackGuid = ''
const numericIdCache = new Map<string, string>()

const randomDigits = (length: number) => Array.from({ length }, () => Math.floor(Math.random() * 10)).join('')

// 身份始终来自播放队列中的 QQ 音乐原始曲目，不回传本地文件或其他平台歌曲。
export const originalQQPlaybackIdentity = (music: LX.Player.PlayMusic | null): QQPlaybackIdentity | null => {
  if (!music || 'progress' in music || music.source != 'tx') return null
  const songMid = String(music.meta.songId ?? '').trim()
  if (!/^[a-zA-Z0-9]{1,64}$/.test(songMid)) return null
  const metaNumeric = String((music.meta as { songid?: string | number }).songid ?? '').trim()
  const numericSongId = /^\d+$/.test(songMid) ? songMid : /^\d+$/.test(metaNumeric) ? metaNumeric : ''
  const mediaId = String((music.meta as { strMediaMid?: string }).strMediaMid ?? '').trim()
  return { key: music.id, songMid, numericSongId, mediaId }
}

export const openQQPlaybackSession = async() => openAccountSession('tx')

export const clearQQNumericIdCache = () => {
  numericIdCache.clear()
}

export const resolveQQNumericSongId = async(
  session: AccountSession,
  identity: QQPlaybackIdentity,
  signal?: AbortSignal,
): Promise<string> => {
  if (identity.numericSongId && /^\d+$/.test(identity.numericSongId)) return identity.numericSongId
  const cached = numericIdCache.get(identity.songMid)
  if (cached) return cached
  const result = await qqRequest(session, {
    detail: {
      module: 'music.pf_song_detail_svr',
      method: 'get_song_detail_yqq',
      param: { song_type: 0, song_mid: identity.songMid },
    },
  }, signal, 19)
  const numericId = String(result.detail?.data?.track_info?.id ?? '').trim()
  if (!/^\d+$/.test(numericId)) fail('unavailable')
  if (numericIdCache.size >= 200) {
    const oldest = numericIdCache.keys().next().value
    if (oldest) numericIdCache.delete(oldest)
  }
  numericIdCache.set(identity.songMid, numericId)
  return numericId
}

// 对齐 PC 端 QQ 音乐官方播放回传接口，用于同步“最近播放”与听歌偏好。
export const reportQQPlaybackStart = async(
  session: AccountSession,
  identity: QQPlaybackIdentity,
  playedSeconds: number,
  startedAtSec = Math.floor(Date.now() / 1000),
) => {
  if (session.provider != 'tx' || !Number.isFinite(playedSeconds) || playedSeconds < QQ_MIN_REPORT_SECONDS) return
  await assertAccountSession(session)
  const { uin } = getQQCredentials(session.cookies)
  if (!uin) fail('login_required')

  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, QQ_REPORT_TIMEOUT_MS)
  try {
    const songId = await resolveQQNumericSongId(session, identity, controller.signal)
    await assertAccountSession(session)

    const cookieGuid = String(session.cookies.pgv_pvid ?? '').trim()
    const guid = /^\d{6,}$/.test(cookieGuid) ? cookieGuid : (qqPlaybackGuid ||= randomDigits(10))

    const params = new URLSearchParams({
      Count: '1',
      Fqq: uin,
      Fguid: guid,
      Ffromtag1: '10050',
      Ffromtag2: songId,
      Fsong_id: songId,
      Fplay_time: String(Math.max(0, Math.floor(playedSeconds))),
      Fstart_time: String(Math.max(0, Math.floor(startedAtSec))),
      Ftype: identity.mediaId ? '3' : '1',
      Fversion: '1',
      Fid1: '0',
    })
    const url = `https://stat6.y.qq.com/pc/fcgi-bin/cgi_music_webreport.fcg?${params.toString()}`
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      headers: {
        Referer: 'https://y.qq.com/',
        Cookie: buildCookieHeader(session.cookies),
      },
      signal: controller.signal,
    })
    if (response.status == 401 || response.status == 403) fail('login_required')
    if (!response.ok) fail('unavailable')
    const text = await response.text()
    if (/(?:input\s+id|login\s*(?:required|invalid)|invalid\s*(?:uin|user))/i.test(text)) fail('login_required')
    if (/(?:error|failed?)/i.test(text)) fail('unavailable')
  } catch (error) {
    if (controller.signal.aborted) fail('network')
    throw error
  } finally {
    clearTimeout(timer)
  }
}
