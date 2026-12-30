import { getProviderCookies, isNeteaseLoginCookieValid, isQQLoginCookieValid } from './cookies'
import { kugouApi, readKugouSession } from './kugou'
import { readBilibiliSession, getBilibiliSessionRevision } from './bilibili'
import { bilibiliClient } from '@/utils/musicSdk/bi'
import { getKuwoLoginInfo, verifyKuwoCookie } from './kuwo'
import { getQQCredentials, getQQRequestComm, getQQWebCsrfTokens } from './qqCredentials'
import { request, wyRequest } from './requests'
import type { MusicAccountProvider } from './types'
import { verifyProviderCookies } from './verify'

export interface MusicAccountProfile {
  provider: MusicAccountProvider
  connected: boolean
  displayName: string
  avatar: string
  accountHint: string
  vipLabel: string
  isVip: boolean
  checkedAt: number
}

type Row = Record<string, any>

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const profileCache = new Map<MusicAccountProvider, {
  identity: string
  profile: MusicAccountProfile
  expiresAt: number
}>()

const lastValidProfiles = new Map<MusicAccountProvider, {
  identity: string
  profile: MusicAccountProfile
}>()

const accountChangeListeners = new Set<(provider?: MusicAccountProvider) => void>()

export const subscribeMusicAccountChange = (listener: (provider?: MusicAccountProvider) => void) => {
  accountChangeListeners.add(listener)
  return () => { accountChangeListeners.delete(listener) }
}

export const notifyMusicAccountChange = (provider?: MusicAccountProvider) => {
  for (const listener of [...accountChangeListeners]) {
    try {
      listener(provider)
    } catch {}
  }
}

export const invalidateMusicAccountProfile = (provider?: MusicAccountProvider) => {
  if (provider) {
    profileCache.delete(provider)
  } else {
    profileCache.clear()
  }
}

export const clearLastKnownMusicAccountProfile = (provider?: MusicAccountProvider) => {
  if (provider) {
    profileCache.delete(provider)
    lastValidProfiles.delete(provider)
  } else {
    profileCache.clear()
    lastValidProfiles.clear()
  }
}

export const maskAccountId = (value: string) => {
  const clean = value.trim()
  if (!clean) return ''
  if (clean.length <= 4) return clean
  return `${'•'.repeat(Math.min(4, clean.length - 4))}${clean.slice(-4)}`
}

