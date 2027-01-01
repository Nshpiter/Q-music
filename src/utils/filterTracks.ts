export const createTrackMatcher = (query: string) => {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return null
  return (track: LX.Music.MusicInfo) => {
    const text = `${track.name} ${track.singer} ${track.meta?.albumName ?? ''}`.toLowerCase()
    return terms.every(term => text.includes(term))
  }
}

export const filterTracks = <T>(rows: T[], query: string, getTrack: (row: T) => LX.Music.MusicInfo): T[] => {
  const matches = createTrackMatcher(query)
  return matches ? rows.filter(row => matches(getTrack(row))) : rows
}

// 子序列匹配不构造动态正则，长关键词和大量重复字符也只需向前扫描。
const matchesInOrder = (text: string, keyword: string) => {
  let offset = 0
  for (const char of keyword) {
    const index = text.indexOf(char, offset)
    if (index < 0) return false
    offset = index + char.length
  }
  return true
}

export const searchListMusic = (list: LX.List.ListMusics, text: string) => {
  const keyword = text.trim().toLowerCase()
  if (!keyword) return
  const terms = keyword.split(/\s+/)
  // 只排列原歌单下标，重名歌曲、跨平台版本和别名匹配都能定位到对应的一首。
  const byTitle: number[] = []
  const byArtist: number[] = []
  const byAlbum: number[] = []
  const fuzzy: number[] = []
  list.forEach((item, index) => {
    const title = (item.name ?? '').toLowerCase()
    const alias = (item.meta && 'alias' in item.meta ? item.meta.alias ?? '' : '').toLowerCase()
    if (title.includes(keyword) || alias.includes(keyword)) return byTitle.push(index)
    const singer = (item.singer ?? '').toLowerCase()
    if (singer.includes(keyword)) return byArtist.push(index)
    const album = (item.meta?.albumName ?? '').toLowerCase()
    if (album.includes(keyword)) return byAlbum.push(index)
    const fields = title + ' ' + singer + ' ' + album + ' ' + alias
    if (terms.every(term => matchesInOrder(fields, term))) fuzzy.push(index)
  })
  const positions = byTitle.concat(byArtist, byAlbum, fuzzy)
  return { positions, tracks: positions.map(index => list[index]) }
}
