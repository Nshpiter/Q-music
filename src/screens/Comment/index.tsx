import { memo, useMemo, useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { StyleSheet, View } from 'react-native'
import { Navigation } from 'react-native-navigation'
import ContentState from '@/components/common/ContentState'
import PagerView, { type PagerViewOnPageSelectedEvent } from 'react-native-pager-view'
import Header from './components/Header'
import CommentHot from './CommentHot'
import CommentNew from './CommentNew'
import BilibiliComments from './BilibiliComments'
import { createStyle, toast } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { ThemeContext } from '@/store/theme/state'
import { useSettingValue } from '@/store/setting/hook'
import { getPlayerTheme } from '@/theme/playerAppearance'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { COMPONENT_IDS } from '@/config/constant'
import { setComponentId } from '@/core/common'
import PageContent from '@/components/PageContent'
import playerState from '@/store/player/state'
import { scaleSizeH } from '@/utils/pixelRatio'
import Button from '@/components/common/Button'
import IconButton from '@/components/common/IconButton'
import { Q_UI, Q_TOUCH_HIT_SLOP } from '@/theme/ui'

type ActiveId = 'hot' | 'new'

const BAR_HEIGHT = Math.max(scaleSizeH(44), Q_UI.touchSize)

const HeaderItem = ({ id, label, isActive, onPress }: {
  id: ActiveId
  label: string
  isActive: boolean
  onPress: (id: ActiveId) => void
}) => {
  const theme = useTheme()
  // console.log(theme)
  const components = useMemo(() => (
    <Button
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: isActive }}
      style={[styles.tabBtn, { backgroundColor: isActive ? theme['q-surface-tint'] : 'transparent', borderColor: isActive ? theme['q-accent'] : theme['q-outline'] }]}
      onPress={() => { !isActive && onPress(id) }}
    >
      <Text size={13} style={isActive ? styles.tabTextActive : null} color={isActive ? theme['q-accent-text'] : theme['q-text-secondary']}>{label}</Text>
    </Button>
  ), [isActive, theme, label, onPress, id])

  return components
}

const HotCommentPage = memo(({ activeId, musicInfo, onUpdateTotal }: {
  activeId: ActiveId
  musicInfo: LX.Music.MusicInfoOnline
  onUpdateTotal: (total: number) => void
}) => {
  const initedRef = useRef(false)
  const comment = useMemo(() => <CommentHot musicInfo={musicInfo} onUpdateTotal={onUpdateTotal} />, [musicInfo, onUpdateTotal])
  switch (activeId) {
    case 'hot':
      if (!initedRef.current) initedRef.current = true
      return comment
    default:
      return initedRef.current ? comment : null
  }
})

const NewCommentPage = memo(({ activeId, musicInfo, onUpdateTotal }: {
  activeId: ActiveId
  musicInfo: LX.Music.MusicInfoOnline
  onUpdateTotal: (total: number) => void
}) => {
  const initedRef = useRef(false)
  const comment = useMemo(() => <CommentNew musicInfo={musicInfo} onUpdateTotal={onUpdateTotal} />, [musicInfo, onUpdateTotal])
  switch (activeId) {
    case 'new':
      if (!initedRef.current) initedRef.current = true
      return comment
    default:
      return initedRef.current ? comment : null
  }
})

