type Row = Record<string, any>
type Call = (name: string, module: string, method: string, param: Row) => Promise<Row>
const more = (value: unknown) => value === true || value === 1 || value === '1'
const fail = (reason = 'unavailable'): never => { throw new Error(reason) }
const recoverable = (error: unknown) => {
  if (!(error instanceof Error) || error.name == 'AbortError') return false
  const reason = 'reason' in error ? error.reason : error.message
  return !['login_required', 'account_changed', 'cancelled', 'incomplete'].includes(String(reason))
}

// 各类歌单独立读取；缺失的一类不能遮住已读到的另一类，也不能冒充完整结果。
export const getQQAccountCatalog = async(uin: string, encryptedUin: string, call: Call, readFavoriteWebPage?: (offset: number) => Promise<Row>) => {
  const created: Row[] = []
  const seen = new Set<string>()
  for (let page = 0; page < 100; page++) {
    const data = await call('created', 'music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', { uin, offset: created.length, size: 100 })
    if (!Array.isArray(data.v_playlist)) fail()
    for (const row of data.v_playlist as Row[]) {
      const id = String(row.dirId ?? row.dirid ?? row.tid ?? row.dissid ?? '')
      if (!id || seen.has(id)) fail('incomplete')
      seen.add(id)
      created.push(row)
    }
    if (!more(data.hasmore) && data.bFinish !== false && data.bFinish !== 0) break
    if (!data.v_playlist.length || page == 99) fail('incomplete')
  }

  const warnings: Array<'profile' | 'favorite' | 'liked'> = []
  const collectFavorites = async(readPage: (offset: number) => Promise<Row>) => {
    const collected: Row[] = []
    const favoriteIds = new Set<string>()
    let expectedTotal: number | undefined
    for (let page = 0; page < 100; page++) {
      const data = await readPage(collected.length)
      if (data.total != null) {
        const total = Number(data.total)
        if (!Number.isSafeInteger(total) || total < 0 || (expectedTotal != null && expectedTotal != total)) fail('incomplete')
        expectedTotal = total
      }
      // 只有平台明确声明空列表时，才允许省略数组。
      const rows = data.v_list ?? data.v_playlist ?? (!more(data.hasmore) && (Number(data.total) === 0 || Number(data.number) === 0) ? [] : undefined)
      if (!Array.isArray(rows)) fail()
      for (const row of rows as Row[]) {
        const id = String(row.tid ?? row.dissid ?? row.dissId ?? row.id ?? '')
        if (!id || favoriteIds.has(id)) fail('incomplete')
        favoriteIds.add(id)
        collected.push(row)
      }
      if (expectedTotal != null && collected.length > expectedTotal) fail('incomplete')
      if (!more(data.hasmore)) {
        if (expectedTotal != null && collected.length != expectedTotal) fail('incomplete')
        return collected
      }
      if (!rows.length || page == 99) fail('incomplete')
    }
    return fail('incomplete')
  }
  const readFavorites = async() => {
    if (encryptedUin) {
      try {
        return await collectFavorites(async offset => call('favorite', 'music.musicasset.PlaylistFavRead', 'CgiGetPlaylistFavInfo', { uin: encryptedUin, offset, size: 100 }))
      } catch (error) {
        if (!readFavoriteWebPage || !recoverable(error)) throw error
      }
    }
    // 收藏目录有独立的官网登录读取方式，不因旧主页缺少 encrypt_uin 直接跳过。
    if (readFavoriteWebPage) return collectFavorites(readFavoriteWebPage)
    return fail()
  }
  let favorite: Row[] = []
  if (!encryptedUin && !readFavoriteWebPage) warnings.push('profile')
  else {
    try { favorite = await readFavorites() } catch (error) {
      if (!recoverable(error)) throw error
      warnings.push('favorite')
    }
  }

  // 自建列表已经提供「我喜欢」及歌曲数，不再为了同一信息强制请求歌曲详情。
  if (!created.some(row => String(row.dirId ?? row.dirid) == '201')) {
    if (encryptedUin) {
      try {
        const data = await call('liked', 'music.srfDissInfo.DissInfo', 'CgiGetDiss', {
          disstid: 0, dirid: 201, tag: true, song_begin: 0, song_num: 1, userinfo: true, orderlist: true, enc_host_uin: encryptedUin,
        })
        if (data.code != null && Number(data.code) != 0) fail([301, 401, 403, 1000, 104400, 104401].includes(Number(data.code)) ? 'login_required' : 'unavailable')
        const count = Number(data.total_song_num ?? data.songnum ?? data.totalnum)
        if (!Number.isSafeInteger(count) || count < 0) fail()
        created.unshift({ dirId: 201, dirName: '我喜欢', songNum: count })
      } catch (error) {
        if (!recoverable(error)) throw error
        warnings.push('liked')
      }
    } else if (!warnings.includes('profile')) warnings.push('liked')
  }
  if (!created.length && !favorite.length && warnings.length) fail()
  return { created, favorite, warnings }
}

const VALID_ALBUM_ID = /^[a-z\d]+$/i

const resolveQQAlbumId = (row: Row): string => {
  const mid = String(row.mid ?? row.albummid ?? row.albumMid ?? row.albumMID ?? '').trim()
  if (mid && VALID_ALBUM_ID.test(mid)) return mid
  const numeric = String(row.id ?? row.albumid ?? row.albumId ?? row.albumID ?? '').trim()
  if (/^[1-9]\d*$/.test(numeric)) return numeric
  return ''
}

