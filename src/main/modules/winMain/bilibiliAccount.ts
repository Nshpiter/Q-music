import { BrowserWindow, safeStorage, session } from 'electron'
import QRCode from 'qrcode'
import getStore from '@main/utils/store'
import { getProxy } from '@main/utils'
import { BILIBILI_HEADERS, createBilibiliClient, isBilibiliAccountResource, normalizeBilibiliCookie, type BilibiliNavProfile, type BilibiliQrPollResult, type BilibiliQrSession } from '@common/utils/bilibili'

export interface BilibiliAccountSession {
  cookie: string
  mid: string
  refreshToken?: string
  name?: string
  avatar?: string
  vip?: boolean
  vipLabel?: string
}

const storeName = 'music_account_credentials'
const storeField = 'bilibiliSession'
const accountSession = () => session.fromPartition('persist:qmusic-account-bilibili')
let sessionRevision = 0

const extractCookieField = (cookie: string, key: string): string => {
  const match = new RegExp(`(?:^|;\\s*)${key}=([^;\\s]+)`).exec(cookie)
  return match?.[1]?.trim() ?? ''
}

export const parseBilibiliAccountSession = (raw: unknown): BilibiliAccountSession | null => {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const cookie = normalizeBilibiliCookie(String(data.cookie ?? ''))
  if (!extractCookieField(cookie, 'SESSDATA')) return null
  const midRaw = String(data.mid ?? extractCookieField(cookie, 'DedeUserID') ?? '').trim()
  return {
    cookie,
    mid: /^[1-9]\d*$/.test(midRaw) ? midRaw : '',
    refreshToken: typeof data.refreshToken === 'string' ? data.refreshToken : undefined,
    name: typeof data.name === 'string' ? data.name : undefined,
    avatar: typeof data.avatar === 'string' ? data.avatar : undefined,
    vip: typeof data.vip === 'boolean' ? data.vip : undefined,
    vipLabel: typeof data.vipLabel === 'string' ? data.vipLabel : undefined,
  }
}

export const readBilibiliSession = (): BilibiliAccountSession | null => {
  try {
    const value = getStore(storeName).get<string>(storeField)
    if (!value || !safeStorage.isEncryptionAvailable()) return null
    return parseBilibiliAccountSession(JSON.parse(safeStorage.decryptString(Buffer.from(value, 'base64'))))
  } catch {
    return null
  }
}

export const saveBilibiliSession = (value: unknown): BilibiliAccountSession => {
  const data = parseBilibiliAccountSession(value)
  if (!data || !safeStorage.isEncryptionAvailable()) throw new Error('无法保存 B 站登录状态')
  getStore(storeName).set(storeField, safeStorage.encryptString(JSON.stringify(data)).toString('base64'))
  sessionRevision++
  return data
}

let loginWindow: BrowserWindow | null = null
let loginTask: Promise<'connected' | 'cancelled'> | null = null

export const logoutBilibili = async() => {
  sessionRevision++
  loginWindow?.close()
  getStore(storeName).set(storeField, '')
  api.invalidateWbiCache()
  await accountSession().clearStorageData()
}

