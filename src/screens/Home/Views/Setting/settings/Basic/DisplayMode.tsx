import { StyleSheet } from 'react-native'
import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import Text from '@/components/common/Text'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

const modes = ['auto', 'phone', 'tablet', 'car'] as const

export default () => {
  const mode = useSettingValue('common.displayMode')
  const theme = useTheme()
  const t = useI18n()
  return (
    <SubTitle title={t('setting_display_mode')}>
      <OptionGroup
        columns={4}
        value={mode}
        onChange={value => { updateSetting({ 'common.displayMode': value }) }}
        items={modes.map(value => ({ value, label: t(`setting_display_${value}`) }))}
      />
      <Text size={12} color={theme['q-text-secondary']} style={styles.hint}>{t('setting_display_hint')}</Text>
    </SubTitle>
  )
}

const styles = StyleSheet.create({
  hint: { marginTop: 10, lineHeight: 19 },
})
