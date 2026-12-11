import { memo, useMemo } from 'react'

import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import { useI18n, langList } from '@/lang'
import { setLanguage } from '@/core/common'
import { useSettingValue } from '@/store/setting/hook'

export default memo(() => {
  const t = useI18n()
  const activeLangId = useSettingValue('common.langId')
  const items = useMemo(() => langList.map(({ locale, name }) => ({ value: locale, label: name })), [])

  return (
    <SubTitle title={t('setting_basic_lang')}>
      <OptionGroup columns={3} value={activeLangId} onChange={setLanguage} items={items} />
    </SubTitle>
  )
})
