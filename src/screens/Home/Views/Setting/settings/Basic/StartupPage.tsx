import { memo, useMemo } from 'react'
import { StyleSheet } from 'react-native'
import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import Text from '@/components/common/Text'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'

type StartupPageValue = LX.AppSetting['common.startupPage']

const setStartupPage = (value: StartupPageValue) => {
  updateSetting({ 'common.startupPage': value })
}

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()
  const current = useSettingValue('common.startupPage')

  const items = useMemo(() => [
    { value: 'nav_discover' as const, label: t('mobile_discover') },
    { value: 'nav_search' as const, label: t('mobile_search') },
    { value: 'nav_songlist' as const, label: t('nav_songlist') },
    { value: 'nav_love' as const, label: t('mobile_library') },
    { value: 'last' as const, label: t('startup_page_last') },
  ], [t])

  return (
    <SubTitle title={t('setting_basic_startup_page')}>
      <OptionGroup columns={3} value={current} onChange={setStartupPage} items={items} />
      <Text size={12} color={theme['q-text-secondary']} style={styles.tip}>
        {t('setting_basic_startup_page_tip')}
      </Text>
    </SubTitle>
  )
})

const styles = StyleSheet.create({
  tip: {
    marginTop: 10,
    lineHeight: 19,
  },
})
