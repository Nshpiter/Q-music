import { StyleSheet, View } from 'react-native'
import { useState } from 'react'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import DownloadLocationEntry from '@/components/DownloadLocationEntry'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { getSettingSearchQuery, setSettingSearchQuery, selectSettingSection } from '@/store/setting/navigation'
import SettingsSearch from './SettingsSearch'
import AccountEntry from './AccountEntry'
import type { SettingScreenIds } from './Main'

const groups = [
  { title: 'setting_group_personal', items: [['appearance', 'palette'], ['sources', 'slider'], ['basic', 'setting']] },
  { title: 'setting_group_listening', items: [['player', 'play-outline'], ['lyrics', 'lyric-on'], ['background', 'shield']] },
  { title: 'setting_group_library', items: [['search', 'search-2'], ['list', 'album'], ['cloud', 'cloud-library'], ['sync', 'available_updates'], ['backup', 'save']] },
  { title: 'setting_group_app', items: [['other', 'tool'], ['version', 'version-info'], ['about', 'help']] },
] as const

export default () => {
  const theme = useTheme()
  const t = useI18n()
  const { wide } = useAdaptiveLayout()
  const [query, setQuery] = useState(getSettingSearchQuery)
  return <>
    <SettingsSearch query={query} onChange={value => { setQuery(value); setSettingSearchQuery(value) }} />
    {!query.trim() ? <>
    {wide ? (
      <View style={[styles.shortcuts, styles.shortcutsWide]}>
        <View style={styles.shortcutCell}><AccountEntry /></View>
        <View style={styles.shortcutCell}><DownloadLocationEntry card /></View>
      </View>
    ) : (
      <View style={styles.firstGroup}>
        <Text size={12} style={styles.groupTitle} color={theme['q-text-secondary']}>{t('setting_music_account_title')}</Text>
        <View style={[styles.card, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          <AccountEntry embedded />
          <DownloadLocationEntry embedded showTopBorder />
        </View>
      </View>
    )}
    {groups.map(group => <View key={group.title} style={styles.group}>
      <Text size={12} style={styles.groupTitle} color={theme['q-text-secondary']}>{t(group.title)}</Text>
      <View style={[styles.card, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
        {group.items.map(([id, icon], index) => <Button key={id} pressScale={0.985} onPress={() => { selectSettingSection(id as SettingScreenIds) }} style={styles.row}>
          <View style={[styles.iconBadge, { backgroundColor: theme['q-surface-tint'] }]}>
            <Icon accessible={false} name={icon} rawSize={18} color={theme['q-accent-text']} />
          </View>
          <View style={[styles.rowContent, { borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderTopColor: theme['q-outline'] }]}>
            <View style={styles.label}>
              <Text size={14} style={styles.rowTitle} color={theme['q-text-primary']} numberOfLines={1}>{t(`setting_${id}`)}</Text>
              <Text size={11.5} color={theme['q-text-secondary']} style={styles.description} numberOfLines={1}>{t(`setting_summary_${id}`)}</Text>
            </View>
            <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
          </View>
        </Button>)}
      </View>
    </View>)}
    </> : null}
  </>
}

const styles = StyleSheet.create({
  shortcuts: { gap: 10, marginBottom: 4 },
  shortcutsWide: { flexDirection: 'row', alignItems: 'stretch' },
  shortcutCell: { flex: 1, minWidth: 0 },
  firstGroup: { marginTop: 4 },
  group: { marginTop: 18 },
  groupTitle: { paddingHorizontal: 6, marginBottom: 7, fontWeight: '700', letterSpacing: 0.2 },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 14, gap: 12 },
  iconBadge: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  rowContent: { flex: 1, minWidth: 0, minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, paddingRight: 14 },
  rowTitle: { fontWeight: '600' },
  label: { flex: 1, minWidth: 0, gap: 3 },
  description: { lineHeight: 16 },
})
