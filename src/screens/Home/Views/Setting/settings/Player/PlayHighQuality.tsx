import { memo, useMemo } from 'react'

import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { TRY_QUALITYS_LIST } from '@/core/music/utils'

export default memo(() => {
  const t = useI18n()
  const quality = useSettingValue('player.playQuality')
  const items = useMemo(() => {
    const list = [...TRY_QUALITYS_LIST, '128k'].reverse() as LX.Quality[]
    return list.map(q => ({ value: q, label: q }))
  }, [])

  return (
    <SubTitle title={t('setting_play_play_quality')}>
      <OptionGroup
        columns={3}
        value={quality}
        onChange={q => { updateSetting({ 'player.playQuality': q }) }}
        items={items}
      />
    </SubTitle>
  )
})
