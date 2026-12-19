import type { CellRendererProps } from '@react-native/virtualized-lists'
import { measuredLyricAt, type LyricFrame } from '../components/lyricSeek'
import { isInstrumental } from '@/utils/lyricStatus'
import { memo, useMemo, useEffect, useLayoutEffect, useRef, useCallback, useState, createContext, useContext } from 'react'
import { Animated, View, Pressable, PixelRatio, StyleSheet, type FlatList, type FlatListProps, type LayoutChangeEvent, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native'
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
import { useDetailVisible } from '../detailVisibility'

type FlatListType = FlatListProps<Line>
const CellOffset = createContext<Animated.Value | null>(null)

interface LineProps {
  current: boolean
  adjacent: boolean
  words?: LyricWord[]
  scrollY: Animated.Value
  viewport: number
  line: Line
  depth: number
  motion: boolean
  immersive: boolean
}

const LYRIC_PERSPECTIVE = 900
const MAX_LYRIC_TILT_DEG = 30
const LYRIC_TILT_PER_DEPTH = 1.25

const getLyricSize = (fontSize: number, immersive: boolean) => immersive ? Math.max(28, Math.min(40, fontSize / 10 + 9)) : fontSize / 10 + 3

const LrcLine = memo(({ line, current, adjacent, words, motion, immersive, depth, scrollY, viewport }: LineProps) => {
  const theme = useTheme()
  const fontSize = useSettingValue('playDetail.vertical.style.lrcFontSize')
  const textAlign = useSettingValue('playDetail.style.align')
  const fontFamily = getLyricFontFamily(useSettingValue('playDetail.style.font'))
  const size = getLyricSize(fontSize, immersive)
  const cellOffset = useContext(CellOffset)
  // 拆离随滚动变化的原生 Animated 节点与易变的 current/adjacent 状态，
  // 避免每换一句歌词都跨桥销毁重建 NativeAnimated 图（#67）。
  const scrollNodes = useMemo(() => {
    if (!cellOffset || !motion || viewport <= 0) return null
    const span = Math.max(70, viewport * 0.45)
    const relative = Animated.subtract(scrollY, cellOffset)
    const interpolate = (range: number[]) => relative.interpolate({
      inputRange: [-span, -span * 0.5, 0, span * 0.5, span],
      outputRange: range,
      extrapolate: 'clamp',
    })
    const fraction = depth / 100
    const offset = Math.min(8, span * fraction * 0.22)
    // 低弧度滚筒：歌词像贴在一段圆弧上，远离中心的行绕横轴后仰，快速滑动时呈现滚动感而非中间鼓起（#60）。
    // 弧度随“远近”设置增减：0% 无弧度，最大档上下各约 30°（整面约 60°），避免常态下明显畸变。
    const tilt = Math.min(MAX_LYRIC_TILT_DEG, depth * LYRIC_TILT_PER_DEPTH)
    return {
      immersiveAdjacentOpacity: interpolate([0.46, 0.55, 0.58, 0.55, 0.46]),
      immersiveFarOpacity: interpolate([0.16, 0.24, 0.30, 0.24, 0.16]),
      classicOpacity: interpolate([0.32, 0.56, 1, 0.56, 0.32]),
      transform: [
        { perspective: LYRIC_PERSPECTIVE },
        { translateY: interpolate([-offset, -offset * 0.5, 0, offset * 0.5, offset]) },
        { rotateX: relative.interpolate({ inputRange: [-span, 0, span], outputRange: [`${-tilt}deg`, '0deg', `${tilt}deg`], extrapolate: 'clamp' }) },
        { scale: interpolate([1 - fraction, 1 - fraction * 0.45, 1, 1 - fraction * 0.45, 1 - fraction]) },
      ],
    }
  }, [cellOffset, depth, motion, scrollY, viewport])

  const visual = useMemo(() => {
    const rest = immersive ? 0.16 : 0.32
    if (!scrollNodes) {
      return { opacity: current ? 1 : (immersive ? (adjacent ? 0.52 : 0.18) : rest) }
    }
    const opacity = immersive
      ? (current ? 1 : adjacent ? scrollNodes.immersiveAdjacentOpacity : scrollNodes.immersiveFarOpacity)
      : scrollNodes.classicOpacity
    return {
      opacity,
      transform: scrollNodes.transform,
    }
  }, [adjacent, current, immersive, scrollNodes])
  const translationSize = immersive ? Math.round(size * 0.58) : size * 0.72
  const translationColor = immersive
    ? (current ? 'rgba(255,255,255,0.86)' : adjacent ? 'rgba(255,255,255,0.88)' : 'rgba(255,255,255,0.74)')
    : theme['q-text-primary']
  return <Pressable onLongPress={() => { copyLyricLine(line) }} accessibilityHint={global.i18n.t('lyric_copy_line_hint')} style={[styles.line, immersive && { paddingVertical: 16 }]}>
    <Animated.View style={visual}>
      <TimedLyricText words={words} time={line.time}>
        <Text style={[styles.lineText, { textAlign, fontFamily, lineHeight: setSpText(size) * (immersive ? 1.24 : 1.4) }, immersive && { fontWeight: current ? '800' : '700', letterSpacing: -0.6 }]} textBreakStrategy="simple" color={current ? theme['q-lyric-sung'] : theme['q-text-primary']} size={size}>{line.text}</Text>
      </TimedLyricText>
      {line.extendedLyrics.map((text, index) => <Text key={index} style={{ textAlign, fontFamily, marginTop: immersive ? 6 : 7, fontWeight: immersive ? (current ? '600' : '500') : '400', lineHeight: setSpText(translationSize) * (immersive ? 1.38 : 1.45) }} color={translationColor} size={translationSize}>{text}</Text>)}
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
  const detailVisible = useDetailVisible()
  const { line } = useLrcPlay(detailVisible)
  const lyricVisible = detailVisible && active
  const fontSize = useSettingValue('playDetail.vertical.style.lrcFontSize')
  const edgeFade = useSettingValue('playDetail.lyricEdgeFade')
  const depth = useSettingValue('playDetail.lyricDepth')
  const scrollY = useRef(new Animated.Value(0)).current
  const previewIndex = useRef<number | null>(null)
  const showProgress = useSettingValue('playDetail.isShowLyricProgressSetting')
  const isWordLyric = useSettingValue('playDetail.isWordLyric')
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
  const detailVisibleRef = useRef(detailVisible)
  detailVisibleRef.current = detailVisible
  const Cell = useMemo(() => function LyricCell({ index, cellKey, item, onLayout, children, ...viewProps }: CellRendererProps<Line>) {
    const offset = useRef(new Animated.Value(0)).current
    useEffect(() => () => { frames.delete(index) }, [index])
    return <View {...viewProps} onLayout={event => {
      onLayout?.(event)
      const { y, height: cellHeight } = event.nativeEvent.layout
      if (cellHeight <= 0 || spaceHeight <= 0) return
      offset.setValue(y + cellHeight / 2 - spaceHeight)
      frames.set(index, { y, height: cellHeight })
      if (paused.current) updatePreview()
      else if (detailVisibleRef.current && index == currentLine.current) {
        playLineRef.current?.setVisible(false)
        const centerOffset = Math.max(0, y + cellHeight / 2 - spaceHeight)
        scrollY.setValue(centerOffset)
        flatListRef.current?.scrollToOffset({ offset: centerOffset, animated: false })
      }
    }}><CellOffset.Provider value={offset}>{children}</CellOffset.Provider></View>
  }, [frames, scrollY, spaceHeight, updatePreview])

  const clearTimers = useCallback(() => {
    if (followTimer.current) clearTimeout(followTimer.current)
    if (retryTimer.current) clearTimeout(retryTimer.current)
    followTimer.current = null
    retryTimer.current = null
  }, [])

  const scrollToLine = useCallback((index = currentLine.current, animated = motion) => {
    if (!detailVisible || paused.current || index < 0 || index >= lyricLines.length || height <= 0) return
    const frame = frames.get(index)
    if (frame) {
      const offset = Math.max(0, frame.y + frame.height / 2 - spaceHeight)
      if (!animated) scrollY.setValue(offset)
      flatListRef.current?.scrollToOffset({ offset, animated })
    } else flatListRef.current?.scrollToIndex({ index, animated, viewPosition: 0.5 })
  }, [detailVisible, frames, height, lyricLines.length, motion, scrollY, spaceHeight])

  useEffect(() => {
    clearTimers()
    paused.current = false
    previewIndex.current = null
    playLineRef.current?.setMeasuredTime(null)
    playLineRef.current?.setVisible(false)
    return clearTimers
  }, [lyricLines, clearTimers])

  const wasActive = useRef(false)
  useLayoutEffect(() => {
    if (!lyricVisible) {
      previewIndex.current = null
      playLineRef.current?.setMeasuredTime(null)
      clearTimers()
      paused.current = false
      playLineRef.current?.setVisible(false)
    }
    const animate = wasActive.current && lyricVisible && motion
    wasActive.current = lyricVisible
    if (!detailVisible || paused.current) return
    retryCount.current = 0
    // 封面停留期间按句预定位；只在歌词连续可见时动画跟随。
    const target = getCurrentLyricLine()
    currentLine.current = target
    scrollToLine(target, animate)
    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current)
    }
  }, [detailVisible, lyricVisible, line, scrollToLine, clearTimers, motion])

  const handleScrollToIndexFailed: FlatListType['onScrollToIndexFailed'] = info => {
    if (!detailVisible || paused.current || info.index !== currentLine.current) return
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
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    if (nativeEvent.layout.height > 0) setHeight(nativeEvent.layout.height)
  }
  const spacer = useMemo(() => <View style={{ height: spaceHeight }} />, [spaceHeight])
  const renderItem: FlatListType['renderItem'] = ({ item, index }) => <LrcLine line={item} current={index === line} adjacent={line >= 0 && Math.abs(index - line) === 1} words={isWordLyric && lyricVisible && index === line ? matchingWords(timed, item) : undefined} depth={depth} scrollY={scrollY} viewport={height} motion={motion} immersive={immersive} />

  return <View style={styles.page}>
    <View style={[styles.trackHeader, wide && { paddingBottom: 6, minHeight: isCar ? 64 : 56 }, immersive && wide && { paddingHorizontal: 0 }]}>
      {wide ? <View style={{ flex: 1 }}>{!immersive && <Text size={13} color={theme['q-text-secondary']}>{t('play_detail_page_lyric')}</Text>}</View> : <>
        <View style={styles.coverWrap}>
          <Image url={musicInfo.pic} style={styles.cover} />
          {immersive ? <View pointerEvents="none" style={styles.coverRim} /> : null}
        </View>
        <View style={styles.trackText}>
          <Text size={13} style={styles.trackTitle} color={theme['q-text-primary']} numberOfLines={1}>{musicInfo.name}</Text>
          <SongMetadata size={11} />
        </View>
      </>}
      {musicInfo.tlrc ? <Button
        accessibilityLabel={t('setting_play_show_translation')}
        accessibilityRole="switch"
        accessibilityState={{ checked: showTranslation }}
        hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
        style={[
          styles.translationButton,
          wide && { height: isCar ? 52 : 44, paddingHorizontal: 14, borderRadius: 22 },
          immersive
            ? {
                backgroundColor: showTranslation ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.08)',
                borderColor: showTranslation ? 'rgba(255,255,255,0.30)' : 'rgba(255,255,255,0.16)',
              }
            : {
                backgroundColor: showTranslation ? theme['q-surface-tint'] : theme['q-surface-raised'],
                borderColor: showTranslation && !wide ? theme['q-accent'] : theme['q-outline'],
              },
        ]}
        onPress={() => {
          updateSetting({ 'player.isShowLyricTranslation': !showTranslation })
          void toggleTranslation(!showTranslation)
        }}
      >
        <Icon accessible={false} name="translation" rawSize={17} color={showTranslation ? theme['q-accent-text'] : theme['q-text-secondary']} />
        <Text size={11} style={showTranslation ? styles.pillActiveText : undefined} color={showTranslation ? theme['q-accent-text'] : theme['q-text-secondary']}>{t('play_detail_bilingual')}</Text>
      </Button> : null}
      <LyricCopy lines={lyricLines} onSeek={handlePlayLine} immersive={immersive} />
    </View>
    <View style={styles.page} onLayout={onLayout}>
      {lyricLines.length ? <Animated.FlatList
        key={`${fontFamily ?? 'default'}:${fontSize}:${immersive}`}
        ref={flatListRef}
        data={lyricLines}
        extraData={`${line}:${lyricVisible ? 1 : 0}:${isWordLyric ? 1 : 0}`}
        CellRendererComponent={Cell}
        renderItem={renderItem}
        keyExtractor={(item, index) => `${index}:${item.text}:${item.extendedLyrics.join('|')}`}
        style={[styles.container, immersive && { paddingHorizontal: wide ? 0 : 28 }]}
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
  coverWrap: { width: 36, height: 36, borderRadius: 8 },
  cover: { width: 36, height: 36, borderRadius: 8 },
  coverRim: { ...StyleSheet.absoluteFillObject, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.20)' },
  trackText: { flex: 1, minWidth: 0, marginLeft: 10 },
  trackTitle: { fontWeight: '600', marginBottom: 2 },
  translationButton: { minWidth: 72, height: 34, paddingHorizontal: 10, marginLeft: 8, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  pillActiveText: { fontWeight: '600' },
  line: { paddingVertical: 14 },
  lineText: { fontWeight: '700' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', opacity: 0.65 },
  emptyText: { marginTop: 12 },
})
