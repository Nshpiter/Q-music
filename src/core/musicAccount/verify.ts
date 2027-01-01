import { getProviderCookies, isNeteaseLoginCookieValid, isQQLoginCookieValid } from './cookies'
import { kugouApi, readKugouSession } from './kugou'
import { getBilibiliSessionRevision, readBilibiliSession } from './bilibili'
import { bilibiliClient } from '@/utils/musicSdk/bi'
import { getKuwoLoginInfo, getKuwoWebLogin, kuwoIdentity, verifyKuwoCookie, type KuwoLoginInfo } from './kuwo'
import { getQQCredentials } from './qqCredentials'
import { qqRequest, wyRequest } from './requests'
import type { MusicAccountProvider } from './types'

const QQ_AUTH_PROBE_MID = '0039MnYb0qxYhV'

const validationCache = new Map<MusicAccountProvider, {
  identity: string
  connected: boolean
  expiresAt: number
}>()

type KuwoResult = { connected: true, info: KuwoLoginInfo, webOnly?: boolean } | { connected: false, issue?: 'expired' | 'unavailable' }
let kuwoCheck: { identity: string, expiresAt: number, result?: KuwoResult, pending?: Promise<KuwoResult> } | undefined
let kuwoRevision = 0

export const invalidateMusicAccountVerification = (provider?: MusicAccountProvider) => {
  if (!provider || provider == 'kw') {
    kuwoRevision++
    kuwoCheck = undefined
  }
  if (provider) {
    validationCache.delete(provider)
  } else {
    validationCache.clear()
  }
}

// 账号页、设置与「我的」共享校验结果；断开和切号时丢弃仍在路上的旧响应。
export const resolveKuwoAccount = async(mode: 'cached' | 'check' | 'refresh'): Promise<KuwoResult> => {
  const revision = kuwoRevision
  const cookies = await getProviderCookies('kw')
  if (revision !== kuwoRevision) return { connected: false }
  if (!getKuwoLoginInfo(cookies)) {
    kuwoCheck = undefined
    const info = await getKuwoWebLogin(cookies)
    return info && revision === kuwoRevision && !kuwoCheck ? { connected: true, info, webOnly: true } : { connected: false }
  }
  const identity = kuwoIdentity(cookies)
  if (kuwoCheck?.identity !== identity) kuwoCheck = { identity, expiresAt: 0 }
  const check = kuwoCheck
  if (mode == 'cached') return check.result ?? { connected: false }
  if (check.pending) return check.pending
  if (mode != 'refresh' && check.result && check.expiresAt > Date.now()) return check.result
  check.pending = (async(): Promise<KuwoResult> => {
    let result: KuwoResult
    try {
      result = { connected: true, info: await verifyKuwoCookie(cookies) }
    } catch (error) {
      const rejected = error instanceof Error && (error.message == 'login_required' || error.message == 'account_changed')
      // 歌单服务暂时不可用不代表网页已经退出；网站登录不等于服务端校验通过。
      const web = !rejected && await getKuwoWebLogin(cookies)
      result = web ? { connected: true, info: web, webOnly: true } : { connected: false, issue: rejected ? 'expired' : 'unavailable' }
    }
    if (check !== kuwoCheck) return { connected: false }
    const current = await getProviderCookies('kw')
    if (check !== kuwoCheck || kuwoIdentity(current) !== identity) return { connected: false }
    check.result = result
    check.expiresAt = Date.now() + (result.connected ? result.webOnly ? 3_000 : 30_000 : result.issue == 'expired' ? 10_000 : 3_000)
    return result
  })().finally(() => { check.pending = undefined })
  return check.pending
}

/**
 * 向官方服务器严格校验候选 Cookie 的真实登录态（不修改本地 Cookie 存储）。
 * - QQ 音乐：同时校验 PlaylistBaseRead 与依赖鉴权身份的 SongFavRead.IsSongFanByMid，
 *   杜绝仅凭公开 uin + 伪造/过期 qm_keyst 误判为已登录。
 * - 网易云音乐：调用 w/nuser/account/get 校验真实非匿名账号 ID 与 profile.userId。
 */
