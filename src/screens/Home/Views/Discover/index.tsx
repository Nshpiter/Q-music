import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Animated, Image, ScrollView, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import MusicRecognition from '@/components/MusicRecognition'
import SourceSelector, { type SourceSelectorType as _SourceSelectorType } from '@/components/SourceSelector'
import { useDockInset } from '@/components/common/DockInset'
import { setNavActiveId } from '@/core/common'
import {
  notifySearchSourceChanged,
  onSearchSourceChanged,
  requestSearch,
  requestSearchFocus,
} from '@/core/search/navigation'
import { useI18n } from '@/lang'
import searchMusicState, { type Source as MusicSource } from '@/store/search/music/state'
import { useTheme } from '@/store/theme/hook'
import { getSearchSetting, saveSearchSetting } from '@/utils/data'
import { useWindowSize } from '@/utils/hooks'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { useMotion } from '@/utils/useMotion'
import DailyRecommend from '../Search/BlankView/DailyRecommend'
import PopularArtists from '../Search/BlankView/PopularArtists'
import SongList from '../SongList'
import Leaderboard from '../Leaderboard'

type DiscoverTab = 'daily' | 'songlist' | 'leaderboard'
type SearchSources = readonly MusicSource[]

const DISCOVER_TABS = [
  { id: 'daily', labelKey: 'discover_tab_daily' },
  { id: 'songlist', labelKey: 'discover_tab_songlist' },
  { id: 'leaderboard', labelKey: 'discover_tab_leaderboard' },
] as const

