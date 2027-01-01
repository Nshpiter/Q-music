import { getQQCredentials, getProviderCookies } from './cookies'
import { getQQWebCsrfTokens } from './qqCredentials'
import { getQQAccountCatalog } from '@/utils/qqAccountCatalog'
import { resolveQQPlaylistReadTarget, getQQPlaylistReadPage } from '@/utils/qqPlaylistTarget'
import { request, qqRequest, wyRequest, fail, checkCode, openAccountSession, assertAccountSession } from './requests'
import type { MusicAccountProvider } from './types'
import qqSongList from '@/utils/musicSdk/tx/songList'
import wySongList from '@/utils/musicSdk/wy/songList'
import { toNewMusicInfo } from '@/utils'
import kgSongList from '@/utils/musicSdk/kg/songList'
import { bilibiliClient } from '@/utils/musicSdk/bi'
import { assertKugouSession, kugouApi, requireKugouSession } from './kugou'
import type { KugouSession } from './kugouApi'
import { assertBilibiliSession, requireBilibiliSession, type BilibiliSession } from './bilibili'
import { fetchKuwoUserPlaylists, getKuwoLoginInfo, getKuwoWebLogin, getKuwoPlaylistDetail, kuwoIdentity } from './kuwo'

export interface AccountPlaylist {
  writable?: boolean
  id: string
  name: string
  cover: string
  count: number
  kind: 'created' | 'favorite'
}
export interface PlaylistSession {
  kugou?: KugouSession
  bilibili?: BilibiliSession
  provider: MusicAccountProvider
  owner: string
  encryptedUin: string
  catalogPartial?: boolean
  kuwoWebOnly?: boolean
  cookies: Record<string, string>
}
type Row = Record<string, any>
const MAX_PAGES = 1000
const more = (value: unknown) => value === true || value === 1 || value === '1'
export const openPlaylistSession = async(provider: MusicAccountProvider, signal?: AbortSignal): Promise<PlaylistSession> => {
  if (provider == 'kw') {
    const cookies = await getProviderCookies('kw')
    const info = getKuwoLoginInfo(cookies)
    if (info) return { provider, owner: info.uid, cookies, encryptedUin: '' }
    const web = await getKuwoWebLogin(cookies)
    if (!web) return fail('login_required')
    return { provider, owner: web.uid, cookies: {}, encryptedUin: '', kuwoWebOnly: true }
  }
  if (provider == 'kg') {
    const kugou = await requireKugouSession()
    return { provider, owner: kugou.userId, cookies: {}, encryptedUin: '', kugou }
  }
  if (provider == 'bi') {
    const baseSession = await requireBilibiliSession()
    if (/^[1-9]\d*$/.test(baseSession.mid)) {
      return { provider, owner: baseSession.mid, cookies: {}, encryptedUin: '', bilibili: baseSession }
    }
    const nav = await bilibiliClient.getNavProfile(baseSession.cookie, signal)
    if (!nav.connected || !nav.mid) fail('login_required')
    await assertBilibiliSession(baseSession)
    return { provider, owner: nav.mid, cookies: {}, encryptedUin: '', bilibili: { ...baseSession, mid: nav.mid, name: nav.name } }
  }
  const { cookies } = await openAccountSession(provider)
  const session: PlaylistSession = { provider, cookies, owner: '', encryptedUin: '' }
  if (provider == 'tx') {
    session.owner = getQQCredentials(cookies).uin
    try {
      const result = await request(`https://c6.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?ct=20&cv=4747474&cid=205360838&userid=${session.owner}`, cookies, {
        headers: { Referer: 'https://y.qq.com/' },
      }, signal)
      checkCode(result.code, 0)
      session.encryptedUin = String(result.data?.creator?.encrypt_uin ?? '')
    } catch (error) {
      if (signal?.aborted === true || (error instanceof Error && ['login_required', 'account_changed', 'cancelled'].includes(error.message))) throw error
      // 公开主页失败不等于登录失效，自建歌单仍使用音乐账号接口读取。
    }
  } else {
    const result = await wyRequest(session, 'w/nuser/account/get', {}, signal)
    session.owner = String(result.profile?.userId ?? result.account?.id ?? '')
    if (!/^\d+$/.test(session.owner)) fail('login_required')
  }
  return session
}

