import type { Album } from '@/core/search/albums'
import { getQQFavoriteAlbumsCatalog } from '@/utils/qqAccountCatalog'
import {
  getAccountFavoriteAlbumsStore,
  saveAccountFavoriteAlbumsBucket,
  type PersistedFavoriteAlbum,
  type PersistedFavoriteAlbumBucket,
} from '@/utils/data'
import { getProviderCookies, isQQLoginCookieValid } from './cookies'
import { getQQSyncIdentity, getQQWebCsrfTokens } from './qqCredentials'
import { assertPlaylistSession, openPlaylistSession, type PlaylistSession } from './playlists'
import { subscribeMusicAccountChange } from './profile'
import { checkCode, fail, qqRequest, request } from './requests'

export type FavoriteAlbumProvider = 'tx'
export type AccountFavoriteAlbum = PersistedFavoriteAlbum
export type AccountFavoriteAlbumBucket = PersistedFavoriteAlbumBucket

export interface QQFavoriteAlbumsState {
  connected: boolean
  accountId: string
  albums: AccountFavoriteAlbum[]
  updatedAt: number
  loading: boolean
  error: string
  errorCode?: number
  needsLogin: boolean
  hydrated: boolean
}

type Row = Record<string, any>
const PAGE_SIZE = 100
const AUTO_REFRESH_INTERVAL = 10 * 60 * 1000
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const more = (value: unknown) => value === true || value === 1 || value === '1'

export const favoriteAlbumBucketKey = (provider: FavoriteAlbumProvider, accountId: string) => `${provider}:${accountId}`
export const favoriteAlbumKey = (provider: FavoriteAlbumProvider, accountId: string, albumId: string) => `${provider}:${accountId}:${albumId}`

export const toBrowseAlbum = (record: AccountFavoriteAlbum): Album => ({
  id: record.albumId,
  source: record.provider,
  name: record.name,
  singer: record.singer,
  pic: record.pic,
  count: record.count,
  date: record.date,
})

const sanitizeBucketAlbums = (provider: FavoriteAlbumProvider, accountId: string, rows: unknown): AccountFavoriteAlbum[] => {
  if (!Array.isArray(rows)) return []
  const unique = new Map<string, AccountFavoriteAlbum>()
  for (const row of rows) {
    if (!row || typeof row != 'object') continue
    const item = row as Partial<AccountFavoriteAlbum>
    const albumId = String(item.albumId ?? '').trim()
    const name = String(item.name ?? '').trim()
    if (!albumId || !name) continue
    if (item.provider && item.provider != provider) continue
    if (item.accountId && item.accountId != accountId) continue
    const key = favoriteAlbumKey(provider, accountId, albumId)
    if (unique.has(key)) continue
    unique.set(key, {
      key,
      provider,
      accountId,
      albumId,
      name,
      singer: String(item.singer ?? '').trim(),
      pic: String(item.pic ?? '').trim(),
      count: Number.isSafeInteger(item.count) && (item.count ?? 0) > 0 ? item.count! : 0,
      date: String(item.date ?? '').trim(),
    })
  }
  return [...unique.values()]
}

// 官网收藏专辑页按当前音乐账号读取，复用现有 Cookie 与 CSRF 认证。
const readQQFavoriteAlbumsWebPage = async(session: PlaylistSession, offset: number, signal?: AbortSignal): Promise<Row> => {
  const params = new URLSearchParams({
    format: 'json',
    ct: '20',
    cid: '205360956',
    userid: session.owner,
    reqtype: '2',
    sin: String(offset),
    ein: String(offset + PAGE_SIZE - 1),
    loginUin: session.owner,
    ...getQQWebCsrfTokens(session.cookies),
  })
  const result = await request('https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg?' + params.toString(), session.cookies, {
    headers: {
      Referer: 'https://y.qq.com/',
      Origin: 'https://y.qq.com',
      'User-Agent': BROWSER_UA,
    },
  }, signal)
  if (result.code == null) fail()
  checkCode(result.code, 0)
  const data = result.data
  if (data?.totalalbum == null) fail()
  const total = Number(data.totalalbum)
  const rows: Row[] | undefined = data.albumlist ?? (total === 0 ? [] : undefined)
  if (!Array.isArray(rows) || !Number.isSafeInteger(total) || total < 0) return fail()
  const next = offset + rows.length
  if (next > total || (!rows.length && next < total)) fail('incomplete')
  const hasMore = data.has_more == null ? next < total : more(data.has_more)
  if (hasMore != (next < total)) fail('incomplete')
  return { v_list: rows, total, hasmore: hasMore }
}