export default memo(() => {
  const theme = useTheme()
  const t = useI18n()
  const dockInset = useDockInset()
  const { width } = useWindowSize()
  const { wide } = useAdaptiveLayout()
  const motion = useMotion()
  const [tab, setTab] = useState<DiscoverTab>('daily')
  const [channelBarWidth, setChannelBarWidth] = useState(0)
  const indicatorX = useRef(new Animated.Value(0)).current
  const indicatorInitedRef = useRef(false)
  const [visited, setVisited] = useState<{ songlist: boolean, leaderboard: boolean }>({
    songlist: false,
    leaderboard: false,
  })
  const sourceSelectorRef = useRef<_SourceSelectorType<SearchSources>>(null)

  const activeTabIndex = DISCOVER_TABS.findIndex(item => item.id == tab)
  const channelSlotWidth = Math.max(0, (channelBarWidth - 20) / DISCOVER_TABS.length)

  useEffect(() => {
    if (channelSlotWidth <= 0) return
    const targetX = 10 + activeTabIndex * channelSlotWidth + (channelSlotWidth - 24) / 2
    indicatorX.stopAnimation()
    if (!motion || !indicatorInitedRef.current) {
      indicatorX.setValue(targetX)
      indicatorInitedRef.current = true
      return
    }
    Animated.spring(indicatorX, {
      toValue: targetX,
      stiffness: 420,
      damping: 30,
      mass: 0.72,
      useNativeDriver: true,
    }).start()
    return () => { indicatorX.stopAnimation() }
  }, [activeTabIndex, channelSlotWidth, indicatorX, motion])

  useEffect(() => {
    let active = true
    const applySource = (rawSource: LX.OnlineSource | 'all') => {
      const list = searchMusicState.sources
      const valid = (list as readonly string[]).includes(rawSource) ? (rawSource as MusicSource) : 'all'
      sourceSelectorRef.current?.setSourceList(list, valid)
    }
    applySource('all')
    void getSearchSetting().then(info => {
      if (active) applySource(info.source)
    }).catch(() => {})
    const off = onSearchSourceChanged(nextSource => {
      if (active) applySource(nextSource)
    })
    return () => {
      active = false
      off()
    }
  }, [])

  const handleSourceChange = useCallback((source: MusicSource) => {
    void saveSearchSetting({ source })
    notifySearchSourceChanged(source)
  }, [])

  const selectTab = useCallback((next: DiscoverTab) => {
    setTab(next)
    if (next == 'songlist' || next == 'leaderboard') {
      setVisited(prev => (prev[next] ? prev : { ...prev, [next]: true }))
    }
  }, [])

  const handleOpenSearch = useCallback(() => {
    requestSearchFocus()
    setNavActiveId('nav_search')
  }, [])

  const handleArtistSearch = useCallback((keyword: string) => {
    const trimmed = keyword.trim()
    if (!trimmed) return
    requestSearch({ keyword: trimmed, source: 'all' })
    setNavActiveId('nav_search')
  }, [])

  const renderSearchControl = (compact = false) => (
    <View
      style={[
        styles.searchControl,
        compact && styles.searchControlWide,
        {
          backgroundColor: theme['q-surface-base'],
          borderColor: theme['q-outline'],
        },
      ]}
    >
      <View style={styles.selector}>
        <SourceSelector
          ref={sourceSelectorRef}
          onSourceChange={handleSourceChange}
          fontSize={13}
          center
          plain
          iconOnly
        />
      </View>
      <View style={[styles.divider, { backgroundColor: theme['q-outline'] }]} />
      <Button
        ripple={null}
        pressScale={0.99}
        accessibilityRole="search"
        accessibilityLabel={t('mobile_search_hint')}
        onPress={handleOpenSearch}
        style={styles.searchTrigger}
      >
        <Text
          size={14}
          color={theme['q-text-secondary']}
          numberOfLines={1}
          style={styles.searchPlaceholder}
        >
          {t(width < 360 ? 'mobile_search' : 'mobile_search_hint')}
        </Text>
        <View style={styles.searchActionIcon}>
          <Icon accessible={false} name="search-2" rawSize={17} color={theme['q-text-secondary']} />
        </View>
      </Button>
      <View style={[styles.divider, { backgroundColor: theme['q-outline'] }]} />
      <MusicRecognition />
    </View>
  )

  const renderWideSegmented = () => (
    <View
      accessibilityRole="tablist"
      style={[
        styles.segmented,
        {
          backgroundColor: theme['q-surface-base'],
          borderColor: theme['q-outline'],
        },
      ]}
    >
      {DISCOVER_TABS.map(item => {
        const active = tab == item.id
        return (
          <Button
            key={item.id}
            pressScale={0.96}
            accessibilityRole="tab"
            accessibilityLabel={t(item.labelKey)}
            accessibilityState={{ selected: active }}
            onPress={() => { selectTab(item.id) }}
            style={[
              styles.segmentBtn,
              active && {
                backgroundColor: theme['q-surface-raised'],
                borderColor: theme['q-outline'],
                borderWidth: StyleSheet.hairlineWidth,
              },
            ]}
          >
            <Text
              size={13}
              numberOfLines={1}
              color={active ? theme['q-accent-text'] : theme['q-text-secondary']}
              style={{ fontWeight: active ? '700' : '500' }}
            >
              {t(item.labelKey)}
            </Text>
          </Button>
        )
      })}
    </View>
  )

  const renderChannelTabs = () => (
    <View
      accessibilityRole="tablist"
      style={styles.channelBar}
      onLayout={event => {
        const nextWidth = event.nativeEvent.layout.width
        setChannelBarWidth(prev => (prev == nextWidth ? prev : nextWidth))
      }}
    >
      {DISCOVER_TABS.map(item => {
        const active = tab == item.id
        return (
          <Button
            key={item.id}
            ripple={null}
            pressScale={0.96}
            accessibilityRole="tab"
            accessibilityLabel={t(item.labelKey)}
            accessibilityState={{ selected: active }}
            onPress={() => { selectTab(item.id) }}
            style={styles.channelTab}
          >
            <Text
              size={active ? 15 : 14}
              numberOfLines={1}
              color={active ? theme['q-text-primary'] : theme['q-text-secondary']}
              style={{ fontWeight: active ? '700' : '500' }}
            >
              {t(item.labelKey)}
            </Text>
          </Button>
        )
      })}
      {channelSlotWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.channelIndicator,
            {
              backgroundColor: theme['q-accent'],
              transform: [{ translateX: indicatorX }],
            },
          ]}
        />
      ) : null}
    </View>
  )

  return (
    <View style={styles.root}>
      {wide ? (
        <View style={[styles.wideBar, { borderBottomColor: theme['q-outline'] }]}>
          {renderWideSegmented()}
          {renderSearchControl(true)}
        </View>
      ) : (
        <View
          style={[
            styles.headerSurface,
            {
              backgroundColor: theme['q-surface-raised'],
              borderBottomColor: theme['q-outline'],
            },
          ]}
        >
          <View style={styles.headerTopRow}>
            <View style={styles.leadingSlot}>
              <Image source={require('../../../../resources/images/q-music.png')} style={styles.logo} />
            </View>
            {renderSearchControl(false)}
          </View>
          {renderChannelTabs()}
        </View>
      )}

      <View style={[styles.pane, tab != 'daily' && styles.hidden]} importantForAccessibility={tab == 'daily' ? 'auto' : 'no-hide-descendants'}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            wide && styles.wideContent,
            { paddingBottom: 32 + dockInset },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.sections}>
            <DailyRecommend />
            <PopularArtists onSearch={handleArtistSearch} />
          </View>
        </ScrollView>
      </View>

      {visited.songlist ? (
        <View style={[styles.pane, tab != 'songlist' && styles.hidden]} importantForAccessibility={tab == 'songlist' ? 'auto' : 'no-hide-descendants'}>
          <SongList active={tab == 'songlist'} />
        </View>
      ) : null}

      {visited.leaderboard ? (
        <View style={[styles.pane, tab != 'leaderboard' && styles.hidden]} importantForAccessibility={tab == 'leaderboard' ? 'auto' : 'no-hide-descendants'}>
          <Leaderboard active={tab == 'leaderboard'} />
        </View>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  headerSurface: {
    zIndex: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTopRow: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  leadingSlot: {
    width: 34,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  logo: {
    width: 30,
    height: 30,
    borderRadius: 8,
  },
  searchControl: {
    flex: 1,
    minWidth: 0,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  searchControlWide: {
    flex: 0,
    width: 340,
  },
  selector: {
    flexShrink: 0,
    height: 48,
    justifyContent: 'center',
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 20,
  },
  searchTrigger: {
    flex: 1,
    minWidth: 0,
    height: 48,
    paddingLeft: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  searchPlaceholder: {
    flex: 1,
    minWidth: 0,
  },
  searchActionIcon: {
    width: 40,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  channelBar: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 10,
  },
  channelTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 2,
  },
  channelIndicator: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    width: 24,
    height: 3,
    borderRadius: 1.5,
  },
  wideBar: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  segmented: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  segmentBtn: {
    minHeight: 36,
    paddingHorizontal: 16,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pane: {
    flex: 1,
  },
  hidden: {
    display: 'none',
  },
  wideContent: {
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
    paddingHorizontal: 24,
  },
  scrollContent: {
    paddingTop: 14,
    paddingHorizontal: 16,
  },
  sections: {
    gap: 20,
  },
})
