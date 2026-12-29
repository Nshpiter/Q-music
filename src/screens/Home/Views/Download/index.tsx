import DownloadLocationEntry from '@/components/DownloadLocationEntry'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Animated, Easing, FlatList, ScrollView, StyleSheet, View } from 'react-native'

import Text from '@/components/common/Text'
import Badge from '@/components/common/Badge'
import Button from '@/components/common/Button'
import IconButton from '@/components/common/IconButton'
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
const matchesFilter = (task: DownloadTaskInfo, filter: Filter) => filter == 'all' || (filter == 'active' ? task.status == 'waiting' || task.status == 'run' : task.status == filter)

const TaskItem = ({ task, busy, playing, playDisabled, onPlay, onDelete, onRetry }: {
  task: DownloadTaskInfo
  busy: boolean
  playing: boolean
  playDisabled: boolean
  onPlay: (id: string) => void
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
        {task.status == 'completed' ? <IconButton size={38} iconSize={17} radius={12} name={playing ? 'pause' : 'play'} accessibilityLabel={t(playing ? 'pause' : 'download_play_local')} selected={playing} variant="tonal" disabled={busy || playDisabled} onPress={() => { onPlay(task.id) }} /> : null}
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
}

export default () => {
  const dockInset = useDockInset()
  const theme = useTheme()
  const t = useI18n()
  const [tasks, setTasks] = useState<DownloadTaskInfo[]>(getDownloadTasks)
  const [filter, setFilter] = useState<Filter>('all')
  const visibleTasks = useMemo(() => tasks.filter(task => matchesFilter(task, filter)), [tasks, filter])
  const counts = useMemo(() => Object.fromEntries(filters.map(key => [key, tasks.filter(task => matchesFilter(task, key)).length])), [tasks])
  const listRef = useRef<FlatList<DownloadTaskInfo>>(null)
  const { musicInfo } = usePlayMusicInfo()
  const isPlay = useIsPlay()
  const currentPath = musicInfo && !('progress' in musicInfo) && musicInfo.source == 'local' ? musicInfo.meta.filePath : null
  const [busyIds, setBusyIds] = useState<string[]>([])
  const pendingIds = useRef(new Set<string>())
  const [playingId, setPlayingId] = useState<string | null>(null)
  const playPending = useRef(false)
  const retryPending = useRef(false)
  const handleRetry = (id?: string, quality?: LX.Quality) => {
    if (retryPending.current) return
    retryPending.current = true
    void retryDownload(id, quality).then(result => {
      if (result === 'duplicate') toast(t('download_already_added'))
    }).catch(() => { toast(t('download_selection_failed')) }).finally(() => { retryPending.current = false })
  }
  const retryOne = (task: DownloadTaskInfo) => {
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
  }
  const handlePlay = async(id: string) => {
    if (playPending.current || pendingIds.current.has(id)) return
    playPending.current = true
    pendingIds.current.add(id)
    setPlayingId(id)
    setBusyIds([...pendingIds.current])
    try {
      await playDownloadTask(id)
    } catch (err) {
      const key = err instanceof Error && (err.message == 'download_play_missing' || err.message == 'storage_all_files_unconfirmed') ? err.message : 'download_play_failed'
      toast(t(key))
    } finally {
      playPending.current = false
      pendingIds.current.delete(id)
      setPlayingId(null)
      setBusyIds([...pendingIds.current])
    }
  }
  const removeTask = async(taskId: string, deleteFile: boolean) => {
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
  }
  const handleDelete = (task: DownloadTaskInfo) => {
    if (pendingIds.current.has(task.id)) return
    if (!task.filePath) { void removeTask(task.id, false); return }
    Alert.alert(t('download_remove_record'), t('download_remove_tip', { name: task.musicInfo.name }), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('download_remove_record'), onPress: () => { void removeTask(task.id, false) } },
      { text: t('download_remove_file'), style: 'destructive', onPress: () => { void removeTask(task.id, true) } },
    ])
  }
  useBackHandler(useCallback(() => {
    if (commonState.navActiveId != 'download' || Object.keys(commonState.componentIds).length != 1) return false
    setNavActiveId('nav_love')
    return true
  }, []))

  useEffect(() => {
    const unsubscribe = subscribeDownloadTasks(setTasks)
    return unsubscribe
  }, [])

  return (
    <View style={{ ...styles.container, backgroundColor: theme['c-main-background'] }}>
      <View style={styles.content}>
        <DownloadLocationEntry />
        {counts.error > 0 && (filter == 'error' || (filter == 'all' && !counts.completed)) ? (
          <Button pressScale={0.97} onPress={() => { handleRetry() }} style={[styles.playAllBtn, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
            <Icon accessible={false} name="available_updates" size={16} color={theme['q-accent-text']} />
            <Text size={13} style={styles.playAllText} color={theme['q-accent-text']}>{t('download_retry_all')} · {counts.error}</Text>
          </Button>
        ) : counts.completed > 0 && (filter == 'all' || filter == 'completed') ? <Button
          pressScale={0.97}
          disabled={!!playingId}
          onPress={() => {
            if (playPending.current) return
            playPending.current = true; setPlayingId('all')
            void playAllDownloads().catch(() => { toast(t('download_play_failed')) }).finally(() => { playPending.current = false; setPlayingId(null) })
          }}
          style={[styles.playAllBtn, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}
        >
          <Icon accessible={false} name="play-outline" size={16} color={theme['q-accent-text']} />
          <Text size={13} style={styles.playAllText} color={theme['q-accent-text']}>{t('play_all')} · {counts.completed}</Text>
        </Button> : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterBar} contentContainerStyle={styles.filters}>
          {filters.map(key => {
            const active = key == filter
            return (
              <Button key={key} pressScale={0.96} hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }} accessibilityRole="tab" accessibilityState={{ selected: active }} style={[styles.filter, { borderColor: active ? theme['q-accent'] : theme['q-outline'], backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-raised'], borderWidth: active ? 1 : StyleSheet.hairlineWidth }]} onPress={() => {
                setFilter(key)
                listRef.current?.scrollToOffset({ offset: 0, animated: false })
              }}>
                <Text size={12.5} style={active ? styles.filterActiveText : styles.filterText} color={active ? theme['q-accent-text'] : theme['q-text-secondary']}>{t(`download_filter_${key}`)} · {counts[key]}</Text>
              </Button>
            )
          })}
        </ScrollView>
        <FlatList
          ref={listRef}
          contentContainerStyle={[styles.listContent, { paddingBottom: dockInset + 8 }, !visibleTasks.length && styles.emptyList]}
          style={styles.list}
          data={visibleTasks}
          extraData={{ busyIds, playingId, currentPath, isPlay }}
          keyExtractor={item => item.id}
          renderItem={({ item }) => (
            <TaskItem
              task={item} busy={busyIds.includes(item.id)} playing={isPlay && !!currentPath && item.filePath == currentPath}
              playDisabled={playingId != null} onPlay={id => { void handlePlay(id) }} onDelete={handleDelete} onRetry={retryOne}
            />
          )}
          ListEmptyComponent={(
            <View style={styles.empty}>
              <View style={[styles.emptyIconWrap, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
                <Icon name="download-2" size={28} color={theme['q-accent-text']} />
              </View>
              <Text size={15} style={styles.emptyText}>{t(filter == 'all' ? 'download_empty_title' : 'download_filter_empty')}</Text>
              <Text size={12} color={theme['q-text-secondary']} style={styles.emptyHint}>{t(filter == 'all' ? 'download_empty_hint' : 'download_filter_hint')}</Text>
              {filter != 'all' ? <Button style={[styles.filter, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]} onPress={() => { setFilter('all') }}><Text size={13} color={theme['q-accent-text']}>{t('download_filter_all')}</Text></Button> : null}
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
  playAllBtn: {
    minHeight: 44,
    borderRadius: 14,
    marginHorizontal: 14,
    paddingHorizontal: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  playAllText: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  filterBar: { flexGrow: 0, flexShrink: 0 },
  filters: { paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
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
    fontWeight: '600',
  },
  emptyHint: { maxWidth: 360, textAlign: 'center', lineHeight: 20, marginTop: 8, marginBottom: 16, paddingHorizontal: 16 },
})
