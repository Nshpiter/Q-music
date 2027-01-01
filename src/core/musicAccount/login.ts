// 使用 QQ 互联的官方网页授权入口，让服务端生成签名和 ptlogin 参数。
// 100497308 是互联 client_id，不能直接当作 ptlogin 的 appid。
const qqRedirect = 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https%3A%2F%2Fy.qq.com%2F'
export const LOGIN_URLS = {
  bi: 'https://passport.bilibili.com/login',
  kg: 'https://www.kugou.com/',
  kw: 'https://www.kuwo.cn/?login=open',
  tx: `https://graph.qq.com/oauth2.0/authorize?client_id=100497308&redirect_uri=${encodeURIComponent(qqRedirect)}&response_type=code&scope=all&display=mobile`,
  wy: 'https://music.163.com/m/login',
} as const

// 通过 QQ 音乐官方回调在当前 WebView 写入微信账号 Cookie，不跳到外部浏览器。
// appid 是 QQ 音乐公开的微信 OAuth 应用标识，不是 App Secret，也不是用户的密钥。
const wechatRedirect = 'https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/'
export const QQ_WECHAT_LOGIN_URL = `https://open.weixin.qq.com/connect/qrconnect?appid=wx48db31d50e334801&redirect_uri=${encodeURIComponent(wechatRedirect)}&response_type=code&scope=snsapi_login&state=STATE`

export const QQ_CALLBACK = 'qmusic://account/qq?url='
export const QQ_RETURN = 'qmusic://account/qq'

export const isQQCallback = (url: string) => url == QQ_RETURN || url.startsWith(QQ_CALLBACK)

// 网易官方 OAuth 仍可能返回 HTTP 回调；在原 WebView 内升级 HTTPS 后完成 Cookie 写入。
export const normalizeLoginNavigation = (url: string, provider: 'tx' | 'wy' | 'kg' | 'bi' | 'kw') => {
  if (provider == 'kw' && /^http:\/\/(?:i\.kuwo\.cn\/US\/platform\/qq\.jsp|www\.kuwo\.cn\/callback)(?:[/?#]|$)/i.test(url) && !/[\s\\]/.test(url)) return url.replace(/^http:/i, 'https:')
  if (provider == 'wy' && /^http:\/\/(?:music|y\.music)\.163\.com\/back\/(?:qq|weixin)(?:[/?#]|$)/i.test(url) && !/[\s\\]/.test(url)) return url.replace(/^http:/i, 'https:')
  return url
}

export const getQQCallbackUrl = (url: string, provider: 'tx' | 'wy' | 'kg' | 'bi' | 'kw' = 'tx'): string | null => {
  // 酷我仅恢复原始授权会话，不从应用外接收回调网址。
  if (provider == 'kw' || !url.startsWith(QQ_CALLBACK)) return null
  let target = url.slice(QQ_CALLBACK.length)
  try {
    if (!target.startsWith('https://')) target = decodeURIComponent(target)
  } catch { return null }
  target = normalizeLoginNavigation(target, provider)
  // 网易云 QQ 授权也可能直接返回网易云回调；凭证始终由原 WebView 接收。
  const official = /^https:\/\/(?:[a-z0-9-]+\.)*qq\.com(?::443)?(?:[/?#]|$)/i.test(target) ||
    (provider == 'wy' && /^https:\/\/music\.163\.com(?::443)?(?:[/?#]|$)/i.test(target))
  return official && !/[\s\\]/.test(target) ? target : null
}

const KUWO_QQ_CLIENT_ID = '100243533'

const parseQuery = (query: string) => {
  const params = new Map<string, string>()
  for (const part of query.split('&')) {
    const eq = part.indexOf('=')
    if (eq < 1) continue
    try {
      const key = decodeURIComponent(part.slice(0, eq))
      if (!params.has(key)) params.set(key, decodeURIComponent(part.slice(eq + 1)))
    } catch {}
  }
  return params
}

// 只处理首次桌面授权入口。QQ 可能把移动授权重定向到 show，不能再次改回 authorize。
export const normalizeKuwoQQAuthUrl = (url: string): string | null => {
  const match = /^https:\/\/graph\.qq\.com\/oauth2\.0\/(?:show|authorize)\?([^#]*)(#.*)?$/i.exec(url)
  if (!match) return null
  const params = parseQuery(match[1])
  if (params.get('client_id') !== KUWO_QQ_CLIENT_ID || params.get('display')?.toLowerCase() == 'mobile') return null
  const redirectUri = params.get('redirect_uri') ?? ''
  if (!/^https?:\/\/i\.kuwo\.cn\/US\/platform\/qq\.jsp(?:\?|$)/i.test(redirectUri) || /[\s\\]/.test(redirectUri)) return null
  const query = match[1].split('&').filter(part => !/^display=/i.test(part))
  // 桌面 show 可省略授权类型，authorize 需要显式声明。不要额外申请权限。
  if (!params.has('response_type')) query.push('response_type=code')
  query.push('display=mobile')
  return 'https://graph.qq.com/oauth2.0/authorize?' + query.join('&') + (match[2] ?? '')
}

export const isKuwoLoginOrigin = (url: string) => /^https:\/\/(?:[a-z0-9-]+\.)*(?:kuwo\.cn|qq\.com)(?::443)?(?:[/?#]|$)/i.test(url) && !/[\s\\]/.test(url)
export const KUWO_HOME = 'https://www.kuwo.cn/'
export const isKuwoLoginPage = (url: string) => /^https:\/\/www\.kuwo\.cn\/(?:[?#]|$)/i.test(url) && !/[\s\\]/.test(url)
export const isKuwoCallbackUrl = (url: string) => /^https:\/\/www\.kuwo\.cn\/callback\/?(?:[?#]|$)/i.test(url) && !/[\s\\]/.test(url)

export const getLoginAppUrl = (url: string, provider: 'tx' | 'wy' | 'kg' | 'bi' | 'kw'): string | null => {
  if (provider == 'kg' || provider == 'bi') return null
  if (provider == 'wy' && /^orpheus:\/\//i.test(url)) return url
  if (!/^wtloginmqq:\/\/ptlogin\/qlogin\?/i.test(url)) return null
  // 二维码授权由原 WebView 轮询结果，回跳只负责唤醒应用，不携带登录凭证。
  // 兼容其他平台的旧式直跳，但 QQ 音乐不再依赖客户端交还临时登录 URL。
  const withoutCallback = url.replace(/([?&])schemacallback=[^&]*/ig, '$1').replace(/&&+/g, '&').replace(/[?&]$/, '')
  return `${withoutCallback}&schemacallback=${encodeURIComponent(/[?&]qrcode=/.test(url) ? QQ_RETURN : QQ_CALLBACK)}`
}
