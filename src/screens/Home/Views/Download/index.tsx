import DownloadLocationEntry from '@/components/DownloadLocationEntry'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Animated, Easing, FlatList, Keyboard, ScrollView, StyleSheet, View } from 'react-native'

import Text from '@/components/common/Text'
import Badge from '@/components/common/Badge'
import Button from '@/components/common/Button'
import IconButton from '@/components/common/IconButton'
import Input from '@/components/common/Input'
import TrackArtwork from '@/components/TrackArtwork'
import SourceLogo from '@/components/SourceLogo'
import { Icon } from '@/components/common/Icon'
import { ActivePlayingWave } from '@/components/player/PlayingWave'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { createStyle, toast } from '@/utils/tools'
import { getDownloadTasks, subscribeDownloadTasks } from '@/core/download/store'
import { cancelDownload, deleteDownloadTask, retryDownload } from '@/core/download/worker'
import { sizeFormate } from '@/utils'
import { createTrackMatcher } from '@/utils/filterTracks'
import { playDownloadTask, playAllDownloads } from '@/core/download/play'
import type { DownloadTaskInfo } from '@/core/download/types'
import { QUALITY_BADGE } from '@/config/constant'
import { useMotion } from '@/utils/useMotion'
import { useBackHandler } from '@/utils/hooks/useBackHandler'
import { setNavActiveId } from '@/core/common'
import commonState from '@/store/common/state'
import { useDockInset } from '@/components/common/DockInset'
import { useIsPlay, usePlayMusicInfo } from '@/store/player/hook'

const filters = ['all', 'active', 'completed', 'error'] as const
type Filter = typeof filters[number]
const downloadMatcher = (query: string) => {
  const matches = createTrackMatcher(query)
  if (!matches) return null
  // 下载进度只替换变化的任务，未变化的条目不重复拼接并匹配搜索文本。
  const cache = new WeakMap<DownloadTaskInfo, boolean>()
  return (task: DownloadTaskInfo) => {
    const found = cache.get(task)
    if (found !== undefined) return found
    const result = matches(task.musicInfo)
    cache.set(task, result)
    return result
  }
}
const groupDownloads = (all: DownloadTaskInfo[]) => {
  const groups: Record<Filter, DownloadTaskInfo[]> = { all, active: [], completed: [], error: [] }
  for (const task of all) {
    const key = task.status == 'waiting' || task.status == 'run' ? 'active' : task.status
    groups[key].push(task)
  }
  return groups
}

