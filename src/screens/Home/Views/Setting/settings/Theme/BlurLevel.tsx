import { memo, useMemo } from 'react'

import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import type { QBlurLevel } from '@/theme/ui'

const setBlurLevel = (level: QBlurLevel) => {
  updateSetting({ 'theme.blurLevel': level })
}

export default memo(() => {
  const t = useI18n()
  const blurLevel = useSettingValue('theme.blurLevel')
  const items = useMemo(() => [
    { value: 'clear' as const, label: t('setting_basic_theme_blur_level_clear') },
    { value: 'balance' as const, label: t('setting_basic_theme_blur_level_balance') },
    { value: 'immersive' as const, label: t('setting_basic_theme_blur_level_immersive') },
  ], [t])

  return (
    <SubTitle title={t('setting_basic_theme_blur_level')}>
      <OptionGroup columns={3} value={blurLevel} onChange={setBlurLevel} items={items} />
    </SubTitle>
  )
})
