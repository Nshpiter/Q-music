import { memo, useMemo } from 'react'
import { StyleSheet } from 'react-native'
import Text from '@/components/common/Text'
import SubTitle from '../../components/SubTitle'
import OptionGroup from '../../components/OptionGroup'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'

type HighlightMode = 'word' | 'line'

const setMode = (mode: HighlightMode) => {
  updateSetting({ 'playDetail.isWordLyric': mode === 'word' })
}

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()
  const isWordLyric = useSettingValue('playDetail.isWordLyric')
  const items = useMemo(() => [
    { value: 'word' as const, label: t('play_detail_word_lyric_word') },
    { value: 'line' as const, label: t('play_detail_word_lyric_line') },
  ], [t])

  return (
    <SubTitle title={t('play_detail_word_lyric_mode')}>
      <OptionGroup columns={2} value={isWordLyric ? 'word' : 'line'} onChange={setMode} items={items} />
      <Text size={11} color={theme['q-text-secondary']} style={styles.hint}>{t('play_detail_word_lyric_hint')}</Text>
    </SubTitle>
  )
})

const styles = StyleSheet.create({
  hint: { marginTop: 8, lineHeight: 16 },
})
