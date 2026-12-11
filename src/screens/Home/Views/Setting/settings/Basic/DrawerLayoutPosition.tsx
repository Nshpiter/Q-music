import { memo, useMemo } from 'react'

import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

export default memo(() => {
  const t = useI18n()
  const drawerLayoutPosition = useSettingValue('common.drawerLayoutPosition')

  const items = useMemo(() => [
    { value: 'left' as const, label: t('setting_basic_drawer_layout_position_left') },
    { value: 'right' as const, label: t('setting_basic_drawer_layout_position_right') },
  ], [t])

  return (
    <SubTitle title={t('setting_basic_drawer_layout_position')}>
      <OptionGroup
        columns={2}
        value={drawerLayoutPosition}
        onChange={position => { updateSetting({ 'common.drawerLayoutPosition': position }) }}
        items={items}
      />
    </SubTitle>
  )
})