export const verifyProviderCookies = async(
  provider: 'tx' | 'wy',
  cookies: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ accountId: string }> => {
  if (provider == 'tx') {
    const { uin, authst, tmeLoginType } = getQQCredentials(cookies)
    if (!/^[1-9]\d{3,15}$/.test(uin) || !/^[!-:<-~]{16,4096}$/.test(authst)) {
      throw new Error('login_required')
    }
    const response = await qqRequest(
      { provider: 'tx', cookies },
      {
        status: {
          module: 'music.musicasset.PlaylistBaseRead',
          method: 'GetPlaylistByUin',
          param: { uin, offset: 0, size: 1 },
        },
        verify: {
          module: 'music.musicasset.SongFavRead',
          method: 'IsSongFanByMid',
          param: { v_songMid: [QQ_AUTH_PROBE_MID] },
        },
      },
      signal,
    )
    if (!Array.isArray(response.status?.data?.v_playlist)) {
      throw new Error('unavailable')
    }
    const fanState = response.verify?.data?.m_fan?.[QQ_AUTH_PROBE_MID]
    if (fanState !== 0 && fanState !== 1 && fanState !== false && fanState !== true) {
      throw new Error('login_required')
    }
    return { accountId: `${tmeLoginType}:${uin}` }
  }

  const musicU = (cookies.MUSIC_U ?? '').trim()
  if (!/^[!-:<-~]{20,4096}$/.test(musicU)) {
    throw new Error('login_required')
  }
  const response = await wyRequest({ provider: 'wy', cookies }, 'w/nuser/account/get', {}, signal)
  const userId = String(response.profile?.userId ?? '')
  const accountId = String(response.account?.id ?? '')
  if (
    !/^[1-9]\d*$/.test(userId) ||
    !/^[1-9]\d*$/.test(accountId) ||
    response.account?.anonimousUser === true
  ) {
    throw new Error('login_required')
  }
  return { accountId: userId }
}

export const verifyMusicAccountConnection = async(
  provider: MusicAccountProvider,
  force = false,
): Promise<boolean> => {
  try {
    if (provider == 'kg') {
      const session = await readKugouSession()
      if (!session) {
        validationCache.delete('kg')
        return false
      }
      const identity = `${session.userId}:${session.token}`
      const cached = validationCache.get('kg')
      if (!force && cached && cached.identity == identity && cached.expiresAt > Date.now()) {
        return cached.connected
      }
      try {
        await kugouApi.getPlaylists(session)
        validationCache.set('kg', { identity, connected: true, expiresAt: Date.now() + 30_000 })
        return true
      } catch (error) {
        const reason = error instanceof Error ? error.message : ''
        const rejected = reason == 'login_required'
        validationCache.set('kg', {
          identity,
          connected: false,
          expiresAt: Date.now() + (rejected ? 10_000 : 3_000),
        })
        return false
      }
    }

    if (provider == 'bi') {
      const session = await readBilibiliSession()
      if (!session) {
        validationCache.delete('bi')
        return false
      }
      const identity = `bi:${session.mid}:${session.cookie}`
      const revision = getBilibiliSessionRevision()
      const cached = validationCache.get('bi')
      if (!force && cached && cached.identity == identity && cached.expiresAt > Date.now()) {
        return cached.connected
      }
      try {
        const nav = await bilibiliClient.getNavProfile(session.cookie)
        if (revision != getBilibiliSessionRevision()) return false
        validationCache.set('bi', {
          identity,
          connected: nav.connected,
          expiresAt: Date.now() + (nav.connected ? 30_000 : 10_000),
        })
        return nav.connected
      } catch {
        if (revision == getBilibiliSessionRevision()) validationCache.set('bi', { identity, connected: false, expiresAt: Date.now() + 3_000 })
        return false
      }
    }

    if (provider == 'kw') {
      const status = await resolveKuwoAccount(force ? 'refresh' : 'check')
      return status.connected && !status.webOnly
    }

    const cookies = await getProviderCookies(provider)
    const hasLocal = provider == 'tx' ? isQQLoginCookieValid(cookies) : isNeteaseLoginCookieValid(cookies)
    if (!hasLocal) {
      validationCache.delete(provider)
      return false
    }

    const identity = provider == 'tx'
      ? (() => {
          const { uin, authst, tmeLoginType } = getQQCredentials(cookies)
          return `${tmeLoginType}:${uin}:${authst}`
        })()
      : `wy:${cookies.MUSIC_U}`

    const cached = validationCache.get(provider)
    if (!force && cached && cached.identity == identity && cached.expiresAt > Date.now()) {
      return cached.connected
    }

    try {
      await verifyProviderCookies(provider, cookies)
      validationCache.set(provider, { identity, connected: true, expiresAt: Date.now() + 30_000 })
      return true
    } catch (error) {
      const reason = error instanceof Error ? error.message : ''
      const rejected = reason == 'login_required'
      validationCache.set(provider, {
        identity,
        connected: false,
        expiresAt: Date.now() + (rejected ? 10_000 : 3_000),
      })
      return false
    }
  } catch (err) {
    console.warn('[musicAccount] server verification failed', provider, err)
    return false
  }
}