export const getQQFavoriteAlbums = async(session: PlaylistSession, signal?: AbortSignal): Promise<AccountFavoriteAlbum[]> => {
  if (session.provider != 'tx') fail('unavailable')
  const accountId = getQQSyncIdentity(session.cookies)
  const catalog = await getQQFavoriteAlbumsCatalog(
    session.encryptedUin,
    async(name, module, method, param) => {
      if (signal?.aborted) fail('cancelled')
      return (await qqRequest(session, { [name]: { module, method, param } }, signal))[name].data
    },
    async offset => readQQFavoriteAlbumsWebPage(session, offset, signal),
  )
  await assertPlaylistSession(session)
  if (signal?.aborted) fail('cancelled')
  return sanitizeBucketAlbums('tx', accountId, catalog.map(album => ({
    key: favoriteAlbumKey('tx', accountId, album.albumId),
    provider: 'tx' as const,
    accountId,
    albumId: album.albumId,
    name: album.name,
    singer: album.singer,
    pic: album.pic,
    count: album.count,
    date: album.date,
  })))
}

const initialState = (): QQFavoriteAlbumsState => ({
  connected: false,
  accountId: '',
  albums: [],
  updatedAt: 0,
  loading: false,
  error: '',
  errorCode: undefined,
  needsLogin: false,
  hydrated: false,
})

let state: QQFavoriteAlbumsState = initialState()
const listeners = new Set<() => void>()
const lastAttemptByAccount = new Map<string, number>()
let inFlight: { accountId: string, promise: Promise<AccountFavoriteAlbum[]> } | null = null
let hydrateSeq = 0
let accountGeneration = 0
let accountSubscribed = false

const publish = (patch: Partial<QQFavoriteAlbumsState>) => {
  state = { ...state, ...patch }
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {}
  }
}

export const getQQFavoriteAlbumsState = () => state

