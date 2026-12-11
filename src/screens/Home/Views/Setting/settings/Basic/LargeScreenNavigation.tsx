import { Alert, StyleSheet, View } from 'react-native'
import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import OptionGroup from '../../components/OptionGroup'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { exitApp, updateSetting } from '@/core/common'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'

const positions = ['left', 'right', 'bottom'] as const

export default () => {
  const { wide, isCar } = useAdaptiveLayout()
  const position = useSettingValue('common.largeScreenNavigation')
  const floating = useSettingValue('common.floatingNavigation')
  const floatingSide = useSettingValue('common.floatingNavigationSide')
  const autoCollapse = useSettingValue('common.floatingNavigationAutoCollapse')
  const showExit = useSettingValue('common.carShowExitBtn')
  const theme = useTheme()
  const t = useI18n()

  return (
    <SubTitle title={t('setting_large_navigation')}>
      <CheckBoxItem
        label={t('setting_floating_navigation')}
        description={floating ? t('floating_navigation_hint') : undefined}
        check={floating}
        onChange={value => { updateSetting({ 'common.floatingNavigation': value }) }}
      />
      {floating ? (
        <View style={styles.subBlock}>
          <View style={styles.floatingRow}>
            <View style={styles.sideGroup}>
              <OptionGroup
                columns={2}
                value={floatingSide}
                onChange={value => { updateSetting({ 'common.floatingNavigationSide': value }) }}
                items={(['left', 'right'] as const).map(value => ({ value, label: t(`setting_navigation_${value}`) }))}
              />
            </View>
            <Button
              pressScale={0.97}
              onPress={() => { updateSetting({ 'common.floatingNavigationOffset': 0.5 }) }}
              style={[styles.resetBtn, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}
            >
              <Text size={13} color={theme['q-text-primary']} style={{ fontWeight: '500' }}>{t('floating_navigation_reset')}</Text>
            </Button>
          </View>
          <CheckBoxItem
            label={t('floating_navigation_auto_collapse')}
            description={t('floating_navigation_collapse_hint')}
            check={autoCollapse}
            onChange={value => { updateSetting({ 'common.floatingNavigationAutoCollapse': value }) }}
          />
        </View>
      ) : null}
      {wide && !floating ? (
        <View style={styles.subBlock}>
          <OptionGroup
            columns={3}
            value={position}
            onChange={value => { updateSetting({ 'common.largeScreenNavigation': value }) }}
            items={positions.map(value => ({
              value,
              label: t(`setting_navigation_${value}`),
              accessibilityLabel: t(`setting_navigation_${value}`),
            }))}
          />
          <Text size={12} color={theme['q-text-secondary']} style={styles.hint}>{t('setting_large_navigation_hint')}</Text>
        </View>
      ) : null}
      {isCar ? (
        <View style={styles.subBlock}>
          <CheckBoxItem label={t('setting_car_exit')} check={showExit} onChange={value => { updateSetting({ 'common.carShowExitBtn': value }) }} />
          {showExit ? (
            <Button
              style={[styles.resetBtn, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'], alignSelf: 'flex-start' }]}
              accessibilityLabel={t('setting_car_exit_action')}
              onPress={() => {
                Alert.alert(t('setting_car_exit_action'), t('exit_app_tip'), [
                  { text: t('cancel'), style: 'cancel' },
                  { text: t('confirm'), onPress: () => { exitApp('car-settings') } },
                ])
              }}
            >
              <Text size={13} color={theme['q-text-primary']}>{t('setting_car_exit_action')}</Text>
            </Button>
          ) : null}
        </View>
      ) : null}
    </SubTitle>
  )
}

const styles = StyleSheet.create({
  subBlock: { marginTop: 8, gap: 8 },
  floatingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sideGroup: { flex: 1 },
  resetBtn: { minHeight: 46, paddingHorizontal: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  hint: { marginTop: 2, lineHeight: 19 },
})
