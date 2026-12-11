import { memo, useMemo } from 'react'

import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

const setAddMusicLocationType = (type: LX.AddMusicLocationType) => {
  updateSetting({ 'list.addMusicLocationType': type })
}

export default memo(() => {
  const t = useI18n()
  const addMusicLocationType = useSettingValue('list.addMusicLocationType')
  const items = useMemo(() => [
    { value: 'top' as const, label: t('setting_list_add_music_location_type_top') },
    { value: 'bottom' as const, label: t('setting_list_add_music_location_type_bottom') },
  ], [t])

  return (
    <SubTitle title={t('setting_list_add_music_location_type')}>
      <OptionGroup columns={2} value={addMusicLocationType} onChange={setAddMusicLocationType} items={items} />
    </SubTitle>
  )
})
