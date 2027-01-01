import { NativeModules } from 'react-native'
import { decodeName, toNewMusicInfo } from '@/utils'
import kwSongList from '@/utils/musicSdk/kw/songList'
import { buildCookieHeader, hasKuwoSession, KUWO_SESSION_FIELDS as sessionFields, readKuwoWebProfile } from './cookies'

type Row = Record<string, any>

const API = 'https://nplserver.kuwo.cn/pl.svc'
const PAGE_SIZE = 1000
let requestId = 0

const getCookieValue = (cookies: Record<string, string>, ...names: string[]) => {
  for (const name of names) {
    const value = cookies[name]
    if (typeof value == 'string' && value.trim()) return value.trim()
  }
  return ''
}

const safeDecode = (value: string): string => {
  if (!value) return ''
  let result = value
  for (let round = 0; round < 3; round++) {
    if (!/%[0-9a-fA-F]{2}/.test(result)) break
    try {
      const decoded = decodeURIComponent(result)
      if (decoded == result) break
      result = decoded
    } catch {
      break
    }
  }
  result = result
    .replace(/%u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
  try {
    result = decodeName(result)
  } catch {}
  return result
}

export interface KuwoLoginInfo {
  uid: string
  nickname: string
  avatar: string
}

const requestFields = ['userid', 'uid', ...sessionFields, 't3kwid', 'logintype']
const isId = (id: unknown) => (typeof id == 'string' || Number.isSafeInteger(id)) && /^[1-9]\d{0,19}$/.test(String(id))

export const kuwoIdentity = (cookies: Record<string, string>) => JSON.stringify([
  getCookieValue(cookies, 'userid', 'uid'), ...sessionFields.map(name => getCookieValue(cookies, name)),
])

const toLoginInfo = (uid: string, rawName: string, rawAvatar: string): KuwoLoginInfo => {
  const avatar = safeDecode(rawAvatar).replace(/^(?:http:)?\/\//i, 'https://')
  return {
    uid,
    nickname: safeDecode(rawName) || `酷我用户 ${uid}`,
    avatar: /^https:\/\/(?:[\w-]+\.)+kuwo\.cn\//i.test(avatar) ? avatar : '',
  }
}

export const getKuwoLoginInfo = (cookies: Record<string, string>): KuwoLoginInfo | null => {
  const uid = getCookieValue(cookies, 'userid', 'uid')
  if (cookies.uid && cookies.userid && cookies.uid !== cookies.userid) return null
  if (!/^[1-9]\d{2,19}$/.test(uid) || !hasKuwoSession(cookies)) return null
  return toLoginInfo(uid, getCookieValue(cookies, 'uname3', 'username', 'nickName'), getCookieValue(cookies, 'pic3', 'pic'))
}

export const getKuwoWebLogin = async(cookies: Record<string, string>) => {
  const profile = await readKuwoWebProfile()
  if (!profile || [cookies.userid, cookies.uid].some(id => id && id != '0' && id != profile.uid)) return null
  return toLoginInfo(profile.uid, profile.nickname, profile.avatar)
}

export const isKuwoCookieValid = (cookies: Record<string, string>): boolean => Boolean(getKuwoLoginInfo(cookies))

const requestKuwoJson = async(query: string, cookies?: Record<string, string>, signal?: AbortSignal): Promise<Row> => {
  if (signal?.aborted) throw new Error('cancelled')
  const id = String(++requestId)
  const bridge = NativeModules.MusicCredentialModule
  const cancel = () => { bridge.cancelKuwoPlaylistPage(id) }
  const selected: Record<string, string> = {}
  if (cookies) {
    if (!isKuwoCookieValid(cookies)) throw new Error('login_required')
    for (const key of requestFields) {
      const value = cookies[key]
      if (value && /^[!-:<-~]{1,4096}$/.test(value)) selected[key] = value
    }
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const raw: string = await bridge.getKuwoPlaylistPage(id, `${API}?${query}`, buildCookieHeader(selected))
    if (signal?.aborted) throw new Error('cancelled')
    const body = JSON.parse(raw)
    if (body?.result !== 'ok') throw new Error('unavailable')
    return body as Row
  } catch (error) {
    if (signal?.aborted) throw new Error('cancelled')
    const code = (error as { code?: string })?.code
    if (code && ['login_required', 'network', 'restricted'].includes(code)) throw new Error(code)
    throw new Error('unavailable')
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

export const verifyKuwoCookie = async(cookies: Record<string, string>, signal?: AbortSignal): Promise<KuwoLoginInfo> => {
  const info = getKuwoLoginInfo(cookies)
  if (!info) throw new Error('login_required')
  const body = await requestKuwoJson(`op=getlistbyuid&bigid=1&uid=${info.uid}&encode=utf8&pn=0&rn=1`, cookies, signal)
  if (!Array.isArray(body.plist)) throw new Error('unavailable')
  if (body.uid != null && String(body.uid) != info.uid) throw new Error('account_changed')
  return info
}

export interface KuwoPlaylist {
  id: string
  name: string
  cover: string
  count: number
  kind: 'created' | 'favorite'
}

const normalizeCover = (value: unknown): string => {
  const url = String(value ?? '').trim()
  return /^(?:https?:)?\/\//i.test(url) ? url.replace(/^(?:https?:)?\/\//i, 'https://') : ''
}

// 目录和歌曲都必须收齐不重复的有效 ID。页数或总数异常时不允许写入来源快照。
const readKuwoPages = async(
  options: { uid: string } | { pid: string },
  cookies?: Record<string, string>,
  signal?: AbortSignal,
  progress?: (current: number, total: number) => void,
  shouldCancel?: () => boolean,
) => {
  const catalogue = 'uid' in options
  const query = catalogue
    ? `op=getlistbyuid&bigid=1&uid=${options.uid}`
    : `op=getlistinfo&pid=${options.pid}&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.0.5.0_W1&newver=1`
  const seen = new Set<string>()
  const rows: Row[] = []
  let name = ''
  let expected: number | undefined
  for (let page = 0; page < (catalogue ? 50 : 200); page++) {
    if (shouldCancel?.()) throw new Error('cancelled')
    const body = await requestKuwoJson(`${query}&encode=utf8&pn=${page}&rn=${PAGE_SIZE}`, cookies, signal)
    if (shouldCancel?.()) throw new Error('cancelled')
    const items: Row[] = catalogue ? body.plist : body.musiclist
    if (catalogue && body.uid != null && String(body.uid) != options.uid) throw new Error('account_changed')
    if (!Array.isArray(items)) throw new Error('incomplete')
    const hasMore = [body.more, body.hasmore, body.hasMore].some(value => value === true || value === 1 || value === '1' || value === 'true')
    const rawCount = catalogue && page === 0 && body.total == null && items.length < PAGE_SIZE && !hasMore ? items.length : body.total
    const total = Number(rawCount)
    if ((typeof rawCount != 'number' && typeof rawCount != 'string') || !/^\d+$/.test(String(rawCount)) || !Number.isSafeInteger(total) ||
        (expected != null && total !== expected) || items.length > PAGE_SIZE || rows.length + items.length > total ||
        (body.pn != null && Number(body.pn) !== page) || (!catalogue && body.id != null && String(body.id) !== options.pid)) throw new Error('incomplete')
    if (page === 0 && typeof body.title == 'string') name = body.title.trim()
    expected = total
    for (const item of items) {
      const title = catalogue ? item?.title : item?.name
      if (!isId(item?.id) || seen.has(String(item.id)) || typeof title != 'string' || !title.trim()) throw new Error('incomplete')
      seen.add(String(item.id))
      rows.push(item)
    }
    progress?.(rows.length, total)
    if (rows.length === total) {
      if (hasMore) throw new Error('incomplete')
      return { rows, name }
    }
    if (!items.length) break
  }
  throw new Error('incomplete')
}

export const fetchKuwoUserPlaylists = async(account: Record<string, string> | string, signal?: AbortSignal): Promise<KuwoPlaylist[]> => {
  const uid = typeof account == 'string' ? account : getKuwoLoginInfo(account)?.uid
  if (!uid || !isId(uid)) throw new Error('login_required')
  const { rows } = await readKuwoPages({ uid }, typeof account == 'string' ? undefined : account, signal)
  return rows.map(item => ({
    id: String(item.id),
    name: String(item.title).trim(),
    cover: normalizeCover(item.pic),
    count: Number(item.musicnum) || 0,
    kind: String(item.type).toUpperCase() === 'MYFAVORITE' ? 'favorite' : 'created',
  }))
}

export const getKuwoPlaylistDetail = async(
  id: string,
  cookies?: Record<string, string>,
  signal?: AbortSignal,
  progress?: (current: number, total: number) => void,
  shouldCancel?: () => boolean,
) => {
  if (!isId(id)) throw new Error('invalid_link')
  const { rows, name } = await readKuwoPages({ pid: id }, cookies, signal, progress, shouldCancel)
  if (!rows.length) throw new Error('incomplete')
  const formatted: unknown[] = kwSongList.filterListDetail(rows.map(item => ({ ...item, N_MINFO: item.N_MINFO ?? '' })))
  const tracks = formatted.map(item => toNewMusicInfo(item) as LX.Music.MusicInfoOnline)
  if (tracks.length !== rows.length || tracks.some(track => !track?.id || track.source !== 'kw')) throw new Error('incomplete')
  return { tracks, name }
}
