import { useEffect, useRef, useState } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import PagerView from 'react-native-pager-view'
import Button from '@/components/common/Button'
import Image from '@/components/common/Image'
import Text from '@/components/common/Text'
import TransportButton from '@/components/player/TransportButton'
import PlayQueue, { type PlayQueueType } from '@/components/player/PlayQueue'
import { useCoverPlayScale } from '@/components/player/useCoverPlayScale'
import { useTrackChangeAnimation } from '@/components/player/useTrackChangeAnimation'
import { usePlayerMusicInfo, usePlayControlState } from '@/store/player/hook'
import { useNavigationBarHeight } from '@/store/common/hook'
import { useTheme } from '@/store/theme/hook'
import { Q_UI } from '@/theme/ui'
import { useLayout } from '@/utils/hooks'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { useMotion } from '@/utils/useMotion'
import { playNext, playPrev, togglePlay } from '@/core/player/player'
import { useNavigationComponentDidAppear } from '@/navigation'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import commonState from '@/store/common/state'
import Header from './Vertical/components/Header'
import Lyric from './Vertical/Lyric'
import PlayInfo from './Vertical/Player/components/PlayInfo'
import PlayModeBtn from './Vertical/Player/components/MoreBtn/PlayModeBtn'
import MusicAddBtn from './Vertical/Player/components/MoreBtn/MusicAddBtn'
import CommentBtn from './Vertical/Player/components/MoreBtn/CommentBtn'
import GridSlot, { PLAYER_GRID_COLUMNS } from './Vertical/Player/components/GridSlot'
import ImmersivePlayBg from './Vertical/ImmersivePlayBg'
import useKeepLyricsAwake from './useKeepLyricsAwake'
import useLyricPager from './useLyricPager'
import { SongMetadata, SongMoreButton } from './components/SongActions'
import type { PagedPlayerProps } from './index'

// 独立编排 Apple 播放页，播放、队列和收藏仍复用现有功能。
const ArtworkFrame = ({ componentId, size }: { componentId: string, size: number }) => {
  const music = usePlayerMusicInfo()
  const [ready, setReady] = useState(!!commonState.componentIds.playDetail)
  useNavigationComponentDidAppear(componentId, () => { setReady(true) })
  const scale = useCoverPlayScale(ready)
  const transition = useTrackChangeAnimation(music.pic, 0)
  return <Animated.View style={[styles.artworkShadow, { width: size, height: size, opacity: transition.opacity, transform: [{ scale }] }]}>
    <Image url={music.pic} nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_pic} style={{ width: size, height: size, borderRadius: 12 }} />
    <View pointerEvents="none" style={styles.artworkRim} />
  </Animated.View>
}

const PageDot = ({ active }: { active: boolean }) => {
  const motion = useMotion()
  const progress = useRef(new Animated.Value(active ? 1 : 0)).current
  useEffect(() => {
    progress.stopAnimation()
    if (motion) Animated.spring(progress, { toValue: active ? 1 : 0, ...Q_UI.motion.settle, useNativeDriver: false }).start()
    else progress.setValue(active ? 1 : 0)
    return () => { progress.stopAnimation() }
  }, [active, motion, progress])
  return <Animated.View style={{
    width: progress.interpolate({ inputRange: [0, 1], outputRange: [5, 16], extrapolate: 'clamp' }),
    height: 4,
    borderRadius: 2,
    backgroundColor: progress.interpolate({ inputRange: [0, 1], outputRange: ['rgba(255,255,255,0.26)', 'rgba(255,255,255,0.92)'], extrapolate: 'clamp' }),
  }} />
}

const WideArtwork = ({ componentId }: { componentId: string }) => {
  const { onLayout, width, height } = useLayout(true)
  const size = Math.max(0, Math.min(width - 8, height - 16, 400))
  return <View style={styles.wideArtworkStage} onLayout={onLayout}>
    <ArtworkFrame componentId={componentId} size={size} />
  </View>
}

const TrackInfo = ({ compact }: { compact: boolean }) => {
  const music = usePlayerMusicInfo()
  const theme = useTheme()
  const transition = useTrackChangeAnimation(music.id)
  return <Animated.View style={[styles.trackInfo, transition]}>
    <View style={styles.trackText}>
      <Text size={compact ? 19 : 22} color={theme['q-text-primary']} style={[styles.title, { lineHeight: compact ? 24 : 28 }]} numberOfLines={compact ? 1 : 2}>{music.name}</Text>
      <SongMetadata size={compact ? 14 : 16} />
    </View>
  </Animated.View>
}

