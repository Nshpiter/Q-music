import { StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import SourceLogo from '@/components/SourceLogo'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import type { DailyProvider } from '@/core/musicAccount/daily'

const PROVIDERS: readonly DailyProvider[] = ['tx', 'wy', 'kg']
const PROVIDER_LABEL_KEYS = {
  tx: 'setting_music_account_qq',
  wy: 'setting_music_account_netease',
  kg: 'setting_music_account_kugou',
} as const
const CHIP_SIZE = 30
const LOGO_SIZE = 16
// 图标本身较小，上下扩展热区到约 48dp；左右不扩展，避免相邻图标热区重叠。
const CHIP_HIT_SLOP = { top: 9, bottom: 9, left: 1, right: 1 }

interface DailyProviderSwitchProps {
  provider: DailyProvider
  disabled: boolean
  onChange: (provider: DailyProvider) => void
}

// 每日推荐的平台切换：只用图标，放在推荐卡标题行内，避免单独占用一整行。
export default ({ provider, disabled, onChange }: DailyProviderSwitchProps) => {
  const theme = useTheme()
  const t = useI18n()
  return (
    <View accessibilityRole="tablist" style={styles.track}>
      {PROVIDERS.map(source => {
        const active = provider == source
        return (
          <Button
            key={source}
            ripple={null}
            pressScale={0.9}
            disabled={disabled}
            hitSlop={CHIP_HIT_SLOP}
            accessibilityRole="tab"
            accessibilityLabel={t(PROVIDER_LABEL_KEYS[source])}
            accessibilityState={{ selected: active }}
            onPress={() => { onChange(source) }}
            style={[
              styles.chip,
              {
                backgroundColor: active ? theme['q-surface-tint'] : 'transparent',
                borderColor: active ? theme['q-accent'] : 'transparent',
                opacity: active ? 1 : 0.5,
              },
            ]}
          >
            <SourceLogo source={source} size={LOGO_SIZE} />
          </Button>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  chip: {
    width: CHIP_SIZE,
    height: CHIP_SIZE,
    borderRadius: CHIP_SIZE / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
