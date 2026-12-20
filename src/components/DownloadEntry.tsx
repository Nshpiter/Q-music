import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Button from './common/Button'
import Text from './common/Text'
import { Icon } from './common/Icon'
import { getDownloadTasks, subscribeDownloadTasks } from '@/core/download/store'
import { setNavActiveId } from '@/core/common'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import LibraryShortcut from './LibraryShortcut'

const summarize = (tasks: ReturnType<typeof getDownloadTasks>) => ({
  active: tasks.filter(task => task.status == 'run' || task.status == 'waiting').length,
  completed: tasks.filter(task => task.status == 'completed').length,
  error: tasks.filter(task => task.status == 'error').length,
})

export default ({ compact = false, gridCard = false }: { compact?: boolean, gridCard?: boolean }) => {
  const t = useI18n()
  const theme = useTheme()
  const [counts, setCounts] = useState(() => summarize(getDownloadTasks()))
  useEffect(() => subscribeDownloadTasks(tasks => {
    const next = summarize(tasks)
    setCounts(current => current.active == next.active && current.completed == next.completed && current.error == next.error ? current : next)
  }), [])
  const status = counts.active ? t('download_entry_active', { count: counts.active })
    : counts.error ? t('download_entry_error', { count: counts.error })
      : counts.completed ? t('download_entry_completed', { count: counts.completed }) : t('download_entry_hint')

  if (compact) return <LibraryShortcut icon="download-2" label={t('download_entry')} accessibilityLabel={`${t('download_entry')}，${status}`} badge={counts.active ? counts.active > 99 ? '99+' : String(counts.active) : counts.error ? '!' : undefined} onPress={() => { setNavActiveId('download') }} />

  if (gridCard) {
    return (
      <Button
        pressScale={0.97}
        accessibilityLabel={`${t('download_entry')}，${status}`}
        onPress={() => { setNavActiveId('download') }}
        style={[styles.gridCard, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}
      >
        <View style={[styles.gridIcon, { backgroundColor: theme['q-surface-tint'] }]}>
          <Icon accessible={false} name="download-2" rawSize={20} color={theme['q-accent-text']} />
        </View>
        <Text size={15} color={theme['q-text-primary']} style={styles.gridTitle} numberOfLines={1}>
          {t('download_entry')}
        </Text>
        <Text size={11} color={counts.active ? theme['q-accent-text'] : theme['q-text-secondary']} numberOfLines={1}>
          {status}
        </Text>
      </Button>
    )
  }

  return <Button pressScale={0.985} accessibilityLabel={`${t('download_entry')}，${status}`} onPress={() => { setNavActiveId('download') }} style={[styles.entry, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
    <View style={[styles.icon, { backgroundColor: theme['q-surface-tint'] }]}><Icon accessible={false} name="download-2" rawSize={19} color={theme['q-accent-text']} /></View>
    <View style={styles.text}>
      <Text size={14.5} color={theme['q-text-primary']} style={styles.title}>{t('download_entry')}</Text>
      <Text size={12} color={theme['q-text-secondary']} numberOfLines={2}>{status}</Text>
    </View>
    {(counts.active > 0 || counts.error > 0) ? <View style={[styles.countPill, {
      backgroundColor: counts.active > 0
        ? theme['q-surface-tint']
        : theme.isDark ? 'rgba(251, 191, 36, 0.14)' : 'rgba(180, 83, 9, 0.09)',
      borderColor: counts.active > 0
        ? theme['q-outline']
        : theme.isDark ? 'rgba(251, 191, 36, 0.24)' : 'rgba(180, 83, 9, 0.18)',
    }]}>
      <Text size={11} style={styles.countPillText} color={counts.active > 0 ? theme['q-accent-text'] : theme['q-warning-text']}>
        {counts.active > 0 ? (counts.active > 99 ? '99+' : String(counts.active)) : counts.error > 99 ? '99+' : String(counts.error)}
      </Text>
    </View> : null}
    <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
  </Button>
}

const styles = StyleSheet.create({
  entry: { minHeight: 66, paddingHorizontal: 14, paddingVertical: 11, gap: 12, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center' },
  icon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0, gap: 3 },
  title: { fontWeight: '600' },
  countPill: { minWidth: 24, paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center' },
  countPillText: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  gridCard: { flex: 1, minWidth: 0, minHeight: 102, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'space-between', gap: 6 },
  gridIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  gridTitle: { fontWeight: '700' },
})