const applyProxy = async(proxyKey: string) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      accountSession().setProxy(proxyKey != 'system'
        ? { mode: 'fixed_servers', proxyRules: proxyKey }
        : { mode: 'system' }),
      new Promise<never>((resolve, reject) => { timer = setTimeout(() => { reject(new Error('unavailable')) }, 12_000) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

let proxySetup: { key: string, ready: Promise<void> } | undefined
const configureProxy = async() => {
  const proxy = getProxy()
  const key = proxy?.host ? `http://${proxy.host}:${proxy.port}` : 'system'
  if (proxySetup?.key == key) return proxySetup.ready
  const ready = applyProxy(key).catch(error => {
    if (proxySetup?.ready === ready) proxySetup = undefined
    throw error
  })
  proxySetup = { key, ready }
  return ready
}

const fetchJson = async(url: string, headers: Record<string, string>, signal?: AbortSignal, onSetCookie?: (value: string | string[]) => void) => {
  const timeout = AbortSignal.timeout(15_000)
  const response = await accountSession().fetch(url, {
    method: 'GET',
    headers,
    redirect: 'error',
    credentials: 'omit',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!response.ok) throw new Error(`Bilibili HTTP ${response.status}`)
  // 仅扫码轮询读取本次响应的凭据，不与 Electron 的持久 Cookie 共享。
  if (onSetCookie && url.startsWith('https://passport.bilibili.com/x/passport-login/web/qrcode/poll?')) {
    const cookies = response.headers?.getSetCookie?.()
    const value = cookies?.length ? cookies : response.headers?.get?.('set-cookie')
    if (value) onSetCookie(value)
  }
  return response.json() as Promise<Record<string, any>>
}

const api = createBilibiliClient(fetchJson, { getAuthCookie: () => readBilibiliSession()?.cookie })

const maskMid = (value: string) => {
  const clean = value.trim()
  if (!clean) return ''
  if (clean.length <= 4) return clean
  return `${'•'.repeat(Math.min(4, clean.length - 4))}${clean.slice(-4)}`
}

const requireSession = () => readBilibiliSession() ?? (() => { throw new Error('login_required') })()
const assertSession = (before: BilibiliAccountSession) => {
  const after = readBilibiliSession()
  if (!after || extractCookieField(after.cookie, 'SESSDATA') !== extractCookieField(before.cookie, 'SESSDATA')) {
    throw new Error('account_changed')
  }
}

// 仅代理固定的只读接口，不把登录凭据交给渲染进程，也不跟随跳转。
export const getBilibiliResource = async(input: string) => {
  const url = new URL(input)
  if (!isBilibiliAccountResource(url)) throw new Error('invalid_request')
  const current = readBilibiliSession()
  if (!current) return null
  const revision = sessionRevision
  await configureProxy()
  if (revision != sessionRevision) throw new Error('account_changed')
  let result: Record<string, any>
  if (url.pathname == '/x/player/playurl') {
    const data = await api.fetchStreams(url.searchParams.get('bvid') ?? '', Number(url.searchParams.get('cid')), AbortSignal.timeout(15_000))
    result = { code: 0, data }
  } else {
    const fp = url.pathname == '/x/web-interface/search/type' ? await api.prepareSearch() : ''
    const cookie = normalizeBilibiliCookie(`${fp}; ${current.cookie}`)
    result = await fetchJson(url.href, { ...BILIBILI_HEADERS, Cookie: cookie })
  }
  if (revision != sessionRevision) throw new Error('account_changed')
  return result
}

export const inspectBilibiliAccount = async() => {
  const saved = readBilibiliSession()
  const revision = sessionRevision
  const disconnected = {
    state: 'disconnected' as const,
    displayName: '',
    avatar: '',
    accountHint: '',
    vipLabel: '',
    isVip: false,
    hasSession: false,
  }
  if (!saved) return disconnected
  try {
    await configureProxy()
    const nav = await api.getNavProfile(saved.cookie)
    if (revision != sessionRevision) return disconnected
    if (!nav.connected) {
      return {
        state: 'expired' as const,
        displayName: saved.name ?? '',
        avatar: saved.avatar ?? '',
        accountHint: saved.mid ? `B站 · ${maskMid(saved.mid)}` : '哔哩哔哩',
        vipLabel: '',
        isVip: false,
        hasSession: true,
      }
    }
    return {
      state: 'connected' as const,
      displayName: nav.name || saved.name || '哔哩哔哩账号',
      avatar: nav.avatar || saved.avatar || '',
      accountHint: nav.mid ? `B站 · ${maskMid(nav.mid)}` : '哔哩哔哩',
      vipLabel: nav.vipLabel,
      isVip: nav.vip,
      hasSession: true,
    }
  } catch {
    if (revision != sessionRevision) return disconnected
    return {
      state: 'unavailable' as const,
      displayName: saved.name ?? '哔哩哔哩账号',
      avatar: saved.avatar ?? '',
      accountHint: saved.mid ? `B站 · ${maskMid(saved.mid)}` : '哔哩哔哩',
      vipLabel: saved.vipLabel ?? '',
      isVip: Boolean(saved.vip),
      hasSession: true,
    }
  }
}

export const getBilibiliPlaylists = async() => {
  const current = requireSession()
  await configureProxy()
  const resolvedMid = /^[1-9]\d*$/.test(current.mid)
    ? current.mid
    : await (async() => {
      const nav = await api.getNavProfile(current.cookie)
      if (!nav.connected || !nav.mid) throw new Error('login_required')
      return nav.mid
    })()
  const folders = await api.getUserFavoriteFolders(resolvedMid, current.cookie)
  assertSession(current)
  return folders.map(folder => {
    const seasonMatch = folder.kind === 'season' ? /space\.bilibili\.com\/(\d+)\/lists\/(\d+)/.exec(folder.url) : null
    const id = seasonMatch ? `account:${resolvedMid}:season:${seasonMatch[1]}:${seasonMatch[2]}` : `account:${resolvedMid}:${folder.id}`
    const isCreated = folder.kind === 'favorite' && folder.url.includes(`/space.bilibili.com/${resolvedMid}/favlist`)
    return {
      id,
      name: folder.isPrivate ? `${folder.title}（私密）` : folder.title,
      cover: folder.cover,
      trackCount: folder.count,
      creator: folder.creator || (current.name ?? ''),
      kind: (isCreated ? 'created' : 'favorite') as 'created' | 'favorite',
    }
  })
}

export const getBilibiliPlaylistTracks = async(id: string) => {
  const current = requireSession()
  const seasonMatch = /^account:(\d+):season:(\d+):(\d+)$/.exec(id)
  const favMatch = /^account:(\d+):(\d+)$/.exec(id)
  if (!seasonMatch && !favMatch) throw new Error('unavailable')
  const ownerMid = seasonMatch ? seasonMatch[1] : favMatch![1]
  if (current.mid && ownerMid !== current.mid) throw new Error('account_changed')
  await configureProxy()
  const targetUrl = seasonMatch
    ? `https://space.bilibili.com/${seasonMatch[2]}/lists/${seasonMatch[3]}?type=season`
    : `https://www.bilibili.com/medialist/detail/ml${favMatch![2]}`
  const result = await api.importCollection(targetUrl)
  assertSession(current)
  return {
    ids: result.list.map(item => item.songmid),
    tracks: result.list,
  }
}

const loginHtml = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>哔哩哔哩账号登录</title><style>body{margin:0;padding:24px 20px;text-align:center;font:14px system-ui;color:#23302e;background:#f7faf8}h1{font-size:21px;margin:0 0 8px}img{width:240px;height:240px;max-width:100%;object-fit:contain;background:#fff;border-radius:16px;border:1px solid rgba(0,0,0,.08);padding:8px;box-sizing:border-box}p{line-height:1.6;color:#53625e;margin:12px 0}button{border:0;border-radius:12px;padding:11px 22px;background:#ffe4ec;color:#c23b68;font-weight:600;cursor:pointer}button:hover{filter:brightness(.97)}</style>
<h1>哔哩哔哩登录</h1><p>使用哔哩哔哩 App 扫码，在手机上确认登录</p><img id="qr" alt="正在获取登录二维码"><p id="status" role="status">正在获取二维码…</p><button onclick="window.open('about:blank#refresh')">刷新二维码</button><p>登录后可同步公开和私密收藏夹。Hi-Res 音质取决于视频和账号权益。</p></html>`

export const openBilibiliLogin = async(): Promise<'connected' | 'cancelled'> => {
  if (loginTask && loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.show()
    loginWindow.focus()
    return loginTask
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('credential_storage')
  loginTask = new Promise(resolve => {
    const parent = BrowserWindow.getFocusedWindow() ?? undefined
    const win = new BrowserWindow({
      parent,
      modal: !!parent,
      width: 420,
      height: 600,
      resizable: false,
      show: false,
      autoHideMenuBar: true,
      title: '哔哩哔哩账号登录',
      backgroundColor: '#f7faf8',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false },
    })
    loginWindow = win
    let controller: AbortController | undefined
    let timer: NodeJS.Timeout | undefined
    let generation = 0
    let settled = false

    const finish = (status: 'connected' | 'cancelled') => {
      if (settled) return
      settled = true
      generation++
      controller?.abort()
      clearTimeout(timer)
      loginWindow = null
      loginTask = null
      resolve(status)
      if (!win.isDestroyed()) win.close()
    }

    const display = async(message: string, image?: string) => {
      if (win.isDestroyed()) return
      const updateImage = image === undefined
        ? ''
        : image
          ? `document.getElementById('qr').src=${JSON.stringify(image)};`
          : "document.getElementById('qr').removeAttribute('src');document.getElementById('qr').alt='';"
      await win.webContents.executeJavaScript(`document.getElementById('status').textContent=${JSON.stringify(message)};${updateImage}`).catch(() => {})
    }

    const start = async() => {
      controller?.abort()
      clearTimeout(timer)
      const attempt = ++generation
      const revision = sessionRevision
      const abort = new AbortController()
      const active = () => attempt == generation && !settled && !abort.signal.aborted && revision == sessionRevision
      controller = abort
      await display('正在获取二维码…', '')
      let qr: BilibiliQrSession
      let image: string
      try {
        await configureProxy()
        if (!active()) return
        qr = await api.generateQrLogin(abort.signal)
        if (!active()) return
        image = await QRCode.toDataURL(qr.url, { width: 260, margin: 1, errorCorrectionLevel: 'M' })
      } catch {
        if (active()) await display('二维码加载失败，请点击刷新重试')
        return
      }
      if (!active()) return
      await display('请使用哔哩哔哩 App 扫码', image)

      // 授权成功的二维码已被消费。网络波动时只重试资料校验，不能再查原来的二维码。
      const verify = async(result: BilibiliQrPollResult, retry = true) => {
        if (!active()) return
        let nav: BilibiliNavProfile
        try {
          nav = await api.verifyQrLogin(result, abort.signal)
        } catch (error) {
          if (!active()) return
          if (error instanceof Error && error.message == 'Bilibili: qr_session_invalid') {
            await display('哔哩哔哩未接受本次登录凭据，请刷新二维码后重新扫码', '')
          } else if (retry) {
            await display('已确认登录，正在重试账号校验…')
            if (active()) timer = setTimeout(() => { void verify(result, false) }, 1500)
          } else {
            await display('已确认登录，但暂时无法校验账号，请稍后刷新重试', '')
          }
          return
        }
        if (!active()) return
        try {
          saveBilibiliSession({
            cookie: result.cookie,
            mid: nav.mid,
            refreshToken: result.refreshToken,
            name: nav.name,
            avatar: nav.avatar,
            vip: nav.vip,
            vipLabel: nav.vipLabel,
          })
          api.invalidateWbiCache()
        } catch {
          await display('登录凭证保存失败，请检查本机存储后刷新重试', '')
          return
        }
        finish('connected')
      }

      let unavailableCount = 0
      const poll = async() => {
        if (!active()) return
        try {
          const result = await api.pollQrLogin(qr.qrcodeKey, abort.signal)
          if (!active()) return
          unavailableCount = 0
          if (result.status == 'expired') {
            await display('二维码已过期，请点击刷新', '')
            return
          }
          if (result.status == 'connected') {
            await display('已确认登录，正在校验账号…', '')
            return verify(result)
          }
          await display(result.status == 'scanned' ? '已扫码，请在哔哩哔哩 App 中确认登录' : '等待扫码…')
        } catch (error) {
          if (!active()) return
          if (error instanceof Error && error.message == 'Bilibili: missing_session_cookie') {
            await display('已确认登录，但未收到登录凭据，请刷新二维码后重新扫码', '')
            return
          }
          if (error instanceof Error && error.message == 'Bilibili: qr_status_unavailable') {
            unavailableCount++
            if (unavailableCount >= 3) {
              await display('暂时无法确认扫码状态，请刷新二维码后重试', '')
              return
            }
            await display('正在重新确认扫码状态…')
          } else {
            unavailableCount = 0
            await display('连接暂时失败，正在重试；也可刷新二维码')
          }
        }
        if (!active()) return
        if (Date.now() >= qr.expiresAt) {
          await display('等待扫码确认超时，请刷新二维码后重试', '')
          return
        }
        timer = setTimeout(() => { void poll() }, 2000)
      }
      void poll()
    }

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url == 'about:blank#refresh') void start()
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', event => { event.preventDefault() })
    win.once('ready-to-show', () => { win.show(); win.focus() })
    win.once('closed', () => { finish('cancelled') })
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(loginHtml)}`)
      .then(async() => { if (!settled) await start() })
      .catch(() => { finish('cancelled') })
  })
  return loginTask
}
