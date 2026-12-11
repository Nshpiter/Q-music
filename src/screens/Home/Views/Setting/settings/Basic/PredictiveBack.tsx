import { updateSetting } from '@/core/common'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { useInteractionMotion } from '@/utils/useMotion'
import CheckBoxItem from '../../components/CheckBoxItem'

export default () => {
  const t = useI18n()
  const enabled = useSettingValue('common.predictiveBack')
  const motion = useInteractionMotion()
  return (
    <CheckBoxItem
      check={enabled}
      onChange={value => { updateSetting({ 'common.predictiveBack': value }) }}
      label={t('setting_predictive_back')}
      description={t('setting_predictive_back_tip')}
      secondaryDescription={enabled && !motion ? t('setting_predictive_back_reduced') : undefined}
    />
  )
}
