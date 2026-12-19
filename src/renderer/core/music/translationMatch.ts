const normalize = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .normalize('NFKC')
  .toLowerCase()
  .replace(/[\s.,!?，。！？、・「」『』《》()（）[\]【】·'"—–…：:；;~～-]/g, '')

const stripTitleSuffix = (value: string) => value
  .replace(/\s*[（([【](?:[\u3400-\u9fff\s《》「」『』·\-:：]+|(?:feat|ft|prod|ver|version|edit|mix|remix|live|tv\s*size|full|short|remaster(?:ed)?|explicit|clean|deluxe|bonus|single|album|acoustic|instrumental|off\s*vocal)[^）)\]]*)[）)\]]\s*$/gi, '')
  .replace(/\s+[-–—]\s+(?:remaster(?:ed)?|live|single|album|radio\s*edit|acoustic|remix|version|ver\.?|feat\.?|ft\.?|tv\s*size|short\s*ver|full\s*ver)[^-–—]*$/gi, '')
  .trim()

export const cleanTitle = (value: string) => {
  let cur = value.trim()
  for (let i = 0; i < 3; i++) {
    const next = stripTitleSuffix(cur)
    if (next === cur) break
    cur = next
  }
  return cur
}

export const sameTitle = (left: string, right: string) => {
  const a = normalize(cleanTitle(left))
  const b = normalize(cleanTitle(right))
  return Boolean(a && b && a == b)
}

export const closeDuration = (left?: string | null, right?: string | null) => {
  const seconds = (value?: string | null) => value ? value.split(':').reduce((time, part) => time * 60 + Number(part), 0) : 0
  const a = seconds(left)
  const b = seconds(right)
  return !a || !b || Math.abs(a - b) <= 8
}

const isPlaceholderTranslation = (value: string) => /^\/+$/.test(value.trim())

const rows = (value: string, skipPlaceholder = false) => value.split(/\r?\n/).flatMap(line => {
  const match = /^((?:\[\d+:\d+(?:[.:]\d{1,3})?\])+)(.*)$/.exec(line.trim())
  if (!match) return []
  const rawValue = match[2].trim()
  if (!rawValue || (skipPlaceholder && isPlaceholderTranslation(rawValue))) return []
  const text = normalize(rawValue)
  if (!text) return []
  return Array.from(match[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d{1,3}))?\]/g), tag => ({
    stamp: tag[0],
    time: Number(tag[1]) * 60 + Number(tag[2]) + Number((tag[3] ?? '').padEnd(3, '0')) / 1000,
    text,
    value: rawValue,
  }))
})

const similarity = (left: string, right: string) => {
  if (left == right) return 1
  if (left.includes(right) || right.includes(left)) {
    return Math.min(left.length, right.length) / Math.max(left.length, right.length) >= 0.45 ? 1 : 0
  }
  const pairs = new Set(Array.from({ length: Math.max(left.length - 1, 0) }, (_, index) => left.slice(index, index + 2)))
  const otherPairs = new Set(Array.from({ length: Math.max(right.length - 1, 0) }, (_, index) => right.slice(index, index + 2)))
  let shared = 0
  for (const pair of pairs) if (otherPairs.has(pair)) shared++
  return shared / Math.max(1, Math.min(pairs.size, otherPairs.size))
}

const lookupTranslation = (translated: Array<{ time: number, value: string }>, exact: Map<number, string>, time: number) => {
  const direct = exact.get(time)
  if (direct) return direct
  const near = translated.filter(row => Math.abs(row.time - time) <= 0.12)
  return near.length === 1 ? near[0].value : ''
}

export const matchTranslation = (lyric: string, otherLyric: string, translation: string) => {
  const originals = rows(lyric)
  const candidates = rows(otherLyric)
  const translated = rows(translation, true)
  if (originals.length < 4 || candidates.length < 4 || translated.length < 4) return ''

  const assigned = new Set<number>()
  const matched = new Map<typeof originals[number], typeof candidates[number]>()
  for (const row of originals) {
    if (row.text.length < 4) continue
    const options = candidates.filter(other => other.text.length >= 4 &&
      similarity(other.text, row.text) >= 0.78 && Math.abs(other.time - row.time) <= 12,
    ).sort((a, b) => Math.abs(a.time - row.time) - Math.abs(b.time - row.time))
    const original = options.find(other => !assigned.has(other.time))
    if (original) {
      assigned.add(original.time)
      matched.set(row, original)
    }
  }
  const covered = Array.from(matched.keys()).reduce((total, row) => total + row.text.length, 0)
  const total = originals.reduce((sum, row) => sum + row.text.length, 0)
  if (matched.size < 4 || covered / total < 0.55) return ''

  const deltas = Array.from(matched.entries()).map(([row, orig]) => orig.time - row.time).sort((a, b) => a - b)
  const medianDelta = deltas[Math.floor(deltas.length / 2)] ?? 0
  for (const row of originals) {
    if (matched.has(row) || row.text.length >= 4) continue
    const options = candidates.filter(other => !assigned.has(other.time) &&
      Math.abs((other.time - medianDelta) - row.time) <= 1.5 &&
      (other.text === row.text || (row.text.length >= 2 && other.text.length >= 2 && similarity(other.text, row.text) >= 0.8)),
    ).sort((a, b) => Math.abs((a.time - medianDelta) - row.time) - Math.abs((b.time - medianDelta) - row.time))
    const original = options[0]
    if (original) {
      assigned.add(original.time)
      matched.set(row, original)
    }
  }

  const translationsByTime = new Map(translated.map(row => [row.time, row.value]))
  const aligned = originals.flatMap(row => {
    const original = matched.get(row)
    if (!original) return []
    const text = lookupTranslation(translated, translationsByTime, original.time)
    return text ? [`${row.stamp}${text}`] : []
  })
  return aligned.length >= 4 ? aligned.join('\n') : ''
}
