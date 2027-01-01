import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { verifyMusicAccountConnection } from '@/core/musicAccount'
import { getAccountDaily, getDailyProvider, setDailyProvider, type DailyRecommendation, type DailyProvider } from '@/core/musicAccount/daily'

import { useNavigationComponentDidAppear } from '@/navigation'
import { pushMusicAccountScreen, pushPlayDetailScreen } from '@/navigation/navigation'
import commonState from '@/store/common/state'
import DailySettings from './DailySettings'
import { togglePlay } from '@/core/player/player'
import { playFromPage, playAllFromPage } from '@/core/player/selection'
import { useIsPlay, usePlayMusicInfo } from '@/store/player/hook'
import FloatingPlayerDock, { DockSpacer } from '@/components/player/FloatingPlayerDock'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { Q_TOUCH_HIT_SLOP, Q_UI } from '@/theme/ui'
import { createStyle, toast } from '@/utils/tools'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, FlatList, InteractionManager, Modal, SafeAreaView, StyleSheet, View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import DailyArtwork from './DailyArtwork'
import DailyProviderSwitch from './DailyProviderSwitch'
import ModalBackHandler from '@/components/common/ModalBackHandler'
import DiscoveryPlaylists from './DiscoveryPlaylists'
import Skeleton from '@/components/common/Skeleton'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { getDailyRefreshAction } from '@/core/musicAccount/dailyPolicy'