const PhoneCoverPage = ({ componentId, compact, sidePadding }: { componentId: string, compact: boolean, sidePadding: number }) => {
  const { onLayout, width, height } = useLayout(true)
  const contentWidth = Math.max(0, width - sidePadding * 2)
  const titleReserve = compact ? 74 : 98
  const size = width > 0 && height > 0 ? Math.max(112, Math.min(contentWidth, height - titleReserve, 400)) : 0
  const coverTitleGap = compact ? 14 : Math.min(26, Math.max(18, Math.round(height * 0.036)))
  return <View style={[styles.phoneArtwork, { paddingHorizontal: sidePadding }]} onLayout={onLayout}>
    <View style={[styles.coverTopSpacer, { minHeight: compact ? 4 : 10 }]} />
    <View style={styles.coverCenter}>
      {size > 0 ? <ArtworkFrame componentId={componentId} size={size} /> : null}
    </View>
    <View style={{ height: coverTitleGap }} />
    <TrackInfo compact={compact} />
    <View style={[styles.coverBottomSpacer, { minHeight: compact ? 6 : 14 }]} />
  </View>
}

const Controls = ({ compact, tall }: { compact: boolean, tall: boolean }) => {
  const playing = usePlayControlState()
  const theme = useTheme()
  const { isCar } = useAdaptiveLayout()
  const queue = useRef<PlayQueueType>(null)
  const [availableWidth, setAvailableWidth] = useState(240)
  // 两行共用 5 列网格，按钮不能超过单列宽度，否则会挤偏中心线。
  const slotWidth = availableWidth / PLAYER_GRID_COLUMNS
  const size = Math.max(44, Math.min(isCar ? 64 : compact ? 56 : 68, slotWidth))
  const sideIconColor = 'rgba(255,255,255,0.86)'
  const toolIconColor = 'rgba(255,255,255,0.78)'
  return <>
    <View onLayout={event => { setAvailableWidth(event.nativeEvent.layout.width) }} style={[styles.transport, compact ? { paddingVertical: 2 } : tall && { paddingVertical: 14 }]} >
      <GridSlot><PlayModeBtn iconSize={22} color={sideIconColor} surfaceTone="immersive" /></GridSlot>
      <GridSlot><TransportButton opticalAlign icon="prevMusic" label={global.i18n.t('play_prev')} size={size} iconSize={isCar ? 34 : compact ? 28 : 32} color={theme['q-text-primary']} onPress={() => { void playPrev() }} /></GridSlot>
      <GridSlot><TransportButton opticalAlign icon={playing ? 'pause' : 'play'} label={global.i18n.t(playing ? 'pause' : 'play')} size={size} iconSize={compact ? 38 : 44} color={theme['q-text-primary']} onPress={togglePlay} /></GridSlot>
      <GridSlot><TransportButton opticalAlign icon="nextMusic" label={global.i18n.t('play_next')} size={size} iconSize={isCar ? 34 : compact ? 28 : 32} color={theme['q-text-primary']} onPress={() => { void playNext() }} /></GridSlot>
      <GridSlot><TransportButton opticalAlign icon="menu" label={global.i18n.t('play_queue_title')} size={48} iconSize={23} color={sideIconColor} onPress={() => { queue.current?.show() }} /></GridSlot>
    </View>
    {/* 收藏、评论、更多分别落在循环、播放、列表的正下方 */}
    <View style={[styles.tools, tall && { marginTop: 2 }]}>
      <GridSlot><MusicAddBtn iconOnly iconSize={21} color={toolIconColor} /></GridSlot>
      <GridSlot />
      <GridSlot><CommentBtn iconOnly iconSize={21} color={toolIconColor} /></GridSlot>
      <GridSlot />
      <GridSlot><SongMoreButton iconSize={22} color={toolIconColor} /></GridSlot>
    </View>
    <PlayQueue ref={queue} />
  </>
}

