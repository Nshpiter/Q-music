import { readKuwoSession, requestKuwoJson } from './kuwoAccount'
import type { MusicAccountPlaylist } from './musicAccount'

const PAGE_SIZE = 1000
const isId = (value: unknown) => (typeof value == 'string' || Number.isSafeInteger(value)) && /^[1-9]\d{0,19}$/.test(String(value))

const assertOwner = async(uid: string) => {
  const account = await readKuwoSession()
  if (!account) throw new Error('login_required')
  if (uid != account.uid) throw new Error('account_changed')
}

// 只接受完整、没有重叠的分页。否则同步时不完整的结果会被误认为远端删歌。
const readPages = async(uid: string | null, pid?: string) => {
  const catalogue = pid == null
  const query = catalogue
    ? `op=getlistbyuid&bigid=1&uid=${uid}`
    : `op=getlistinfo&pid=${pid}&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.0.5.0_W1&newver=1`
  const seen = new Set<string>()
  const rows: Array<Record<string, any>> = []
  let total: number | undefined
  let name = ''
  for (let page = 0; page < (catalogue ? 50 : 200); page++) {
    const body = await requestKuwoJson(`https://nplserver.kuwo.cn/pl.svc?${query}&encode=utf8&pn=${page}&rn=${PAGE_SIZE}`, uid)
    if (body.result != 'ok') throw new Error('unavailable')
    const items = catalogue ? body.plist : body.musiclist
    if (!Array.isArray(items)) throw new Error('playlist_incomplete')
    if (catalogue && body.uid != null && String(body.uid) != uid) throw new Error('account_changed')
    const hasMore = [body.more, body.hasmore, body.hasMore].some(value => value === true || value === 1 || value === '1' || value === 'true')
    // 部分旧版目录没有 total；仅接受首个短页，曲目明细不能据此判断完整。
    const rawCount = catalogue && page == 0 && body.total == null && items.length < PAGE_SIZE && !hasMore ? items.length : body.total
    const count = Number(rawCount)
    if ((typeof rawCount != 'number' && typeof rawCount != 'string') || !/^\d+$/.test(String(rawCount)) || !Number.isSafeInteger(count) ||
        (total != null && total != count) || items.length > PAGE_SIZE || rows.length + items.length > count ||
        (body.pn != null && Number(body.pn) != page) || (pid && body.id != null && String(body.id) != pid)) throw new Error('playlist_incomplete')
    if (page == 0 && typeof body.title == 'string') name = body.title.trim()
    total = count
    for (const item of items) {
      if (!isId(item?.id) || seen.has(String(item.id))) throw new Error('playlist_incomplete')
      const title = catalogue ? item.title : item.name
      if (typeof title != 'string' || !title.trim()) throw new Error('playlist_incomplete')
      seen.add(String(item.id))
      rows.push(item)
    }
    if (rows.length == total) {
      if (hasMore) throw new Error('playlist_incomplete')
      if (uid) await assertOwner(uid)
      return { rows, name }
    }
    if (!items.length) break
  }
  throw new Error('playlist_incomplete')
}

export const getKuwoPlaylists = async(): Promise<MusicAccountPlaylist[]> => {
  const account = await readKuwoSession()
  if (!account || !isId(account.uid)) throw new Error('login_required')
  const { rows } = await readPages(account.uid)
  return rows.map(item => ({
    id: `account:${account.uid}:${item.id}`,
    accountId: account.uid,
    name: String(item.title).trim(),
    cover: /^(?:https?:)?\/\//i.test(item.pic) ? String(item.pic).replace(/^(?:https?:)?\/\//i, 'https://') : '',
    creator: '',
    kind: String(item.type).toUpperCase() == 'MYFAVORITE' ? 'favorite' : 'created',
    trackCount: Number.isSafeInteger(Number(item.musicnum)) && Number(item.musicnum) > 0 ? Number(item.musicnum) : 0,
    writable: false,
  }))
}

export const getKuwoPlaylistDetail = async(id: string) => {
  // 与安卓共用账号绑定格式。纯数字一律是公开分享，不带登录凭据。
  const match = /^(?:account:([1-9]\d{0,19}):)?([1-9]\d{0,19})$/.exec(id)
  if (!match) throw new Error('unavailable')
  const [, uid, pid] = match
  if (uid) await assertOwner(uid)
  const { rows, name } = await readPages(uid ?? null, pid)
  if (!rows.length) throw new Error('playlist_incomplete')
  return { ids: rows.map(row => String(row.id)), tracks: rows, accountId: uid, name }
}
