import { sizeFormate, formatPlayTime } from '../../index'
import { eapiRequest } from './utils/index'

const formatSong = (item) => {
  const types = []
  const _types = {}
  const addQuality = (type, file) => {
    const size = file?.size ? sizeFormate(file.size) : null
    types.push({ type, size })
    _types[type] = { size }
  }
  const maxBr = Number(item.privilege?.maxbr)
  if (maxBr >= 128000) addQuality('128k', item.l)
  if (maxBr >= 320000) addQuality('320k', item.h)
  if (maxBr >= 999000) addQuality('flac', item.sq)
  if (item.privilege?.maxBrLevel == 'hires') addQuality('flac24bit', item.hr)

  const artists = item.ar ?? item.artists
  const album = item.al ?? item.album
  return {
    singer: Array.isArray(artists) ? artists.map(artist => artist?.name).filter(Boolean).join('、') : '',
    name: item.name,
    alias: [item.alia, item.tns], // 别名/译名，由 toNewMusicInfo 统一整理
    albumName: album?.name ?? '',
    albumId: album?.id,
    source: 'wy',
    interval: formatPlayTime((item.dt ?? item.duration ?? 0) / 1000),
    songmid: item.id,
    img: album?.picUrl ?? '',
    lrc: null,
    types,
    _types,
    typeUrl: {},
  }
}

const parsePage = (body, page, limit) => {
  if (body?.code != 200) throw new Error('网易云歌曲搜索请求失败')
  const data = body.data ?? body.result
  const total = data?.totalCount ?? data?.songCount
  const raw = data?.resources ?? data?.songs ?? (total != null && Number(total) === 0 ? [] : null)
  if (!Array.isArray(raw)) throw new Error('网易云歌曲搜索结果缺少列表')

  const list = []
  for (const row of raw) {
    const song = row?.baseInfo?.simpleSongData ?? row
    if (song?.id && typeof song.name == 'string' && song.name) list.push(formatSong(song))
  }
  if (raw.length && !list.length) throw new Error('网易云歌曲搜索结果缺少歌曲信息')

  const offset = (page - 1) * limit
  const end = offset + raw.length
  // 部分后续页只给歌曲列表：整页返回时保留下一页入口，短页则结束。
  const reported = Number(total)
  const count = Number.isSafeInteger(reported) && reported > 0 ? reported : end + Number(raw.length === limit)
  const effectiveTotal = raw.length ? Math.max(end, count) : Math.min(offset, count)
  return { list, total: effectiveTotal, allPage: Math.ceil(effectiveTotal / limit), limit, source: 'wy' }
}

export default {
  limit: 30,
  async search(str, page = 1, limit) {
    limit ??= this.limit
    const offset = limit * (page - 1)
    try {
      const response = await eapiRequest('/api/search/song/list/page', {
        keyword: str,
        needCorrect: '1',
        channel: 'typing',
        scene: 'normal',
        offset,
        limit,
        total: page == 1,
      }).promise
      return parsePage(response.body, page, limit)
    } catch {
      const response = await eapiRequest('/api/cloudsearch/pc', { s: str, type: 1, offset, limit, total: page == 1 }).promise
      return parsePage(response.body, page, limit)
    }
  },
}
