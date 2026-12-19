// 公开网页接口流程参考 WalnutBai/lx-lxwalnut-music-mobile (Apache-2.0, main-debug)。
// 独立实现：保留请求失败、取消和多 P 身份，不执行远程音源脚本；支持登录态、WBI 签名、收藏夹同步与大会员 Hi-Res 音频。
export const BILIBILI_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://www.bilibili.com/',
}
export const isBilibiliMediaUrl = (url: string) => /^https:\/\/(?:(?:[\w-]+\.)+bilivideo\.(?:com|cn|net)|upos-[\w-]+\.akamaized\.net)\//i.test(url)

type OnSetCookie = (value: string | string[]) => void
type Request = (url: string, headers: Record<string, string>, signal?: AbortSignal, onSetCookie?: OnSetCookie) => Promise<Record<string, any>>
export const isBilibiliAccountResource = (url: URL) =>
  url.origin == 'https://api.bilibili.com' && !url.username && !url.password &&
  ['/x/player/playurl', '/x/web-interface/search/type', '/x/v3/fav/resource/list'].includes(url.pathname)

export interface BilibiliClientOptions {
  getAuthCookie?: () => Promise<string | null | undefined> | string | null | undefined
  resolveRedirect?: (url: string, signal?: AbortSignal) => Promise<string>
}

export interface BilibiliQrSession {
  url: string
  qrcodeKey: string
  expiresAt: number
}

export interface BilibiliQrPollResult {
  status: 'waiting' | 'scanned' | 'expired' | 'connected'
  cookie?: string
  refreshToken?: string
  mid?: string
  message?: string
}

export interface BilibiliNavProfile {
  connected: boolean
  mid: string
  name: string
  avatar: string
  vip: boolean
  vipType: number
  vipLabel: string
  wbiMixinKey: string
}

export interface BilibiliFavoriteFolder {
  id: string
  title: string
  count: number
  cover: string
  isPrivate: boolean
  kind: 'favorite' | 'season'
  url: string
  creator: string
}

export type BilibiliAudioQuality = '192k' | 'flac' | 'flac24bit'

const bvidPattern = /^BV[0-9A-Za-z]{10}$/
const shortUrlPattern = /https?:\/\/(?:b23\.tv|bili2233\.cn)\/[0-9A-Za-z]+/i

const WBI_MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

const md5Hex = (input: string): string => {
  const bytes: number[] = []
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i)
    if (code >= 0xD800 && code <= 0xDBFF && i + 1 < input.length) {
      const next = input.charCodeAt(++i)
      code = 0x10000 + ((code - 0xD800) << 10) + (next - 0xDC00)
    }
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F))
    else if (code < 0x10000) bytes.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F))
    else bytes.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F))
  }
  const bitLen = bytes.length * 8
  bytes.push(0x80)
  while (bytes.length % 64 !== 56) bytes.push(0)
  for (let i = 0; i < 8; i++) bytes.push((i < 4 ? (bitLen >>> (i * 8)) : (Math.floor(bitLen / 0x100000000) >>> ((i - 4) * 8))) & 0xFF)

  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]
  const k = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0)

  let a0 = 0x67452301
  let b0 = 0xEFCDAB89
  let c0 = 0x98BADCFE
  let d0 = 0x10325476

  for (let offset = 0; offset < bytes.length; offset += 64) {
    const m = new Uint32Array(16)
    for (let j = 0; j < 16; j++) {
      const idx = offset + j * 4
      m[j] = (bytes[idx] | (bytes[idx + 1] << 8) | (bytes[idx + 2] << 16) | (bytes[idx + 3] << 24)) >>> 0
    }
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i++) {
      let f = 0
      let g = 0
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const sum = (a + f + k[i] + m[g]) >>> 0
      const rot = ((sum << shifts[i]) | (sum >>> (32 - shifts[i]))) >>> 0
      a = d
      d = c
      c = b
      b = (b + rot) >>> 0
    }
    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }

  const toHexLE = (n: number) => [0, 8, 16, 24].map(s => ((n >>> s) & 0xFF).toString(16).padStart(2, '0')).join('')
  return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0)
}

export const computeWbiMixinKey = (imgUrl: string, subUrl: string): string => {
  const extractKey = (url: string) => {
    const file = String(url ?? '').split('/').pop() ?? ''
    return file.split('.')[0] ?? ''
  }
  const raw = extractKey(imgUrl) + extractKey(subUrl)
  if (raw.length < 64) return ''
  return WBI_MIXIN_KEY_ENC_TAB.map(index => raw[index] ?? '').join('').slice(0, 32)
}

