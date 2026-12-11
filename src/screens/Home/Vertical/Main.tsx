import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import Discover from '../Views/Discover'
import Mylist from '../Views/Mylist'
import Search from '../Views/Search'
import Me from '../Views/Me'
import Download from '../Views/Download'
import Setting from '../Views/Setting'
import commonState, { type InitState as CommonState } from '@/store/common/state'
import { createStyle } from '@/utils/tools'
import PagerView, { type PageScrollStateChangedNativeEvent, type PagerViewOnPageSelectedEvent } from 'react-native-pager-view'
import { setNavActiveId } from '@/core/common'
import { isHomePagerLocked, subscribeHomePagerLock } from '@/core/homePagerLock'
import settingState from '@/store/setting/state'
import Header from './Header'
import { useNavActiveId } from '@/store/common/hook'
import { useTheme } from '@/store/theme/hook'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { useMotion } from '@/utils/useMotion'
import { Q_UI } from '@/theme/ui'

const hideKeys = [
  'list.isShowAlbumName',
  'list.isShowInterval',
  'theme.fontShadow',
] as Readonly<Array<keyof LX.AppSetting>>

const useLazyTabPage = (targetId: CommonState['navActiveId'], render: () => JSX.Element) => {
  const [visible, setVisible] = useState(commonState.navActiveId == targetId)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const component = useMemo(render, [])
  useEffect(() => {
    let currentId: CommonState['navActiveId'] = commonState.navActiveId
    const handleNavIdUpdate = (id: CommonState['navActiveId']) => {
      currentId = id
      if (id == targetId) {
        requestAnimationFrame(() => {
          setVisible(true)
        })
      }
    }
    const handleHide = () => {
      if (currentId != 'nav_setting') return
      setVisible(false)
    }
    const handleConfigUpdated = (keys: Array<keyof LX.AppSetting>) => {
      if (keys.some(k => hideKeys.includes(k))) handleHide()
    }
    global.state_event.on('navActiveIdUpdated', handleNavIdUpdate)
    global.state_event.on('themeUpdated', handleHide)
    global.state_event.on('languageChanged', handleHide)
    global.state_event.on('configUpdated', handleConfigUpdated)

    return () => {
      global.state_event.off('navActiveIdUpdated', handleNavIdUpdate)
      global.state_event.off('themeUpdated', handleHide)
      global.state_event.off('languageChanged', handleHide)
      global.state_event.off('configUpdated', handleConfigUpdated)
    }
  }, [targetId])

  return visible ? component : null
}

const DiscoverPage = () => useLazyTabPage('nav_discover', () => <Discover />)
const MylistPage = () => useLazyTabPage('nav_songlist', () => <Mylist />)
const SearchPage = () => useLazyTabPage('nav_search', () => <Search />)
const MePage = () => useLazyTabPage('nav_love', () => <Me />)

const DownloadPage = () => {
  const [visible, setVisible] = useState(commonState.navActiveId == 'download')
  const component = useMemo(() => <Download />, [])
  useEffect(() => {
    const handleNavIdUpdate = (id: CommonState['navActiveId']) => {
      if (id == 'download') {
        requestAnimationFrame(() => {
          setVisible(true)
        })
      }
    }
    global.state_event.on('navActiveIdUpdated', handleNavIdUpdate)

    return () => {
      global.state_event.off('navActiveIdUpdated', handleNavIdUpdate)
    }
  }, [])
  return visible ? component : null
}

const SettingPage = () => {
  const [visible, setVisible] = useState(commonState.navActiveId == 'nav_setting')
  const component = useMemo(() => <Setting />, [])
  useEffect(() => {
    const handleNavIdUpdate = (id: CommonState['navActiveId']) => {
      if (id == 'nav_setting') {
        requestAnimationFrame(() => {
          setVisible(true)
        })
      }
    }
    global.state_event.on('navActiveIdUpdated', handleNavIdUpdate)

    return () => {
      global.state_event.off('navActiveIdUpdated', handleNavIdUpdate)
    }
  }, [])
  return visible ? component : null
}

const viewMap: Record<CommonState['navActiveId'], number> = {
  nav_discover: 0,
  nav_search: 1,
  nav_songlist: 2,
  nav_love: 3,
  download: 4,
  nav_setting: 5,
}
const indexMap = [
  'nav_discover',
  'nav_search',
  'nav_songlist',
  'nav_love',
  'download',
  'nav_setting',
] as const