const normalizeRemoteImageUrl = (value: unknown) => {
  const url = String(value ?? '').trim()
  if (!url) return ''
  if (url.startsWith('//')) return `https:${url}`
  if (/^http:\/\//i.test(url)) return url.replace(/^http:\/\//i, 'https://')
  return /^https:\/\//i.test(url) ? url : ''
}

export const parseQQVipLabel = (creator?: Row | null): string => {
  if (!creator || typeof creator != 'object') return ''
  const lvList: Row[] = Array.isArray(creator.lvinfo) ? creator.lvinfo : []
  const urls = lvList
    .map(item => String(item?.iconurl ?? item?.icon_url ?? item?.jumpurl ?? item?.desc ?? ''))
    .join(' ')
    .toLowerCase()
  if (/(?:svip|super_vip|s_vip|超级会员)/.test(urls)) return 'SVIP'
  if (/(?:g_vip|green|vip_g|lvd|luxury|绿钻|vip\d)/.test(urls)) return '绿钻'
  const svipFlag = Number(creator.svip ?? creator.is_svip ?? creator.super_vip ?? 0)
  if (svipFlag > 0) return 'SVIP'
  const vipType = Number(creator.vip ?? creator.is_vip ?? creator.vip_type ?? creator.green_vip ?? 0)
  if (vipType >= 2) return 'SVIP'
  if (vipType == 1) return '绿钻'
  return ''
}

export const parseNeteaseVipLabel = (account?: Row | null, profile?: Row | null): string => {
  const vipType = Number(account?.vipType ?? profile?.vipType ?? 0)
  if (!Number.isFinite(vipType) || vipType <= 0) return ''
  if (vipType >= 11) return '黑胶VIP'
  if (vipType == 10) return '音乐包'
  return 'VIP'
}

export const parseKugouVipLabel = (info?: { vipType?: number, isVip?: boolean } | null): string => {
  if (!info?.isVip) return ''
  if ((info.vipType ?? 0) >= 6) return 'SVIP'
  return 'VIP'
}

const disconnectedProfile = (provider: MusicAccountProvider): MusicAccountProfile => ({
  provider,
  connected: false,
  displayName: '',
  avatar: '',
  accountHint: '',
  vipLabel: '',
  isVip: false,
  checkedAt: Date.now(),
})

const isAuthRejectedError = (error: unknown): boolean => {
  const msg = error instanceof Error
    ? error.message
    : typeof (error as { message?: unknown })?.message == 'string'
      ? (error as { message: string }).message
      : ''
  return msg == 'login_required' || msg == 'account_changed'
}

const fetchQQHomepageProfile = async(
  cookies: Record<string, string>,
  uin: string,
): Promise<{ displayName: string, avatar: string, vipLabel: string }> => {
  const csrf = getQQWebCsrfTokens(cookies)
  const params = new URLSearchParams({
    ct: '20',
    cv: '4747474',
    cid: '205360838',
    userid: uin,
    loginUin: uin,
    reqfrom: '1',
    format: 'json',
    inCharset: 'utf-8',
    outCharset: 'utf-8',
    ...csrf,
  })
  const headers = {
    Referer: 'https://y.qq.com/',
    Origin: 'https://y.qq.com',
    'User-Agent': BROWSER_UA,
  }
  const endpoints = [
    `https://c6.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?${params.toString()}`,
    `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?${params.toString()}`,
  ]
  for (const endpoint of endpoints) {
    try {
      const homepage = await request(endpoint, cookies, { headers })
      const creator = (homepage.data?.creator ?? homepage.creator) as Row | undefined
      if (!creator || typeof creator != 'object') continue
      const displayName = String(creator.nick ?? creator.nickname ?? '').trim()
      const avatar = normalizeRemoteImageUrl(creator.headpic ?? creator.avatarUrl ?? creator.avatar_url)
      const vipLabel = parseQQVipLabel(creator)
      if (displayName || avatar || vipLabel) {
        return { displayName, avatar, vipLabel }
      }
    } catch {
      // 尝试下一个候选端点
    }
  }

  // 回退使用已通过鉴权的 musicu.fcg 主页/会员接口（兼容微信登录与移动网络限制）
  try {
    const musicu = await request('https://u.y.qq.com/cgi-bin/musicu.fcg', cookies, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
        'User-Agent': BROWSER_UA,
      },
      body: JSON.stringify({
        comm: getQQRequestComm(cookies, 24),
        header: {
          module: 'music.UnifiedHomepage.UnifiedHomepageSrv',
          method: 'GetHomepageHeader',
          param: { uin },
        },
        vip: {
          module: 'music.vip.VipInfoSvr',
          method: 'GetVipInfo',
          param: { uin },
        },
      }),
    })
    const headerData = (musicu.header?.data ?? {}) as Row
    const creator = (headerData.creator ?? headerData.userInfo ?? headerData.UserInfo ?? headerData) as Row
    const vipData = (musicu.vip?.data ?? {}) as Row
    const displayName = String(creator.nick ?? creator.nickname ?? creator.Nick ?? '').trim()
    const avatar = normalizeRemoteImageUrl(
      creator.headpic ?? creator.headPic ?? creator.avatarUrl ?? creator.avatar_url ?? creator.Avatar ?? creator.pic,
    )
    const vipLabel = parseQQVipLabel(creator) || parseQQVipLabel(vipData)
    if (displayName || avatar || vipLabel) {
      return { displayName, avatar, vipLabel }
    }
  } catch {
    // 资料回退失败不影响连接状态
  }

  return { displayName: '', avatar: '', vipLabel: '' }
}

