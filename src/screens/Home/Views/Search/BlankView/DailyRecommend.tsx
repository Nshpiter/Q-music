import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import SourceLogo from '@/components/SourceLogo'
import { verifyMusicAccountConnection } from '@/core/musicAccount'
import { getAccountDaily, getDailyProvider, setDailyProvider, type DailyRecommendation, type DailyProvider } from '@/core/musicAccount/daily'

import { useNavigationComponentDidAppear } from '@/navigation'
import { pushMusicAccountScreen, pushPlayDetailScreen } from '@/navigation/navigation'
import commonState from '@/store/common/state'
import DailySettings from './DailySettings'
import { togglePlay } from '@/core/player/player'
import { playFromPage, playAllFromPage } from '@/core/player/selection'
import { useIsPlay, usePlayMusicInfo } from '@/store/player/hook'
import PlayerBar from '@/components/player/PlayerBar'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { Q_TOUCH_HIT_SLOP, Q_UI } from '@/theme/ui'
import { createStyle, toast } from '@/utils/tools'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, FlatList, InteractionManager, Modal, SafeAreaView, StyleSheet, View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import DailyArtwork from './DailyArtwork'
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
  const requestIdRef = useRef(0)
  const request = useRef<AbortController>()
  const pendingSource = useRef<DailyProvider>()
  const shownSource = useRef<DailyProvider>()
  const isUnmountedRef = useRef(false)
  const [provider, setProvider] = useState<DailyProvider>('tx')
  const [result, setResult] = useState<DailyRecommendation>()
  const [list, setList] = useState<LX.Music.MusicInfoOnline[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [detailVisible, setDetailVisible] = useState(false)
  const [settingsVisible, setSettingsVisible] = useState(false)
  const [startingPlayback, setStartingPlayback] = useState(false)
  const [connectedMap, setConnectedMap] = useState<Record<DailyProvider, boolean>>({ tx: false, wy: false, kg: false })
  const playbackPending = useRef(false)

  const refreshConnections = useCallback(() => {
    void Promise.all((['tx', 'wy', 'kg'] as const).map(async p => [p, await verifyMusicAccountConnection(p)] as const)).then(rows => {
      if (!isUnmountedRef.current) {
        setConnectedMap(Object.fromEntries(rows) as Record<DailyProvider, boolean>)
      }
    }).catch(() => {})
  }, [])

  const load = useCallback(async(source: DailyProvider, force = false) => {
    if (!force && pendingSource.current == source && request.current && !request.current.signal.aborted) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    pendingSource.current = source
    const requestId = ++requestIdRef.current
    setLoading(true)
    setLoadError(false)
    if (shownSource.current != source) { setResult(undefined); setList([]) }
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
  useEffect(() => {
    isUnmountedRef.current = false
    refreshConnections()
    void getDailyProvider().then(source => {
      if (isUnmountedRef.current) return
      sourceRef.current = source
      setProvider(source)
      ready.current = true
      void load(source)
    })
    const listener = AppState.addEventListener('change', state => {
      if (state == 'active' && ready.current && commonState.navActiveId == 'nav_discover') {
        refreshConnections()
        void load(sourceRef.current)
      }
    })
    return () => { isUnmountedRef.current = true; ready.current = false; request.current?.abort(); listener.remove() }
  }, [load, refreshConnections])
  const resume = useCallback(() => {
    if (!ready.current || commonState.navActiveId != 'nav_discover') return
    refreshConnections()
    void getDailyProvider().then(source => {
      if (isUnmountedRef.current) return
      sourceRef.current = source
      setProvider(source)
      void load(source)
    })
  }, [load, refreshConnections])
  useNavigationComponentDidAppear(commonState.componentIds.home ?? '', resume)

  const changeProvider = (source: DailyProvider) => {
    if (!ready.current || source == sourceRef.current || playbackPending.current) return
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
  const sourceLabel = t(loading && !result ? 'search_daily_recommend_loading' : loadError ? 'load_failed' : result?.kind == 'official_daily' ? 'daily_official_daily' : result?.kind == 'radar' ? 'daily_radar' : result?.kind == 'netease_daily' ? 'daily_netease_daily' : result?.kind == 'kugou_daily' ? 'daily_kugou_daily' : 'daily_local')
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

  return (
    <>
    <View
      style={{
        ...styles.container,
        backgroundColor: theme['q-surface-raised'],
        borderColor: theme['q-outline'],
      }}
    >
      <View style={[styles.providerTrack, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
        {(['tx', 'wy', 'kg'] as const).map(source => {
          const active = provider == source
          return (
            <Button
              key={source}
              ripple={null}
              disabled={startingPlayback}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => { changeProvider(source) }}
              style={[
                styles.providerChip,
                active && {
                  backgroundColor: theme['q-surface-raised'],
                  borderColor: theme['q-outline'],
                  borderWidth: StyleSheet.hairlineWidth,
                },
              ]}
            >
              <SourceLogo source={source} size={15} />
              <Text
                size={12}
                numberOfLines={1}
                style={{ fontWeight: active ? '700' : '500' }}
                color={active ? theme['q-accent-text'] : theme['q-text-secondary']}
              >
                {t(source == 'tx' ? 'setting_music_account_qq' : source == 'kg' ? 'setting_music_account_kugou' : 'setting_music_account_netease')}
              </Text>
            </Button>
          )
        })}
      </View>
      <View style={wide && styles.wideFeature}>
      <Button accessibilityLabel={t('search_daily_open')} style={[styles.feature, wide && styles.wideSummary]} onPress={() => { setDetailVisible(true) }}>
        <View style={[styles.mosaic, { borderColor: theme['q-outline'] }]}>
          {[0, 1, 2, 3].map(index => <View key={index} style={styles.tile}>{renderCover(list[index])}</View>)}
          <View style={{ ...styles.dateBadge, backgroundColor: theme['c-content-background'], borderColor: theme['q-outline'] }}>
            <Text size={21} style={styles.title} color={theme['q-accent-text']}>{new Date().getDate().toString().padStart(2, '0')}</Text>
          </View>
        </View>
        <View style={styles.titleContent}>
          <View style={styles.eyebrowRow}>
            <View style={[styles.eyebrowPill, { backgroundColor: theme['q-surface-tint'] }]}>
              <Text size={10} style={styles.eyebrow} color={theme['q-accent-text']}>
                {list.length ? `DAILY MIX · ${list.length}` : 'DAILY MIX'}
              </Text>
            </View>
          </View>
          <Text size={22} style={styles.title} color={theme['q-text-primary']}>{t('search_daily_recommend')}</Text>
          <Text size={12} style={styles.subtitle} color={theme['q-text-secondary']} numberOfLines={2}>{sourceLabel}</Text>
          <Text size={12} style={styles.openHint} color={theme['q-accent-text']}>{t('search_daily_open')} ›</Text>
        </View>
      </Button>
      <View style={wide && styles.wideActions}>
      {(!connectedMap[provider] || result?.reason) ? (
        <Button
          onPress={(!connectedMap[provider] || result?.reason == 'login_required') ? openAccount : () => { setSettingsVisible(true) }}
          style={[styles.accountBanner, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}
        >
          <Icon accessible={false} name="user" rawSize={13} color={theme['q-accent-text']} />
          <Text size={11.5} color={theme['q-text-secondary']} style={styles.accountBannerText} numberOfLines={1}>
            {t((!connectedMap[provider] || result?.reason == 'login_required')
              ? 'daily_fallback_login'
              : result?.reason == 'official_unavailable' && result.kind == 'radar'
                ? 'daily_radar_fallback'
                : 'daily_fallback_unavailable')}
          </Text>
          <Text size={11.5} color={theme['q-accent-text']} style={{ fontWeight: '600' }}>
            {(!connectedMap[provider] || result?.reason == 'login_required') ? '去登录 ›' : '设置 ›'}
          </Text>
        </Button>
      ) : null}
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
      <DailySettings visible={settingsVisible} provider={provider} onClose={() => { setSettingsVisible(false) }} onChanged={refresh} onLogin={openAccount} />
      <Modal visible={detailVisible} animationType="slide" onRequestClose={() => { setDetailVisible(false) }}>
        <ModalBackHandler onBack={() => { setDetailVisible(false) }} />
        <SafeAreaView style={{ flex: 1, backgroundColor: theme['c-content-background'] }}>
          <View style={styles.detailHeader}>
            <Button accessibilityLabel={t('back')} style={styles.closeButton} onPress={() => { setDetailVisible(false) }}>
              <Text size={28} color={theme['q-text-primary']}>‹</Text>
            </Button>
            <View style={styles.titleContent}><Text size={20} color={theme['q-text-primary']}>{t('search_daily_recommend')}</Text><Text size={11} color={theme['q-text-secondary']}>{sourceLabel}</Text></View>
            <Button disabled={!list.length || startingPlayback} style={styles.closeButton} accessibilityLabel={t(playingDaily && isPlay ? 'pause' : 'search_daily_recommend_play')} onPress={() => { if (playingDaily) togglePlay(); else void handlePlay() }}>
              <Icon name={playingDaily && isPlay ? 'pause' : 'play'} rawSize={22} color={theme['q-accent-text']} />
            </Button>
          </View>
          <FlatList
            data={list}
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
          <PlayerBar onOpenDetail={openPlayDetail} />
        </SafeAreaView>
      </Modal>
    </View>
    <DiscoveryPlaylists key={provider} provider={provider} />
    </>
  )
}

const styles = createStyle({
  providerTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    marginBottom: 14,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  providerChip: {
    flex: 1,
    minWidth: 0,
    minHeight: 34,
    paddingHorizontal: 6,
    borderRadius: 17,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 5,
  },
  accountBanner: {
    marginTop: 12,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  accountBannerText: {
    flex: 1,
    minWidth: 0,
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
    width: 114,
    height: 114,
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
    alignSelf: 'flex-start',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  eyebrow: { letterSpacing: 1.1, fontWeight: '800' },
  openHint: { marginTop: 8, fontWeight: '600' },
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
