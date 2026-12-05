import Lyric from 'lrc-file-parser'
import { indexTimedLines, matchingWords } from './wordLyric'

const parse = (text: string) => new Lyric({ lyric: text, onPlay() {}, onSetLyric() {}, isRemoveBlankLine: false })
const lineText = (line: Lyric['lines'][number]) => [line.text, ...line.extendedLyrics].filter(Boolean).join(' / ')

export const buildStatusBarLyrics = (lyric: string, translation: string, roma: string, duration: number, timedLyric = '') => {
  const parser = parse(lyric)
  const lines = parser.lines
  // 与应用歌词解析器一致：先按原始时间戳匹配译文，再统一应用主歌词偏移。
  const time = (value: number) => Math.max(0, value - (parser.tags.offset || 0))
  const translations = new Map(parse(translation).lines.map(line => [line.time, lineText(line)]))
  const romas = new Map(parse(roma).lines.map(line => [line.time, lineText(line)]))
  const timed = indexTimedLines(timedLyric ? parse(timedLyric).lines : [])
  return lines.map((line, index) => {
    const text = lineText(line)
    const begin = time(line.time)
    const words = matchingWords(timed, { time: line.time, text })
    const next = lines[index + 1]
    let end = next ? time(next.time) : duration
    if (!next && !(end > begin)) {
      const lastWordEnd = words?.reduce((max, word) => Math.max(max, word.end), 0) ?? 0
      end = Math.max(begin + 10_000, time(line.time + lastWordEnd))
    }
    // 源数据以行首为零点，词幕使用整首歌的播放位置；先加行首再应用 offset。
    return {
      begin,
      end,
      text,
      translation: translations.get(line.time) ?? '',
      roma: romas.get(line.time) ?? '',
      ...(words && {
        words: words.map(word => ({
          text: word.text,
          begin: Math.min(end, time(line.time + word.start)),
          end: Math.min(end, time(line.time + word.end)),
        })),
      }),
    }
  })
}
