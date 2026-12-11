import { memo, useMemo } from 'react'

import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

type SourceNameType = LX.AppSetting['common.sourceNameType']

const setSourceNameType = (type: SourceNameType) => {
  updateSetting({ 'common.sourceNameType': type })
}

export default memo(() => {
  const t = useI18n()
  const sourceNameType = useSettingValue('common.sourceNameType')
  const items = useMemo(() => [
    { value: 'real' as const, label: t('setting_basic_sourcename_real') },
    { value: 'alias' as const, label: t('setting_basic_sourcename_alias') },
  ], [t])

  return (
    <SubTitle title={t('setting_basic_sourcename')}>
      <OptionGroup columns={2} value={sourceNameType} onChange={setSourceNameType} items={items} />
    </SubTitle>
  )
})
