import { memo } from 'react'

import Section from '../../components/Section'
import Language from './Language'
import StartupPage from './StartupPage'
import ShareType from './ShareType'
import IsAutoHidePlayBar from './IsAutoHidePlayBar'
import IsHomePageScroll from './IsHomePageScroll'
import IsAllowProgressBarSeek from './IsAllowProgressBarSeek'
import IsUseSystemFileSelector from './IsUseSystemFileSelector'
import IsAlwaysKeepStatusbarHeight from './IsAlwaysKeepStatusbarHeight'
import { useI18n } from '@/lang/i18n'

export default memo(() => {
  const t = useI18n()


  return (
    <>
      <Section title={t('setting_group_language')}><Language /><StartupPage /></Section>
      <Section title={t('setting_group_interaction')}><IsAutoHidePlayBar /><IsHomePageScroll /><IsAllowProgressBarSeek /><ShareType /></Section>
      <Section title={t('setting_group_system')}><IsUseSystemFileSelector /><IsAlwaysKeepStatusbarHeight /></Section>
    </>
  )
})