export const signWbiParams = (
  params: Record<string, unknown>,
  mixinKey: string,
  wts = Math.floor(Date.now() / 1000),
): Record<string, string> => {
  const entries: Record<string, string> = {}
  for (const [key, value] of Object.entries(params)) {
    if (value == null) continue
    entries[key] = String(value).replace(/[!'()*]/g, '')
  }
  entries.wts = String(wts)
  const query = Object.keys(entries)
    .sort()
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(entries[key])}`)
    .join('&')
  return { ...entries, w_rid: md5Hex(query + mixinKey) }
}

export const normalizeBilibiliCookie = (raw: string): string => {
  const map = new Map<string, string>()
  for (const part of String(raw ?? '').replace(/[\r\n]/g, ';').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (!key || !value) continue
    map.set(key, value)
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

// React Native 内置 URLSearchParams 缺少 get；取第一个同名字段并保留值内的等号。
const parseBilibiliQuery = (query = '') => {
  const params = new Map<string, string>()
  for (const part of query.split('&')) {
    const eq = part.indexOf('=')
    if (eq < 1) continue
    try {
      const key = decodeURIComponent(part.slice(0, eq))
      if (!params.has(key)) params.set(key, decodeURIComponent(part.slice(eq + 1)))
    } catch {
      // 无效的分享参数不影响其余字段。
    }
  }
  return params
}

const qrCookieKeys = ['SESSDATA', 'DedeUserID', 'DedeUserID__ckMd5', 'bili_jct']
const qrStatusCode = (value: unknown) => {
  if (typeof value == 'number') return value
  return typeof value == 'string' && /^\d+$/.test(value) ? Number(value) : undefined
}
const readQrCookies = (fields: Map<string, string>) => {
  if (!fields.get('SESSDATA')) return null
  const mid = fields.get('DedeUserID') ?? ''
  if (mid && !/^[1-9]\d*$/.test(mid)) return null
  const pairs: string[] = []
  for (const key of qrCookieKeys) {
    const value = fields.get(key)
    if (!value) continue
    if (/[^\x21-\x7e]|[;"\\]/.test(value)) return null
    pairs.push(`${key}=${value}`)
  }
  return { cookie: pairs.join('; '), mid }
}

const extractQrHeaders = (headers: string | string[]) => {
  const fields = new Map<string, string>()
  for (const line of Array.isArray(headers) ? headers : [headers]) {
    // RN 将多条 Set-Cookie 合并成一行，不能在 Expires 的日期或凭据值中的逗号处分割。
    for (const part of line.split(/,\s+(?=[\w.-]+=)/)) {
      const pair = part.split(';', 1)[0].trim()
      const eq = pair.indexOf('=')
      if (eq > 0 && qrCookieKeys.includes(pair.slice(0, eq))) fields.set(pair.slice(0, eq), pair.slice(eq + 1))
    }
  }
  return readQrCookies(fields)
}

export const extractBilibiliAuthFromQrUrl = (rawUrl: string): { cookie: string, mid: string } | null => {
  const match = /^https:\/\/(?:[\w-]+\.)*(?:bilibili|biligame)\.com\/[^?#]*\?([^#]+)/i.exec(rawUrl)
  if (!match) return null
  const query = parseBilibiliQuery(match[1])
  // 回调 URL 可能只编码了一次逗号，写回 Cookie 时保留 SESSDATA 的转义形式。
  const session = query.get('SESSDATA')
  if (session) query.set('SESSDATA', session.replace(/,/g, '%2C'))
  return readQrCookies(query)
}

export const extractBilibiliShortUrl = (input: string): string | undefined => {
  const matched = shortUrlPattern.exec(String(input ?? '').trim())
  return matched?.[0]
}

interface CollectionRef { kind: 'favorite' | 'season' | 'series', mid: string, id: string }

const extractTrustedBilibiliUrl = (input: string): string => {
  const trimmed = String(input ?? '').trim()
  if (/^https?:\/\//i.test(trimmed) && !/\s/.test(trimmed)) return trimmed
  const embedded = /https?:\/\/(?:(?:www|m|space)\.)?bilibili\.com\/[^\s"'<>]+/i.exec(trimmed)
  return embedded ? embedded[0] : trimmed
}

// 兼容新旧空间合集、收藏夹与分享文案中的受信任 B 站链接；拒绝仿冒域名，避免把外部 URL 当成请求目标。
export const parseBilibiliCollection = (input: string): CollectionRef | undefined => {
  const text = extractTrustedBilibiliUrl(input)
  const favorite = /^(?:ml|fid=|https?:\/\/(?:(?:www|m)\.)?bilibili\.com\/(?:medialist\/(?:detail|play)|list)\/ml)([1-9]\d*)(?:\/?(?:[?#].*)?)$/i.exec(text)
  if (favorite) return { kind: 'favorite', mid: '', id: favorite[1] }
  const folder = /^https?:\/\/(?:space|m)\.bilibili\.com\/(?:space\/)?([1-9]\d*)(?:\/favlist)?\/?(?:\?([^#]*))?(?:#.*)?$/i.exec(text)
  if (folder) {
    const query = parseBilibiliQuery(folder[2])
    const id = query.get('fid')
    if (id && /^[1-9]\d*$/.test(id)) return { kind: 'favorite', mid: folder[1], id }
    return
  }
  const match = /^https?:\/\/space\.bilibili\.com\/([1-9]\d*)\/(?:lists\/([1-9]\d*)\/?|channel\/(collectiondetail|seriesdetail)\/?)(?:\?([^#]*))?(?:#.*)?$/i.exec(text)
  if (!match) return
  const query = parseBilibiliQuery(match[4])
  const id = match[2] ?? query.get('sid')
  if (!id || !/^[1-9]\d*$/.test(id)) return
  const kind = match[3] == 'seriesdetail' || query.get('type') == 'series' ? 'series' : 'season'
  return { kind, mid: match[1], id }
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const clean = (text: unknown) => String(text ?? '').replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, key: string) => {
  if (key[0] != '#') return entities[key.toLowerCase()] ?? entity
  const point = key[1].toLowerCase() == 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1))
  return point > 0 && point <= 0x10FFFF && !(point >= 0xD800 && point <= 0xDFFF) ? String.fromCodePoint(point) : entity
})
const duration = (value: unknown) => typeof value == 'number' ? value : String(value ?? '0').split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0)
const normalizeCoverUrl = (raw: unknown) => String(raw ?? '').replace(/^http:\/\//, 'https://').replace(/^\/\//, 'https://')

const format = (item: Record<string, any>, part?: Record<string, any>) => {
  const seconds = Math.max(0, Math.floor(duration(part?.duration ?? item.duration)))
  const songmid = `${item.bvid}:${part?.cid ?? 0}`
  return {
    source: 'bi',
    songmid,
    name: clean(part?.part || item.title),
    singer: clean(item.author ?? item.owner?.name ?? item.upper?.name),
    albumName: clean(item.title),
    albumId: item.bvid,
    img: normalizeCoverUrl(item.pic ?? item.cover),
    interval: `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`,
    types: [{ type: '192k', size: null }, { type: 'flac', size: null }, { type: 'flac24bit', size: null }],
    _types: { '192k': { size: null }, flac: { size: null }, flac24bit: { size: null } },
    typeUrl: {},
  }
}

const pickPreferredUrl = (tracks: Array<Record<string, any>>): string | undefined => {
  const candidates = tracks.flatMap(item => {
    const backups = item?.backupUrl ?? item?.backup_url
    return [item?.baseUrl ?? item?.base_url, ...(Array.isArray(backups) ? backups : [])]
  })
  const urls = candidates.filter((value): value is string => typeof value == 'string' && isBilibiliMediaUrl(value))
  // 优先常规 CDN，避免 PCDN 节点不可达；只采用官方接口返回的受信地址。
  return urls.find(value => /\.bilivideo\.com\//i.test(value)) ?? urls[0]
}

const wantsLosslessQuality = (preferredQuality?: string) => {
  if (!preferredQuality) return true
  const q = preferredQuality.toLowerCase()
  return q == 'flac' || q == 'flac24bit' || q == 'hires' || q == 'master' || q == 'atmos' || q == 'atmos_plus'
}

export const createBilibiliClient = (request: Request, options?: BilibiliClientOptions) => {
  let fingerprint: { cookie: string, expires: number } | undefined
  let fingerprintTask: Promise<string> | undefined
  let wbiCache: { mixinKey: string, expires: number } | undefined
  const cache = new Map<string, { value: Record<string, any>, expires: number }>()

  const getAuthCookie = async(): Promise<string> => {
    if (!options?.getAuthCookie) return ''
    try {
      const raw = await options.getAuthCookie()
      return raw ? normalizeBilibiliCookie(raw) : ''
    } catch {
      return ''
    }
  }

  const mergeCookies = (...parts: string[]) => normalizeBilibiliCookie(parts.filter(Boolean).join('; '))

  const callAbsolute = async(url: string, signal?: AbortSignal, cookie = '', onSetCookie?: OnSetCookie) => {
    if (signal?.aborted) throw new Error('cancelled')
    const body = await request(url, { ...BILIBILI_HEADERS, ...(cookie ? { Cookie: cookie } : {}) }, signal, onSetCookie)
    if (signal?.aborted) throw new Error('cancelled')
    return body
  }

  const call = async(path: string, params: Record<string, unknown>, signal?: AbortSignal, cookie = '') => {
    if (signal?.aborted) throw new Error('cancelled')
    const query = Object.entries(params)
      .filter(([, value]) => value != null)
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
      .join('&')
    const body = await callAbsolute(`https://api.bilibili.com${path}${query ? '?' + query : ''}`, signal, cookie)
    if (body?.code != 0 || !body.data) throw new Error(`Bilibili: ${Number.isFinite(Number(body?.code)) ? body.code : 'invalid_response'}`)
    return body.data as Record<string, any>
  }

  const getFingerprint = async() => {
    if (fingerprint && fingerprint.expires > Date.now()) return Promise.resolve(fingerprint.cookie)
    fingerprintTask ??= call('/x/frontend/finger/spi', {}).then(data => {
      if (typeof data.b_3 != 'string' || typeof data.b_4 != 'string' || /[\r\n;]/.test(data.b_3 + data.b_4)) throw new Error('Bilibili: invalid_fingerprint')
      fingerprint = { cookie: `buvid3=${data.b_3}; buvid4=${data.b_4}`, expires: Date.now() + 3600_000 }
      return fingerprint.cookie
    }).finally(() => { fingerprintTask = undefined })
    return fingerprintTask
  }

  const getNavProfile = async(cookieOverride?: string, signal?: AbortSignal): Promise<BilibiliNavProfile> => {
    const cookie = cookieOverride !== undefined ? normalizeBilibiliCookie(cookieOverride) : await getAuthCookie()
    const body = await callAbsolute('https://api.bilibili.com/x/web-interface/nav', signal, cookie)
    const data = (body?.data && typeof body.data === 'object') ? body.data as Record<string, any> : {}
    const connected = body?.code === 0 && data.isLogin === true && /^[1-9]\d*$/.test(String(data.mid))
    // 只有明确的未登录响应才表示凭据失效，服务异常应保留上次验证通过的账号。
    if (!connected && body?.code !== -101) throw new Error('Bilibili: profile_unavailable')
    const wbiMixinKey = computeWbiMixinKey(String(data.wbi_img?.img_url ?? ''), String(data.wbi_img?.sub_url ?? ''))
    if (wbiMixinKey) wbiCache = { mixinKey: wbiMixinKey, expires: Date.now() + 30 * 60_000 }
    const vipStatus = Number(data.vipStatus ?? data.vip?.status ?? 0)
    const vipType = Number(data.vipType ?? data.vip?.type ?? 0)
    const vip = connected && vipStatus === 1
    const vipLabel = vip ? String(data.vip_label?.text ?? data.vip?.label?.text ?? (vipType >= 2 ? '年度大会员' : '大会员')).trim() : ''
    return {
      connected,
      mid: connected ? String(data.mid) : '',
      name: connected ? clean(data.uname) : '',
      avatar: connected ? normalizeCoverUrl(data.face) : '',
      vip,
      vipType,
      vipLabel,
      wbiMixinKey,
    }
  }

  const getWbiMixinKey = async(cookie: string, signal?: AbortSignal): Promise<string> => {
    if (wbiCache && wbiCache.expires > Date.now()) return wbiCache.mixinKey
    try {
      const nav = await getNavProfile(cookie, signal)
      return nav.wbiMixinKey
    } catch {
      return ''
    }
  }

  const generateQrLogin = async(signal?: AbortSignal): Promise<BilibiliQrSession> => {
    const body = await callAbsolute('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', signal)
    const data = body?.data
    if (qrStatusCode(body?.code) !== 0 || typeof data?.url !== 'string' || typeof data?.qrcode_key !== 'string' || !data.url || !data.qrcode_key) {
      throw new Error(`Bilibili: ${Number.isFinite(Number(body?.code)) ? body.code : 'invalid_qr'}`)
    }
    return {
      url: data.url,
      qrcodeKey: data.qrcode_key,
      expiresAt: Date.now() + 180_000,
    }
  }

  const pollQrLogin = async(qrcodeKey: string, signal?: AbortSignal): Promise<BilibiliQrPollResult> => {
    let setCookie: string | string[] = []
    const body = await callAbsolute(
      `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(qrcodeKey)}`,
      signal,
      '',
      value => { setCookie = value },
    )
    // 等待、已扫码和过期可以在外层返回；确认登录则必须内外层均为 0。
    const outerCode = qrStatusCode(body?.code)
    const data: Record<string, any> = (outerCode === 0 ? body.data : body) ?? {}
    const statusCode = qrStatusCode(data.code)
    if (statusCode === 86101) return { status: 'waiting', message: String(data.message ?? '') }
    if (statusCode === 86090) return { status: 'scanned', message: String(data.message ?? '') }
    if (statusCode === 86038) return { status: 'expired', message: String(data.message ?? '') }
    if (statusCode === 0) {
      const extracted = extractQrHeaders(setCookie) ?? (typeof data.url === 'string' ? extractBilibiliAuthFromQrUrl(data.url) : null)
      if (!extracted?.cookie) throw new Error('Bilibili: missing_session_cookie')
      return {
        status: 'connected',
        cookie: extracted.cookie,
        mid: extracted.mid,
        refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
      }
    }
    throw new Error('Bilibili: qr_status_unavailable')
  }

  const verifyQrLogin = async(result: BilibiliQrPollResult, signal?: AbortSignal): Promise<BilibiliNavProfile> => {
    if (result.status != 'connected' || !result.cookie) throw new Error('Bilibili: missing_session_cookie')
    const profile = await getNavProfile(result.cookie, signal).catch(() => {
      throw new Error(signal?.aborted ? 'cancelled' : 'Bilibili: profile_unavailable')
    })
    if (!profile.connected || (result.mid && result.mid != profile.mid)) throw new Error('Bilibili: qr_session_invalid')
    return profile
  }

  const getUserFavoriteFolders = async(mid?: string, cookieOverride?: string, signal?: AbortSignal): Promise<BilibiliFavoriteFolder[]> => {
    const cookie = cookieOverride !== undefined ? normalizeBilibiliCookie(cookieOverride) : await getAuthCookie()
    if (!cookie) throw new Error('Bilibili: login_required')
    let targetMid = mid?.trim() ?? ''
    if (!/^[1-9]\d*$/.test(targetMid)) {
      const match = /(?:^|;\s*)DedeUserID=([1-9]\d*)/.exec(cookie)
      targetMid = match?.[1] ?? ''
    }
    if (!/^[1-9]\d*$/.test(targetMid)) {
      const nav = await getNavProfile(cookie, signal)
      if (!nav.connected || !nav.mid) throw new Error('Bilibili: login_required')
      targetMid = nav.mid
    }
    const folders: BilibiliFavoriteFolder[] = []
    const seen = new Set<string>()
    const createdData = await call('/x/v3/fav/folder/created/list-all', { up_mid: targetMid }, signal, cookie)
    const createdList: Array<Record<string, any>> = Array.isArray(createdData?.list) ? createdData.list : []
    for (const item of createdList) {
      const id = String(item?.id ?? '')
      if (!/^[1-9]\d*$/.test(id) || seen.has(`favorite:${id}`)) continue
      seen.add(`favorite:${id}`)
      const attr = Number(item.attr ?? 0)
      folders.push({
        id,
        title: clean(item.title) || '默认收藏夹',
        count: Math.max(0, Number(item.media_count ?? 0) || 0),
        cover: normalizeCoverUrl(item.cover),
        isPrivate: Boolean(attr & 1),
        kind: 'favorite',
        url: `https://space.bilibili.com/${targetMid}/favlist?fid=${id}`,
        creator: clean(item.upper?.name ?? ''),
      })
    }
    // 自建收藏夹为全量接口，订阅则按页返回。进度按原始条目数计算，展示按类型和 ID 去重。
    const pageSize = 20
    let received = 0
    let total: number | undefined
    for (let page = 1; page <= 500; page++) {
      const collectedData = await call('/x/v3/fav/folder/collected/list', { up_mid: targetMid, pn: page, ps: pageSize, platform: 'web' }, signal, cookie).catch((error: Error) => {
        if (page == 1 && folders.length && error.message == 'Bilibili: -403') return { list: [], count: 0, has_more: false }
        throw error
      })
      const count = collectedData.count
      if (count != null) {
        if (!Number.isSafeInteger(Number(count)) || Number(count) < 0 || (total != null && total != Number(count))) throw new Error('incomplete')
        total = Number(count)
      }
      if (collectedData.list != null && !Array.isArray(collectedData.list)) throw new Error('incomplete')
      const collectedList: Array<Record<string, any>> = collectedData.list ?? []
      const previousSize = seen.size
      for (const item of collectedList) {
        const id = String(item?.id ?? '')
        if (!/^[1-9]\d*$/.test(id)) continue
        const itemType = Number(item.type ?? 11)
        const ownerMid = String(item.mid ?? item.upper?.mid ?? targetMid)
        const kind: 'favorite' | 'season' = itemType === 21 ? 'season' : 'favorite'
        const dedupeKey = `${kind}:${id}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        folders.push({
          id,
          title: clean(item.title) || '收藏合集',
          count: Math.max(0, Number(item.media_count ?? 0) || 0),
          cover: normalizeCoverUrl(item.cover),
          isPrivate: Boolean(Number(item.attr) & 1),
          kind,
          url: kind === 'season'
            ? `https://space.bilibili.com/${ownerMid}/lists/${id}?type=season`
            : `https://www.bilibili.com/medialist/detail/ml${id}`,
          creator: clean(item.upper?.name ?? ''),
        })
      }
      received += collectedList.length
      if (page > 1 && collectedList.length && seen.size == previousSize) throw new Error('incomplete')
      const hasMore = typeof collectedData.has_more == 'boolean' ? collectedData.has_more
        : total == null ? collectedList.length >= pageSize : received < total
      if (total != null && (received > total || hasMore != (received < total))) throw new Error('incomplete')
      if (!hasMore) break
      if (!collectedList.length || page == 500) throw new Error('incomplete')
    }
    return folders
  }

  const resolveInputUrl = async(input: string, signal?: AbortSignal): Promise<string> => {
    const shortUrl = extractBilibiliShortUrl(input)
    if (!shortUrl || !options?.resolveRedirect) return input
    try {
      const resolved = await options.resolveRedirect(shortUrl, signal)
      if (resolved && /^https?:\/\/(?:(?:www|m|space)\.)?bilibili\.com\//i.test(resolved)) return resolved
    } catch {
      // 短链解析失败则回退原文本继续尝试匹配。
    }
    return input
  }

  const readVideo = async(bvid: string, signal?: AbortSignal) => {
    if (signal?.aborted) throw new Error('cancelled')
    const key = 'video:' + bvid
    const saved = cache.get(key)
    if (saved && saved.expires > Date.now()) return saved.value
    const value = await call('/x/web-interface/view', { bvid }, signal)
    if (!Array.isArray(value.pages) || !value.pages.length) throw new Error('Bilibili: invalid_pages')
    cache.set(key, { value, expires: Date.now() + 300_000 })
    if (cache.size > 80) cache.delete(cache.keys().next().value!)
    return value
  }

  const suggest = async(keyword: string, signal?: AbortSignal): Promise<string[]> => {
    if (signal?.aborted) throw new Error('cancelled')
    if (!keyword.trim()) return []
    const body = await request(`https://s.search.bilibili.com/main/suggest?term=${encodeURIComponent(keyword.trim())}&main_ver=v1&highlight=&func=suggest&suggest_type=accurate&sub_type=tag&tag_num=10`, BILIBILI_HEADERS, signal)
    if (signal?.aborted) throw new Error('cancelled')
    if (body?.code != 0 || !Array.isArray(body.result?.tag)) throw new Error('Bilibili: invalid_suggestions')
    const words: string[] = body.result.tag.map((item: Record<string, unknown>) => clean(item.value ?? item.term).trim()).filter(Boolean)
    return [...new Set(words)].slice(0, 10)
  }

  // 搜索结果按需展开，不为每一条视频额外请求分 P 和合集。
  const videoContents = async(id: string, signal?: AbortSignal) => {
    const bvid = id.split(':')[0]
    if (!bvidPattern.test(bvid)) throw new Error('Bilibili: invalid_track')
    const data = await readVideo(bvid, signal)
    if (!Array.isArray(data.pages) || !data.pages.length || data.pages.some((part: Record<string, any>) => !Number.isSafeInteger(part.cid) || part.cid <= 0)) throw new Error('Bilibili: invalid_pages')
    const parts: Array<ReturnType<typeof format>> = data.pages.map((part: Record<string, any>) => format({ ...data, bvid }, part))
    const season = data.ugc_season
    const mid = String(season?.mid ?? data.owner?.mid ?? '')
    const seasonId = String(season?.id ?? '')
    return {
      title: clean(data.title),
      parts,
      collection: /^[1-9]\d*$/.test(mid) && /^[1-9]\d*$/.test(seasonId)
        ? { name: clean(season.title), url: `https://space.bilibili.com/${mid}/lists/${seasonId}?type=season` }
        : undefined,
    }
  }

  const collection = async(input: string, page = 1, limit = 30, signal?: AbortSignal) => {
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('invalid_link')
    const resolvedInput = await resolveInputUrl(input, signal)
    const ref = parseBilibiliCollection(resolvedInput)
    if (ref?.kind == 'favorite') {
      const authCookie = await getAuthCookie()
      const data = await call('/x/v3/fav/resource/list', { media_id: ref.id, pn: page, ps: limit, platform: 'web', type: 0 }, signal, authCookie)
      const total = Number(data.info?.media_count)
      if (!Number.isSafeInteger(total) || total < 0 || (total > 0 && !Array.isArray(data.medias))) throw new Error('Bilibili: invalid_collection')
      const items: Array<Record<string, any>> = data.medias ?? []
      const list = items.filter(item => {
        if (Number(item?.attr) & 9) return false
        if (!Number.isInteger(Number(item?.type))) throw new Error('incomplete')
        if (Number(item.type) != 2) return false
        if (!bvidPattern.test(String(item.bvid))) throw new Error('incomplete')
        return true
      }).map(item => format(item))
      const skipped = items.length - list.length
      const hasMore = typeof data.has_more === 'boolean' ? data.has_more : undefined
      return {
        list,
        total,
        limit,
        page,
        allPage: Math.ceil(total / limit),
        source: 'bi',
        info: { name: clean(data.info.title) },
        incomplete: list.length != items.length,
        rawCount: items.length,
        skipped,
        hasMore,
        kind: 'favorite' as const,
      }
    }
    if (ref) {
      const data = await call(ref.kind == 'season' ? '/x/polymer/web-space/seasons_archives_list' : '/x/series/archives', ref.kind == 'season'
        ? { mid: ref.mid, season_id: ref.id, page_num: page, page_size: limit }
        : { mid: ref.mid, series_id: ref.id, pn: page, ps: limit }, signal)
      const meta = ref.kind == 'season' ? data.meta : (await call('/x/series/series', { series_id: ref.id }, signal)).meta
      const total = Number(data.page?.total)
      const actualLimit = Number(data.page?.page_size ?? data.page?.size)
      if (!Array.isArray(data.archives) || !Number.isSafeInteger(total) || total < 0 || actualLimit != limit) throw new Error('Bilibili: invalid_collection')
      const list: Array<ReturnType<typeof format>> = data.archives.filter((item: Record<string, any>) => bvidPattern.test(String(item.bvid))).map((item: Record<string, any>) => ({ ...format(item), albumName: clean(meta?.name) }))
      return {
        list,
        total,
        limit,
        page,
        allPage: Math.ceil(total / limit),
        source: 'bi',
        info: { name: clean(meta?.name) },
        incomplete: list.length != data.archives.length,
        rawCount: data.archives.length,
        skipped: data.archives.length - list.length,
        hasMore: page * limit < total,
        kind: ref.kind,
      }
    }
    const text = extractTrustedBilibiliUrl(resolvedInput)
    const matched = /^(?:https?:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/)?(BV[0-9A-Za-z]{10})(?:\/?(?:[?#].*)?)$/.exec(text)
    if (!matched) throw new Error('invalid_link')
    const data = await readVideo(matched[1], signal)
    if (!Array.isArray(data.pages) || data.pages.some((part: Record<string, any>) => !Number.isSafeInteger(part.cid) || part.cid <= 0)) throw new Error('Bilibili: invalid_pages')
    const list: Array<ReturnType<typeof format>> = data.pages.slice((page - 1) * limit, page * limit).map((part: Record<string, any>) => format(data, part))
    return {
      list,
      total: data.pages.length,
      limit,
      page,
      allPage: Math.ceil(data.pages.length / limit),
      source: 'bi',
      info: { name: clean(data.title) },
      incomplete: false,
      rawCount: list.length,
      skipped: 0,
      hasMore: page * limit < data.pages.length,
      kind: 'video' as const,
    }
  }

  const importCollection = async(input: string, progress?: (current: number, total: number) => void, shouldCancel?: () => boolean, signal?: AbortSignal) => {
    const isCancelled = () => signal?.aborted === true || shouldCancel?.() === true
    const resolvedInput = await resolveInputUrl(input, signal)
    const list: Array<ReturnType<typeof format>> = []
    const seen = new Set<string>()
    let name = ''
    let total = 0
    let skipped = 0
    let processed = 0
    for (let page = 1; page <= 500; page++) {
      if (isCancelled()) throw new Error('cancelled')
      const result = await collection(resolvedInput, page, 30, signal)
      if (isCancelled()) throw new Error('cancelled')
      if (page == 1) { name = result.info.name; total = result.total }
      // 失效稿件仍占收藏夹名额；缺页、重复页和总数变化不能当作远端删除写回本地。
      if (total != result.total || (result.kind != 'favorite' && result.incomplete)) throw new Error('incomplete')
      processed += result.rawCount
      skipped += result.skipped
      if (processed > total || (!result.rawCount && processed < total)) throw new Error('incomplete')
      if (result.kind == 'favorite' && result.hasMore != null && result.hasMore != (processed < total)) throw new Error('incomplete')
      for (const item of result.list) {
        if (seen.has(item.songmid)) throw new Error('incomplete')
        seen.add(item.songmid)
        list.push(item)
      }
      progress?.(processed, total)
      if (processed == total) {
        if (total && !list.length) throw new Error('incomplete')
        return { list, name, total, skipped }
      }
    }
    throw new Error('incomplete')
  }

  const search = async(keyword: string, page = 1, requestedLimit = 20, signal?: AbortSignal) => {
    const limit = Math.max(1, Math.min(50, requestedLimit))
    const resolvedKeyword = extractBilibiliShortUrl(keyword) ? await resolveInputUrl(keyword, signal) : keyword
    if (parseBilibiliCollection(resolvedKeyword)) return collection(resolvedKeyword, page, limit, signal)
    const matched = /(?:^|\/)(BV[0-9A-Za-z]{10})(?:$|[/?#:])/.exec(resolvedKeyword.trim())
    if (matched) {
      const data = await readVideo(matched[1], signal)
      if (!Array.isArray(data.pages)) throw new Error('Bilibili: invalid_pages')
      const pages: Array<Record<string, any>> = data.pages
      return { list: pages.slice((page - 1) * limit, page * limit).map(part => format(data, part)), total: pages.length, allPage: Math.ceil(pages.length / limit), limit, source: 'bi' }
    }
    const cacheKey = 'search:' + JSON.stringify([keyword.trim(), page, limit])
    const cached = cache.get(cacheKey)
    if (signal?.aborted) throw new Error('cancelled')
    if (cached && cached.expires > Date.now()) return cached.value as { list: Array<ReturnType<typeof format>>, total: number, allPage: number, limit: number, source: string }
    const authCookie = await getAuthCookie()
    const fpCookie = await getFingerprint()
    const data = await call('/x/web-interface/search/type', { search_type: 'video', keyword, page, page_size: limit }, signal, mergeCookies(fpCookie, authCookie))
    if (!Array.isArray(data.result)) throw new Error('Bilibili: invalid_search')
    const results: Array<Record<string, any>> = data.result
    const result = { list: results.filter(item => bvidPattern.test(String(item.bvid))).map(item => format(item)), total: Number(data.numResults) || 0, allPage: Number(data.numPages) || 0, limit, source: 'bi' }
    cache.set(cacheKey, { value: result, expires: Date.now() + 30_000 })
    if (cache.size > 80) cache.delete(cache.keys().next().value!)
    return result
  }

  const readStreams = async(id: string, signal?: AbortSignal) => {
    const [bvid, rawCid] = id.split(':')
    if (!bvidPattern.test(bvid) || !/^\d+$/.test(rawCid ?? '')) throw new Error('Bilibili: invalid_track')
    const detail = await readVideo(bvid, signal)
    const pages: Array<Record<string, any>> = detail.pages
    if (!Array.isArray(pages)) throw new Error('Bilibili: invalid_pages')
    const part = rawCid == '0' ? pages[0] : pages.find(item => String(item.cid) == rawCid)
    if (!part) throw new Error('Bilibili: part_removed')
    return fetchStreams(bvid, Number(part.cid), signal)
  }

  const fetchStreams = async(bvid: string, cid: number, signal?: AbortSignal) => {
    if (!bvidPattern.test(bvid) || !Number.isSafeInteger(cid) || cid <= 0) throw new Error('Bilibili: invalid_track')
    const authCookie = await getAuthCookie()
    const baseParams = { bvid, cid, qn: 120, fnver: 0, fnval: 4048, fourk: 1 }
    if (authCookie) {
      let fullCookie = authCookie
      if (!/buvid3=/i.test(authCookie)) {
        try {
          fullCookie = mergeCookies(await getFingerprint(), authCookie)
        } catch {
          fullCookie = authCookie
        }
      }
      const mixinKey = await getWbiMixinKey(fullCookie, signal)
      if (mixinKey) {
        try {
          return await call('/x/player/wbi/playurl', signWbiParams(baseParams, mixinKey), signal, fullCookie)
        } catch (error: any) {
          if (error?.message === 'cancelled') throw error
        }
      }
      return call('/x/player/playurl', baseParams, signal, fullCookie)
    }
    return call('/x/player/playurl', { bvid, cid, fnval: 16 }, signal)
  }

  const backgroundVideo = async(id: string, signal?: AbortSignal): Promise<string> => {
    const data = await readStreams(id, signal)
    const videos: Array<Record<string, any>> = Array.isArray(data.dash?.video) ? data.dash.video : []
    const tracks = videos.filter(item => item && /^avc1/i.test(String(item.codecs)) && Number(item.height) > 0 && Number(item.height) <= 1080)
    tracks.sort((a, b) => Math.abs(a.height - 720) - Math.abs(b.height - 720) || a.bandwidth - b.bandwidth)
    for (const item of tracks) {
      const backups = item.backupUrl ?? item.backup_url
      const candidates = [item.baseUrl ?? item.base_url, ...(Array.isArray(backups) ? backups : [])]
      const url = candidates.find(value => typeof value === 'string' && isBilibiliMediaUrl(value))
      if (url) return url
    }
    throw new Error('Bilibili: video_unavailable')
  }

  const findBackgroundVideo = async(name: string, singer: string, signal?: AbortSignal, interval?: string | null) => {
    const title = name.trim().toLocaleLowerCase()
    if (!title) return ''
    const artists = singer.toLocaleLowerCase().split('、').map(artist => artist.trim()).filter(Boolean)
    const result = await search([name, singer, 'MV'].filter(Boolean).join(' '), 1, 6, signal)
    const seconds = duration(interval)
    const match = result.list.find(row => (!seconds || Math.abs(duration(row.interval) - seconds) < 5) && row.name.toLocaleLowerCase().includes(title) &&
      (!artists.length || artists.some(artist => (row.name + ' ' + row.singer).toLocaleLowerCase().includes(artist))))
    return match ? backgroundVideo(match.songmid, signal) : ''
  }

  const playback = async(id: string, signal?: AbortSignal, preferredQuality?: string) => {
    const data = await readStreams(id, signal)
    const audio: Array<Record<string, any>> = Array.isArray(data.dash?.audio) ? data.dash.audio : []
    const mp4Tracks = audio.filter(item => /^mp4a/i.test(String(item.codecs ?? ''))).sort((a, b) => Number(b.bandwidth) - Number(a.bandwidth))
    const aacUrl = pickPreferredUrl(mp4Tracks)

    if (wantsLosslessQuality(preferredQuality)) {
      const rawFlac = data.dash?.flac?.audio
      const flacTracks: Array<Record<string, any>> = Array.isArray(rawFlac)
        ? rawFlac.filter(Boolean)
        : (rawFlac && typeof rawFlac === 'object' ? [rawFlac] : [])
      const hiResUrl = pickPreferredUrl(flacTracks)
      if (hiResUrl) {
        const quality: BilibiliAudioQuality = preferredQuality?.toLowerCase() === 'flac' ? 'flac' : 'flac24bit'
        return { url: hiResUrl, quality, fallbackUrl: aacUrl }
      }
    }

    if (!aacUrl) throw new Error('Bilibili: audio_unavailable')
    return { url: aacUrl, quality: '192k' as BilibiliAudioQuality }
  }

  const invalidateWbiCache = () => {
    wbiCache = undefined
  }

  return {
    search,
    suggest,
    videoContents,
    playback,
    backgroundVideo,
    findBackgroundVideo,
    collection,
    importCollection,
    prepareSearch: getFingerprint,
    fetchStreams,
    generateQrLogin,
    pollQrLogin,
    verifyQrLogin,
    getNavProfile,
    getUserFavoriteFolders,
    invalidateWbiCache,
  }
}
