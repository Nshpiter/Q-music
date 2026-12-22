const isHan = /[\u3400-\u9fff\uf900-\ufaff]/

const firstLetter = (title: string) => {
  const first = title.trimStart().charAt(0)
  if (isHan.test(first)) return first
  const latin = first.normalize('NFKD').charAt(0).toUpperCase()
  return /^[A-Z]$/.test(latin) ? latin : '#'
}

// 只把去重后的汉字首字交给系统拼音索引，不发送歌名或改变歌单的实际顺序。
export const buildSongIndex = async<T extends { name: string }>(list: T[], getInitials: (chars: string) => Promise<string>) => {
  const letters = list.map(item => firstLetter(item.name))
  const chars = [...new Set(letters.filter(letter => isHan.test(letter)))]
  const pinyin = chars.length ? await getInitials(chars.join('')) : ''
  const initials = new Map(chars.map((char, i) => [char, pinyin[i] || '#']))
  const buckets = new Map<string, number[]>()
  letters.forEach((letter, i) => {
    const key = initials.get(letter) ?? letter
    const bucket = buckets.get(key)
    if (bucket) bucket.push(i)
    else buckets.set(key, [i])
  })
  const positions: number[] = []
  const groups = [...buckets.keys()].sort().map(letter => {
    const start = positions.length
    for (const position of buckets.get(letter)!) positions.push(position)
    return { letter, start }
  })
  return { source: list, groups, positions, tracks: positions.map(i => list[i]) }
}
