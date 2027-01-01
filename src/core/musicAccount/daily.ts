import AsyncStorage from '@react-native-async-storage/async-storage'
import { NativeModules } from 'react-native'
import { getQQCredentials, getProviderCookies, isQQLoginCookieValid, isNeteaseLoginCookieValid } from './cookies'
import { assertAccountSession, openAccountSession, qqRequest, wyRequest, request, fail, type AccountSession } from './requests'
import qqSongList from '@/utils/musicSdk/tx/songList'
import { assertKugouSession, kugouApi, requireKugouSession } from './kugou'
import kgSongList from '@/utils/musicSdk/kg/songList'
import wySongList from '@/utils/musicSdk/wy/songList'
import { toNewMusicInfo } from '@/utils'
import { getDailyRecommend } from '@/core/dailyRecommend'
export const DAILY_PROVIDERS = ['tx', 'wy', 'kg', 'kw'] as const
export type DailyProvider = typeof DAILY_PROVIDERS[number]

export type DailyKind = 'official_daily' | 'radar' | 'netease_daily' | 'kugou_daily' | 'local'
export type DailyReason = 'login_required' | 'unavailable' | 'official_unavailable' | ''
export interface DailyRecommendation {
  provider: DailyProvider
  kind: DailyKind
  reason: DailyReason
  list: LX.Music.MusicInfoOnline[]
}
export interface QQDailyKeyVerification {
  configured: boolean
  available: boolean
  verified: boolean
  songCount: number
  checkedAt: number
  reason: '' | 'login_required' | 'invalid_key' | 'unavailable'
}
const credentialStore = NativeModules.MusicCredentialModule as {
  getQQDailyKey: (owner: string) => Promise<string | null>
  setQQDailyKey: (owner: string, value: string) => Promise<void>
  clearQQDailyKey: () => Promise<void>
} | undefined
const PROVIDER_KEY = '@qmusic_daily_provider'
const cache = new Map<DailyProvider, { identity: string, day: string, expires: number, value: DailyRecommendation }>()
const verificationCache = new Map<string, QQDailyKeyVerification & { key: string, expiresAt: number }>()
const dayKey = () => new Date().toLocaleDateString('en-CA')
const aborted = (signal?: AbortSignal) => { if (signal?.aborted) fail('cancelled') }

// 快速切换时按选择顺序写入，返回首页先等最近一次保存，避免恢复旧平台。
let providerWrite = Promise.resolve()
export const getDailyProvider = async(): Promise<DailyProvider> => {
  await providerWrite
  const saved = await AsyncStorage.getItem(PROVIDER_KEY).catch(() => null)
  const selected = DAILY_PROVIDERS.find(provider => provider == saved)
  if (selected) return selected
  const qq = await getProviderCookies('tx').catch(() => ({}))
  if (isQQLoginCookieValid(qq)) return 'tx'
  const wy = await getProviderCookies('wy').catch(() => ({}))
  return isNeteaseLoginCookieValid(wy) ? 'wy' : 'tx'
}
export const setDailyProvider = async(provider: DailyProvider) => {
  const write = providerWrite.then(async() => { await AsyncStorage.setItem(PROVIDER_KEY, provider) })
  providerWrite = write.catch(() => {})
  return write
}
export const clearDailyCache = () => { cache.clear() }
export const clearQQDailyKey = async() => {
  await credentialStore?.clearQQDailyKey()
  verificationCache.clear()
  clearDailyCache()
}
export const getQQDailyKeyStatus = async() => {
  const cookies = await getProviderCookies('tx')
  if (!credentialStore) return { configured: false, available: false }
  const owner = getQQCredentials(cookies).uin
  try { return { configured: !!owner && !!await credentialStore.getQQDailyKey(owner), available: true } } catch { return { configured: false, available: false } }
}