export const assertPlaylistSession = async(session: PlaylistSession) => {
  if (session.provider == 'kg') {
    if (!session.kugou) fail('login_required')
    await assertKugouSession(session.kugou!)
  } else if (session.provider == 'bi') {
    if (!session.bilibili) fail('login_required')
    await assertBilibiliSession(session.bilibili!)
  } else if (session.provider == 'kw') {
    const current = await getProviderCookies('kw')
    const currentInfo = getKuwoLoginInfo(current) ?? await getKuwoWebLogin(current)
    if (!currentInfo) return fail('login_required')
    if (session.owner !== currentInfo.uid || (!session.kuwoWebOnly && kuwoIdentity(current) !== kuwoIdentity(session.cookies))) return fail('account_changed')
  } else await assertAccountSession(session)
}

const unique = <T extends { id: string }>(items: T[]): T[] => [...new Map(items.map(item => [item.id, item])).values()]
const coverUrl = (value: unknown): string => {
  const url = String(value ?? '')
  return url.startsWith('//') ? `https:${url}` : /^https?:\/\//.test(url) ? url : ''
}
const qqPlaylist = (item: Row, kind: AccountPlaylist['kind']): AccountPlaylist => {
  const dir = String(item.dirId ?? item.dirid ?? '')
  const id = [item.tid, item.dissid, item.dissId, item.id].map(value => String(value ?? '')).find(value => /^\d+$/.test(value) && value != '0')
  return {
    id: dir == '201' ? 'dir:201' : id ?? (dir ? `dir:${dir}` : ''),
    name: String(item.dirName ?? item.dirname ?? item.title ?? item.dissname ?? item.name ?? ''),
    cover: coverUrl(item.picUrl ?? item.bigpicUrl ?? item.picurl ?? item.logo),
    count: Number(item.songNum ?? item.song_cnt ?? item.songnum ?? item.song_num ?? item.songCount ?? item.trackCount ?? 0),
    kind,
  }
}

// 官网收藏列表按当前音乐账号读取，不依赖公开主页的加密账号标识。
const readQQFavoriteWebPage = async(session: PlaylistSession, offset: number, signal?: AbortSignal) => {
  const params = new URLSearchParams({
    format: 'json',
    ct: '20',
    cid: '205360956',
    userid: session.owner,
    reqtype: '3',
    sin: String(offset),
    ein: String(offset + 100),
    loginUin: session.owner,
    ...getQQWebCsrfTokens(session.cookies),
  })
  const result = await request('https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg?' + params.toString(), session.cookies, {
    headers: {
      Referer: 'https://y.qq.com/',
      Origin: 'https://y.qq.com',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    },
  }, signal)
  if (result.code == null) fail()
  checkCode(result.code, 0)
  const data = result.data
  if (data?.totaldiss == null) fail()
  const total = Number(data.totaldiss)
  const rows: Row[] = data.cdlist ?? (total === 0 ? [] : undefined)
  if (!Array.isArray(rows) || !Number.isSafeInteger(total) || total < 0) fail()
  const next = offset + rows.length
  if (next > total || (!rows.length && next < total)) fail('incomplete')
  const hasMore = data.has_more == null ? next < total : more(data.has_more)
  if (hasMore != (next < total)) fail('incomplete')
  return { v_list: rows, total, hasmore: hasMore }
}

