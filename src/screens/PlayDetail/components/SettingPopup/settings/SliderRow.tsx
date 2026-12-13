import { StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import Slider, { type SliderProps } from '@/components/common/Slider'
import { useTheme } from '@/store/theme/hook'

interface SliderRowProps extends SliderProps {
  label: string
  /** 右侧显示的当前值，已格式化 */
  display: string
  /** 可选的右侧小操作，例如“重置” */
  action?: { label: string, onPress: () => void }
}

/**
 * 播放设置里统一的滑块行：标题在左、数值在右，滑块独占整行。
 * 所有滑块左右对齐，数值宽度变化不会推动滑块。
 */
export default ({ label, display, action, ...slider }: SliderRowProps) => {
  const theme = useTheme()
  return (
    <View style={styles.row}>
      <View style={styles.head}>
        <Text size={14} numberOfLines={1} color={theme['q-text-primary']} style={styles.label}>{label}</Text>
        <Text size={13} color={theme['q-accent-text']} style={styles.value}>{display}</Text>
        {action ? (
          <Button pressScale={0.94} accessibilityLabel={`${action.label} ${label}`} onPress={action.onPress}
            style={[styles.action, { backgroundColor: theme['q-surface-tint'] }]}>
            <Text size={12} color={theme['q-accent-text']} style={styles.actionLabel}>{action.label}</Text>
          </Button>
        ) : null}
      </View>
      <Slider accessibilityLabel={label} {...slider} style={styles.slider} />
    </View>
  )
}

const styles = StyleSheet.create({
  row: { alignSelf: 'stretch', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 28 },
  label: { flex: 1, minWidth: 0, fontWeight: '600' },
  value: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  action: { height: 26, paddingHorizontal: 10, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { fontWeight: '600' },
  // 原生滑块两端自带内边距，向外扩一点让滑块端点与标题左右对齐
  slider: { alignSelf: 'stretch', marginHorizontal: -10, height: 36 },
})
