const isHan = /[\u3400-\u9fff\uf900-\ufaff]/

// 假名按罗马音首字母分组，不根据歌名里的汉字猜测日语读音。
const kanaInitials = new Map<string, string>()
for (const [initial, kana] of Object.entries({
  A: 'あぁ',
  I: 'いぃ',
  U: 'うぅ',
  E: 'えぇ',
  O: 'おぉを',
  K: 'かきくけこゕゖ',
  G: 'がぎぐげご',
  S: 'さしすせそ',
  Z: 'ざずぜぞづ',
  J: 'じぢ',
  T: 'たつてと',
  C: 'ち',
  D: 'だでど',
  N: 'なにぬねのん',
  H: 'はひへほ',
  F: 'ふ',
  B: 'ばびぶべぼ',
  P: 'ぱぴぷぺぽ',
  M: 'まみむめも',
  Y: 'やゆよゃゅょ',
  R: 'らりるれろ',
  W: 'わゎゐゑ',
  V: 'ゔ',
})) {
  for (const char of kana) {
    kanaInitials.set(char, initial)
    kanaInitials.set(String.fromCharCode(char.charCodeAt(0) + 0x60), initial)
  }
}

const firstLetter = (title: string) => {
  const trimmed = title.trimStart()
  const first = trimmed.charAt(0)
  if (isHan.test(first)) return first
  if (/[\u3041-\u30ff\uff66-\uff9d]/.test(first)) {
    const kana = trimmed.slice(0, 3).normalize('NFKC')
    return kanaInitials.get(/^[っッ]/.test(kana) ? kana[1] : kana[0]) ?? '#'
  }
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
