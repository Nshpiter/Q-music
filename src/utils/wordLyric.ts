export interface LyricWord {
  text: string
  start: number
  end: number
}

const PUNCT_OR_SPACE_RE = /^[\s.,!?;:'"`()[\]{}\-–—…·~～，。！？、；：“”‘’（）【】《》]+$/

export const parseLyricWords = (text: string): LyricWord[] => {
  const raw: Array<{ start: number, duration: number, text: string }> = []
  const tags = /<(\d+),(\d+)>/g
  let previousEnd = 0
  let match
  while ((match = tags.exec(text))) {
    const start = Number(match[1])
    const duration = Number(match[2])
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(start + duration)) return []
    if (raw.length) {
      raw[raw.length - 1].text = text.slice(previousEnd, match.index)
    } else if (match.index > 0) {
      const leading = text.slice(0, match.index)
      if (leading.trim()) raw.push({ start: 0, duration: start, text: leading })
    }
    raw.push({ start, duration, text: '' })
    previousEnd = tags.lastIndex
  }
  if (!raw.length) return []
  raw[raw.length - 1].text = text.slice(previousEnd)

  const words: LyricWord[] = []
  for (const token of raw) {
    if (!token.text.length) continue
    const previous = words[words.length - 1]
    let start = token.start
    let end = start + token.duration
    if (previous) {
      // 外文歌的 QRC/YRC 常给空格和标点标 (0,0)/(0,0,0)：归并到前一词结束时刻，避免首帧抢亮或整句退化。
      const isUntimedMarker = start === 0 && token.duration === 0
      const isPunctOrSpace = PUNCT_OR_SPACE_RE.test(token.text)
      if (isUntimedMarker || (start < previous.start && isPunctOrSpace)) {
        start = previous.end
        end = previous.end
      } else if (start < previous.start) {
        // 容忍外文歌音节间 ≤80ms 的轻微打轴抖动，避免整句退化为按句亮；明显倒序仍按异常丢弃。
        if (previous.start - start <= 80 && end >= previous.start) {
          start = previous.start
          end = Math.max(start, end)
        } else {
          return []
        }
      }
    }
    words.push({ text: token.text, start, end })
  }

  // 裁去首尾外侧空白，保持与 lrc-file-parser 裁剪后的行文本一致，避免激活行宽度跳动。
  while (words.length) {
    const trimmed = words[0].text.replace(/^\s+/, '')
    if (trimmed.length) {
      words[0] = { ...words[0], text: trimmed }
      break
    }
    words.shift()
  }
  while (words.length) {
    const last = words[words.length - 1]
    const trimmed = last.text.replace(/\s+$/, '')
    if (trimmed.length) {
      words[words.length - 1] = { ...last, text: trimmed }
      break
    }
    words.pop()
  }
  return words
}

interface LyricLine {
  time: number
  text: string
  extendedLyrics?: readonly string[]
}

export type TimedLyricIndex = ReadonlyMap<number, LyricWord[][]>

const addTimedLine = (timed: Map<number, LyricWord[][]>, time: number, rawText: string) => {
  const words = parseLyricWords(rawText)
  if (!words.length) return
  const bucket = timed.get(time)
  if (bucket) bucket.push(words)
  else timed.set(time, [words])
}

export const indexTimedLines = (lines: readonly LyricLine[]): TimedLyricIndex => {
  const timed = new Map<number, LyricWord[][]>()
  for (const line of lines) {
    addTimedLine(timed, line.time, line.text)
    if (line.extendedLyrics?.length) {
      for (const extra of line.extendedLyrics) addTimedLine(timed, line.time, extra)
    }
  }
  return timed
}

const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ')

const findInBucket = (bucket: readonly LyricWord[][] | undefined, targetText: string) => {
  if (!bucket) return undefined
  for (const words of bucket) {
    if (normalize(words.map(word => word.text).join('')) === targetText) return words
  }
  return undefined
}

export const matchingWords = (timed: TimedLyricIndex, line: LyricLine) => {
  const targetText = normalize(line.text)
  if (!targetText) return undefined
  const exact = findInBucket(timed.get(line.time), targetText)
  if (exact) return exact
  let best: LyricWord[] | undefined
  let bestDelta = 51
  for (const [time, bucket] of timed) {
    const delta = Math.abs(time - line.time)
    if (delta >= bestDelta) continue
    const candidate = findInBucket(bucket, targetText)
    if (candidate) {
      best = candidate
      bestDelta = delta
    }
  }
  return best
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