export const getAccountPlaylists = async(session: PlaylistSession, signal?: AbortSignal): Promise<AccountPlaylist[]> => {
  if (session.provider == 'kw') {
    const lists = await fetchKuwoUserPlaylists(session.kuwoWebOnly ? session.owner : session.cookies, signal)
    await assertPlaylistSession(session)
    return lists
  }
  if (session.provider == 'kg') {
    if (!session.kugou) fail('login_required')
    const lists = await kugouApi.getPlaylists(session.kugou!, signal)
    await assertPlaylistSession(session)
    if (signal?.aborted) fail('cancelled')
    return lists
  }
  if (session.provider == 'bi') {
    if (!session.bilibili) return fail('login_required')
    const folders = await bilibiliClient.getUserFavoriteFolders(session.owner, session.bilibili.cookie, signal)
    await assertPlaylistSession(session)
    if (signal?.aborted) fail('cancelled')
    return folders.map(folder => {
      const seasonMatch = folder.kind === 'season' ? /space\.bilibili\.com\/(\d+)\/lists\/(\d+)/.exec(folder.url) : null
      const playlistId = seasonMatch ? `season:${seasonMatch[1]}:${seasonMatch[2]}` : folder.id
      const isCreated = folder.kind === 'favorite' && folder.url.includes(`/space.bilibili.com/${session.owner}/favlist`)
      return {
        id: playlistId,
        name: folder.isPrivate ? `${folder.title}（私密）` : folder.title,
        cover: folder.cover,
        count: folder.count,
        kind: isCreated ? 'created' : 'favorite',
      }
    })
  }
  const lists: AccountPlaylist[] = []
  if (session.provider == 'wy') {
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await wyRequest(session, 'user/playlist', { uid: session.owner, offset: lists.length, limit: 100, includeVideo: false }, signal)
      if (!Array.isArray(result.playlist)) fail()
      const rows: Row[] = result.playlist
      lists.push(...rows.map(item => ({ id: String(item.id), name: String(item.name ?? ''), cover: coverUrl(item.coverImgUrl), count: Number(item.trackCount ?? 0), kind: String(item.creator?.userId) == session.owner ? 'created' as const : 'favorite' as const })))
      if (!more(result.more)) return unique(lists)
      if (!rows.length) fail('incomplete')
    }
  } else {
    const catalog = await getQQAccountCatalog(session.owner, session.encryptedUin, async(name, module, method, param) => {
      if (signal?.aborted) fail('cancelled')
      return (await qqRequest(session, { [name]: { module, method, param } }, signal))[name].data
    }, async offset => readQQFavoriteWebPage(session, offset, signal))
    await assertPlaylistSession(session)
    session.catalogPartial = catalog.warnings.length > 0
    return unique([
      ...catalog.created.map(item => qqPlaylist(item, 'created')),
      ...catalog.favorite.map(item => qqPlaylist(item, 'favorite')),
    ].filter(item => item.id && item.name))
  }
  return fail('incomplete')
}