const normalizeCoverUrl = (value: unknown): string => {
  const url = String(value ?? '').trim()
  if (!url) return ''
  if (url.startsWith('//')) return `https:${url}`
  if (/^http:\/\//i.test(url)) return url.replace(/^http:\/\//i, 'https://')
  return /^https:\/\//i.test(url) ? url : ''
}

const normalizeAlbumDate = (row: Row): string => {
  const text = row.time_public ?? row.publish_date ?? row.publishDate
  if (typeof text == 'string' && text.trim()) return text.trim()
  const pubtime = row.pubtime
  if (typeof pubtime == 'string' && pubtime.trim() && !/^\d+$/.test(pubtime.trim())) return pubtime.trim()
  const timestamp = Number(pubtime)
  if (Number.isFinite(timestamp) && timestamp > 0) {
    const ms = timestamp > 1e12 ? timestamp : timestamp * 1000
    const date = new Date(ms)
    if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10)
  }
  return ''
}

const normalizeAlbumSinger = (row: Row): string => {
  const list = Array.isArray(row.v_singer)
    ? row.v_singer
    : Array.isArray(row.singers)
      ? row.singers
      : Array.isArray(row.singer)
        ? row.singer
        : null
  if (list) {
    const names = list
      .map((item: Row) => String(item?.name ?? item?.singerName ?? item?.singer_name ?? item?.title ?? '').trim())
      .filter(Boolean)
    if (names.length) return [...new Set(names)].join('、')
  }
  return String(row.singername ?? row.singerName ?? row.singer_name ?? (typeof row.singer == 'string' ? row.singer : '') ?? '').trim()
}

export interface NormalizedQQFavoriteAlbum {
  albumId: string
  name: string
  singer: string
  pic: string
  count: number
  date: string
}

export const normalizeQQFavoriteAlbum = (row: Row): NormalizedQQFavoriteAlbum | null => {
  const albumId = resolveQQAlbumId(row)
  const name = String(row.name ?? row.albumname ?? row.albumName ?? row.title ?? '').trim()
  if (!albumId || !name) return null
  const picMid = String(row.pmid ?? row.mid ?? row.albummid ?? row.albumMid ?? row.albumMID ?? '').trim()
  const directPic = normalizeCoverUrl(row.pic ?? row.picUrl ?? row.pic_url ?? row.logo)
  const pic = directPic || (picMid && VALID_ALBUM_ID.test(picMid) ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${picMid}.jpg` : '')
  const rawCount = Number(row.songnum ?? row.song_num ?? row.songNum ?? row.songcount ?? 0)
  const count = Number.isSafeInteger(rawCount) && rawCount > 0 ? rawCount : 0
  return {
    albumId,
    name,
    singer: normalizeAlbumSinger(row),
    pic,
    count,
    date: normalizeAlbumDate(row),
  }
}

// 收藏专辑目录与收藏歌单共用同源授权：优先读取音乐资产接口，不可用时从零回退到官网收藏接口。
export const getQQFavoriteAlbumsCatalog = async(
  encryptedUin: string,
  call: Call,
  readFavoriteWebPage?: (offset: number) => Promise<Row>,
): Promise<NormalizedQQFavoriteAlbum[]> => {
  const collectAlbums = async(readPage: (offset: number) => Promise<Row>) => {
    const collected: NormalizedQQFavoriteAlbum[] = []
    const seenIds = new Set<string>()
    let expectedTotal: number | undefined
    for (let page = 0; page < 100; page++) {
      const data = await readPage(collected.length)
      if (data.total != null) {
        const total = Number(data.total)
        if (!Number.isSafeInteger(total) || total < 0 || (expectedTotal != null && expectedTotal != total)) fail('incomplete')
        expectedTotal = total
      }
      // 收藏专辑接口有两种分页字段；省略标记时按总数继续，不能把首批结果当成完整目录。
      const flag = data.hasmore ?? data.has_more
      const empty = expectedTotal === 0 || data.number === 0 || data.number === '0'
      const rows = data.v_list ?? data.albumlist ?? data.v_album ?? (!more(flag) && empty ? [] : undefined)
      if (!Array.isArray(rows)) fail()
      for (const row of rows as Row[]) {
        if (!row || typeof row != 'object') fail('incomplete')
        const album = normalizeQQFavoriteAlbum(row)
        if (!album || seenIds.has(album.albumId)) return fail('incomplete')
        seenIds.add(album.albumId)
        collected.push(album)
      }
      const hasMore = flag == null ? expectedTotal != null && collected.length < expectedTotal : more(flag)
      if (expectedTotal != null && (collected.length > expectedTotal || hasMore != (collected.length < expectedTotal))) fail('incomplete')
      if (!hasMore) return collected
      if (!rows.length || page == 99) fail('incomplete')
    }
    return fail('incomplete')
  }

  if (encryptedUin) {
    try {
      return await collectAlbums(async offset => call('favoriteAlbums', 'music.musicasset.AlbumFavRead', 'CgiGetAlbumFavInfo', { euin: encryptedUin, offset, size: 100 }))
    } catch (error) {
      if (!readFavoriteWebPage || !recoverable(error)) throw error
    }
  }
  if (readFavoriteWebPage) return collectAlbums(readFavoriteWebPage)
  return fail()
}