/**
 * 0ms 本地预读（不发网络请求）：
 * 若本地存在有效登录态，立即返回最近缓存的头像/昵称/会员状态，避免「我的」页冷启动先闪烁「去登录」。
 */
export const peekMusicAccountProfile = async(provider: MusicAccountProvider): Promise<MusicAccountProfile> => {
  try {
    if (provider == 'kg') {
      const session = await readKugouSession()
      if (!session) return disconnectedProfile('kg')
      const identity = `kg:${session.userId}:${session.token}`
      const saved = lastValidProfiles.get('kg')
      if (saved && saved.identity == identity) return saved.profile
      return {
        provider: 'kg',
        connected: true,
        displayName: session.nickname || '酷狗音乐账号',
        avatar: normalizeRemoteImageUrl(session.avatar),
        accountHint: `酷狗 · ${maskAccountId(session.userId)}`,
        vipLabel: '',
        isVip: false,
        checkedAt: 0,
      }
    }

    if (provider == 'bi') {
      const session = await readBilibiliSession()
      if (!session) return disconnectedProfile('bi')
      const identity = `bi:${session.mid}:${session.cookie}`
      const saved = lastValidProfiles.get('bi')
      if (saved && saved.identity == identity) return saved.profile
      return {
        provider: 'bi',
        connected: true,
        displayName: session.name ?? '哔哩哔哩账号',
        avatar: session.avatar ?? '',
        accountHint: session.mid ? `B站 · ${maskAccountId(session.mid)}` : '哔哩哔哩',
        vipLabel: session.vipLabel ?? '',
        isVip: Boolean(session.vip),
        checkedAt: 0,
      }
    }

    if (provider == 'kw') {
      const cookies = await getProviderCookies('kw')
      const info = getKuwoLoginInfo(cookies)
      if (!info) return disconnectedProfile('kw')
      const identity = `kw:${info.uid}:${JSON.stringify(cookies)}`
      const saved = lastValidProfiles.get('kw')
      if (saved && saved.identity == identity) return saved.profile
      return {
        provider: 'kw',
        connected: true,
        displayName: info.nickname,
        avatar: normalizeRemoteImageUrl(info.avatar),
        accountHint: `酷我 · ${maskAccountId(info.uid)}`,
        vipLabel: '',
        isVip: false,
        checkedAt: 0,
      }
    }

    const cookies = await getProviderCookies(provider)
    const hasLocal = provider == 'tx' ? isQQLoginCookieValid(cookies) : isNeteaseLoginCookieValid(cookies)
    if (!hasLocal) return disconnectedProfile(provider)

    if (provider == 'wy') {
      const identity = `wy:${cookies.MUSIC_U}`
      const saved = lastValidProfiles.get('wy')
      if (saved && saved.identity == identity) return saved.profile
      return {
        provider: 'wy',
        connected: true,
        displayName: '网易云音乐账号',
        avatar: '',
        accountHint: '网易云音乐',
        vipLabel: '',
        isVip: false,
        checkedAt: 0,
      }
    }

    const { uin, authst, isWeChat, tmeLoginType } = getQQCredentials(cookies)
    const identity = `tx:${tmeLoginType}:${uin}:${authst}`
    const saved = lastValidProfiles.get('tx')
    if (saved && saved.identity == identity) return saved.profile
    return {
      provider: 'tx',
      connected: true,
      displayName: 'QQ 音乐账号',
      avatar: !isWeChat && /^[1-9]\d{4,14}$/.test(uin) ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=100` : '',
      accountHint: `${isWeChat ? '微信' : 'QQ'} · ${maskAccountId(uin)}`,
      vipLabel: '',
      isVip: false,
      checkedAt: 0,
    }
  } catch {
    return disconnectedProfile(provider)
  }
}

export const getMusicAccountProfile = async(
  provider: MusicAccountProvider,
  force = false,
): Promise<MusicAccountProfile> => {
  try {
    if (provider == 'kg') {
      const session = await readKugouSession()
      if (!session) {
        profileCache.delete('kg')
        lastValidProfiles.delete('kg')
        return disconnectedProfile('kg')
      }
      const identity = `kg:${session.userId}:${session.token}`
      const cached = profileCache.get('kg')
      if (!force && cached && cached.identity == identity && cached.expiresAt > Date.now()) {
        return cached.profile
      }
      try {
        await kugouApi.getPlaylists(session)
        const extra = await kugouApi.getAccountProfile(session)
        const vipLabel = parseKugouVipLabel(extra)
        const profile: MusicAccountProfile = {
          provider: 'kg',
          connected: true,
          displayName: extra.nickname || session.nickname || '酷狗音乐账号',
          avatar: normalizeRemoteImageUrl(extra.avatar || session.avatar),
          accountHint: `酷狗 · ${maskAccountId(session.userId)}`,
          vipLabel,
          isVip: Boolean(vipLabel),
          checkedAt: Date.now(),
        }
        profileCache.set('kg', { identity, profile, expiresAt: Date.now() + 30_000 })
        lastValidProfiles.set('kg', { identity, profile })
        return profile
      } catch (error) {
        if (isAuthRejectedError(error)) {
          lastValidProfiles.delete('kg')
          const result = disconnectedProfile('kg')
          profileCache.set('kg', { identity, profile: result, expiresAt: Date.now() + 5_000 })
          return result
        }
        // 网络抖动时保留本地有效会话展示，短时间后自动重试，不误报「未登录」
        const fallback = lastValidProfiles.get('kg')?.identity == identity
          ? lastValidProfiles.get('kg')!.profile
          : {
              provider: 'kg' as const,
              connected: true,
              displayName: session.nickname || '酷狗音乐账号',
              avatar: normalizeRemoteImageUrl(session.avatar),
              accountHint: `酷狗 · ${maskAccountId(session.userId)}`,
              vipLabel: '',
              isVip: false,
              checkedAt: Date.now(),
            }
        profileCache.set('kg', { identity, profile: fallback, expiresAt: Date.now() + 4_000 })
        return fallback
      }
    }

    if (provider == 'bi') {
      const session = await readBilibiliSession()
      if (!session) {
        profileCache.delete('bi')
        lastValidProfiles.delete('bi')
        return disconnectedProfile('bi')
      }
      const identity = `bi:${session.mid}:${session.cookie}`
      const revision = getBilibiliSessionRevision()
      const cached = profileCache.get('bi')
      if (!force && cached && cached.identity == identity && cached.expiresAt > Date.now()) {
        return cached.profile
      }
      try {
        const nav = await bilibiliClient.getNavProfile(session.cookie)
        if (revision != getBilibiliSessionRevision()) return disconnectedProfile('bi')
        if (!nav.connected) {
          lastValidProfiles.delete('bi')
          const result = disconnectedProfile('bi')
          profileCache.set('bi', { identity, profile: result, expiresAt: Date.now() + 5_000 })
          return result
        }
        const profile: MusicAccountProfile = {
          provider: 'bi',
          connected: true,
          displayName: (nav.name ? nav.name : session.name) ?? '哔哩哔哩账号',
          avatar: (nav.avatar ? nav.avatar : session.avatar) ?? '',
          accountHint: nav.mid ? `B站 · ${maskAccountId(nav.mid)}` : '哔哩哔哩',
          vipLabel: nav.vipLabel,
          isVip: nav.vip,
          checkedAt: Date.now(),
        }
        profileCache.set('bi', { identity, profile, expiresAt: Date.now() + 30_000 })
        lastValidProfiles.set('bi', { identity, profile })
        return profile
      } catch {
        if (revision != getBilibiliSessionRevision()) return disconnectedProfile('bi')
        const fallback = lastValidProfiles.get('bi')?.identity == identity
          ? lastValidProfiles.get('bi')!.profile
          : {
              provider: 'bi' as const,
              connected: true,
              displayName: session.name ?? '哔哩哔哩账号',
              avatar: session.avatar ?? '',
              accountHint: session.mid ? `B站 · ${maskAccountId(session.mid)}` : '哔哩哔哩',
              vipLabel: session.vipLabel ?? '',
              isVip: Boolean(session.vip),
              checkedAt: Date.now(),
            }
        profileCache.set('bi', { identity, profile: fallback, expiresAt: Date.now() + 4_000 })
        return fallback
      }
    }

    if (provider == 'kw') {
      const cookies = await getProviderCookies('kw')
      const info = getKuwoLoginInfo(cookies)
      if (!info) {
        profileCache.delete('kw')
        lastValidProfiles.delete('kw')
        return disconnectedProfile('kw')
      }
      const identity = `kw:${info.uid}:${JSON.stringify(cookies)}`
      const cached = profileCache.get('kw')
      if (!force && cached && cached.identity == identity && cached.expiresAt > Date.now()) return cached.profile
      try {
        await verifyKuwoCookie(cookies)
        const profile: MusicAccountProfile = {
          provider: 'kw',
          connected: true,
          displayName: info.nickname || '酷我音乐账号',
          avatar: normalizeRemoteImageUrl(info.avatar),
          accountHint: `酷我 · ${maskAccountId(info.uid)}`,
          vipLabel: '',
          isVip: false,
          checkedAt: Date.now(),
        }
        profileCache.set('kw', { identity, profile, expiresAt: Date.now() + 30_000 })
        lastValidProfiles.set('kw', { identity, profile })
        return profile
      } catch (error) {
        if (isAuthRejectedError(error)) {
          lastValidProfiles.delete('kw')
          const result = disconnectedProfile('kw')
          profileCache.set('kw', { identity, profile: result, expiresAt: Date.now() + 5_000 })
          return result
        }
        const fallback = lastValidProfiles.get('kw')?.identity == identity
          ? lastValidProfiles.get('kw')!.profile
          : {
              provider: 'kw' as const,
              connected: true,
              displayName: info.nickname || '酷我音乐账号',
              avatar: normalizeRemoteImageUrl(info.avatar),
              accountHint: `酷我 · ${maskAccountId(info.uid)}`,
              vipLabel: '',
              isVip: false,
              checkedAt: Date.now(),
            }
        profileCache.set('kw', { identity, profile: fallback, expiresAt: Date.now() + 4_000 })
        return fallback
      }
    }

    const cookies = await getProviderCookies(provider)
    const hasLocal = provider == 'tx' ? isQQLoginCookieValid(cookies) : isNeteaseLoginCookieValid(cookies)
    if (!hasLocal) {
      profileCache.delete(provider)
      lastValidProfiles.delete(provider)
      return disconnectedProfile(provider)
    }

    if (provider == 'wy') {
      const identity = `wy:${cookies.MUSIC_U}`
      const cached = profileCache.get('wy')
      if (!force && cached && cached.identity == identity && cached.expiresAt > Date.now()) {
        return cached.profile
      }
      try {
        const res = await wyRequest({ provider: 'wy', cookies }, 'w/nuser/account/get', {})
        const userId = String(res.profile?.userId ?? '')
        const accountId = String(res.account?.id ?? '')
        if (!/^[1-9]\d*$/.test(userId) || !/^[1-9]\d*$/.test(accountId) || res.account?.anonimousUser === true) {
          throw new Error('login_required')
        }
        const vipLabel = parseNeteaseVipLabel(res.account as Row | undefined, res.profile as Row | undefined)
        const profile: MusicAccountProfile = {
          provider: 'wy',
          connected: true,
          displayName: String(res.profile?.nickname ?? '').trim() || '网易云音乐账号',
          avatar: normalizeRemoteImageUrl(res.profile?.avatarUrl),
          accountHint: `网易云 · ${maskAccountId(userId)}`,
          vipLabel,
          isVip: Boolean(vipLabel),
          checkedAt: Date.now(),
        }
        profileCache.set('wy', { identity, profile, expiresAt: Date.now() + 30_000 })
        lastValidProfiles.set('wy', { identity, profile })
        return profile
      } catch (error) {
        if (isAuthRejectedError(error)) {
          lastValidProfiles.delete('wy')
          const result = disconnectedProfile('wy')
          profileCache.set('wy', { identity, profile: result, expiresAt: Date.now() + 5_000 })
          return result
        }
        const fallback = lastValidProfiles.get('wy')?.identity == identity
          ? lastValidProfiles.get('wy')!.profile
          : {
              provider: 'wy' as const,
              connected: true,
              displayName: '网易云音乐账号',
              avatar: '',
              accountHint: '网易云音乐',
              vipLabel: '',
              isVip: false,
              checkedAt: Date.now(),
            }
        profileCache.set('wy', { identity, profile: fallback, expiresAt: Date.now() + 4_000 })
        return fallback
      }
    }

    const { uin, authst, isWeChat, tmeLoginType } = getQQCredentials(cookies)
    const identity = `tx:${tmeLoginType}:${uin}:${authst}`
    const cached = profileCache.get('tx')
    if (!force && cached && cached.identity == identity && cached.expiresAt > Date.now()) {
      return cached.profile
    }
    try {
      await verifyProviderCookies('tx', cookies)
      const fetched = await fetchQQHomepageProfile(cookies, uin)
      const prevValid = lastValidProfiles.get('tx')?.identity == identity ? lastValidProfiles.get('tx')!.profile : null
      const qqFallbackAvatar = !isWeChat && /^[1-9]\d{4,14}$/.test(uin)
        ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=100`
        : ''
      const vipLabel = fetched.vipLabel ? fetched.vipLabel : (prevValid?.vipLabel ?? '')
      const displayName = fetched.displayName
        ? fetched.displayName
        : prevValid?.displayName
          ? prevValid.displayName
          : 'QQ 音乐账号'
      const avatar = fetched.avatar
        ? fetched.avatar
        : prevValid?.avatar
          ? prevValid.avatar
          : qqFallbackAvatar
      const profile: MusicAccountProfile = {
        provider: 'tx',
        connected: true,
        displayName,
        avatar,
        accountHint: `${isWeChat ? '微信' : 'QQ'} · ${maskAccountId(uin)}`,
        vipLabel,
        isVip: Boolean(vipLabel),
        checkedAt: Date.now(),
      }
      profileCache.set('tx', { identity, profile, expiresAt: Date.now() + 30_000 })
      lastValidProfiles.set('tx', { identity, profile })
      return profile
    } catch (error) {
      if (isAuthRejectedError(error)) {
        lastValidProfiles.delete('tx')
        const result = disconnectedProfile('tx')
        profileCache.set('tx', { identity, profile: result, expiresAt: Date.now() + 5_000 })
        return result
      }
      const prevValid = lastValidProfiles.get('tx')?.identity == identity ? lastValidProfiles.get('tx')!.profile : null
      const qqFallbackAvatar = !isWeChat && /^[1-9]\d{4,14}$/.test(uin)
        ? `https://q1.qlogo.cn/g?b=qq&nk=${uin}&s=100`
        : ''
      const fallback: MusicAccountProfile = prevValid ?? {
        provider: 'tx',
        connected: true,
        displayName: 'QQ 音乐账号',
        avatar: qqFallbackAvatar,
        accountHint: `${isWeChat ? '微信' : 'QQ'} · ${maskAccountId(uin)}`,
        vipLabel: '',
        isVip: false,
        checkedAt: Date.now(),
      }
      profileCache.set('tx', { identity, profile: fallback, expiresAt: Date.now() + 4_000 })
      return fallback
    }
  } catch (err) {
    console.warn('[musicAccount] profile load failed', provider, err)
    return disconnectedProfile(provider)
  }
}