export const subscribeQQFavoriteAlbums = (listener: () => void) => {
  ensureAccountSubscription()
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const favoriteAlbumsErrorKey = (code?: string) => {
  if (code == 'login_required' || code == 'account_changed') return 'favorite_albums_login_expired'
  if (code == 'network') return 'favorite_albums_network'
  if (code == 'restricted') return 'favorite_albums_restricted'
  if (code == 'incomplete') return 'favorite_albums_incomplete'
  return 'favorite_albums_failed'
}

const loadPersistedBucket = async(accountId: string): Promise<{ albums: AccountFavoriteAlbum[], updatedAt: number }> => {
  try {
    const store = await getAccountFavoriteAlbumsStore()
    const bucket = store[favoriteAlbumBucketKey('tx', accountId)]
    if (!bucket || bucket.provider != 'tx' || bucket.accountId != accountId) return { albums: [], updatedAt: 0 }
    return {
      albums: sanitizeBucketAlbums('tx', accountId, bucket.albums),
      updatedAt: Number.isFinite(bucket.updatedAt) ? bucket.updatedAt : 0,
    }
  } catch {
    return { albums: [], updatedAt: 0 }
  }
}

export const hydrateQQFavoriteAlbums = async(): Promise<QQFavoriteAlbumsState> => {
  ensureAccountSubscription()
  const seq = ++hydrateSeq
  try {
    const cookies = await getProviderCookies('tx')
    if (seq != hydrateSeq) return state
    if (!isQQLoginCookieValid(cookies)) {
      if (state.connected || state.accountId) accountGeneration++
      publish({
        connected: false,
        accountId: '',
        albums: [],
        updatedAt: 0,
        loading: false,
        error: '',
        errorCode: undefined,
        needsLogin: false,
        hydrated: true,
      })
      return state
    }
    const accountId = getQQSyncIdentity(cookies)
    const switched = !state.connected || state.accountId != accountId
    if (switched) accountGeneration++
    const persisted = await loadPersistedBucket(accountId)
    if (seq != hydrateSeq) return state
    publish({
      connected: true,
      accountId,
      albums: persisted.albums,
      updatedAt: persisted.updatedAt,
      ...(switched ? { loading: inFlight?.accountId == accountId, error: '', errorCode: undefined, needsLogin: false } : {}),
      hydrated: true,
    })
    return state
  } catch {
    if (seq == hydrateSeq) publish({ hydrated: true })
    return state
  }
}

export const refreshQQFavoriteAlbums = async(options: { force?: boolean, signal?: AbortSignal } = {}): Promise<AccountFavoriteAlbum[]> => {
  ensureAccountSubscription()
  const { force = false, signal } = options
  const hydrated = await hydrateQQFavoriteAlbums()
  if (!hydrated.connected || !hydrated.accountId) {
    if (force) {
      publish({
        loading: false,
        error: 'login_required',
        errorCode: undefined,
        needsLogin: true,
      })
    }
    return []
  }

  const accountId = hydrated.accountId
  // 严格按用户在「官方音乐账号 → 收藏专辑」勾选导入的集合刷新，不自动拉入未勾选的专辑。
  if (!hydrated.albums.length) {
    return []
  }
  if (!force) {
    const lastAttempt = Math.max(hydrated.updatedAt, lastAttemptByAccount.get(accountId) ?? 0)
    if (lastAttempt > 0 && Date.now() - lastAttempt < AUTO_REFRESH_INTERVAL) {
      return hydrated.albums
    }
  }
  if (inFlight && inFlight.accountId == accountId) {
    return inFlight.promise
  }

  const generation = accountGeneration
  lastAttemptByAccount.set(accountId, Date.now())
  publish({
    loading: true,
    error: '',
    errorCode: undefined,
    needsLogin: false,
  })

  const task = (async() => {
    try {
      const session = await openPlaylistSession('tx', signal)
      if (getQQSyncIdentity(session.cookies) != accountId) fail('account_changed')
      const remoteAlbums = await getQQFavoriteAlbums(session, signal)
      await assertPlaylistSession(session)
      if (signal?.aborted) fail('cancelled')
      const persisted = await loadPersistedBucket(accountId)
      const remoteByKey = new Map(remoteAlbums.map(item => [item.key, item]))
      // 仅更新已导入专辑的最新元数据（名称/歌手/封面/曲目数），绝不把未勾选或已移出的专辑加回本地。
      const albums = persisted.albums.map(item => remoteByKey.get(item.key) ?? item)
      const updatedAt = Date.now()
      const bucket: AccountFavoriteAlbumBucket = {
        provider: 'tx',
        accountId,
        updatedAt,
        albums,
      }
      await saveAccountFavoriteAlbumsBucket(favoriteAlbumBucketKey('tx', accountId), bucket)
      if (generation == accountGeneration && state.accountId == accountId) {
        publish({
          connected: true,
          accountId,
          albums,
          updatedAt,
          loading: false,
          error: '',
          errorCode: undefined,
          needsLogin: false,
          hydrated: true,
        })
      }
      return albums
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : 'unavailable'
      const platformCode = reason instanceof Error && 'platformCode' in reason && typeof reason.platformCode == 'number' && Number.isFinite(reason.platformCode)
        ? reason.platformCode
        : undefined
      if (code == 'cancelled' || signal?.aborted) {
        if (generation == accountGeneration && state.accountId == accountId) {
          publish({ loading: false })
        }
        return state.albums
      }
      if (code == 'account_changed') {
        // 切换账号后切换到新账号分桶，不将旧账号数据混给新账号，也不删除旧账号的持久化缓存。
        await hydrateQQFavoriteAlbums()
        if (state.connected) {
          publish({
            loading: false,
            error: 'account_changed',
            errorCode: platformCode,
            needsLogin: true,
          })
        }
        return state.albums
      }
      if (generation == accountGeneration && state.accountId == accountId) {
        // 网络异常或登录失效时保留上次成功读取的数据，不误清空收藏。
        publish({
          loading: false,
          error: code,
          errorCode: platformCode,
          needsLogin: code == 'login_required',
        })
      }
      return state.albums
    }
  })()

  const tracked = { accountId, promise: task }
  inFlight = tracked
  void task.finally(() => {
    if (inFlight == tracked) inFlight = null
  })
  return task
}

// 在「官方音乐账号」页手动选择导入收藏专辑时，按账号分桶合并保存，不复制到普通歌单，也不串号。
export const importQQFavoriteAlbums = async(
  session: PlaylistSession,
  albums: AccountFavoriteAlbum[],
): Promise<{ count: number, total: number }> => {
  ensureAccountSubscription()
  if (session.provider != 'tx') fail('unavailable')
  await assertPlaylistSession(session)
  const accountId = getQQSyncIdentity(session.cookies)
  const incoming = sanitizeBucketAlbums('tx', accountId, albums)
  if (!incoming.length) return { count: 0, total: state.accountId == accountId ? state.albums.length : 0 }
  const persisted = await loadPersistedBucket(accountId)
  const merged = new Map(persisted.albums.map(item => [item.key, item]))
  for (const item of incoming) merged.set(item.key, item)
  const nextAlbums = [...merged.values()]
  const updatedAt = Date.now()
  const bucket: AccountFavoriteAlbumBucket = {
    provider: 'tx',
    accountId,
    updatedAt,
    albums: nextAlbums,
  }
  await saveAccountFavoriteAlbumsBucket(favoriteAlbumBucketKey('tx', accountId), bucket)
  lastAttemptByAccount.set(accountId, updatedAt)
  if (!state.connected || state.accountId == accountId) {
    publish({
      connected: true,
      accountId,
      albums: nextAlbums,
      updatedAt,
      loading: false,
      error: '',
      errorCode: undefined,
      needsLogin: false,
      hydrated: true,
    })
  }
  return { count: incoming.length, total: nextAlbums.length }
}

// 仅从当前账号的本地收藏专辑记录中移出，不影响 QQ 音乐云端收藏，也不影响其他账号分桶。
export const removeQQFavoriteAlbum = async(
  target: Pick<AccountFavoriteAlbum, 'provider' | 'accountId' | 'albumId'>,
): Promise<{ removed: boolean, total: number }> => {
  ensureAccountSubscription()
  if (target.provider != 'tx' || !target.accountId || !target.albumId) return { removed: false, total: state.albums.length }
  const key = favoriteAlbumKey(target.provider, target.accountId, target.albumId)
  const persisted = await loadPersistedBucket(target.accountId)
  const nextAlbums = persisted.albums.filter(item => item.key != key)
  const removed = nextAlbums.length != persisted.albums.length
  const updatedAt = Date.now()
  const bucket: AccountFavoriteAlbumBucket = {
    provider: 'tx',
    accountId: target.accountId,
    updatedAt,
    albums: nextAlbums,
  }
  await saveAccountFavoriteAlbumsBucket(favoriteAlbumBucketKey('tx', target.accountId), bucket)
  lastAttemptByAccount.set(target.accountId, updatedAt)
  if (state.accountId == target.accountId) {
    publish({
      albums: nextAlbums,
      updatedAt,
    })
  }
  return { removed, total: nextAlbums.length }
}

const ensureAccountSubscription = () => {
  if (accountSubscribed) return
  accountSubscribed = true
  subscribeMusicAccountChange(provider => {
    if (provider && provider != 'tx') return
    void hydrateQQFavoriteAlbums()
  })
}