const Main = () => {
  const { canSwipePages, wide } = useAdaptiveLayout()
  const activeId = useNavActiveId()
  const theme = useTheme()
  const pagerViewRef = useRef<ComponentRef<typeof PagerView>>(null)
  const activeIndexRef = useRef(Math.min(viewMap[commonState.navActiveId] ?? 0, 3))

  const onPageSelected = useCallback(({ nativeEvent }: PagerViewOnPageSelectedEvent) => {
    if (commonState.navActiveId == 'download' || commonState.navActiveId == 'nav_setting') return
    activeIndexRef.current = nativeEvent.position
    if (activeIndexRef.current != viewMap[commonState.navActiveId]) {
      setNavActiveId(indexMap[activeIndexRef.current])
    }
  }, [])

  const onPageScrollStateChanged = useCallback(({ nativeEvent }: PageScrollStateChangedNativeEvent) => {
    const idle = nativeEvent.pageScrollState == 'idle'
    if (global.lx.homePagerIdle != idle) global.lx.homePagerIdle = idle
  }, [])

  useEffect(() => {
    const handleUpdate = (id: CommonState['navActiveId']) => {
      const index = viewMap[id] ?? 0
      if (index > 3) return
      if (activeIndexRef.current == index) return
      activeIndexRef.current = index
      pagerViewRef.current?.setPageWithoutAnimation(index)
    }
    const syncScrollEnabled = () => {
      pagerViewRef.current?.setScrollEnabled(!isHomePagerLocked() && canSwipePages && settingState.setting['common.homePageScroll'])
    }
    const handleConfigUpdate = (keys: Array<keyof LX.AppSetting>) => {
      if (!keys.includes('common.homePageScroll')) return
      syncScrollEnabled()
    }
    const unsubscribePagerLock = subscribeHomePagerLock(() => {
      syncScrollEnabled()
    })
    global.state_event.on('navActiveIdUpdated', handleUpdate)
    global.state_event.on('configUpdated', handleConfigUpdate)
    return () => {
      unsubscribePagerLock()
      global.state_event.off('navActiveIdUpdated', handleUpdate)
      global.state_event.off('configUpdated', handleConfigUpdate)
    }
  }, [canSwipePages])

  const component = useMemo(() => (
    <PagerView
      ref={pagerViewRef}
      initialPage={activeIndexRef.current}
      offscreenPageLimit={3}
      onPageSelected={onPageSelected}
      onPageScrollStateChanged={onPageScrollStateChanged}
      scrollEnabled={canSwipePages && settingState.setting['common.homePageScroll']}
      style={styles.pagerView}
    >
      <View collapsable={false} key="nav_discover" style={styles.pageStyle}>
        <DiscoverPage />
      </View>
      <View collapsable={false} key="nav_search" style={styles.pageStyle}>
        <SearchPage />
      </View>
      <View collapsable={false} key="nav_songlist" style={styles.pageStyle}>
        <MylistPage />
      </View>
      <View collapsable={false} key="nav_love" style={styles.pageStyle}>
        <Header />
        <MePage />
      </View>
    </PagerView>
  ), [onPageScrollStateChanged, onPageSelected, canSwipePages])

  const secondary = activeId == 'download' || activeId == 'nav_setting'
  const motion = useMotion()
  const secondaryAnim = useRef(new Animated.Value(secondary ? 1 : 0)).current
  useEffect(() => {
    if (!secondary) {
      secondaryAnim.stopAnimation()
      secondaryAnim.setValue(0)
      return
    }
    secondaryAnim.stopAnimation()
    if (!motion) {
      secondaryAnim.setValue(1)
      return
    }
    secondaryAnim.setValue(0)
    Animated.spring(secondaryAnim, {
      toValue: 1,
      ...Q_UI.motion.settle,
      overshootClamping: true,
      useNativeDriver: true,
    }).start()
    return () => { secondaryAnim.stopAnimation() }
  }, [activeId, motion, secondary, secondaryAnim])

  return <View style={styles.pageStyle}>
    <View collapsable={false} style={styles.pageStyle} pointerEvents={secondary ? 'none' : 'auto'} accessibilityElementsHidden={secondary} importantForAccessibility={secondary ? 'no-hide-descendants' : 'auto'}>{component}</View>
    {secondary ? <Animated.View style={[
      StyleSheet.absoluteFillObject,
      {
        backgroundColor: theme['c-content-background'],
        opacity: secondaryAnim.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }),
        transform: [{ translateY: secondaryAnim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
      },
    ]}>
      {activeId == 'download' || wide ? <Header /> : null}
      {activeId == 'download' ? <DownloadPage /> : <SettingPage />}
    </Animated.View> : null}
  </View>
}

const styles = createStyle({
  pagerView: {
    flex: 1,
    overflow: 'hidden',
  },
  pageStyle: {
    flex: 1,
  },
})

export default Main
