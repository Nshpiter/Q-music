import type { CellRendererProps } from '@react-native/virtualized-lists'
import { measuredLyricAt, type LyricFrame } from '../components/lyricSeek'
import { isInstrumental } from '@/utils/lyricStatus'
import { memo, useMemo, useEffect, useRef, useCallback, useState, createContext, useContext } from 'react'
import { Animated, View, Pressable, PixelRatio, type FlatList, type FlatListProps, type LayoutChangeEvent, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native'
import { type Line, getCurrentLyricLine, useLrcPlay, useLrcSet } from '@/plugins/lyric'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import { usePlayerMusicInfo } from '@/store/player/hook'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { setSpText } from '@/utils/pixelRatio'
import { useInteractionMotion } from '@/utils/useMotion'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import { toggleTranslation } from '@/core/lyric'
import Button from '@/components/common/Button'
import PlayLine, { type PlayLineType } from '../components/PlayLine'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { getLyricFontFamily } from '@/core/lyricFont'
import LyricCopy, { copyLyricLine } from '../components/LyricCopy'
import { SongMetadata } from '../components/SongActions'
import TimedLyricText, { matchingWords, useTimedLines } from '../components/TimedLyricText'
import type { LyricWord } from '@/utils/wordLyric'

type FlatListType = FlatListProps<Line>
const CellOffset = createContext<Animated.Value | null>(null)

interface LineProps {
  current: boolean
  words?: LyricWord[]
  scrollY: Animated.Value
  viewport: number
  line: Line
  depth: number
  distance: number
  motion: boolean
  immersive: boolean
}

const getLyricSize = (fontSize: number, immersive: boolean) => immersive ? Math.max(28, Math.min(40, fontSize / 10 + 9)) : fontSize / 10 + 3

const LrcLine = memo(({ line, current, words, distance, motion, immersive, depth, scrollY, viewport }: LineProps) => {
  const theme = useTheme()
  const fontSize = useSettingValue('playDetail.vertical.style.lrcFontSize')
  const textAlign = useSettingValue('playDetail.style.align')
  const fontFamily = getLyricFontFamily(useSettingValue('playDetail.style.font'))
  const size = getLyricSize(fontSize, immersive)
  const cellOffset = useContext(CellOffset)
  const visual = useMemo(() => {
    const rest = immersive ? 0.24 : 0.32
    if (!cellOffset || !motion || viewport <= 0) return { opacity: distance == 0 ? 1 : rest }
    // 原生滚动直接驱动可见行；整段文字同步移动，长句和译文仍共用一个时间点。
    const span = Math.max(70, viewport * 0.45)
    const relative = Animated.subtract(scrollY, cellOffset)
    const interpolate = (range: number[]) => relative.interpolate({
      inputRange: [-span, -span * 0.5, 0, span * 0.5, span],
      outputRange: range,
      extrapolate: 'clamp',
    })
    const fraction = depth / 100
    const offset = Math.min(8, span * fraction * 0.22)
    return {
      opacity: interpolate([rest, 0.56, 1, 0.56, rest]),
      transform: [
        { translateY: interpolate([-offset, -offset * 0.5, 0, offset * 0.5, offset]) },
        { scale: interpolate([1 - fraction, 1 - fraction * 0.45, 1, 1 - fraction * 0.45, 1 - fraction]) },
      ],
    }
  }, [cellOffset, depth, distance, immersive, motion, scrollY, viewport])
  return <Pressable onLongPress={() => { copyLyricLine(line) }} accessibilityHint={global.i18n.t('lyric_copy_line_hint')} style={[styles.line, immersive && { paddingVertical: 18 }]}>
    <Animated.View style={visual}>
      <TimedLyricText words={words} time={line.time}>
        <Text style={[styles.lineText, { textAlign, fontFamily, lineHeight: setSpText(size) * (immersive ? 1.24 : 1.4) }, immersive && { fontWeight: '800', letterSpacing: -0.7 }]} textBreakStrategy="simple" color={current ? theme['q-lyric-sung'] : theme['q-text-primary']} size={size}>{line.text}</Text>
      </TimedLyricText>
      {line.extendedLyrics.map((text, index) => <Text key={index} style={{ textAlign, fontFamily, marginTop: 7, lineHeight: setSpText(size * (immersive ? 0.6 : 0.72)) * 1.45 }} color={immersive ? theme['q-text-secondary'] : theme['q-text-primary']} size={size * (immersive ? 0.6 : 0.72)}>{text}</Text>)}
    </Animated.View>
  </Pressable>
})

export default ({ active = true, wide = false, immersive = false }: { active?: boolean, wide?: boolean, immersive?: boolean }) => {
  const theme = useTheme()
  const t = useI18n()
  const { isCar } = useAdaptiveLayout()
  const musicInfo = usePlayerMusicInfo()
  const timed = useTimedLines(musicInfo.lxlrc)
  const motion = useInteractionMotion()
  const rawLines = useLrcSet()
  const instrumental = isInstrumental({ title: musicInfo.name, lyric: musicInfo.lrc })
  const lyricLines = useMemo(() => instrumental ? [] : rawLines, [instrumental, rawLines])
  const { line } = useLrcPlay(active)
  const fontSize = useSettingValue('playDetail.vertical.style.lrcFontSize')
  const edgeFade = useSettingValue('playDetail.lyricEdgeFade')
  const depth = useSettingValue('playDetail.lyricDepth')
  const scrollY = useRef(new Animated.Value(0)).current
  const previewIndex = useRef<number | null>(null)
  const showProgress = useSettingValue('playDetail.isShowLyricProgressSetting')
  const fontFamily = getLyricFontFamily(useSettingValue('playDetail.style.font'))
  const showTranslation = useSettingValue('player.isShowLyricTranslation')
  const [height, setHeight] = useState(0)
  const flatListRef = useRef<FlatList<Line>>(null)
  const playLineRef = useRef<PlayLineType>(null)
  const paused = useRef(false)
  const followTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const retryCount = useRef(0)
  const currentLine = useRef(line)
  currentLine.current = line
  const spaceHeight = height * 0.5
  // 字体、歌词或视口变动后，旧的原生行坐标已失效。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const frames = useMemo(() => new Map<number, LyricFrame>(), [lyricLines, fontFamily, fontSize, immersive, height])
  const center = useRef(0)
  const updatePreview = useCallback(() => {
    if (!paused.current) return
    const index = measuredLyricAt(frames, center.current)
    if (index === previewIndex.current) return
    previewIndex.current = index
    playLineRef.current?.setMeasuredTime(index == null ? null : lyricLines[index]?.time ?? null)
  }, [frames, lyricLines])
  const activeRef = useRef(active)
  activeRef.current = active
  const Cell = useMemo(() => function LyricCell({ index, cellKey, item, onLayout, children, ...viewProps }: CellRendererProps<Line>) {
    const offset = useRef(new Animated.Value(0)).current
    useEffect(() => () => { frames.delete(index) }, [index])
    return <View {...viewProps} onLayout={event => {
      onLayout?.(event)
      const { y, height: cellHeight } = event.nativeEvent.layout
      offset.setValue(y + cellHeight / 2 - spaceHeight)
      frames.set(index, { y, height: cellHeight })
      if (paused.current) updatePreview()
      else if (activeRef.current && index == currentLine.current) {
        playLineRef.current?.setVisible(false)
        flatListRef.current?.scrollToOffset({ offset: Math.max(0, y + cellHeight / 2 - spaceHeight), animated: false })
      }
    }}><CellOffset.Provider value={offset}>{children}</CellOffset.Provider></View>
  }, [frames, spaceHeight, updatePreview])

  const clearTimers = useCallback(() => {
    if (followTimer.current) clearTimeout(followTimer.current)
    if (retryTimer.current) clearTimeout(retryTimer.current)
    followTimer.current = null
    retryTimer.current = null
  }, [])

  const scrollToLine = useCallback((index = currentLine.current, animated = motion) => {
    if (!active || paused.current || index < 0 || index >= lyricLines.length || height <= 0) return
    const frame = frames.get(index)
    if (frame) flatListRef.current?.scrollToOffset({ offset: Math.max(0, frame.y + frame.height / 2 - spaceHeight), animated })
    else flatListRef.current?.scrollToIndex({ index, animated, viewPosition: 0.5 })
  }, [active, frames, height, lyricLines.length, motion, spaceHeight])

  useEffect(() => {
    clearTimers()
    paused.current = false
    previewIndex.current = null
    playLineRef.current?.setMeasuredTime(null)
    playLineRef.current?.setVisible(false)
    return clearTimers
  }, [lyricLines, clearTimers])

  const wasActive = useRef(false)
  useEffect(() => {
    if (!active) {
      wasActive.current = false
      previewIndex.current = null
      playLineRef.current?.setMeasuredTime(null)
      clearTimers()
      paused.current = false
      playLineRef.current?.setVisible(false)
      return
    }
    if (paused.current) return
    retryCount.current = 0
    const target = wasActive.current ? currentLine.current : getCurrentLyricLine()
    currentLine.current = target
    scrollToLine(target, wasActive.current && motion)
    wasActive.current = true
    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current)
    }
  }, [active, line, scrollToLine, clearTimers, motion])

  const handleScrollToIndexFailed: FlatListType['onScrollToIndexFailed'] = info => {
    if (!active || paused.current || info.index !== currentLine.current) return
    if (retryCount.current >= 5) {
      playLineRef.current?.setVisible(true)
      return
    }
    retryCount.current++
    let nearest: { index: number, y: number } | undefined
    for (const [index, frame] of frames) {
      if (!nearest || Math.abs(index - info.index) < Math.abs(nearest.index - info.index)) nearest = { index, y: frame.y }
    }
    const offset = nearest
      ? nearest.y - spaceHeight + (info.index - nearest.index) * info.averageItemLength
      : info.averageItemLength * info.index
    flatListRef.current?.scrollToOffset({ offset: Math.max(0, offset), animated: false })
    if (retryTimer.current) clearTimeout(retryTimer.current)
    retryTimer.current = setTimeout(() => { scrollToLine(info.index, false) }, 120)
  }

  const handleScrollBeginDrag = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    clearTimers()
    paused.current = true
    center.current = nativeEvent.contentOffset.y + spaceHeight
    updatePreview()
    playLineRef.current?.setVisible(true)
  }
  const returnToCurrentLine = () => {
    clearTimers()
    paused.current = false
    previewIndex.current = null
    playLineRef.current?.setMeasuredTime(null)
    playLineRef.current?.setVisible(false)
    retryCount.current = 0
    scrollToLine(Math.max(0, currentLine.current))
  }
  const resumeFollow = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!paused.current) return
    center.current = nativeEvent.contentOffset.y + nativeEvent.layoutMeasurement.height / 2
    updatePreview()
    if (followTimer.current) clearTimeout(followTimer.current)
    followTimer.current = setTimeout(returnToCurrentLine, 3000)
  }
  const handleScroll = useMemo(() => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
    useNativeDriver: true,
    listener: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!paused.current) return
      center.current = nativeEvent.contentOffset.y + nativeEvent.layoutMeasurement.height / 2
      updatePreview()
    },
  }), [scrollY, updatePreview])
  const handlePlayLine = (time: number) => {
    clearTimers()
    paused.current = false
    previewIndex.current = null
    playLineRef.current?.setMeasuredTime(null)
    playLineRef.current?.setVisible(false)
    global.app_event.setProgress(time)
  }
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => { setHeight(nativeEvent.layout.height) }
  const spacer = useMemo(() => <View style={{ height: spaceHeight }} />, [spaceHeight])
  const renderItem: FlatListType['renderItem'] = ({ item, index }) => <LrcLine line={item} current={index === line} words={active && index === line ? matchingWords(timed, item) : undefined} depth={depth} scrollY={scrollY} viewport={height} distance={motion ? 0 : index - Math.max(0, line)} motion={motion && active} immersive={immersive} />

  return <View style={styles.page}>
    <View style={[styles.trackHeader, wide && { paddingBottom: 6, minHeight: isCar ? 64 : 56 }, immersive && wide && { paddingHorizontal: 0 }]}>
      {wide ? <View style={{ flex: 1 }}>{!immersive && <Text size={13} color={theme['q-text-secondary']}>{t('play_detail_page_lyric')}</Text>}</View> : <>
        <Image url={musicInfo.pic} style={styles.cover} />
        <View style={styles.trackText}>
          <Text size={13} style={styles.trackTitle} color={theme['q-text-primary']} numberOfLines={1}>{musicInfo.name}</Text>
          <SongMetadata size={11} />
        </View>
      </>}
      {musicInfo.tlrc ? <Button
        accessibilityLabel={t('setting_play_show_translation')}
        accessibilityRole="switch"
        accessibilityState={{ checked: showTranslation }}
        style={[styles.translationButton, wide && { height: isCar ? 52 : 44, paddingHorizontal: 14, borderRadius: 22 }, { backgroundColor: showTranslation ? theme['q-surface-tint'] : theme['q-surface-raised'], borderColor: showTranslation && !wide ? theme['q-accent'] : theme['q-outline'] }]}
        onPress={() => {
          updateSetting({ 'player.isShowLyricTranslation': !showTranslation })
          void toggleTranslation(!showTranslation)
        }}
      >
        <Icon accessible={false} name="translation" rawSize={18} color={showTranslation ? theme['q-accent-text'] : theme['q-text-secondary']} />
        <Text size={11} color={showTranslation ? theme['q-accent-text'] : theme['q-text-secondary']}>{t('play_detail_bilingual')}</Text>
      </Button> : null}
      <LyricCopy lines={lyricLines} onSeek={handlePlayLine} />
    </View>
    <View style={styles.page} onLayout={onLayout}>
      {lyricLines.length ? <Animated.FlatList
        key={`${fontFamily ?? 'default'}:${fontSize}:${immersive}`}
        ref={flatListRef}
        data={lyricLines}
        extraData={line}
        CellRendererComponent={Cell}
        renderItem={renderItem}
        keyExtractor={(item, index) => `${index}:${item.text}:${item.extendedLyrics.join('|')}`}
        style={[styles.container, immersive && { paddingHorizontal: wide ? 0 : 30 }]}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={spacer}
        ListFooterComponent={<View style={{ height: height * 0.5 }} />}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={resumeFollow}
        onMomentumScrollBegin={() => { if (followTimer.current) clearTimeout(followTimer.current) }}
        onMomentumScrollEnd={resumeFollow}
        fadingEdgeLength={PixelRatio.getPixelSizeForLayoutSize(height * edgeFade / 100)}
        initialNumToRender={12}
        onScrollToIndexFailed={handleScrollToIndexFailed}
        onScroll={handleScroll}
        scrollEventThrottle={16}
      /> : <View style={[styles.empty, immersive && { opacity: 1 }]}>
        <Icon name="lyric-on" rawSize={28} color={theme['q-text-secondary']} />
        <Text size={14} color={theme['q-text-secondary']} style={styles.emptyText}>{t(instrumental ? 'mobile_instrumental' : 'mobile_no_lyrics')}</Text>
      </View>}
      {lyricLines.length > 0 ? <PlayLine ref={playLineRef} showSeek={showProgress} onReturn={returnToCurrentLine} onPlayLine={handlePlayLine} /> : null}
    </View>
  </View>
}

const styles = createStyle({
  page: { flex: 1 },
  container: { flex: 1, paddingHorizontal: 28 },
  trackHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 28, paddingTop: 6, paddingBottom: 14 },
  cover: { width: 34, height: 34, borderRadius: 8 },
  trackText: { flex: 1, minWidth: 0, marginLeft: 10 },
  trackTitle: { fontWeight: '600', marginBottom: 3 },
  translationButton: { minWidth: 74, height: 36, paddingHorizontal: 8, marginLeft: 10, borderRadius: 18, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  line: { paddingVertical: 14 },
  lineText: { fontWeight: '700' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', opacity: 0.65 },
  emptyText: { marginTop: 12 },
})
