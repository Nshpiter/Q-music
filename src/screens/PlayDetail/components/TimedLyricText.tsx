import { cloneElement, useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactElement } from 'react'
import { AppState, Platform, requireNativeComponent, Text, type ViewProps } from 'react-native'
import type { TextProps } from '@/components/common/Text'
import Lyric from 'lrc-file-parser'
import { lyricClock, observeLyricClock } from '@/plugins/lyric'
import { useTheme } from '@/store/theme/hook'
import { indexTimedLines, sungWordCount, type LyricWord } from '@/utils/wordLyric'
export { matchingWords } from '@/utils/wordLyric'

export const useTimedLines = (raw: string | null) => {
  return useMemo(() => indexTimedLines(raw ? new Lyric({ lyric: raw }).lines : []), [raw])
}

interface TimedProps {
  words: LyricWord[]
  time: number
  children: ReactElement<TextProps>
}

interface SweepProps extends ViewProps {
  timing: number[]
  sungColor: string
  clock: number[]
}
const SweepView = Platform.OS === 'android' ? requireNativeComponent<SweepProps>('QTimedLyric') : null

function AndroidSweep({ words, time, children }: TimedProps) {
  const theme = useTheme()
  const readClock = useCallback(() => {
    const clock = lyricClock()
    const rate = AppState.currentState && AppState.currentState !== 'active' ? 0 : clock.rate
    return [clock.time - time, rate]
  }, [time])
  const [clock, setClock] = useState(readClock)
  const timing = useMemo(() => {
    let offset = 0
    return words.flatMap(word => {
      offset += word.text.length
      return [offset, word.start, word.end]
    })
  }, [words])
  useLayoutEffect(() => {
    const sync = () => { setClock(readClock()) }
    sync()
    const unsubscribe = observeLyricClock(sync)
    const app = AppState.addEventListener('change', sync)
    return () => { unsubscribe(); app.remove() }
  }, [readClock])
  if (!SweepView) return children
  return <SweepView clock={clock} timing={timing} sungColor={theme['q-lyric-sung']}>
    {cloneElement(children, { color: theme['q-lyric-pending'] }, words.map(word => word.text).join(''))}
  </SweepView>
}

function TimedSpans({ words, time, children }: TimedProps) {
  const theme = useTheme()
  const [count, setCount] = useState(() => sungWordCount(words, lyricClock().time - time))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const sync = () => {
      clearTimeout(timer)
      if (AppState.currentState && AppState.currentState !== 'active') return
      const clock = lyricClock()
      const elapsed = clock.time - time
      const count = sungWordCount(words, elapsed)
      setCount(count)
      if (clock.rate > 0 && count < words.length) {
        timer = setTimeout(sync, Math.min(2147483647, Math.max(1, Math.ceil((words[count].start - elapsed) / clock.rate))))
      }
    }
    sync()
    const unsubscribe = observeLyricClock(sync)
    const app = AppState.addEventListener('change', sync)
    return () => { clearTimeout(timer); unsubscribe(); app.remove() }
  }, [time, words])
  return cloneElement(children, {}, <>
    <Text style={{ color: theme['q-lyric-sung'] }}>{words.slice(0, count).map(word => word.text).join('')}</Text>
    <Text style={{ color: theme['q-lyric-pending'] }}>{words.slice(count).map(word => word.text).join('')}</Text>
  </>)
}

export default function TimedLyricText({ words, time, children }: Omit<TimedProps, 'words'> & { words?: LyricWord[] }) {
  if (!words) return children
  const Timed = SweepView ? AndroidSweep : TimedSpans
  return <Timed words={words} time={time}>{children}</Timed>
}
