import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, AppState, FlatList, Keyboard, StyleSheet, useWindowDimensions, View } from 'react-native'
import PageContent from '@/components/PageContent'
import StatusBar from '@/components/common/StatusBar'
import Text from '@/components/common/Text'
import Button from '@/components/common/Button'
import IconButton from '@/components/common/IconButton'
import Input from '@/components/common/Input'
import { Icon } from '@/components/common/Icon'
import SongListRow from '@/components/SongListRow'
import FloatingPlayerDock, { DockSpacer } from '@/components/player/FloatingPlayerDock'
import { useDockInset } from '@/components/common/DockInset'
import ConfirmAlert, { type ConfirmAlertType } from '@/components/common/ConfirmAlert'
import MusicAddModal, { type MusicAddModalType } from '@/components/MusicAddModal'
import SongMenuSheet, { type SongMenuActionItem } from '@/components/SongMenuSheet'
import { playHistory } from '@/core/playHistory'
import { resolveOfflinePlayback, subscribeOfflineDownloads } from '@/core/music/offlinePlayback'
import { historyRows, historyTime, historyViews, type HistoryView } from '@/utils/playHistory'
import { playFromPage, playAllFromPage } from '@/core/player/selection'
import { addTempPlayList } from '@/core/player/tempPlayList'
import { handleDislikeMusic, handleShare, handleShowMusicSourceDetail } from '@/components/OnlineList/listAction'
import { usePlayMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { useStatusbarHeight } from '@/store/common/hook'
import { useMotion } from '@/utils/useMotion'
import { useBackHandler } from '@/utils/hooks/useBackHandler'
import { Q_UI } from '@/theme/ui'
import { pop, useNavigationComponentDidAppear, useNavigationComponentDidDisappear } from '@/navigation'
import { toast } from '@/utils/tools'
import { filterTracks } from '@/utils/filterTracks'
import { buildAndroidSongMenus } from '@/utils/songMenu'

type FileKind = 'play_history_local' | 'play_history_downloaded' | 'play_history_cached'
interface Removal { name: string, restore: () => Promise<void> }

const pad = (value: number) => String(value).padStart(2, '0')
const formatPlayedTime = (timestamp: number, t: ReturnType<typeof useI18n>) => {
  const date = new Date(timestamp)
  const now = new Date()
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const year = now.getFullYear() === date.getFullYear() ? '' : `${date.getFullYear()}/`
  if (date.toDateString() === now.toDateString()) return `${t('play_history_today')} ${time}`
  now.setDate(now.getDate() - 1)
  if (date.toDateString() === now.toDateString()) return `${t('play_history_yesterday')} ${time}`
  return `${year}${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${time}`
}

const HistoryUndo = ({ name, onUndo }: { name: string, onUndo: () => void }) => {
  const inset = useDockInset()
  const theme = useTheme()
  const t = useI18n()
  return <View accessibilityLiveRegion="polite" style={[styles.undoBar, {
    bottom: inset + 12, backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'],
  }]}>
    <Text size={13} style={styles.undoText} color={theme['q-text-primary']} numberOfLines={1}>{t('play_history_removed', { name })}</Text>
    <Button onPress={onUndo} accessibilityLabel={t('play_history_undo')} style={styles.undoButton}>
      <Text size={14} style={styles.segmentActiveText} color={theme['q-accent-text']}>{t('play_history_undo')}</Text>
    </Button>
  </View>
}

export default ({ componentId }: { componentId: string }) => {
  const theme = useTheme()
  const t = useI18n()
  const motion = useMotion()
  const statusBarHeight = useStatusbarHeight()
  const { musicInfo: currentMusic } = usePlayMusicInfo()
  const isShowAlbumName = useSettingValue('list.isShowAlbumName')
  const [entries, setEntries] = useState(playHistory.snapshot().entries)
  const [view, setView] = useState<HistoryView>('play_history_recent')
  const ranked = view === 'play_history_rank'
  const offline = view === 'play_history_offline'
  const unplayed = view === 'play_history_unplayed'
  const [available, setAvailable] = useState<Map<string, FileKind> | null>(null)
  const [lastRemoval, setLastRemoval] = useState<Removal | null>(null)
  useEffect(() => {
    if (!lastRemoval) return
    const timer = setTimeout(() => { setLastRemoval(null) }, 6000)
    return () => { clearTimeout(timer) }
  }, [lastRemoval])
  const [refreshing, setRefreshing] = useState(false)
  const [revision, setRevision] = useState(0)
  const refreshOffline = () => { setRevision(value => value + 1) }
  const viewIndex = historyViews.indexOf(view)
  const { width, fontScale } = useWindowDimensions()
  const compact = width / Math.max(fontScale, 1) < 440
  const [query, setQuery] = useState<string | null>(null)
  const closeSearch = useCallback(() => {
    Keyboard.dismiss()
    setQuery(null)
  }, [])
  const [segmentWidth, setSegmentWidth] = useState(0)
  const segmentProgress = useRef(new Animated.Value(0)).current
  const confirmRef = useRef<ConfirmAlertType>(null)
  const [clearFailuresOnly, setClearFailuresOnly] = useState(false)
  const addRef = useRef<MusicAddModalType>(null)
  const [menuTrack, setMenuTrack] = useState<LX.Music.MusicInfo | null>(null)
  const [menuVisible, setMenuVisible] = useState(false)
  const visible = useRef(true)
  useNavigationComponentDidAppear(componentId, useCallback(() => { visible.current = true }, []))
  useNavigationComponentDidDisappear(componentId, useCallback(() => { visible.current = false }, []))
  const searching = query !== null
  useBackHandler(useCallback(() => {
    if (!visible.current || !searching || menuVisible) return false
    closeSearch()
    return true
  }, [searching, menuVisible, closeSearch]))
  const openMenu = (track: LX.Music.MusicInfo) => {
    setMenuTrack(track)
    setMenuVisible(true)
  }
  const menuItems = useMemo(() => {
    if (!menuTrack) return []
    return buildAndroidSongMenus({
      t,
      control: {
        musicSourceDetail: menuTrack.source != 'local',
        dislike: true,
        remove: true,
      },
      includeDownload: false,
      includeMusicSourceDetail: menuTrack.source != 'local',
      includeRemove: true,
    }).map(item => item.action == 'remove' ? { ...item, label: t(unplayed ? 'play_history_dismiss_failure' : 'play_history_remove') } : item)
  }, [menuTrack, t, unplayed])
  const run = (action: Promise<void>) => { void action.catch(() => { toast(t('play_history_failed')) }) }

  useEffect(() => {
    const unsubscribe = playHistory.subscribe(() => { setEntries(playHistory.snapshot().entries) })
    run(playHistory.load())
    return unsubscribe
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    segmentProgress.stopAnimation()
    if (motion) Animated.spring(segmentProgress, { toValue: viewIndex, ...Q_UI.motion.settle, overshootClamping: true, useNativeDriver: true }).start()
    else segmentProgress.setValue(viewIndex)
    return () => { segmentProgress.stopAnimation() }
  }, [motion, viewIndex, segmentProgress])

  useEffect(() => {
    if (!offline) return
    const unsubscribe = subscribeOfflineDownloads(refreshOffline)
    const listener = AppState.addEventListener('change', state => { if (state == 'active') refreshOffline() })
    return () => { unsubscribe(); listener.remove() }
  }, [offline])

  useEffect(() => {
    if (!offline) { setAvailable(null); setRefreshing(false); return }
    const controller = new AbortController()
    const tracks = historyRows(entries, 'play_history_offline').map(entry => entry.track)
    void resolveOfflinePlayback(tracks, controller.signal).then(files => {
      if (controller.signal.aborted) return
      const seen = new Set<string>()
      const keys = new Map<string, FileKind>()
      for (const track of tracks) {
        const file = files.get(track)
        if (!file || seen.has(file.url)) continue
        seen.add(file.url)
        keys.set(`${track.source}:${track.id}`, track.source === 'local' ? 'play_history_local' : file.isFromCache ? 'play_history_cached' : 'play_history_downloaded')
      }
      setAvailable(keys)
    }).catch(() => { if (!controller.signal.aborted) setAvailable(new Map()) })
      .finally(() => { if (!controller.signal.aborted) setRefreshing(false) })
    return () => { controller.abort() }
  }, [offline, entries, revision])

  const orderedRows = useMemo(() => {
    const list = historyRows(entries, view)
    const matching = offline ? list.filter(({ track }) => available?.has(`${track.source}:${track.id}`)) : list
    return matching.map((entry, index) => ({
      ...entry,
      failedAt: offline ? undefined : entry.failedAt,
      fileKind: offline ? available?.get(`${entry.track.source}:${entry.track.id}`) : undefined,
      rank: index + 1,
      key: `${entry.track.source}:${entry.track.id}`,
    }))
  }, [entries, view, offline, available])

  const rows = useMemo(() => filterTracks(orderedRows, query ?? '', row => row.track), [orderedRows, query])
  const forPlayback = (track: LX.Music.MusicInfo): LX.Music.MusicInfo => offline ? { ...track, offlinePlayback: true } : track
  const queue = () => rows.map(row => forPlayback(row.track))
  const playRow = (index: number) => { run(playFromPage('play-history', queue(), index, offline)) }
  const listRef = useRef<FlatList<typeof rows[number]>>(null)
  const filtered = !!query?.trim()
  const maxPlayCount = orderedRows[0]?.playCount || 1
  const thumbWidth = Math.max(0, (segmentWidth - 6 - 2 * StyleSheet.hairlineWidth) / historyViews.length)
  const playLabel = t(filtered ? 'play_history_play_results' : 'play_all')
  const emptyLabel = !entries.length ? 'play_history_empty' : offline && available == null ? 'loading' : filtered ? 'play_history_search_empty'
    : offline ? 'play_history_offline_empty'
      : ranked ? 'play_history_rank_empty' : view === 'play_history_rediscover' ? 'play_history_rediscover_empty' : 'play_history_unplayed_empty'

  return <PageContent>
    <StatusBar />
    <View style={[styles.headerSurface, { paddingTop: statusBarHeight, backgroundColor: theme['q-surface-raised'], borderBottomColor: theme['q-outline'] }]}>
      <View style={styles.header}>
        <IconButton
          accessibilityLabel={t('back')}
          name="chevron-left"
          iconSize={22}
          size={48}
          iconColor={theme['q-text-primary']}
          onPress={() => { if (query !== null) closeSearch(); else void pop(componentId) }}
        />
        {query !== null ? <>
          <Input autoFocus clearBtn disableFullscreenUI value={query} onChangeText={text => {
            setQuery(text)
            listRef.current?.scrollToOffset({ offset: 0, animated: false })
          }} accessibilityLabel={t('track_search_hint')} placeholder={t('track_search_hint')} returnKeyType="search" containerStyle={styles.searchInput} />
          <View style={[styles.countBadge, styles.searchCountBadge, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
            <Text size={11} style={styles.countBadgeText} color={theme['q-accent-text']}>{rows.length}</Text>
          </View>
        </> : <><View style={styles.titleWrap}>
          <Text size={20} style={styles.title} color={theme['q-text-primary']} numberOfLines={1}>{t('play_history_title')}</Text>
          {entries.length > 0 && (!offline || available) ? <View style={[styles.countBadge, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
            <Text size={11} style={styles.countBadgeText} color={theme['q-accent-text']}>{orderedRows.length}</Text>
          </View> : null}
        </View>
        {entries.length > 0 && <IconButton name="search-2" accessibilityLabel={t('track_search_hint')} size={44} iconSize={20} iconColor={theme['q-text-secondary']} onPress={() => { setQuery('') }} />}
        {(unplayed || view === 'play_history_recent') && orderedRows.length > 0 && <Button pressScale={0.96} onPress={() => {
          setClearFailuresOnly(unplayed)
          confirmRef.current?.setVisible(true)
        }} style={styles.clearBtn}>
          <Text size={13} style={styles.clearBtnText} color={theme['q-text-secondary']} numberOfLines={1} adjustsFontSizeToFit>{t(unplayed ? 'play_history_clear_unplayed' : 'play_history_clear')}</Text>
        </Button>}</>}
      </View>
    </View>

    <FloatingPlayerDock><View style={styles.contentWrap}>
      {entries.length > 0 ? <View style={styles.toolbar}>
        <View
          accessibilityRole="tablist"
          onLayout={event => { setSegmentWidth(event.nativeEvent.layout.width) }}
          style={[styles.segmented, { backgroundColor: theme.isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(28, 30, 32, 0.04)', borderColor: theme['q-outline'] }]}
        >
          {thumbWidth > 0 ? <Animated.View
            pointerEvents="none"
            style={[styles.segmentThumb, {
              width: thumbWidth,
              backgroundColor: theme['q-surface-tint'],
              borderColor: theme.isDark ? 'rgba(255, 255, 255, 0.14)' : theme['q-outline'],
              transform: [{ translateX: Animated.add(3, Animated.multiply(segmentProgress, thumbWidth)) }],
            }]}
          /> : null}
          {historyViews.map(key => <Button
            key={key}
            pressScale={0.97}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === key }}
            style={styles.segmentBtn}
            onPress={() => { if (offline && key === view) refreshOffline(); else setView(key) }}
          >
            <Text size={12.5} style={view === key ? styles.segmentActiveText : styles.segmentText} color={view === key ? theme['q-accent-text'] : theme['q-text-secondary']} numberOfLines={1} adjustsFontSizeToFit>{t(key)}</Text>
          </Button>)}
        </View>
        <Button
          pressScale={0.96}
          disabled={!rows.length}
          accessibilityLabel={playLabel}
          style={[styles.playAll, compact && styles.compactPlayAll, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'], opacity: rows.length ? 1 : 0.45 }]}
          onPress={() => { run(playAllFromPage('play-history', queue(), offline)) }}
        >
          <Icon accessible={false} name="play-outline" size={16} color={theme['q-accent-text']} />
          {!compact && <Text size={13} style={styles.playAllText} color={theme['q-accent-text']} numberOfLines={1}>{playLabel}</Text>}
        </Button>
      </View> : null}

      <FlatList
        ref={listRef}
        data={rows}
        refreshing={offline && refreshing}
        onRefresh={offline ? () => { setRefreshing(true); refreshOffline() } : undefined}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        key={view}
        keyExtractor={item => item.key}
        contentContainerStyle={[styles.listContent, !rows.length && styles.emptyContainer]}
        ListFooterComponent={DockSpacer}
        ListEmptyComponent={<View style={styles.empty}>
          <View style={[styles.emptyIconWrap, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
            <Icon name={filtered && entries.length ? 'search-2' : 'music_time'} size={28} color={theme['q-accent-text']} />
          </View>
          <Text size={14} style={styles.emptyText} color={theme['q-text-secondary']}>{t(emptyLabel)}</Text>
        </View>}
        renderItem={({ item, index }) => {
          const playing = item.failedAt == null && !!currentMusic && !('progress' in currentMusic) && currentMusic.id == item.track.id && currentMusic.source == item.track.source
          const showMenu = () => { openMenu(item.track) }
          return <SongListRow
            item={item.track}
            ordinal={item.rank}
            active={playing}
            ranked={ranked}
            isShowAlbumName={isShowAlbumName}
            onPress={() => { playRow(index) }}
            onLongPress={showMenu}
            onMore={showMenu}
          >
            {ranked
              ? <View style={styles.rankRight}>
                  <Text size={11} style={styles.countLabel} numberOfLines={1} color={theme['q-text-secondary']}>{t('play_history_count', { count: item.playCount })}</Text>
                  <View style={[styles.meterTrack, { backgroundColor: theme['q-outline'] }]}>
                    <View style={[styles.meterFill, { width: `${Math.max(8, Math.round((item.playCount / maxPlayCount) * 100))}%`, backgroundColor: theme['q-accent'] }]} />
                  </View>
                </View>
              : <View style={styles.timeColumn}>
                  {item.failedAt != null && <View style={[styles.unplayedPill, {
                    backgroundColor: theme.isDark ? 'rgba(251, 191, 36, 0.14)' : 'rgba(180, 83, 9, 0.09)',
                    borderColor: theme.isDark ? 'rgba(251, 191, 36, 0.24)' : 'rgba(180, 83, 9, 0.18)',
                  }]}>
                    <Icon accessible={false} name="available_updates" rawSize={10} color={theme['q-warning-text']} />
                    <Text size={10.5} style={styles.unplayedText} color={theme['q-warning-text']} numberOfLines={1}>{t('play_history_unplayed')}</Text>
                  </View>}
                  {item.fileKind && <Text size={11} style={styles.unplayedText} color={theme['q-accent-text']} numberOfLines={1}>{t(item.fileKind)}</Text>}
                  <Text size={11} style={styles.timeText} numberOfLines={1} color={theme['q-text-secondary']} adjustsFontSizeToFit>{formatPlayedTime(historyTime(item), t)}</Text>
                </View>}
          </SongListRow>
        }}
      />
      {lastRemoval && <HistoryUndo name={lastRemoval.name} onUndo={() => {
        setLastRemoval(null)
        run(lastRemoval.restore())
      }} />}
    </View></FloatingPlayerDock>
    <MusicAddModal ref={addRef} />
    <SongMenuSheet
      visible={menuVisible}
      musicInfo={menuTrack}
      menus={menuItems}
      onClose={() => { setMenuVisible(false) }}
      onClosed={() => { setMenuTrack(null) }}
      onSelect={(item: SongMenuActionItem) => {
        if (!menuTrack) return
        const track = menuTrack
        switch (item.action) {
          case 'play': {
            const index = rows.findIndex(row => row.track.source == track.source && row.track.id == track.id)
            if (index >= 0) playRow(index)
            break
          }
          case 'playNext':
            addTempPlayList([{ listId: '', musicInfo: forPlayback(track), isTop: true }])
            break
          case 'playLater':
            addTempPlayList([{ listId: '', musicInfo: forPlayback(track) }])
            break
          case 'add':
            addRef.current?.show({ musicInfo: track, listId: '', isMove: false })
            break
          case 'copyName':
            handleShare(track as LX.Music.MusicInfoOnline)
            break
          case 'musicSourceDetail':
            if (track.source != 'local') void handleShowMusicSourceDetail(track)
            break
          case 'dislike':
            void handleDislikeMusic(track as LX.Music.MusicInfoOnline)
            break
          case 'remove':
            run(playHistory.remove(track, unplayed).then(restore => {
              if (restore) setLastRemoval({ name: track.name, restore })
            }))
            break
        }
      }}
    />
    <ConfirmAlert ref={confirmRef} text={t(clearFailuresOnly ? 'play_history_clear_unplayed_confirm' : 'play_history_clear_confirm')} onConfirm={() => {
      confirmRef.current?.setVisible(false)
      run((clearFailuresOnly ? playHistory.clearUnplayed() : playHistory.clear()).then(() => { setLastRemoval(null) }))
    }} />
  </PageContent>
}

const styles = StyleSheet.create({
  headerSurface: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  header: {
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 8,
    minHeight: 56,
    gap: 4,
  },
  titleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    flexShrink: 1,
    fontWeight: '700',
  },
  countBadge: {
    minWidth: 24,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
  },
  searchCountBadge: {
    marginLeft: 6,
    marginRight: 4,
  },
  countBadgeText: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  clearBtn: {
    minHeight: 40,
    maxWidth: '38%',
    paddingHorizontal: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearBtnText: {
    fontWeight: '500',
  },
  contentWrap: {
    flex: 1,
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
  },
  undoBar: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '92%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 4,
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    elevation: 6,
  },
  undoText: { flexShrink: 1 },
  undoButton: {
    minHeight: 44,
    minWidth: 52,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
  },
  segmented: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segmentThumb: {
    position: 'absolute',
    left: 0,
    top: 3,
    bottom: 3,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  segmentText: {
    fontWeight: '500',
  },
  segmentActiveText: {
    fontWeight: '700',
  },
  playAll: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  compactPlayAll: {
    width: 44,
    paddingHorizontal: 0,
    justifyContent: 'center',
  },
  playAllText: {
    fontWeight: '600',
  },
  listContent: {
    paddingTop: 4,
    paddingBottom: 24,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 36,
    gap: 14,
  },
  emptyIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    textAlign: 'center',
    lineHeight: 21,
  },
  rankRight: {
    width: 72,
    alignItems: 'flex-end',
    gap: 5,
    flexShrink: 0,
  },
  countLabel: {
    fontVariant: ['tabular-nums'],
  },
  meterTrack: {
    width: '100%',
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  meterFill: {
    height: '100%',
    borderRadius: 999,
  },
  timeColumn: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 4,
    maxWidth: '42%',
    flexShrink: 0,
  },
  unplayedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  unplayedText: {
    fontWeight: '600',
  },
  timeText: {
    fontVariant: ['tabular-nums'],
  },
})
