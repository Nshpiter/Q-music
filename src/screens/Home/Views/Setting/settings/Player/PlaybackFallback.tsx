import { memo } from 'react'
import { StyleSheet, View } from 'react-native'
import SubTitle from '../../components/SubTitle'
import CheckBoxItem from '../../components/CheckBoxItem'
import OptionGroup from '../../components/OptionGroup'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { fallbackPlatformOrder } from '@/utils/playbackPolicy'

const names: Record<string, string> = { wy: '网易云音乐', tx: 'QQ 音乐', kg: '酷狗音乐', kw: '酷我音乐', mg: '咪咕音乐' }

export default memo(() => {
  const downgrade = useSettingValue('player.autoQualityFallback')
  const crossPlatform = useSettingValue('player.autoSourceFallback')
  const order = useSettingValue('player.fallbackOrder')
  const platforms = fallbackPlatformOrder(useSettingValue('player.fallbackPlatforms'))
  const theme = useTheme()
  const t = useI18n()
  const move = (index: number, step: number) => {
    const list = [...platforms]
    const target = index + step
    if (target < 0 || target >= list.length) return
    ;[list[index], list[target]] = [list[target], list[index]]
    updateSetting({ 'player.fallbackPlatforms': list.join(',') })
  }
  return (
    <SubTitle title={t('playback_fallback_title')}>
      <CheckBoxItem label={t('playback_fallback_quality')} check={downgrade} onChange={value => { updateSetting({ 'player.autoQualityFallback': value }) }} />
      <CheckBoxItem label={t('playback_fallback_source')} check={crossPlatform} onChange={value => { updateSetting({ 'player.autoSourceFallback': value }) }} />
      {/* 先保音质还是先保平台：跨平台换源和备用音源降档都会用到，任一开启就显示，避免隐藏后仍在生效。 */}
      {crossPlatform || downgrade ? (
        <View style={styles.subBlock}>
          <OptionGroup
            columns={2}
            value={order}
            onChange={value => { updateSetting({ 'player.fallbackOrder': value }) }}
            items={(['source', 'quality'] as const).map(value => ({ value, label: t(`playback_fallback_${value}_first`) }))}
          />
        </View>
      ) : null}
      {crossPlatform ? (
        <View style={styles.subBlock}>
          <Text size={12} color={theme['q-text-secondary']} style={styles.subLabel}>{t('playback_fallback_platforms')}</Text>
          <View style={[styles.platformList, { borderColor: theme['q-outline'], backgroundColor: theme['q-surface-base'] }]}>
            {platforms.map((source, index) => (
              <View
                key={source}
                style={[
                  styles.row,
                  index < platforms.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme['q-outline'] },
                ]}
              >
                <Text style={styles.name} size={13.5} color={theme['q-text-primary']}>{index + 1}. {names[source]}</Text>
                {([-1, 1] as const).map(step => (
                  <Button
                    key={step}
                    disabled={index + step < 0 || index + step >= platforms.length}
                    accessibilityLabel={`${names[source]} ${t(step < 0 ? 'playback_fallback_up' : 'playback_fallback_down')}`}
                    onPress={() => { move(index, step) }}
                    style={styles.arrow}
                  >
                    <Text size={16} color={theme['q-accent-text']}>{step < 0 ? '↑' : '↓'}</Text>
                  </Button>
                ))}
              </View>
            ))}
          </View>
        </View>
      ) : null}
      <Text size={12} color={theme['q-text-secondary']} style={styles.hint}>{t('playback_fallback_hint')}</Text>
    </SubTitle>
  )
})

const styles = StyleSheet.create({
  subBlock: { marginTop: 8, gap: 8 },
  subLabel: { marginTop: 4, lineHeight: 18 },
  platformList: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 14, minHeight: 44 },
  name: { flex: 1, fontWeight: '500' },
  arrow: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  hint: { marginTop: 10, lineHeight: 19 },
})
