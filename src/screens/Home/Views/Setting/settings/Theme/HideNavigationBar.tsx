import CheckBoxItem from '../../components/CheckBoxItem'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

export default () => {
  const t = useI18n()
  const enabled = useSettingValue('theme.hideNavigationBar')
  return (
    <CheckBoxItem
      check={enabled}
      label={t('setting_hide_navigation_bar')}
      description={t('setting_hide_navigation_bar_tip')}
      onChange={value => { updateSetting({ 'theme.hideNavigationBar': value }) }}
    />
  )
}