export const getAccountPlaylistTracks = async(session: PlaylistSession, id: string, signal?: AbortSignal, progress?: (current: number, total: number) => void): Promise<LX.Music.MusicInfoOnline[]> => {
  if (!/^(?:dir:|season:\d+:)?\d+$/.test(id)) fail()
  const tracks: LX.Music.MusicInfoOnline[] = []
  if (session.provider == 'kw') {
    return (await getKuwoPlaylistDetail(id, session.kuwoWebOnly ? undefined : session.cookies, signal, progress)).tracks
  }
  if (session.provider == 'bi') {
    if (!session.bilibili) fail('login_required')
    const seasonMatch = /^season:(\d+):(\d+)$/.exec(id)
    const targetUrl = seasonMatch
      ? `https://space.bilibili.com/${seasonMatch[1]}/lists/${seasonMatch[2]}?type=season`
      : `https://www.bilibili.com/medialist/detail/ml${id}`
    const result = await bilibiliClient.importCollection(
      targetUrl,
      progress,
      () => !!signal?.aborted,
      signal,
    )
    await assertPlaylistSession(session)
    return result.list.map(item => toNewMusicInfo(item as unknown as LX.Music.MusicInfoOnline) as LX.Music.MusicInfoOnline)
  }
  if (session.provider == 'kg') {
    if (!session.kugou) fail('login_required')
    const hashes = await kugouApi.getPlaylistHashes(session.kugou!, id, signal)
    for (let offset = 0; offset < hashes.length; offset += 100) {
      if (signal?.aborted) fail('cancelled')
      const group = hashes.slice(offset, offset + 100)
      const details = await kgSongList.getMusicInfos(group.map(hash => ({ hash })), { requireComplete: true, shouldCancel: () => !!signal?.aborted })
      tracks.push(...details.map((item: unknown) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline))
      progress?.(tracks.length, hashes.length)
    }
    await assertPlaylistSession(session)
    return tracks
  }
  if (session.provider == 'wy') {
    const result = await wyRequest(session, 'v6/playlist/detail', { id, n: 100000, s: 0 }, signal)
    const playlist = result.playlist
    if (!Array.isArray(playlist?.trackIds)) fail()
    const trackIds: Row[] = playlist.trackIds
    const ids = [...new Set(trackIds.map(item => String(item.id)))]
    if (ids.some(songId => !/^\d+$/.test(songId))) fail('incomplete')
    if (playlist.trackCount != null && Number(playlist.trackCount) != ids.length) fail('incomplete')
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = ids.slice(offset, offset + 200)
      const detail = await wyRequest(session, 'v3/song/detail', { c: JSON.stringify(batch.map(songId => ({ id: songId }))) }, signal)
      if (!Array.isArray(detail.songs) || !Array.isArray(detail.privileges)) fail('incomplete')
      const byId = new Map<string, Row>()
      for (const song of detail.songs as Row[]) {
        if (song?.id != null) byId.set(String(song.id), song)
      }
      const songs = batch.map(songId => byId.get(songId) ?? fail('incomplete'))
      // 统一由歌单解析器对齐权限；缺失一首也不能覆盖本地完整歌单。
      const parsed = wySongList.filterListDetail({ playlist: { tracks: songs }, privileges: detail.privileges })
      if (parsed.length != batch.length) fail('incomplete')
      tracks.push(...parsed.map((song: unknown) => toNewMusicInfo(song) as LX.Music.MusicInfoOnline))
      progress?.(tracks.length, ids.length)
    }
    if (tracks.length != ids.length) fail('incomplete')
    return tracks
  }
  const read = async(name: string, module: string, method: string, param: Row) => {
    if (signal?.aborted) fail('cancelled')
    const key = name == 'targets' ? 'created' : name
    return (await qqRequest(session, { [key]: { module, method, param } }, signal))[key].data
  }
  const target = await resolveQQPlaylistReadTarget(id, session.owner, read)
  const seen = new Set<string>()
  let offset = 0
  let expected: number | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await getQQPlaylistReadPage(target, session.encryptedUin, offset, read)
    const rows: Row[] = data.songlist ?? data.songList ?? data.track_list
    if (!Array.isArray(rows)) fail()
    const rawTotal = data.total_song_num ?? data.songnum ?? data.totalnum
    if (rawTotal != null) {
      const total = Number(rawTotal)
      if (!Number.isFinite(total) || total < 0 || (expected != null && expected != total)) fail('incomplete')
      expected = total
    }
    const songs = rows.map(item => item.track_info ?? item)
    for (const song of songs) {
      if (!song.mid || !song.file || !song.album || seen.has(String(song.mid))) fail('incomplete')
      seen.add(String(song.mid))
    }
    const formatted: unknown[] = qqSongList.filterListDetail(songs)
    tracks.push(...formatted.map(song => toNewMusicInfo(song) as LX.Music.MusicInfoOnline))
    if (formatted.length != rows.length) fail('incomplete')
    offset += rows.length
    progress?.(tracks.length, expected ?? 0)
    if (expected != null && offset >= expected) {
      if (offset != expected || more(data.hasmore)) fail('incomplete')
      return tracks
    }
    const ended = data.hasmore != null && !more(data.hasmore)
    if (ended || rows.length == 0) {
      if ((expected != null && offset != expected) || (expected == null && !ended)) fail('incomplete')
      return tracks
    }
  }
  return fail('incomplete')
}
