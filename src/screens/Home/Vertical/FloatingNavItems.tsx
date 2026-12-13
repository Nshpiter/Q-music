import { memo, useEffect, useRef } from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { useMotion } from '@/utils/useMotion'
import { MOBILE_NAV } from './BottomNav'

type NavId = typeof MOBILE_NAV[number]['id']

interface Props {
  activeId: NavId
  itemHeight: number
  isCar: boolean
  // 菜单收起时直接对齐指示器，避免下次展开时看到从旧位置滑过来
  visible: boolean
  onSelect: (id: NavId) => void
}

// 与底部 dock 选中胶囊同一组弹簧参数，保证两种导航的手感一致
const SLIDE_SPRING = { stiffness: 420, damping: 32, mass: 0.72, useNativeDriver: true, isInteraction: false } as const
// 滑动途中胶囊纵向拉伸、横向收窄，模拟 dock 水滴被拖动时的形变
const STRETCH_IN_MS = 110
const INSET = 4

export default memo(({ activeId, itemHeight, isCar, visible, onSelect }: Props) => {
  const t = useI18n()
  const theme = useTheme()
  const motion = useMotion()
  const index = Math.max(0, MOBILE_NAV.findIndex(item => item.id == activeId))
  const slide = useRef(new Animated.Value(index * itemHeight)).current
  const stretch = useRef(new Animated.Value(0)).current
  const lastIndex = useRef(index)

  useEffect(() => {
    const target = index * itemHeight
    const moved = lastIndex.current != index
    lastIndex.current = index
    slide.stopAnimation()
    stretch.stopAnimation()
    if (!motion || !visible) {
      slide.setValue(target)
      stretch.setValue(0)
      return
    }
    Animated.spring(slide, { ...SLIDE_SPRING, toValue: target, restDisplacementThreshold: 0.3, restSpeedThreshold: 3 }).start()
    if (moved) {
      Animated.sequence([
        Animated.timing(stretch, { toValue: 1, duration: STRETCH_IN_MS, useNativeDriver: true, isInteraction: false }),
        Animated.spring(stretch, { ...SLIDE_SPRING, toValue: 0 }),
      ]).start()
    }
  }, [index, itemHeight, motion, slide, stretch, visible])

  const indicatorStyle = {
    height: itemHeight,
    backgroundColor: theme['q-surface-tint'],
    borderColor: theme['q-outline'],
    transform: [
      { translateY: slide },
      { scaleX: stretch.interpolate({ inputRange: [0, 1], outputRange: [1, 0.9] }) },
      { scaleY: stretch.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) },
    ],
  }

  // 关闭按压底色：选中反馈统一由滑动胶囊承担，避免目标项先亮起形成“双胶囊”
  return <View style={styles.list}>
    <Animated.View pointerEvents="none" style={[styles.indicator, indicatorStyle]} />
    {MOBILE_NAV.map(item => {
      const selected = item.id == activeId
      const color = selected ? theme['q-accent-text'] : theme['q-text-secondary']
      return <Button key={item.id} pressScale={0.92} ripple={null} accessibilityRole="tab" accessibilityLabel={t(item.label)} accessibilityState={{ selected }}
        onPress={() => { onSelect(item.id) }} style={[styles.item, { height: itemHeight }]}>
        <Icon accessible={false} selected={selected} name={item.icon} rawSize={isCar ? 25 : 20} color={color} />
        <Text size={isCar ? 13 : 10} numberOfLines={1} color={color} style={selected ? styles.activeLabel : styles.label}>{t(item.label)}</Text>
      </Button>
    })}
  </View>
})

const styles = StyleSheet.create({
  list: { paddingHorizontal: INSET },
  indicator: { position: 'absolute', top: 0, left: INSET, right: INSET, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth },
  item: { borderRadius: 17, alignItems: 'center', justifyContent: 'center', gap: 4 },
  label: { fontWeight: '500' },
  activeLabel: { fontWeight: '700' },
})
