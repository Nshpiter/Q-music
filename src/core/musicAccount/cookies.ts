import { NativeModules } from 'react-native'
import type { MusicAccountProvider } from './types'
import { getQQCredentials } from './qqCredentials'
import { getQQImportedCookies, clearQQImportedCookies } from './qqImportedSession'
export { getQQCredentials } from './qqCredentials'

const { UtilsModule } = NativeModules
const KUWO_LOGIN_SITES = ['https://www.kuwo.cn/', 'https://i.kuwo.cn/', 'https://passport.kuwo.cn/', 'https://m.kuwo.cn/']
export const KUWO_SESSION_FIELDS = ['t3', 'sid', 'websid'] as const

const COOKIE_URLS: Record<MusicAccountProvider, string[]> = {
  bi: [],
  kg: [],
  kw: ['https://nplserver.kuwo.cn/pl.svc'],
  tx: ['https://y.qq.com', 'https://u.y.qq.com', 'https://c6.y.qq.com'],
  wy: ['https://music.163.com'],
}

const CLEAR_COOKIE_URLS: Record<MusicAccountProvider, string[]> = {
  bi: ['https://www.bilibili.com', 'https://api.bilibili.com', 'https://passport.bilibili.com'],
  kg: [],
  kw: [...KUWO_LOGIN_SITES, ...COOKIE_URLS.kw],
  tx: [
    'https://y.qq.com',
    'https://u.y.qq.com',
    'https://c.y.qq.com',
    'https://c6.y.qq.com',
    'https://ptlogin2.qq.com',
    'https://xui.ptlogin2.qq.com',
    'https://qq.com',
  ],
  wy: [
    'https://music.163.com',
    'https://interface.music.163.com',
    'https://163.com',
  ],
}

/** 从 "k1=v1; k2=v2" 形式的 cookie 字符串解析出键值对 */
const parseCookieString = (raw: string | null | undefined): Record<string, string> => {
  if (!raw) return {}
  const cookies: Record<string, string> = {}
  for (const pair of raw.split(';')) {
    const eqIndex = pair.indexOf('=')
    if (eqIndex < 0) continue
    const name = pair.slice(0, eqIndex).trim()
    const value = pair.slice(eqIndex + 1).trim()
    if (name) cookies[name] = value
  }
  return cookies
}

const accountId = (data: Record<string, string>) => {
  if (data.userid && data.uid && data.userid != data.uid) return ''
  const id = data.userid || data.uid
  return /^[1-9]\d{2,19}$/.test(id) ? id : ''
}

const isSessionValue = (value: string) => Boolean(value && value != '0' && /^[!-:<-~]{1,4096}$/.test(value))
export const hasKuwoSession = (data: Record<string, string>) => KUWO_SESSION_FIELDS.some(key => isSessionValue(data[key]))

const readWebCookies = async(url: string) => parseCookieString(await UtilsModule.getWebCookie(url) as string | null)

// 只使用歌单服务自身可见的会话。官网有时单独保存用户资料，必须能匹配同一会话才能补齐。
const readKuwoCookies = async() => {
  const saved: string | null = await NativeModules.MusicCredentialModule?.getKuwoAccount?.()
  if (saved) {
    const data = JSON.parse(saved) as Record<string, string>
    if (accountId(data) && hasKuwoSession(data)) return data
  }
  const api = await readWebCookies(COOKIE_URLS.kw[0])
  if (!hasKuwoSession(api) || (api.userid && api.uid && api.userid != api.uid)) return api
  const uid = accountId(api)
  if (uid && (api.uname3 || api.username || api.nickName)) return api
  const sites = uid ? KUWO_LOGIN_SITES.slice(0, 1) : KUWO_LOGIN_SITES
  for (const url of sites) {
    const site = await readWebCookies(url)
    const siteId = accountId(site)
    if (!siteId || (uid && uid != siteId)) continue
    if (!KUWO_SESSION_FIELDS.some(key => isSessionValue(api[key]) && api[key] == site[key])) continue
    if (!uid) api.userid = siteId
    for (const key of ['uname3', 'username', 'nickName', 'pic3', 'pic']) {
      if (!api[key] && site[key] && /^[!-:<-~]{1,4096}$/.test(site[key])) api[key] = site[key]
    }
    break
  }
  return api
}

// 官网专用会话仅供本地识别，不混入歌单请求或跨端备份。
export const readKuwoWebProfile = async() => {
  for (const url of KUWO_LOGIN_SITES) {
    const data = await readWebCookies(url)
    const uid = accountId(data)
    if (!uid || !hasKuwoSession(data)) continue
    return {
      uid,
      nickname: data.uname3 || data.username || data.nickName || '',
      avatar: data.pic3 || data.pic || '',
    }
  }
  return null
}

export const getKuwoLoginStage = async() => {
  const api = await readKuwoCookies()
  if (hasKuwoSession(api) && accountId(api)) return 'verifying'
  return await readKuwoWebProfile() ? 'site_only' : 'waiting'
}

export const getProviderCookies = async(provider: MusicAccountProvider): Promise<Record<string, string>> => {
  if (provider == 'kw') {
    return readKuwoCookies()
  }
  if (provider == 'tx') {
    const imported = await getQQImportedCookies()
    if (imported) return imported
  }
  const cookies: Record<string, string> = {}
  for (const url of COOKIE_URLS[provider]) {
    // Android WebView CookieManager 为全局存储，原生层读取，多个 URL 合并去重
    Object.assign(cookies, await readWebCookies(url))
  }
  return cookies
}

export const buildCookieHeader = (cookies: Record<string, string>): string => {
  return Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ')
}

/** QQ 需要音乐账号与音乐凭证；仅有 QQ 通用 skey 不算音乐授权成功。 */
export const isQQLoginCookieValid = (cookies: Record<string, string>): boolean => {
  const { uin, authst } = getQQCredentials(cookies)
  return Boolean(uin && authst)
}

/** 网易：MUSIC_U 存在视为已登录 */
export const isNeteaseLoginCookieValid = (cookies: Record<string, string>): boolean => {
  return Boolean(cookies.MUSIC_U)
}

export const clearProviderCookies = async(provider: MusicAccountProvider) => {
  if (provider == 'tx') await clearQQImportedCookies()
  for (const url of CLEAR_COOKIE_URLS[provider]) {
    await UtilsModule.clearWebCookie(url)
  }
  if (provider == 'kw') await NativeModules.MusicCredentialModule?.clearKuwoAccount?.()
}
