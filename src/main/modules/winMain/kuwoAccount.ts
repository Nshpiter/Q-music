import { session } from 'electron'
import { kuwoAccountFields } from '@common/utils/cloudSnapshot'

export const KUWO_PARTITION = 'persist:qmusic-account-kuwo'
const PLAYLIST_API = 'https://nplserver.kuwo.cn/pl.svc'
type Cookies = Record<string, string>

const decode = (text = '') => {
  for (let round = 0; round < 3 && text.includes('%'); round++) {
    const value = text.replace(/%u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    try { text = decodeURIComponent(value) } catch { return value }
  }
  return text
}

const avatarUrl = (raw?: string) => {
  try {
    const url = new URL(decode(raw).replace(/^\/\//, 'https://'))
    if (url.protocol == 'http:') url.protocol = 'https:'
    if (url.protocol != 'https:' || url.username || url.password || url.port || !url.hostname.endsWith('.kuwo.cn')) return ''
    return url.href
  } catch { return '' }
}

export const parseKuwoSession = (cookies: Cookies) => {
  const uid = (cookies.userid || cookies.uid || '').trim()
  if (cookies.uid && cookies.userid && cookies.uid != cookies.userid) return null
  if (!/^[1-9]\d{2,19}$/.test(uid) || ![cookies.t3, cookies.sid, cookies.websid].some(value => value?.trim() && value.trim() != '0')) return null
  return {
    uid,
    nickname: decode(cookies.uname3 || cookies.username || cookies.nickName).trim().slice(0, 100),
    avatar: avatarUrl(cookies.pic3 || cookies.pic),
  }
}

export const readKuwoCookies = async(): Promise<Cookies> => {
  const cookies = await session.fromPartition(KUWO_PARTITION).cookies.get({ url: PLAYLIST_API })
  return Object.fromEntries(cookies.filter(cookie => kuwoAccountFields.includes(cookie.name)).map(cookie => [cookie.name, cookie.value]))
}

export const readKuwoSession = async() => parseKuwoSession(await readKuwoCookies())

const checkIdentity = async(expectedUid: string) => {
  const current = await readKuwoSession()
  if (!current) throw new Error('login_required')
  if (current.uid != expectedUid) throw new Error('account_changed')
}

// 仅允许两个只读接口。由独立会话按域名附带凭据，不手动拼接浏览器 Cookie。
export const requestKuwoJson = async(url: string, expectedUid: string | null, signal?: AbortSignal): Promise<Record<string, any>> => {
  const target = new URL(url)
  const op = target.searchParams.get('op')
  if (target.origin + target.pathname != PLAYLIST_API || target.username || target.password || target.searchParams.getAll('op').length != 1 ||
    (op != 'getlistinfo' && !(op == 'getlistbyuid' && expectedUid && target.searchParams.get('uid') == expectedUid))) throw new Error('unavailable')
  if (signal?.aborted) throw new Error('cancelled')
  if (expectedUid != null) await checkIdentity(expectedUid)
  const controller = new AbortController()
  const cancel = () => { controller.abort() }
  const timeout = setTimeout(cancel, 10_000)
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (signal?.aborted) throw new Error('cancelled')
    const response = await session.fromPartition(KUWO_PARTITION).fetch(target.href, {
      headers: { Referer: 'https://www.kuwo.cn/', Accept: 'application/json' },
      credentials: expectedUid == null ? 'omit' : 'include',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (response.status == 401 || response.status == 403) throw new Error('login_required')
    if (response.status == 429) throw new Error('restricted')
    if (!response.ok) throw new Error('unavailable')
    const body = await response.json()
    if (!body || typeof body != 'object' || Array.isArray(body)) throw new Error('unavailable')
    if (expectedUid != null) await checkIdentity(expectedUid)
    if (signal?.aborted) throw new Error('cancelled')
    return body
  } catch (error) {
    if (signal?.aborted) throw new Error('cancelled')
    if (error instanceof Error && ['login_required', 'restricted', 'unavailable', 'account_changed'].includes(error.message)) throw error
    throw new Error('network')
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}

export const verifyKuwoSession = async(uid: string) => {
  const result = await requestKuwoJson(`${PLAYLIST_API}?op=getlistbyuid&bigid=1&uid=${uid}&encode=utf8&pn=0&rn=1`, uid)
  if (result.result != 'ok' || !Array.isArray(result.plist)) throw new Error('unavailable')
  if (result.uid != null && String(result.uid) != uid) throw new Error('account_changed')
}
