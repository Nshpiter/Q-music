import { StyleSheet, View } from 'react-native'
import Button from './common/Button'
import Text from './common/Text'
import { Icon } from './common/Icon'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import { getDownloadDirectory } from '@/core/download/location'
import { selectSettingSection } from '@/store/setting/navigation'
import { setNavActiveId } from '@/core/common'
import commonState from '@/store/common/state'

export default ({ card = false, embedded = false, showTopBorder = false }: { card?: boolean, embedded?: boolean, showTopBorder?: boolean }) => {
  const t = useI18n()
  const theme = useTheme()
  useSettingValue('download.directory')
  if (embedded) {
    return (
      <Button
        pressScale={0.985}
        accessibilityLabel={t('download_directory')}
        style={styles.embeddedRow}
        onPress={() => {
          selectSettingSection('download', '', commonState.navActiveId)
          setNavActiveId('nav_setting')
        }}
      >
        <View style={[styles.iconBadge, { backgroundColor: theme['q-surface-tint'] }]}>
          <Icon accessible={false} name="folder" rawSize={18} color={theme['q-accent-text']} />
        </View>
        <View style={[styles.embeddedContent, showTopBorder && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme['q-outline'] }]}>
          <View style={styles.label}>
            <Text size={14} style={styles.titleText} color={theme['q-text-primary']} numberOfLines={1}>{t('download_directory')}</Text>
            <Text size={11.5} numberOfLines={1} ellipsizeMode="middle" color={theme['q-text-secondary']}>{getDownloadDirectory()}</Text>
          </View>
          <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
        </View>
      </Button>
    )
  }
  return <Button pressScale={0.985} accessibilityLabel={t('download_directory')} style={[styles.entry, card && { ...styles.card, backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]} onPress={() => {
    selectSettingSection('download', '', commonState.navActiveId)
    setNavActiveId('nav_setting')
  }}>
    <View style={[styles.iconBadge, { backgroundColor: theme['q-surface-tint'] }]}>
      <Icon accessible={false} name="folder" rawSize={18} color={theme['q-accent-text']} />
    </View>
    <View style={styles.label}>
      <Text size={14} style={styles.titleText} color={theme['q-text-primary']} numberOfLines={1}>{t('download_directory')}</Text>
      <Text size={11.5} numberOfLines={1} ellipsizeMode="middle" color={theme['q-text-secondary']}>{getDownloadDirectory()}</Text>
    </View>
    <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
  </Button>
}

const styles = StyleSheet.create({
  entry: { flexDirection: 'row', alignItems: 'center', minHeight: 60, gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  card: { minHeight: 64, paddingHorizontal: 14, gap: 12, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
  embeddedRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: 14, gap: 12 },
  embeddedContent: { flex: 1, minWidth: 0, minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, paddingRight: 14 },
  iconBadge: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  titleText: { fontWeight: '600' },
  label: { flex: 1, minWidth: 0, gap: 3 },
})
