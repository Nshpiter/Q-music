import { memo, useMemo } from 'react'

import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

type ShareType = LX.AppSetting['common.shareType']

const setShareType = (type: ShareType) => {
  updateSetting({ 'common.shareType': type })
}

export default memo(() => {
  const t = useI18n()
  const shareType = useSettingValue('common.shareType')
  const items = useMemo(() => [
    { value: 'system' as const, label: t('setting_basic_share_type_system') },
    { value: 'clipboard' as const, label: t('setting_basic_share_type_clipboard') },
  ], [t])

  return (
    <SubTitle title={t('setting_basic_share_type')}>
      <OptionGroup columns={2} value={shareType} onChange={setShareType} items={items} />
    </SubTitle>
  )
})
