import AsyncStorage from '@react-native-async-storage/async-storage'
import { NativeModules } from 'react-native'
import { normalizeBilibiliCookie } from '@/utils/bilibili'

export interface BilibiliSession {
  cookie: string
  mid: string
  refreshToken?: string
  name?: string
  avatar?: string
  vip?: boolean
  vipLabel?: string
}

const LEGACY_STORAGE_KEY = '@qmusic_bilibili_session_v1'
let cachedSession: BilibiliSession | null | undefined

const getNativeStorage = () => {
  const mod = NativeModules.MusicCredentialModule as {
    getBilibiliSession?: () => Promise<string | null>
    setBilibiliSession?: (value: string) => Promise<void>
    clearBilibiliSession?: () => Promise<void>
  } | undefined
  return mod?.getBilibiliSession && mod?.setBilibiliSession && mod?.clearBilibiliSession ? mod : null
}

const extractCookieField = (cookie: string, key: string): string => {
  const match = new RegExp(`(?:^|;\\s*)${key}=([^;\\s]+)`).exec(cookie)
  return match?.[1]?.trim() ?? ''
}

export const parseBilibiliSession = (raw: unknown): BilibiliSession | null => {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const cookie = normalizeBilibiliCookie(String(data.cookie ?? ''))
  const sessdata = extractCookieField(cookie, 'SESSDATA')
  if (!sessdata) return null
  const midRaw = String(data.mid ?? extractCookieField(cookie, 'DedeUserID') ?? '').trim()
  const mid = /^[1-9]\d*$/.test(midRaw) ? midRaw : ''
  return {
    cookie,
    mid,
    refreshToken: typeof data.refreshToken === 'string' ? data.refreshToken : undefined,
    name: typeof data.name === 'string' ? data.name : undefined,
    avatar: typeof data.avatar === 'string' ? data.avatar : undefined,
    vip: typeof data.vip === 'boolean' ? data.vip : undefined,
    vipLabel: typeof data.vipLabel === 'string' ? data.vipLabel : undefined,
  }
}

const hasControlChars = (text: string) => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) return true
  }
  return false
}

export const parseBilibiliCookieInput = (input: string): BilibiliSession => {
  const trimmed = String(input ?? '').trim()
  if (!trimmed || hasControlChars(trimmed)) {
    throw new Error('invalid_credentials')
  }
  let cookieStr = ''
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      if (typeof obj.cookie === 'string') {
        cookieStr = normalizeBilibiliCookie(obj.cookie)
      } else {
        const pairs: string[] = []
        for (const key of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'buvid3', 'buvid4']) {
          const val = obj[key] ?? obj[key.toLowerCase()]
          if (typeof val === 'string' && val.trim()) pairs.push(`${key}=${val.trim()}`)
          else if (typeof val === 'number' && Number.isSafeInteger(val)) pairs.push(`${key}=${val}`)
        }
        cookieStr = normalizeBilibiliCookie(pairs.join('; '))
      }
    } catch {
      throw new Error('invalid_credentials')
    }
  } else {
    const cleaned = trimmed.replace(/^cookie\s*:\s*/i, '')
    cookieStr = cleaned.includes('=')
      ? normalizeBilibiliCookie(cleaned)
      : normalizeBilibiliCookie(`SESSDATA=${cleaned}`)
  }
  const session = parseBilibiliSession({ cookie: cookieStr })
  if (!session) throw new Error('invalid_credentials')
  return session
}

let cacheGeneration = 0
export const getBilibiliSessionRevision = () => cacheGeneration

const loadProtectedSession = async(revision: number): Promise<BilibiliSession | null> => {
  try {
    const nativeStorage = getNativeStorage()
    if (!nativeStorage) return null
    const raw = await nativeStorage.getBilibiliSession!()
    if (revision !== cacheGeneration) return null
    const parsed = raw ? parseBilibiliSession(JSON.parse(raw)) : null
    cachedSession = parsed
    return parsed
  } catch {
    return null
  }
}

// 首页和账号页同时查询时只读一次。晚到的旧读取既不能恢复已退出的账号，也不能拿到新账号。
let pendingRead: Promise<BilibiliSession | null> | undefined
export const readBilibiliSession = async(): Promise<BilibiliSession | null> => {
  if (cachedSession !== undefined) return cachedSession
  pendingRead ??= loadProtectedSession(cacheGeneration).finally(() => { pendingRead = undefined })
  return pendingRead
}

// 只有明确的登录操作能写入凭据。退出或切换账号后，之前的扫码结果不能再提交。
export const saveBilibiliSession = async(session: BilibiliSession, expectedRevision: number): Promise<BilibiliSession> => {
  if (expectedRevision !== cacheGeneration) throw new Error('account_changed')
  const parsed = parseBilibiliSession(session)
  if (!parsed) throw new Error('login_required')
  const nativeStorage = getNativeStorage()
  if (!nativeStorage) throw new Error('credential_storage')
  const revision = ++cacheGeneration
  await nativeStorage.setBilibiliSession!(JSON.stringify(parsed))
  if (revision !== cacheGeneration) throw new Error('account_changed')
  cachedSession = parsed
  void AsyncStorage.removeItem(LEGACY_STORAGE_KEY).catch(() => {})
  return parsed
}

export const clearBilibiliSession = async(): Promise<void> => {
  const revision = ++cacheGeneration
  cachedSession = null
  const nativeStorage = getNativeStorage()
  try {
    await Promise.all([nativeStorage?.clearBilibiliSession!(), AsyncStorage.removeItem(LEGACY_STORAGE_KEY)])
    if (!nativeStorage) throw new Error('credential_storage')
  } catch (error) {
    if (revision === cacheGeneration) cachedSession = undefined
    throw error
  }
}

export const getBilibiliAuthCookie = async(): Promise<string> => {
  const session = await readBilibiliSession()
  return session?.cookie ?? ''
}

export const requireBilibiliSession = async(): Promise<BilibiliSession> => {
  const session = await readBilibiliSession()
  if (!session) throw new Error('login_required')
  return session
}

export const assertBilibiliSession = async(before: BilibiliSession): Promise<void> => {
  const after = await readBilibiliSession()
  if (!after || extractCookieField(before.cookie, 'SESSDATA') !== extractCookieField(after.cookie, 'SESSDATA')) {
    throw new Error('account_changed')
  }
}
