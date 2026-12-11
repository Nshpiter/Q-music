import { StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { pushMusicAccountScreen } from '@/navigation/navigation'
import commonState from '@/store/common/state'

export default ({ embedded = false, showTopBorder = false }: { embedded?: boolean, showTopBorder?: boolean }) => {
  const theme = useTheme()
  const t = useI18n()
  if (embedded) {
    return (
      <Button
        pressScale={0.985}
        style={styles.embeddedRow}
        onPress={() => {
          if (commonState.componentIds.home) pushMusicAccountScreen(commonState.componentIds.home)
        }}
      >
        <View style={[styles.iconBadge, { backgroundColor: theme['q-surface-tint'] }]}>
          <Icon accessible={false} name="user" rawSize={18} color={theme['q-accent-text']} />
        </View>
        <View style={[styles.embeddedContent, showTopBorder && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme['q-outline'] }]}>
          <View style={styles.label}>
            <Text size={14} style={styles.titleText} color={theme['q-text-primary']} numberOfLines={1}>{t('setting_accounts_entry')}</Text>
            <Text size={11.5} color={theme['q-text-secondary']} numberOfLines={1}>{t('setting_accounts_summary')}</Text>
          </View>
          <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
        </View>
      </Button>
    )
  }
  return <Button pressScale={0.985} style={[styles.account, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]} onPress={() => {
    if (commonState.componentIds.home) pushMusicAccountScreen(commonState.componentIds.home)
  }}>
    <View style={[styles.iconBadge, { backgroundColor: theme['q-surface-tint'] }]}>
      <Icon accessible={false} name="user" rawSize={18} color={theme['q-accent-text']} />
    </View>
    <View style={styles.label}>
      <Text size={14} style={styles.titleText} color={theme['q-text-primary']} numberOfLines={1}>{t('setting_accounts_entry')}</Text>
      <Text size={11.5} color={theme['q-text-secondary']} numberOfLines={1}>{t('setting_accounts_summary')}</Text>
    </View>
    <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
  </Button>
}

const styles = StyleSheet.create({
  account: { minHeight: 64, paddingHorizontal: 14, paddingVertical: 11, gap: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, flexDirection: 'row', alignItems: 'center' },
  embeddedRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: 14, gap: 12 },
  embeddedContent: { flex: 1, minWidth: 0, minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, paddingRight: 14 },
  iconBadge: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  titleText: { fontWeight: '600' },
  label: { flex: 1, minWidth: 0, gap: 3 },
})