export default () => {
  const t = useI18n()
  const theme = useTheme()
  const { wide } = useAdaptiveLayout()
  const isPlay = useIsPlay()
  const playMusicInfo = usePlayMusicInfo()
  const sourceRef = useRef<DailyProvider>('tx')
  const ready = useRef(false)
  const preferenceRead = useRef(0)
  const requestIdRef = useRef(0)
  const request = useRef<AbortController>()
  const pendingSource = useRef<DailyProvider>()
  const shownSource = useRef<DailyProvider>()
  const isUnmountedRef = useRef(false)
  const [selection, setProvider] = useState<DailyProvider>()
  const provider = selection ?? 'tx'
  const [result, setResult] = useState<DailyRecommendation>()
  const [list, setList] = useState<LX.Music.MusicInfoOnline[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [detailVisible, setDetailVisible] = useState(false)
  const [settingsVisible, setSettingsVisible] = useState(false)
  const [startingPlayback, setStartingPlayback] = useState(false)
  const [showEyebrow, setShowEyebrow] = useState(false)
  const [connected, setConnected] = useState<boolean>()
  const playbackPending = useRef(false)

  const load = useCallback(async(source: DailyProvider, force = false) => {
    if (!force && pendingSource.current == source && request.current && !request.current.signal.aborted) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    pendingSource.current = source
    const requestId = ++requestIdRef.current
    setLoading(true)
    setLoadError(false)
    if (shownSource.current != source) {
      shownSource.current = undefined
      setResult(undefined)
      setConnected(undefined)
      setList([])
    }
    if (source != 'kw') {
      void verifyMusicAccountConnection(source).then(ok => {
        if (!isUnmountedRef.current && requestId == requestIdRef.current) setConnected(ok)
      }).catch(() => {})
    }
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const next = await Promise.race([
        getAccountDaily(source, force, controller.signal),
        new Promise<never>((resolve, reject) => {
          timeout = setTimeout(() => { controller.abort(); reject(new Error('timeout')) }, 45000)
        }),
      ])
      if (isUnmountedRef.current || requestId != requestIdRef.current) return
      shownSource.current = source
      setList(next.list)
      setResult(next)
    } catch {
      if (isUnmountedRef.current || requestId != requestIdRef.current) return
      if (shownSource.current != source) setLoadError(true)
    } finally {
      if (timeout) clearTimeout(timeout)
      if (requestId == requestIdRef.current) {
        request.current = undefined
        pendingSource.current = undefined
        if (!isUnmountedRef.current) setLoading(false)
      }
    }
  }, [])
  const restoreProvider = useCallback(() => {
    const token = ++preferenceRead.current
    void getDailyProvider().then(source => {
      if (isUnmountedRef.current || token !== preferenceRead.current) return
      sourceRef.current = source
      setProvider(source)
      ready.current = true
      void load(source)
    })
  }, [load])
  useEffect(() => {
    isUnmountedRef.current = false
    restoreProvider()
    const listener = AppState.addEventListener('change', state => {
      if (state == 'active' && ready.current && commonState.navActiveId == 'nav_discover') {
        void load(sourceRef.current)
      }
    })
    return () => { isUnmountedRef.current = true; ready.current = false; request.current?.abort(); listener.remove() }
  }, [load, restoreProvider])
  const resume = useCallback(() => {
    if (!ready.current || commonState.navActiveId != 'nav_discover') return
    restoreProvider()
  }, [restoreProvider])
  useNavigationComponentDidAppear(commonState.componentIds.home ?? '', resume)

  const changeProvider = (source: DailyProvider) => {
    if ((ready.current && source == sourceRef.current) || playbackPending.current) return
    preferenceRead.current++
    ready.current = true
    sourceRef.current = source
    setProvider(source)
    void setDailyProvider(source).catch(() => { toast(t('daily_preference_failed')) })
    void load(source)
  }
  const refresh = useCallback(() => { void load(sourceRef.current, true) }, [load])
  const openAccount = () => {
    setSettingsVisible(false)
    if (commonState.componentIds.home) pushMusicAccountScreen(commonState.componentIds.home, sourceRef.current)
  }
  const sourceLabel = t(loading && !result ? 'search_daily_recommend_loading' : loadError ? 'load_failed' : provider == 'kw' ? 'daily_kuwo_local' : result?.kind == 'official_daily' ? 'daily_official_daily' : result?.kind == 'radar' ? 'daily_radar' : result?.kind == 'netease_daily' ? 'daily_netease_daily' : result?.kind == 'kugou_daily' ? 'daily_kugou_daily' : 'daily_local')
  const playingDaily = list.some(item => item.id == playMusicInfo.musicInfo?.id)
  const refreshAction = getDailyRefreshAction(result)

  const handlePlay = useCallback(async(index?: number) => {
    if (!list.length || playbackPending.current) return
    playbackPending.current = true
    setStartingPlayback(true)
    try {
      const date = new Date()
      if (index != null) { await playFromPage('daily_selection', list, index); return }
      await playAllFromPage(`q_daily_${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`, list)
    } catch {
      toast(t('load_failed'))
    } finally {
      playbackPending.current = false
      if (!isUnmountedRef.current) setStartingPlayback(false)
    }
  }, [list, t])
  const openPlayDetail = useCallback(() => {
    setDetailVisible(false)
    void InteractionManager.runAfterInteractions(() => {
      if (commonState.componentIds.home) pushPlayDetailScreen(commonState.componentIds.home)
    })
  }, [])

  const renderCover = (item?: LX.Music.MusicInfoOnline) => <DailyArtwork item={item} />
  const openDetail = () => { setDetailVisible(true) }
  const needsLogin = provider != 'kw' && (connected === false || result?.reason == 'login_required')
  // 登录或降级提示只占标题区的一行文字链接，不再单独占一整行横幅。
  const notice = needsLogin
    ? { textKey: 'daily_fallback_login' as const, actionLabel: t('favorite_action_login'), onPress: openAccount }
    : result?.reason
      ? {
          textKey: result.reason == 'official_unavailable' && result.kind == 'radar' ? 'daily_radar_fallback' as const : 'daily_fallback_unavailable' as const,
          actionLabel: t('nav_setting'),
          onPress: () => { setSettingsVisible(true) },
        }
      : null

  return (
    <>
    <View
      style={{
        ...styles.container,
        backgroundColor: theme['q-surface-raised'],
        borderColor: theme['q-outline'],
      }}
    >
      <View style={wide && styles.wideFeature}>
      <View style={[styles.feature, wide && styles.wideSummary]}>
        <Button accessible={false} importantForAccessibility="no-hide-descendants" pressScale={0.97} onPress={openDetail} style={[styles.mosaic, { borderColor: theme['q-outline'] }]}>
          {[0, 1, 2, 3].map(index => <View key={index} style={styles.tile}>{renderCover(list[index])}</View>)}
          <View style={{ ...styles.dateBadge, backgroundColor: theme['c-content-background'], borderColor: theme['q-outline'] }}>
            <Text size={19} style={styles.title} color={theme['q-accent-text']}>{new Date().getDate().toString().padStart(2, '0')}</Text>
          </View>
        </Button>
        <View style={styles.titleContent}>
          <View style={styles.eyebrowRow} onLayout={({ nativeEvent }) => { setShowEyebrow(nativeEvent.layout.width >= 220) }}>
            {showEyebrow ? <View style={[styles.eyebrowPill, { backgroundColor: theme['q-surface-tint'] }]}>
              <Text size={10} style={styles.eyebrow} color={theme['q-accent-text']} numberOfLines={1}>DAILY MIX</Text>
            </View> : null}
            <DailyProviderSwitch provider={provider} disabled={startingPlayback} onChange={changeProvider} />
          </View>
          {/* 显式零圆角：Button 默认圆角裁切会吃掉副标题左下角首字 */}
          <Button accessibilityLabel={t('search_daily_open')} pressScale={0.985} ripple={null} onPress={openDetail} style={styles.titleButton}>
            <Text size={21} style={styles.title} color={theme['q-text-primary']} numberOfLines={1}>{t('search_daily_recommend')}</Text>
            <Text size={12} style={styles.subtitle} color={theme['q-text-secondary']} numberOfLines={1}>{list.length ? `${sourceLabel} · ${list.length}` : sourceLabel}</Text>
          </Button>
          {notice ? (
            <Button accessibilityLabel={`${t(notice.textKey)}，${notice.actionLabel}`} onPress={notice.onPress} style={styles.noticeLink}>
              <Text size={11.5} color={theme['q-text-secondary']} style={styles.noticeText} numberOfLines={1}>{t(notice.textKey)}</Text>
              <Text size={11.5} color={theme['q-accent-text']} style={styles.noticeAction}>{notice.actionLabel} ›</Text>
            </Button>
          ) : (
            <Button accessibilityLabel={t('search_daily_open')} onPress={openDetail} style={styles.noticeLink}>
              <Text size={12} style={styles.noticeAction} color={theme['q-accent-text']}>{t('search_daily_open')} ›</Text>
            </Button>
          )}
        </View>
      </View>
      <View style={wide && styles.wideActions}>
      <View style={[styles.actions, wide && { width: '100%', maxWidth: 400 }]}>
        <Button accessibilityLabel={t('search_daily_recommend_play')} disabled={!list.length || startingPlayback} style={{ ...styles.actionPrimary, backgroundColor: theme['q-accent'] }} onPress={() => { void handlePlay() }}>
          <Icon accessible={false} name="play" rawSize={14} color={theme['q-on-accent']} />
          <Text size={13} style={styles.actionLabel} color={theme['q-on-accent']}>{t('search_daily_recommend_play')}</Text>
        </Button>
        {refreshAction ? <Button accessibilityLabel={t(refreshAction == 'shuffle' ? 'daily_shuffle' : 'daily_retry_platform')} disabled={loading || startingPlayback} style={{ ...styles.actionSecondary, backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }} onPress={refresh}>
          <Icon accessible={false} name="exchange" rawSize={13} color={theme['q-accent-text']} />
          <Text size={12} style={styles.actionLabel} color={theme['q-accent-text']}>{t(refreshAction == 'shuffle' ? 'daily_shuffle' : 'daily_retry_platform')}</Text>
        </Button> : null}
      </View>
      </View>
      </View>
      {loading && !list.length ? <View style={styles.state}><Skeleton width="68%" height={12} /><Skeleton width="42%" height={10} /></View>
        : loadError ? <View style={styles.state}><Text size={12} color={theme['q-text-secondary']}>{t('load_failed')}</Text><Button style={[styles.errorAction, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => { void load(sourceRef.current, true) }}><Text size={12} color={theme['q-accent-text']}>{t('list_retry')}</Text></Button></View>
          : !list.length ? <Text size={12} style={styles.collectionHint} color={theme['q-text-secondary']}>{t('search_daily_recommend_empty')}</Text> : null}
      {provider != 'kw' ? <DailySettings visible={settingsVisible} provider={provider} onClose={() => { setSettingsVisible(false) }} onChanged={refresh} onLogin={openAccount} /> : null}
      <Modal visible={detailVisible} animationType="slide" onRequestClose={() => { setDetailVisible(false) }}>
        <ModalBackHandler onBack={() => { setDetailVisible(false) }} />
        <SafeAreaView style={{ flex: 1, backgroundColor: theme['c-content-background'] }}>
          <View style={styles.detailHeader}>
            <Button accessibilityLabel={t('back')} style={styles.closeButton} onPress={() => { setDetailVisible(false) }}>
              <Icon accessible={false} name="chevron-left" rawSize={24} color={theme['q-text-primary']} />
            </Button>
            <View style={styles.titleContent}><Text size={20} color={theme['q-text-primary']}>{t('search_daily_recommend')}</Text><Text size={11} color={theme['q-text-secondary']}>{sourceLabel}</Text></View>
            <Button disabled={!list.length || startingPlayback} style={styles.closeButton} accessibilityLabel={t(playingDaily && isPlay ? 'pause' : 'search_daily_recommend_play')} onPress={() => { if (playingDaily) togglePlay(); else void handlePlay() }}>
              <Icon name={playingDaily && isPlay ? 'pause' : 'play'} rawSize={22} color={theme['q-accent-text']} />
            </Button>
          </View>
          <FloatingPlayerDock onOpenDetail={openPlayDetail}>
          <FlatList
            data={list}
            ListFooterComponent={DockSpacer}
            refreshing={loading && list.length > 0}
            onRefresh={refreshAction ? () => { if (!startingPlayback) refresh() } : undefined}
            contentContainerStyle={styles.detailList}
            keyExtractor={item => `${item.source}_${item.id}`}
            ListEmptyComponent={loading
              ? (
                  <View accessible accessibilityLabel={t('search_daily_recommend_loading')}>
                    {[0, 1, 2, 3, 4, 5].map(index => (
                      <View key={index} style={[styles.item, { opacity: 1 - index * 0.12 }]}>
                        <Skeleton width={16} height={10} style={styles.trackNumberSkeleton} />
                        <Skeleton width={48} height={48} radius={12} />
                        <View style={styles.musicInfo}>
                          <Skeleton width={`${62 - (index % 3) * 10}%`} height={13} />
                          <Skeleton width="36%" height={10} style={styles.skeletonLine} />
                        </View>
                      </View>
                    ))}
                  </View>
                )
              : (
                  <View style={styles.detailState}>
                    <Text size={13} color={theme['q-text-secondary']}>{t(loadError ? 'load_failed' : 'search_daily_recommend_empty')}</Text>
                    {loadError
                      ? (
                          <Button accessibilityLabel={t('list_retry')} hitSlop={Q_TOUCH_HIT_SLOP} style={{ ...styles.errorAction, backgroundColor: theme['q-surface-tint'] }} onPress={() => { void load(sourceRef.current, true) }}>
                            <Icon accessible={false} name="available_updates" color={theme['q-accent-text']} rawSize={14} />
                            <Text size={12} color={theme['q-accent-text']}>{t('list_retry')}</Text>
                          </Button>
                        )
                      : null}
                  </View>
                )}
            renderItem={({ item, index }) => (
              <Button disabled={startingPlayback} accessibilityLabel={`${t(playMusicInfo.musicInfo?.id == item.id && isPlay ? 'pause' : 'play')} · ${item.name} · ${item.singer}`} style={styles.item} onPress={() => { if (playMusicInfo.musicInfo?.id == item.id) togglePlay(); else void handlePlay(index) }}>
                <Text size={12} style={styles.trackNumber} color={theme['q-text-secondary']}>{String(index + 1).padStart(2, '0')}</Text>
                <View style={styles.rowCover}>{renderCover(item)}</View>
                <View style={styles.musicInfo}>
                  <Text numberOfLines={1} size={15} color={theme['q-text-primary']}>{item.name}</Text>
                  <Text numberOfLines={1} size={12} color={theme['q-text-secondary']}>{item.singer}</Text>
                </View>
                <Icon name={playMusicInfo.musicInfo?.id == item.id && isPlay ? 'pause' : 'play'} rawSize={16} color={theme['q-accent-text']} />
              </Button>
            )}
          />
          </FloatingPlayerDock>
        </SafeAreaView>
      </Modal>
    </View>
    {selection ? <DiscoveryPlaylists key={selection} provider={selection} /> : null}
    </>
  )
}

const styles = createStyle({


  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 4,
  },


  container: {
    paddingTop: 14,
    paddingBottom: 16,
    paddingLeft: 15,
    paddingRight: 15,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 24,
  },
  feature: { flexDirection: 'row', alignItems: 'center', gap: 15 },
  wideFeature: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  wideSummary: { flex: 1, minWidth: 0 },
  wideActions: { width: '40%', maxWidth: 400 },
  mosaic: {
    width: 104,
    maxWidth: '38%',
    aspectRatio: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderRadius: Q_UI.radius.cover + 4,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  tile: { width: '50%', height: '50%', padding: 1 },
  dateBadge: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  eyebrowPill: {
    flexShrink: 1,
    alignSelf: 'center',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  eyebrow: { letterSpacing: 1.1, fontWeight: '800' },
  noticeLink: { marginTop: 6, minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 6 },
  noticeText: { flexShrink: 1, minWidth: 0 },
  noticeAction: { flexShrink: 0, fontWeight: '600' },
  collectionHint: { marginTop: 10, lineHeight: 18 },
  skeletonLine: { marginTop: 8 },
  trackNumberSkeleton: { marginRight: 12 },
  detailState: { minHeight: 240, gap: 12, alignItems: 'center', justifyContent: 'center' },
  detailHeader: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 8 },
  closeButton: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  detailList: { paddingHorizontal: 20, paddingBottom: 24 },
  trackNumber: { width: 28 },
  rowCover: { width: 48, height: 48 },
  titleContent: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontWeight: '700',
  },
  titleButton: { borderRadius: 0 },
  subtitle: {
    marginTop: 3,
    lineHeight: 17,
  },
  actions: {
    marginTop: 14,
    flexDirection: 'row',
    gap: 10,
  },
  actionPrimary: {
    flex: 1.35,
    flexDirection: 'row',
    gap: 7,
    minHeight: 42,
    paddingHorizontal: 16,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  actionSecondary: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 21,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  actionLabel: {
    fontWeight: '600',
  },
  item: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
  },
  musicInfo: {
    flex: 1,
    minWidth: 0,
    paddingLeft: 11,
    gap: 2,
  },
  state: {
    paddingTop: 12,
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorAction: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
})