const TaskItem = memo(({ task, busy, playing, playDisabled, onPlay, onDelete, onRetry }: {
  task: DownloadTaskInfo
  busy: boolean
  playing: boolean
  playDisabled: boolean
  onPlay: (id: string) => Promise<void>
  onDelete: (task: DownloadTaskInfo) => void
  onRetry: (task: DownloadTaskInfo) => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const motion = useMotion()
  const progress = Number.isFinite(task.progress) ? Math.max(0, Math.min(100, Math.round(task.progress))) : 0
  const progressAnim = useRef(new Animated.Value(progress)).current

  useEffect(() => {
    progressAnim.stopAnimation()
    if (motion && task.status == 'run') {
      Animated.timing(progressAnim, {
        toValue: progress,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start()
    } else {
      progressAnim.setValue(progress)
    }
    return () => { progressAnim.stopAnimation() }
  }, [motion, progress, progressAnim, task.status])

  const statusText = useMemo(() => {
    switch (task.status) {
      case 'waiting':
        return t('download_status_waiting')
      case 'run':
        if (task.saving) return t('download_saving')
        return [task.total > 0 ? `${progress}%` : sizeFormate(task.downloaded), task.speed].filter(Boolean).join(' · ')
      case 'error':
        return task.reason ? t(task.reason) : task.statusText || t('download_status_error')
      case 'completed':
        return task.downloaded ? `${t('download_status_completed')} · ${sizeFormate(task.downloaded)}` : t('download_status_completed')
      default:
        return ''
    }
  }, [task, progress, t])

  const statusColor = task.status == 'error'
    ? theme['q-warning-text']
    : task.status == 'run' || (task.status == 'completed' && playing)
      ? theme['q-accent-text']
      : theme['q-text-secondary']
  const statusBg = task.status == 'error'
    ? (theme.isDark ? 'rgba(251, 191, 36, 0.14)' : 'rgba(180, 83, 9, 0.09)')
    : task.status == 'run'
      ? theme['q-surface-tint']
      : task.status == 'completed'
        ? (theme.isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(28, 30, 32, 0.045)')
        : 'transparent'

  return (
    <View style={[styles.item, {
      backgroundColor: playing ? theme['q-surface-tint'] : theme['q-surface-raised'],
      borderColor: playing ? theme['q-accent'] : theme['q-outline'],
      borderWidth: playing ? 1 : StyleSheet.hairlineWidth,
    }]}>
      {playing ? <View pointerEvents="none" style={[styles.playingRail, { backgroundColor: theme['q-accent'] }]} /> : null}
      <View style={[styles.coverWrap, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
        <TrackArtwork item={task.musicInfo} style={styles.cover} />
      </View>
      <View style={styles.itemInfo}>
        <View style={styles.titleLine}>
          <Text numberOfLines={2} size={14} style={[styles.itemTitle, playing && styles.playingTitle]} color={playing ? theme['q-accent-text'] : theme['q-text-primary']}>{task.musicInfo.name}</Text>
          {playing ? <ActivePlayingWave size={12} color={theme['q-accent-text']} style={styles.inlineWave} /> : null}
        </View>
        <View style={styles.itemSub}>
          <SourceLogo source={task.musicInfo.source} size={13} />
          <Text numberOfLines={1} size={11.5} style={styles.singerText} color={theme['q-text-secondary']}>{task.musicInfo.singer}</Text>
          <Badge type={task.quality == 'flac' || task.quality == 'flac24bit' ? 'normal' : 'secondary'}>{QUALITY_BADGE[task.quality]}</Badge>
        </View>
        {
          task.status == 'run'
            ? (
              <View accessibilityRole="progressbar" accessibilityLabel={t('download')} accessibilityValue={{ min: 0, max: 100, now: progress }} style={[styles.progressTrack, { backgroundColor: theme.isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(28, 30, 32, 0.08)' }]}>
                <Animated.View style={[styles.progressFill, { width: progressAnim.interpolate({ inputRange: [0, 100], outputRange: ['0%', '100%'], extrapolate: 'clamp' }), backgroundColor: theme['q-accent'] }]} />
              </View>
              )
            : null
        }
        <View style={styles.statusRow}>
          <View style={[styles.statusPill, { backgroundColor: statusBg, paddingHorizontal: statusBg == 'transparent' ? 0 : 7, paddingVertical: statusBg == 'transparent' ? 0 : 2 }]}>
            {task.status == 'completed' && !busy ? <Icon accessible={false} name="check" rawSize={10} color={statusColor} /> : null}
            {task.status == 'waiting' && !busy ? <Icon accessible={false} name="music_time" rawSize={10} color={statusColor} /> : null}
            {task.status == 'run' && !busy ? <View style={[styles.statusDot, { backgroundColor: statusColor }]} /> : null}
            {task.status == 'error' && !busy ? <Icon accessible={false} name="available_updates" rawSize={10} color={statusColor} /> : null}
            <Text size={10.5} numberOfLines={2} color={statusColor} style={styles.statusText}>{busy ? t('loading') : statusText}</Text>
          </View>
        </View>
      </View>
      <View style={styles.itemActions}>
        {task.status == 'completed' ? <IconButton size={38} iconSize={17} radius={12} name={playing ? 'pause' : 'play'} accessibilityLabel={t(playing ? 'pause' : 'download_play_local')} selected={playing} variant="tonal" disabled={busy || playDisabled} onPress={() => { void onPlay(task.id) }} /> : null}
        {
          task.status == 'error'
            ? (
              <IconButton size={38} iconSize={17} radius={12} name="available_updates" accessibilityLabel={t('download_retry')} variant="outlined" iconColor={theme['q-accent-text']} disabled={busy} onPress={() => { onRetry(task) }} />
              )
            : null
        }
        {
          task.status == 'run'
            ? <IconButton size={38} iconSize={17} radius={12} name="close" accessibilityLabel={t('download_cancel')} disabled={busy || task.saving} onPress={() => { cancelDownload(task.id) }} />
            : (
              <IconButton size={38} iconSize={17} radius={12} name="close" accessibilityLabel={t('download_remove_record')} iconColor={theme['q-text-secondary']} disabled={busy} onPress={() => { onDelete(task) }} />
              )
        }
      </View>
    </View>
  )
})

export default () => {
  const dockInset = useDockInset()
  const theme = useTheme()
  const t = useI18n()
  const [tasks, setTasks] = useState<DownloadTaskInfo[]>(getDownloadTasks)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState<string | null>(null)
  const search = query?.trim() ?? ''
  const matches = useMemo(() => downloadMatcher(search), [search])
  const groups = useMemo(() => groupDownloads(matches ? tasks.filter(matches) : tasks), [tasks, matches])
  const visibleTasks = groups[filter]
  const noMatches = !!search && !groups.all.length
  const canPlay = (filter == 'all' || filter == 'completed') && groups.completed.length > 0
  const canRetry = (filter == 'all' || filter == 'error') && groups.error.length > 0
  const listRef = useRef<FlatList<DownloadTaskInfo>>(null)
  const changeQuery = useCallback((value: string | null) => {
    setQuery(value)
    listRef.current?.scrollToOffset({ offset: 0, animated: false })
  }, [])
  const closeSearch = useCallback(() => {
    Keyboard.dismiss()
    changeQuery(null)
  }, [changeQuery])
  const { musicInfo } = usePlayMusicInfo()
  const isPlay = useIsPlay()
  const currentPath = musicInfo && !('progress' in musicInfo) && musicInfo.source == 'local' ? musicInfo.meta.filePath : null
  const [busyIds, setBusyIds] = useState<string[]>([])
  const pendingIds = useRef(new Set<string>())
  const [playingId, setPlayingId] = useState<string | null>(null)
  const playPending = useRef(false)
  const retryPending = useRef(false)
  const handleRetry = useCallback((target: string | DownloadTaskInfo[], quality?: LX.Quality) => {
    if (retryPending.current) return
    retryPending.current = true
    void retryDownload(target, quality).then(result => {
      if (result === 'duplicate') toast(t('download_already_added'))
    }).catch(() => { toast(t('download_selection_failed')) }).finally(() => { retryPending.current = false })
  }, [t])
  const retryOne = useCallback((task: DownloadTaskInfo) => {
    if (task.musicInfo.source == 'bi' || task.requestedQuality == '128k' ||
      (task.reason != 'download_no_url' && task.reason != 'download_quality_unavailable' && task.reason != 'download_invalid_response')) {
      handleRetry(task.id)
      return
    }
    Alert.alert(t('download_retry'), task.musicInfo.name, [
      { text: t('cancel'), style: 'cancel' },
      { text: t('play_detail_quality_standard'), onPress: () => { handleRetry(task.id, '128k') } },
      { text: QUALITY_BADGE[task.requestedQuality], onPress: () => { handleRetry(task.id) } },
    ])
  }, [handleRetry, t])
  const handlePlay = useCallback(async(target: string | DownloadTaskInfo[]) => {
    const id = typeof target == 'string' ? target : 'all'
    if (playPending.current || pendingIds.current.has(id)) return
    playPending.current = true
    pendingIds.current.add(id)
    setPlayingId(id)
    setBusyIds([...pendingIds.current])
    try {
      if (typeof target == 'string') await playDownloadTask(target)
      else await playAllDownloads(target)
    } catch (err) {
      const key = err instanceof Error && (err.message == 'download_play_missing' || err.message == 'storage_all_files_unconfirmed') ? err.message : 'download_play_failed'
      toast(t(key))
    } finally {
      playPending.current = false
      pendingIds.current.delete(id)
      setPlayingId(null)
      setBusyIds([...pendingIds.current])
    }
  }, [t])
  const removeTask = useCallback(async(taskId: string, deleteFile: boolean) => {
    if (pendingIds.current.has(taskId)) return
    pendingIds.current.add(taskId)
    setBusyIds([...pendingIds.current])
    try {
      await deleteDownloadTask(taskId, deleteFile)
    } catch {
      toast(t('download_remove_failed'))
    } finally {
      pendingIds.current.delete(taskId)
      setBusyIds([...pendingIds.current])
    }
  }, [t])
  const handleDelete = useCallback((task: DownloadTaskInfo) => {
    if (pendingIds.current.has(task.id)) return
    if (!task.filePath) { void removeTask(task.id, false); return }
    Alert.alert(t('download_remove_record'), t('download_remove_tip', { name: task.musicInfo.name }), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('download_remove_record'), onPress: () => { void removeTask(task.id, false) } },
      { text: t('download_remove_file'), style: 'destructive', onPress: () => { void removeTask(task.id, true) } },
    ])
  }, [removeTask, t])
  const searching = query != null
  useBackHandler(useCallback(() => {
    if (commonState.navActiveId != 'download' || Object.keys(commonState.componentIds).length != 1) return false
    if (searching) { closeSearch(); return true }
    setNavActiveId('nav_love')
    return true
  }, [searching, closeSearch]))

  useEffect(() => {
    const unsubscribe = subscribeDownloadTasks(setTasks)
    return unsubscribe
  }, [])

  return (
    <View style={{ ...styles.container, backgroundColor: theme['c-main-background'] }}>
      <View style={styles.content}>
        <View style={styles.heading}>
          {query == null ? <>
            <View style={styles.location}><DownloadLocationEntry /></View>
            {!!tasks.length && <IconButton name="search-2" accessibilityLabel={t('track_search_hint')} size={44} iconSize={20} iconColor={theme['q-text-secondary']} onPress={() => { setQuery('') }} />}
          </> : <>
            <Input
              autoFocus clearBtn disableFullscreenUI value={query} onChangeText={changeQuery} returnKeyType="search"
              accessibilityLabel={t('track_search_hint')} placeholder={t('track_search_hint')}
              clearButtonAccessibilityLabel={t('download_search_clear')} containerStyle={styles.searchField}
            />
            <Button onPress={closeSearch} style={styles.cancel}><Text size={13} color={theme['q-accent-text']}>{t('cancel')}</Text></Button>
          </>}
        </View>
        <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={styles.filterBar} contentContainerStyle={styles.filters}>
          {filters.map(key => {
            const active = key == filter
            return (
              <Button key={key} pressScale={0.96} hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }} accessibilityRole="tab" accessibilityState={{ selected: active }} style={[styles.filter, { borderColor: active ? theme['q-accent'] : theme['q-outline'], backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-raised'], borderWidth: active ? 1 : StyleSheet.hairlineWidth }]} onPress={() => {
                setFilter(key)
                listRef.current?.scrollToOffset({ offset: 0, animated: false })
              }}>
                <Text size={12.5} style={active ? styles.filterActiveText : styles.filterText} color={active ? theme['q-accent-text'] : theme['q-text-secondary']}>{t(`download_filter_${key}`)} · {groups[key].length}</Text>
              </Button>
            )
          })}
        </ScrollView>
        {(canPlay || canRetry) && <View style={styles.batchRow}>
          {canPlay && <Button
            pressScale={0.97}
            disabled={!!playingId}
            onPress={() => { void handlePlay(groups.completed) }}
            style={[styles.batchBtn, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}
          >
            <Icon accessible={false} name="play-outline" size={16} color={theme['q-accent-text']} />
            <Text size={13} numberOfLines={1} adjustsFontSizeToFit style={styles.batchText} color={theme['q-accent-text']}>{t(search ? 'play_history_play_results' : 'play_all')} · {groups.completed.length}</Text>
          </Button>}
          {canRetry && <Button
            pressScale={0.97}
            onPress={() => { handleRetry(groups.error) }}
            style={[styles.batchBtn, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}
          >
            <Icon accessible={false} name="available_updates" size={16} color={theme['q-text-primary']} />
            <Text size={13} numberOfLines={1} adjustsFontSizeToFit style={styles.batchText} color={theme['q-text-primary']}>{t('download_retry_all')} · {groups.error.length}</Text>
          </Button>}
        </View>}
        <FlatList
          ref={listRef}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={[styles.listContent, { paddingBottom: dockInset + 8 }, !visibleTasks.length && styles.emptyList]}
          style={styles.list}
          data={visibleTasks}
          extraData={{ busyIds, playingId, currentPath, isPlay }}
          keyExtractor={item => item.id}
          renderItem={({ item }) => (
            <TaskItem
              task={item} busy={busyIds.includes(item.id)} playing={isPlay && !!currentPath && item.filePath == currentPath}
              playDisabled={playingId != null} onPlay={handlePlay} onDelete={handleDelete} onRetry={retryOne}
            />
          )}
          ListEmptyComponent={(
            <View style={styles.empty}>
              <View style={[styles.emptyIconWrap, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
                <Icon name={noMatches ? 'search-2' : 'download-2'} size={28} color={theme['q-accent-text']} />
              </View>
              <Text size={15} style={styles.emptyText}>{t(noMatches ? 'download_search_empty' : filter == 'all' ? 'download_empty_title' : 'download_filter_empty')}</Text>
              {!noMatches && <Text size={12} color={theme['q-text-secondary']} style={styles.emptyHint}>{t(filter == 'all' ? 'download_empty_hint' : 'download_filter_hint')}</Text>}
              {(noMatches || filter != 'all') && <Button style={[styles.filter, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => { if (noMatches) changeQuery(''); else setFilter('all') }}>
                <Text size={13} color={theme['q-accent-text']}>{t(noMatches ? 'download_search_clear' : 'download_filter_all')}</Text>
              </Button>}
            </View>
          )}
        />
      </View>
    </View>
  )
}

const styles = createStyle({
  container: {
    flex: 1,
  },
  content: { flex: 1, width: '100%', maxWidth: 960, alignSelf: 'center' },
  heading: { minHeight: 60, flexDirection: 'row', alignItems: 'center', paddingRight: 10 },
  location: { flex: 1, minWidth: 0 },
  searchField: { flex: 1, minWidth: 0, marginLeft: 14 },
  cancel: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  batchRow: { flexDirection: 'row', marginHorizontal: 14, gap: 8, marginBottom: 8 },
  batchBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderRadius: 14,
    paddingHorizontal: 10,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  batchText: {
    flexShrink: 1,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  filterBar: { flexGrow: 0, flexShrink: 0 },
  filters: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 10, gap: 8 },
  filter: { minHeight: 38, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 999 },
  filterText: { fontWeight: '500', fontVariant: ['tabular-nums'] },
  filterActiveText: { fontWeight: '600', fontVariant: ['tabular-nums'] },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 14,
    paddingTop: 4,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 68,
    paddingVertical: 11,
    paddingLeft: 12,
    paddingRight: 8,
    marginBottom: 9,
    borderRadius: 16,
    overflow: 'hidden',
  },
  playingRail: {
    position: 'absolute',
    left: 0,
    top: 10,
    bottom: 10,
    width: 3.5,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
  },
  coverWrap: {
    width: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    flexShrink: 0,
  },
  cover: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  itemInfo: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    paddingHorizontal: 11,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    gap: 6,
  },
  inlineWave: {
    flexShrink: 0,
  },
  itemTitle: {
    flexShrink: 1,
    fontWeight: '600',
  },
  playingTitle: {
    fontWeight: '700',
  },
  itemSub: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 4,
  },
  singerText: {
    flexShrink: 1,
    marginRight: 2,
  },
  progressTrack: {
    height: 4,
    borderRadius: 999,
    marginTop: 8,
    marginBottom: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 5,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '100%',
    borderRadius: 999,
  },
  statusDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  statusText: {
    flexShrink: 1,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  emptyList: { flexGrow: 1 },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    marginTop: 12,
    marginBottom: 8,
    textAlign: 'center',
    fontWeight: '600',
  },
  emptyHint: { maxWidth: 360, textAlign: 'center', lineHeight: 20, marginTop: 8, marginBottom: 16, paddingHorizontal: 16 },
})