export const verifyQQDailyKeyStatus = async(force = false, signal?: AbortSignal): Promise<QQDailyKeyVerification> => {
  const now = Date.now()
  if (!credentialStore) {
    return { configured: false, available: false, verified: false, songCount: 0, checkedAt: now, reason: '' }
  }
  const emptyCookies: Record<string, string> = {}
  const cookies = await getProviderCookies('tx').catch(() => emptyCookies)
  const owner = getQQCredentials(cookies).uin
  let storedKey: string | null = null
  try {
    storedKey = owner ? await credentialStore.getQQDailyKey(owner) : null
  } catch {
    return { configured: false, available: false, verified: false, songCount: 0, checkedAt: Date.now(), reason: '' }
  }
  if (!owner || !storedKey) {
    return { configured: false, available: true, verified: false, songCount: 0, checkedAt: Date.now(), reason: '' }
  }
  const cached = verificationCache.get(owner)
  if (!force && cached && cached.key == storedKey && cached.expiresAt > Date.now()) {
    return {
      configured: cached.configured,
      available: cached.available,
      verified: cached.verified,
      songCount: cached.songCount,
      checkedAt: cached.checkedAt,
      reason: cached.reason,
    }
  }
  try {
    const session = await openAccountSession('tx')
    const ids = await requestQQOfficialDailyIds(session, storedKey, signal)
    await assertAccountSession(session)
    aborted(signal)
    const result: QQDailyKeyVerification = {
      configured: true,
      available: true,
      verified: ids.length > 0,
      songCount: ids.length,
      checkedAt: Date.now(),
      reason: ids.length > 0 ? '' : 'invalid_key',
    }
    verificationCache.set(owner, {
      ...result,
      key: storedKey,
      expiresAt: Date.now() + (result.verified ? 5 * 60_000 : 30_000),
    })
    return result
  } catch (error) {
    aborted(signal)
    const msg = error instanceof Error
      ? error.message
      : typeof (error as { message?: unknown })?.message == 'string'
        ? (error as { message: string }).message
        : ''
    const reason: QQDailyKeyVerification['reason'] =
      msg == 'login_required' || msg == 'account_changed'
        ? 'login_required'
        : msg == 'invalid_key'
          ? 'invalid_key'
          : 'unavailable'
    const result: QQDailyKeyVerification = {
      configured: true,
      available: true,
      verified: false,
      songCount: 0,
      checkedAt: Date.now(),
      reason,
    }
    verificationCache.set(owner, { ...result, key: storedKey, expiresAt: Date.now() + 15_000 })
    return result
  }
}

export const requestQQOfficialDailyIds = async(session: AccountSession, key: string, signal?: AbortSignal): Promise<string[]> => {
  let result: Record<string, any>
  try {
    result = await request('https://a.y.qq.com/discover/daily-mix', session.cookies, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ params: {}, comm: { skill_version: '0.0.3' } }),
    }, signal)
  } catch (error) {
    if (error instanceof Error && error.message == 'login_required') fail('invalid_key')
    throw error
  }
  if ((result.ret != null && result.ret != 0) || (result.sub_ret != null && result.sub_ret != 0)) fail('invalid_key')
  if (!Array.isArray(result.songlist)) fail('unavailable')
  const rows: Array<{ songMid?: string }> = result.songlist
  return [...new Set(rows.map(item => item.songMid ?? '').filter(id => /^[a-zA-Z0-9]+$/.test(id)))].slice(0, 30)
}
export const saveQQDailyKey = async(value: string, signal?: AbortSignal) => {
  const key = value.trim()
  if (!/^qmk-[A-Za-z0-9_-]+$/.test(key)) fail('invalid_key')
  if (!credentialStore) fail('credential_storage')
  const session = await openAccountSession('tx')
  const ids = await requestQQOfficialDailyIds(session, key, signal)
  if (!ids.length) fail('invalid_key')
  await assertAccountSession(session)
  aborted(signal)
  const owner = getQQCredentials(session.cookies).uin
  await credentialStore!.setQQDailyKey(owner, key)
  verificationCache.set(owner, {
    configured: true,
    available: true,
    verified: true,
    songCount: ids.length,
    checkedAt: Date.now(),
    reason: '',
    key,
    expiresAt: Date.now() + 5 * 60_000,
  })
  clearDailyCache()
}

const qqTracks = async(session: AccountSession, ids: string[], signal?: AbortSignal) => {
  const groups = Array.from({ length: Math.ceil(ids.length / 10) }, (_, index) => ids.slice(index * 10, index * 10 + 10))
  const batches = await Promise.all(groups.map(async group => {
    const calls = Object.fromEntries(group.map((id, index) => [`detail_${index}`, { module: 'music.pf_song_detail_svr', method: 'get_song_detail_yqq', param: { song_type: 0, song_mid: id } }]))
    try {
      const response = await qqRequest(session, calls, signal, 19)
      return group.map((_, index) => response[`detail_${index}`]?.data?.track_info)
    } catch {
      aborted(signal)
      // 个别歌曲详情失败时仍保留同批其他歌曲。
      return Promise.all(group.map(async id => {
        try {
          const response = await qqRequest(session, { detail: { module: 'music.pf_song_detail_svr', method: 'get_song_detail_yqq', param: { song_type: 0, song_mid: id } } }, signal, 19)
          return response.detail.data.track_info
        } catch { return null }
      }))
    }
  }))
  aborted(signal)
  return batches.flat().filter(track => track?.mid && track.file?.media_mid && track.album).map(track => toNewMusicInfo(qqSongList.filterListDetail([track])[0]) as LX.Music.MusicInfoOnline)
}
const qqRadar = async(session: AccountSession, signal?: AbortSignal) => {
  const ids = new Set<string>()
  const fetchPage = async(page: number) => {
    try {
      const result = await qqRequest(session, { radio: { module: 'music.recommend.TrackRelationServer', method: 'GetRadarSong', param: { Page: page } } }, signal, 19)
      const data = result.radio.data
      return [data.VecSongs, data.tracks, data.track, data.songList, data.vec_song, data.List].find(Array.isArray) as Array<Record<string, any>> | undefined
    } catch { return undefined }
  }
  for (const pages of [[1, 2], [3, 4]]) {
    aborted(signal)
    const results = await Promise.all(pages.map(fetchPage))
    for (const rows of results) {
      for (const row of rows ?? []) {
        const track = row.Track ?? row.track_info ?? row
        const id = String(track.mid ?? track.songmid ?? '')
        if (/^[a-zA-Z0-9]+$/.test(id)) ids.add(id)
        if (ids.size == 30) break
      }
      if (ids.size == 30) break
    }
    if (ids.size == 30 || !results.some(rows => rows?.length)) break
  }
  return qqTracks(session, [...ids], signal)
}
const neteaseDaily = async(session: AccountSession, signal?: AbortSignal) => {
  const result = await wyRequest(session, 'v3/discovery/recommend/songs', { offset: 0, total: true, limit: 30 }, signal)
  const rows: Array<{ id?: string | number }> = result.data?.dailySongs ?? []
  const ids = [...new Set(rows.map(item => String(item.id ?? '')).filter(id => /^\d+$/.test(id)))].slice(0, 30)
  if (!ids.length) return []
  const detail = await wyRequest(session, 'v3/song/detail', { c: JSON.stringify(ids.map(id => ({ id }))) }, signal)
  if (!Array.isArray(detail.songs) || !Array.isArray(detail.privileges)) fail()
  const songs = ids.map(id => detail.songs.find((song: { id: unknown }) => String(song.id) == id)).filter(Boolean)
  const privileges = songs.map(song => detail.privileges.find((item: { id: unknown }) => String(item.id) == String(song.id)) ?? { id: song.id, maxbr: 0 })
  return wySongList.filterListDetail({ playlist: { tracks: songs }, privileges }).map((song: unknown) => toNewMusicInfo(song) as LX.Music.MusicInfoOnline)
}

