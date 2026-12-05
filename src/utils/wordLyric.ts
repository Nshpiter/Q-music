export interface LyricWord {
  text: string
  start: number
  end: number
}

export const parseLyricWords = (text: string): LyricWord[] => {
  const words: LyricWord[] = []
  const tags = /<(\d+),(\d+)>/g
  let previousEnd = 0
  let match
  while ((match = tags.exec(text))) {
    const start = Number(match[1])
    const end = start + Number(match[2])
    const previous = words[words.length - 1]
    if (!Number.isSafeInteger(end) || (previous && start < previous.start)) return []
    if (previous) previous.text = text.slice(previousEnd, match.index)
    else if (text.slice(0, match.index).trim()) return []
    words.push({ start, end, text: '' })
    previousEnd = tags.lastIndex
  }
  if (words.length) words[words.length - 1].text = text.slice(previousEnd)
  return words.filter(word => word.text.length > 0)
}

interface LyricLine {
  time: number
  text: string
}

export const indexTimedLines = (lines: readonly LyricLine[]) => {
  const timed = new Map<number, LyricWord[]>()
  for (const line of lines) {
    const words = parseLyricWords(line.text)
    if (words.length) timed.set(line.time, words)
  }
  return timed
}

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ')
export const matchingWords = (timed: ReadonlyMap<number, LyricWord[]>, line: LyricLine) => {
  const words = timed.get(line.time)
  if (words && normalize(words.map(word => word.text).join('')) === normalize(line.text)) return words
}

export const sungWordCount = (words: readonly LyricWord[], elapsed: number) => {
  let lo = 0
  let hi = words.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (words[mid].start <= elapsed) lo = mid + 1
    else hi = mid
  }
  return lo
}
