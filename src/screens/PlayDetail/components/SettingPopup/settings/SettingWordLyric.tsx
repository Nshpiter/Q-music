import { memo, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'

type HighlightMode = 'word' | 'line'

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()
  const isWordLyric = useSettingValue('playDetail.isWordLyric')
  const mode: HighlightMode = isWordLyric ? 'word' : 'line'

  const items = useMemo(() => [
    { value: 'word' as const, label: t('play_detail_word_lyric_word') },
    { value: 'line' as const, label: t('play_detail_word_lyric_line') },
  ], [t])

  return (
    <View style={styles.container}>
      <Text size={14} color={theme['q-text-primary']} style={styles.heading}>{t('play_detail_word_lyric_mode')}</Text>
      <View style={[styles.track, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
        {items.map(item => {
          const active = item.value === mode
          return (
            <Button
              key={item.value}
              pressScale={0.97}
              ripple={null}
              accessibilityRole="radio"
              accessibilityLabel={item.label}
              accessibilityState={{ checked: active }}
              onPress={() => { updateSetting({ 'playDetail.isWordLyric': item.value === 'word' }) }}
              style={[
                styles.option,
                active && {
                  backgroundColor: theme['q-surface-tint'],
                  borderColor: theme['q-accent'],
                  borderWidth: StyleSheet.hairlineWidth,
                },
              ]}
            >
              <Text
                size={13}
                numberOfLines={1}
                color={active ? theme['q-accent-text'] : theme['q-text-secondary']}
                style={{ fontWeight: active ? '700' : '500' }}
              >
                {item.label}
              </Text>
            </Button>
          )
        })}
      </View>
      <Text size={11} color={theme['q-text-secondary']} style={styles.hint}>{t('play_detail_word_lyric_hint')}</Text>
    </View>
  )
})

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch', paddingHorizontal: 16, paddingVertical: 10 },
  heading: { fontWeight: '600', marginBottom: 8 },
  track: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  option: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    borderRadius: 11,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { marginTop: 8, lineHeight: 16 },
})
