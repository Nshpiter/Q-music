import CheckBoxItem from '../../components/CheckBoxItem'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

export default () => {
  const t = useI18n()
  const enabled = useSettingValue('theme.liquidGlass')
  const performanceMode = useSettingValue('theme.performanceMode')
  return (
    <CheckBoxItem
      check={enabled}
      label={t('setting_liquid_glass')}
      description={t(performanceMode && enabled ? 'setting_liquid_glass_paused' : 'setting_liquid_glass_tip')}
      onChange={value => { updateSetting({ 'theme.liquidGlass': value }) }}
    />
  )
}
