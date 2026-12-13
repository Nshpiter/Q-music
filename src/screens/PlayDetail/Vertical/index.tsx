import { memo, useRef, useEffect } from 'react'
import { Animated, View } from 'react-native'

import Header from './components/Header'
// import Aside from './components/Aside'
// import Main from './components/Main'
import Player from './Player'
import PagerView from 'react-native-pager-view'
import Pic from './Pic'
import Lyric from './Lyric'
import PlayBg from './PlayBg'
import useKeepLyricsAwake from '../useKeepLyricsAwake'
import useLyricPager from '../useLyricPager'
import type { PagedPlayerProps } from '../index'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { useNavigationBarHeight } from '@/store/common/hook'
import { useI18n } from '@/lang'
import Button from '@/components/common/Button'
import { useMotion } from '@/utils/useMotion'
import { Q_UI } from '@/theme/ui'

const PageDot = ({ active }: { active: boolean }) => {
  const theme = useTheme()
  const motion = useMotion()
  const progress = useRef(new Animated.Value(active ? 1 : 0)).current
  useEffect(() => {
    progress.stopAnimation()
    if (motion) Animated.spring(progress, { toValue: active ? 1 : 0, ...Q_UI.motion.settle, useNativeDriver: false }).start()
    else progress.setValue(active ? 1 : 0)
    return () => { progress.stopAnimation() }
  }, [active, motion, progress])
  return <Animated.View style={{
    width: progress.interpolate({ inputRange: [0, 1], outputRange: [4, 14], extrapolate: 'clamp' }),
    height: 4,
    borderRadius: 2,
    backgroundColor: progress.interpolate({ inputRange: [0, 1], outputRange: [String(theme['q-outline']), String(theme['q-text-primary'])], extrapolate: 'clamp' }),
  }} />
}

export default memo(({ componentId, page: pageIndex, onPageChange }: PagedPlayerProps) => {
  const t = useI18n()
  const navBarHeight = useNavigationBarHeight()
  const pagerViewRef = useRef<PagerView>(null)
  const { lyricVisible, onPageScrollStateChanged } = useLyricPager(pageIndex)
  useKeepLyricsAwake(pageIndex == 1)

  return (
    <>
      <PlayBg lyricActive={pageIndex == 1} />
      <Header />
      <View style={[styles.container, navBarHeight > 0 && { paddingBottom: Math.max(0, navBarHeight - 4) }]}>
        <PagerView
          ref={pagerViewRef}
          initialPage={pageIndex}
          offscreenPageLimit={1}
          onPageSelected={({ nativeEvent }) => { onPageChange(nativeEvent.position) }}
          onPageScrollStateChanged={onPageScrollStateChanged}
          style={styles.pagerView}
        >
          <View collapsable={false}>
            <Pic componentId={componentId} />
          </View>
          <View collapsable={false}>
            <Lyric active={lyricVisible} />
          </View>
        </PagerView>
        <View style={styles.pageIndicator}>
          {[t('play_detail_page_cover'), t('play_detail_page_lyric')].map((label, index) => {
            const active = pageIndex == index
            return (
              <Button
                key={label}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: active }}
                style={styles.pageIndicatorItem}
                ripple={null}
                onPress={() => { pagerViewRef.current?.setPage(index) }}
              >
                <PageDot active={active} />
              </Button>
            )
          })}
        </View>
        <Player />
      </View>
    </>
  )
})

const styles = createStyle({
  container: {
    flex: 1,
    flexDirection: 'column',
  },
  pagerView: {
    flex: 1,
  },
  pageIndicator: {
    height: 24,
    alignSelf: 'center',
    flexDirection: 'row',
  },
  pageIndicatorItem: {
    width: 36,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