const TABS = [
  'hot',
  'new',
] as const
const getMusicInfo = (musicInfo: LX.Player.PlayMusic | null) => {
  if (!musicInfo) return null
  return 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
}
const CommentScreen = memo(({ componentId }: {
  componentId: string
}) => {
  const pagerViewRef = useRef<PagerView>(null)
  const [activeId, setActiveId] = useState<ActiveId>('hot')
  const [musicInfo, setMusicInfo] = useState<LX.Music.MusicInfo | null>(getMusicInfo(playerState.playMusicInfo.musicInfo))
  const [appeared, setAppeared] = useState(false)
  // 首次挂载评论和头像等到原生进场结束，再占用布局及图片解码资源。
  useLayoutEffect(() => {
    const listener = Navigation.events().registerComponentListener({ componentDidAppear: () => { setAppeared(true) } }, componentId)
    return () => { listener.remove() }
  }, [componentId])
  const t = useI18n()
  const theme = useTheme()
  const [total, setTotal] = useState({ hot: 0, new: 0 })

  useEffect(() => {
    setComponentId(COMPONENT_IDS.comment, componentId)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const tabs = useMemo(() => {
    return [
      { id: TABS[0], label: t('comment_tab_hot', { total: total.hot ? `(${total.hot})` : '' }) },
      { id: TABS[1], label: t('comment_tab_new', { total: total.new ? `(${total.new})` : '' }) },
    ] as const
  }, [total, t])

  const toggleTab = useCallback((id: ActiveId) => {
    setActiveId(id)
    pagerViewRef.current?.setPage(TABS.findIndex(tab => tab == id))
  }, [])

  const onPageSelected = useCallback(({ nativeEvent }: PagerViewOnPageSelectedEvent) => {
    setActiveId(TABS[nativeEvent.position])
  }, [])

  const refreshComment = useCallback(() => {
    if (!playerState.playMusicInfo.musicInfo) return
    let playerMusicInfo = playerState.playMusicInfo.musicInfo
    if ('progress' in playerMusicInfo) playerMusicInfo = playerMusicInfo.metadata.musicInfo

    if (musicInfo && musicInfo.id == playerMusicInfo.id) {
      toast(t('comment_refresh', { name: musicInfo.name }))
      return
    }
    setMusicInfo(playerMusicInfo)
  }, [musicInfo, t])

  const setHotTotal = useCallback((total: number) => {
    setTotal(totalInfo => ({ ...totalInfo, hot: total }))
  }, [])
  const setNewTotal = useCallback((total: number) => {
    setTotal(totalInfo => ({ ...totalInfo, new: total }))
  }, [])

  const commentComponent = useMemo(() => {
    return (
      <View style={styles.container}>
        <View style={{ ...styles.tabHeader, borderBottomColor: theme['q-outline'], height: BAR_HEIGHT + 8 }}>
          <View style={styles.left}>
            {tabs.map(({ id, label }) => <HeaderItem id={id} label={label} key={id} isActive={activeId == id} onPress={toggleTab} />)}
          </View>
          <IconButton
            name="available_updates"
            accessibilityLabel={t('search_hot_search_refresh')}
            iconSize={20}
            iconColor={theme['q-text-secondary']}
            size={BAR_HEIGHT}
            variant="plain"
            expandHitSlop={false}
            hitSlop={Q_TOUCH_HIT_SLOP}
            onPress={refreshComment}
          />
        </View>
        <PagerView
          ref={pagerViewRef}
          onPageSelected={onPageSelected}
          // onPageScrollStateChanged={onPageScrollStateChanged}
          style={styles.pagerView}
        >
          <View collapsable={false} style={styles.pageStyle}>
            <HotCommentPage activeId={activeId} musicInfo={musicInfo as LX.Music.MusicInfoOnline} onUpdateTotal={setHotTotal} />
          </View>
          <View collapsable={false} style={styles.pageStyle}>
            <NewCommentPage activeId={activeId} musicInfo={musicInfo as LX.Music.MusicInfoOnline} onUpdateTotal={setNewTotal} />
          </View>
        </PagerView>
      </View>
    )
  }, [activeId, musicInfo, onPageSelected, refreshComment, setHotTotal, setNewTotal, tabs, theme, toggleTab, t])

  return (
    <PageContent>
      {
        musicInfo == null
          ? null
          : <>
            <Header musicInfo={musicInfo} />
            {
              musicInfo.source == 'local'
                ? (
                <View style={{ ...styles.container, alignItems: 'center', justifyContent: 'center' }}>
                  <Text>{t('comment_not support')}</Text>
                </View>
                  )
                : !appeared ? <ContentState status="loading" /> : musicInfo.source == 'bi' ? <BilibiliComments musicInfo={musicInfo} /> : commentComponent
            }
        </>
      }

    </PageContent>
  )
})

// 评论页从播放详情进入，沿用播放页的局部主题：沉浸模式下保持深色，避免切出白底页面（#62）。
export default memo(({ componentId }: { componentId: string }) => {
  const baseTheme = useTheme()
  const layout = useSettingValue('playDetail.style.layout')
  const theme = useMemo(() => getPlayerTheme(baseTheme, layout), [baseTheme, layout])
  return (
    <ThemeContext.Provider value={theme}>
      <CommentScreen componentId={componentId} />
    </ThemeContext.Provider>
  )
})

const styles = createStyle({
  container: {
    flex: 1,
  },
  // 与发现页分段芯片一致：选中为浅主色底 + 主色描边，未选中仅细描边。
  tabHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  left: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    gap: 8,
  },
  tabBtn: {
    minWidth: 64,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabTextActive: {
    fontWeight: '600',
  },
  pagerView: {
    flex: 1,
  },
  pageStyle: {
    overflow: 'hidden',
  },
})
