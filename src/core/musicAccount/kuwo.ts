import { httpFetch } from '@/utils/request'
import { decodeName, toNewMusicInfo } from '@/utils'
import kwSongList from '@/utils/musicSdk/kw/songList'
import { buildCookieHeader } from './cookies'

type Row = Record<string, any>

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const MAX_PAGES = 200
const PAGE_SIZE = 1000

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

const KUWO_SESSION_COOKIES = ['t3', 'sid', 'websid', 't3kwid'] as const

const hasKuwoSessionCookie = (cookies: Record<string, string>) => {
  return KUWO_SESSION_COOKIES.some(name => Boolean(getCookieValue(cookies, name)))
}

export const getKuwoLoginInfo = (cookies: Record<string, string>): KuwoLoginInfo | null => {
  const uid = getCookieValue(cookies, 'userid', 'uid')
  // 游客与失效 Cookie 可能带 userid=0 或只有 userid；必须同时存在登录会话 Cookie。
  if (!/^[1-9]\d{2,19}$/.test(uid) || !hasKuwoSessionCookie(cookies)) return null
  const rawName = getCookieValue(cookies, 'uname3', 'username', 'nickName')
  const rawAvatar = getCookieValue(cookies, 'pic3', 'pic')
  let avatar = ''
  if (rawAvatar) {
    try {
      avatar = decodeURIComponent(rawAvatar)
      if (avatar.startsWith('//')) avatar = `https:${avatar}`
    } catch {
      avatar = rawAvatar
    }
  }
  return {
    uid,
    nickname: safeDecode(rawName) || `酷我用户 ${uid}`,
    avatar,
  }
}

export const isKuwoCookieValid = (cookies: Record<string, string>): boolean => Boolean(getKuwoLoginInfo(cookies))

const requestKuwoJson = async(url: string, options: { cookies?: Record<string, string>, signal?: AbortSignal, timeout?: number } = {}): Promise<Row> => {
  const { cookies, signal, timeout = 15000 } = options
  if (signal?.aborted) throw new Error('cancelled')
  const headers: Record<string, string> = {
    'User-Agent': UA,
    Referer: 'https://www.kuwo.cn/',
    Accept: 'application/json, text/plain, */*',
  }
  if (cookies && Object.keys(cookies).length) headers.Cookie = buildCookieHeader(cookies)
  const request = httpFetch(url, { headers, timeout, cache: 'no-store' })
  const cancel = () => { request.cancelHttp() }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const response = await request.promise
    if (signal?.aborted) throw new Error('cancelled')
    if (response.statusCode == 429) throw new Error('restricted')
    if (response.statusCode == 401 || response.statusCode == 403) throw new Error('login_required')
    if (!response.ok) throw new Error('unavailable')
    const body = response.body
    if (typeof body == 'string') {
      try { return JSON.parse(body) } catch { throw new Error('unavailable') }
    }
    if (!body || typeof body != 'object') throw new Error('unavailable')
    return body as Row
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (['cancelled', 'restricted', 'login_required', 'unavailable', 'network'].includes(message)) throw error
    throw new Error('network')
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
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
  if (!url) return ''
  if (url.startsWith('//')) return `https:${url}`
  if (/^https?:\/\//i.test(url)) return url
  return ''
}

export const fetchKuwoUserPlaylists = async(cookies: Record<string, string>, signal?: AbortSignal): Promise<KuwoPlaylist[]> => {
  const info = getKuwoLoginInfo(cookies)
  if (!info) throw new Error('login_required')
  const lists: KuwoPlaylist[] = []
  const seenIds = new Set<string>()
  const seenRows = new Set<string>()
  let expected: number | undefined
  for (let page = 0; page < 50; page++) {
    if (signal?.aborted) throw new Error('cancelled')
    const url = `http://nplserver.kuwo.cn/pl.svc?op=getlistbyuid&bigid=1&uid=${encodeURIComponent(info.uid)}&encode=utf8&pn=${page}&rn=1000`
    const body = await requestKuwoJson(url, { cookies, signal })
    if (body.result !== 'ok' || !Array.isArray(body.plist)) {
      if (body.result === 'error' || body.result === 'notfound') throw new Error('login_required')
      throw new Error('unavailable')
    }
    const rawTotal = Number(body.total)
    if (Number.isFinite(rawTotal) && rawTotal >= 0) {
      if (expected == null) expected = rawTotal
      else if (expected !== rawTotal) throw new Error('incomplete')
    }
    const rows: Row[] = body.plist
    let addedRows = 0
    for (const [index, item] of rows.entries()) {
      const rowKey = String(item?.id ?? `#${index}`)
      if (seenRows.has(rowKey)) continue
      seenRows.add(rowKey)
      addedRows++
      const id = String(item.id ?? '').trim()
      const name = String(item.title ?? '').trim()
      if (!id || !/^\d+$/.test(id) || !name || seenIds.has(id)) continue
      seenIds.add(id)
      lists.push({
        id,
        name,
        cover: normalizeCover(item.pic),
        count: Number(item.musicnum ?? 0) || 0,
        kind: String(item.type ?? '').toUpperCase() === 'MYFAVORITE' ? 'favorite' : 'created',
      })
    }
    if (expected == null || seenRows.size >= expected) break
    // 接口忽略 pn 分页时第二页不会产生新条目，直接判定为不完整。
    if (!addedRows) throw new Error('incomplete')
  }
  if (expected != null && seenRows.size < expected) throw new Error('incomplete')
  return lists
}

export const verifyKuwoCookie = async(cookies: Record<string, string>, signal?: AbortSignal): Promise<KuwoLoginInfo> => {
  const info = getKuwoLoginInfo(cookies)
  if (!info) throw new Error('login_required')
  await fetchKuwoUserPlaylists(cookies, signal)
  return info
}

export const getKuwoPlaylistTracks = async(
  id: string,
  cookies: Record<string, string>,
  signal?: AbortSignal,
  progress?: (current: number, total: number) => void,
): Promise<LX.Music.MusicInfoOnline[]> => {
  if (!/^\d+$/.test(id)) throw new Error('unavailable')
  const tracks: LX.Music.MusicInfoOnline[] = []
  let expected: number | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    if (signal?.aborted) throw new Error('cancelled')
    const url = `http://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${id}&pn=${page}&rn=${PAGE_SIZE}&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.0.5.0_W1&newver=1`
    const body = await requestKuwoJson(url, { cookies, signal })
    if (body.result !== 'ok' || !Array.isArray(body.musiclist)) throw new Error('unavailable')
    const total = Number(body.total)
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('incomplete')
    if (expected == null) expected = total
    else if (expected != total) throw new Error('incomplete')
    const rows: Row[] = body.musiclist
    if (!rows.length) {
      if (tracks.length != expected) throw new Error('incomplete')
      break
    }
    if (tracks.length + rows.length > expected) throw new Error('incomplete')
    const formatted = kwSongList.filterListDetail(rows) as unknown[]
    if (formatted.length != rows.length) throw new Error('incomplete')
    tracks.push(...formatted.map((item: unknown) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline))
    progress?.(tracks.length, expected)
    if (tracks.length == expected) return tracks
  }
  if (expected == null || tracks.length != expected) throw new Error('incomplete')
  return tracks
}
