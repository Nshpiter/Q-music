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

export const getKuwoLoginInfo = (cookies: Record<string, string>): KuwoLoginInfo | null => {
  const uid = getCookieValue(cookies, 'userid', 'uid')
  if (!uid || !/^[0-9A-Za-z_-]{1,64}$/.test(uid)) return null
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
    if (!response.ok) throw new Error('network')
    const body = response.body
    if (typeof body == 'string') {
      try { return JSON.parse(body) } catch { throw new Error('unavailable') }
    }
    if (!body || typeof body != 'object') throw new Error('unavailable')
    return body as Row
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (['cancelled', 'restricted', 'login_required'].includes(message)) throw error
    if (message == 'network') throw error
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
  const url = `http://nplserver.kuwo.cn/pl.svc?op=getlistbyuid&bigid=1&uid=${encodeURIComponent(info.uid)}&encode=utf8&pn=0&rn=200`
  const body = await requestKuwoJson(url, { signal })
  if (body.result !== 'ok' || !Array.isArray(body.plist)) {
    if (body.result === 'error' || body.result === 'notfound') throw new Error('login_required')
    throw new Error('unavailable')
  }
  const lists: KuwoPlaylist[] = []
  for (const item of body.plist as Row[]) {
    const id = String(item.id ?? '').trim()
    const name = String(item.title ?? '').trim()
    if (!id || !/^\d+$/.test(id) || !name) continue
    lists.push({
      id,
      name,
      cover: normalizeCover(item.pic),
      count: Number(item.musicnum ?? 0) || 0,
      kind: String(item.type ?? '').toUpperCase() === 'MYFAVORITE' ? 'favorite' : 'created',
    })
  }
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
  signal?: AbortSignal,
  progress?: (current: number, total: number) => void,
): Promise<LX.Music.MusicInfoOnline[]> => {
  if (!/^\d+$/.test(id)) throw new Error('login_required')
  const tracks: LX.Music.MusicInfoOnline[] = []
  let total: number | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    if (signal?.aborted) throw new Error('cancelled')
    const url = `http://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${id}&pn=${page}&rn=${PAGE_SIZE}&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.0.5.0_W1&newver=1`
    const body = await requestKuwoJson(url, { signal })
    if (body.result !== 'ok' || !Array.isArray(body.musiclist)) throw new Error('unavailable')
    const rows: Row[] = body.musiclist
    const rawTotal = Number(body.total ?? 0)
    if (Number.isFinite(rawTotal) && rawTotal >= 0) total = rawTotal
    if (rows.length) {
      const formatted = kwSongList.filterListDetail(rows) as unknown[]
      tracks.push(...formatted.map((item: unknown) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline))
    }
    progress?.(tracks.length, total ?? tracks.length)
    if (!rows.length || rows.length < PAGE_SIZE) break
    if (total != null && tracks.length >= total) break
  }
  return tracks
}