export const getAccountDaily = async(provider: DailyProvider, force = false, signal?: AbortSignal): Promise<DailyRecommendation> => {
  aborted(signal)
  // 酷我只支持在本地按收藏偏好和热度选歌，不经过任何平台的账号日推接口。
  if (provider == 'kw') {
    const list = await getDailyRecommend(provider, force, signal)
    aborted(signal)
    return { provider, kind: 'local', reason: '', list }
  }
  let reason: DailyReason = 'unavailable'
  let session: AccountSession | undefined
  let identity = ''
  let key: string | null = null
  let result: DailyRecommendation | undefined
  try {
    if (provider == 'kg') {
      const account = await requireKugouSession()
      identity = JSON.stringify([account.userId, account.token, account.mid])
      const previous = cache.get(provider)
      if (!force && previous?.identity == identity && previous.day == dayKey() && previous.expires > Date.now()) {
        await assertKugouSession(account)
        aborted(signal)
        return previous.value
      }
      const hashes = await kugouApi.getDailyHashes(account, signal)
      aborted(signal)
      if (hashes.length) {
        const tracks = await kgSongList.getMusicInfos(hashes.map(hash => ({ hash })), { requireComplete: true, shouldCancel: () => !!signal?.aborted })
        result = { provider, kind: 'kugou_daily', reason: '', list: tracks.map((item: unknown) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline) }
      }
      await assertKugouSession(account)
    } else {
      session = await openAccountSession(provider)
      if (provider == 'tx') key = await credentialStore?.getQQDailyKey(getQQCredentials(session.cookies).uin).catch(() => null) ?? null
      identity = JSON.stringify([session.cookies, key])
      const previous = cache.get(provider)
      if (!force && previous?.identity == identity && previous.day == dayKey() && previous.expires > Date.now()) {
        await assertAccountSession(session)
        aborted(signal)
        return previous.value
      }
      if (provider == 'wy') {
        const list = await neteaseDaily(session, signal)
        if (list.length) result = { provider, kind: 'netease_daily', reason: '', list }
      } else {
        if (key) {
          try {
            const ids = await requestQQOfficialDailyIds(session, key, signal)
            const list = await qqTracks(session, ids, signal)
            if (list.length) result = { provider, kind: 'official_daily', reason: '', list }
          } catch {}
          if (!result) reason = 'official_unavailable'
        }
        aborted(signal)
        if (!result) {
          const list = await qqRadar(session, signal)
          if (list.length) result = { provider, kind: 'radar', reason: key ? 'official_unavailable' : '', list }
        }
      }
      await assertAccountSession(session)
    }
  } catch (error) {
    result = undefined
    if (error instanceof Error && ['login_required', 'account_changed'].includes(error.message)) reason = 'login_required'
  }
  aborted(signal)
  if (!result) {
    // 与 PC 一致保留本地兜底，但返回明确标记，绝不冒充平台日推。
    const list = await getDailyRecommend(provider, force, signal)
    aborted(signal)
    result = { provider, kind: 'local', reason, list }
  }
  if (identity && result.kind != 'local') cache.set(provider, { identity, day: dayKey(), expires: Date.now() + 10 * 60_000, value: result })
  return result
}