export default ({ componentId, page, onPageChange }: PagedPlayerProps) => {
  const { wide, height, isCar } = useAdaptiveLayout()
  const navBarHeight = useNavigationBarHeight()
  const gestureSafeBottom = Math.max(0, navBarHeight - 4)
  const compact = height < (wide ? 640 : 700)
  const tall = !wide && height >= 800
  const sidePadding = compact ? 24 : 28
  const pagerRef = useRef<PagerView>(null)
  const lyricActive = wide || page == 1
  const { lyricVisible, onPageScrollStateChanged } = useLyricPager(page)
  useKeepLyricsAwake(lyricActive)
  return <>
    <ImmersivePlayBg lyricActive={lyricActive} />
    <Header immersive />
    {wide ? <View style={[styles.wide, { paddingHorizontal: compact ? 24 : 48, gap: compact ? 28 : 64, paddingBottom: 12 + gestureSafeBottom }]}>
      <View style={[styles.left, isCar && { width: '42%' }]}>
        <WideArtwork componentId={componentId} />
        <View style={{ height: compact ? 12 : 18 }} />
        <TrackInfo compact={compact} />
        <View style={[styles.progress, { marginTop: compact ? 8 : 14 }]}><PlayInfo /></View>
        <Controls compact={compact} tall={false} />
      </View>
      <View style={styles.lyrics}><Lyric wide immersive /></View>
    </View> : <View style={styles.phone}>
      <PagerView ref={pagerRef} style={styles.pages} initialPage={page} offscreenPageLimit={1} onPageSelected={({ nativeEvent }) => { onPageChange(nativeEvent.position) }} onPageScrollStateChanged={onPageScrollStateChanged}>
        <View key="cover" collapsable={false} style={styles.pageCell}>
          <PhoneCoverPage componentId={componentId} compact={compact} sidePadding={sidePadding} />
        </View>
        <View key="lyrics" collapsable={false} style={styles.pageCell}>
          <Lyric active={lyricVisible} immersive />
        </View>
      </PagerView>
      <View style={[styles.phoneFooter, { paddingHorizontal: sidePadding, paddingBottom: (tall ? 18 : compact ? 6 : 12) + gestureSafeBottom }]} nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_player}>
        <View style={[styles.pageDots, compact && { height: 14 }]}>
          {(['play_detail_page_cover', 'play_detail_page_lyric'] as const).map((key, index) => {
            const active = page == index
            return <Button
              key={key}
              accessibilityRole="tab"
              accessibilityLabel={global.i18n.t(key)}
              accessibilityState={{ selected: active }}
              ripple={null}
              style={styles.pageDotBtn}
              onPress={() => { pagerRef.current?.setPage(index) }}
            >
              <PageDot active={active} />
            </Button>
          })}
        </View>
        <View style={styles.progress}><PlayInfo /></View>
        <Controls compact={compact} tall={tall} />
      </View>
    </View>}
  </>
}

const styles = StyleSheet.create({
  wide: { flex: 1, flexDirection: 'row', width: '100%', maxWidth: 1440, alignSelf: 'center', paddingBottom: 12 },
  left: { width: '38%', maxWidth: 440, minWidth: 240 },
  lyrics: { flex: 1, minWidth: 0, paddingVertical: 8 },
  phone: { flex: 1 },
  pages: { flex: 1 },
  pageCell: { flex: 1 },
  phoneArtwork: { flex: 1 },
  coverTopSpacer: { flex: 1 },
  coverCenter: { alignItems: 'center' },
  coverBottomSpacer: { flex: 0.72 },
  phoneFooter: { paddingTop: 0 },
  pageDots: { height: 18, alignSelf: 'center', flexDirection: 'row', alignItems: 'center' },
  pageDotBtn: { width: 32, height: 18, alignItems: 'center', justifyContent: 'center' },
  wideArtworkStage: { flex: 1, minHeight: 0, justifyContent: 'center', alignItems: 'center' },
  artworkShadow: { borderRadius: 12, backgroundColor: '#25252b', elevation: 14, shadowColor: '#000', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.3, shadowRadius: 20 },
  artworkRim: { ...StyleSheet.absoluteFillObject, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.18)' },
  trackInfo: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  trackText: { flex: 1, minWidth: 0 },
  title: { fontWeight: '700', letterSpacing: -0.4 },
  progress: { height: 44, marginTop: 2 },
  transport: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  tools: { flexDirection: 'row', alignItems: 'center' },
})
