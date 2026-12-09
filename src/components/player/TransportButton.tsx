import { useEffect, useRef } from 'react'
import { Animated, StyleSheet, type ColorValue } from 'react-native'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useMotion } from '@/utils/useMotion'
import { Q_UI } from '@/theme/ui'

// 根据 Ionicons 字形表真实度量校正几何与视觉重心（lsb=0 导致字形偏左、基线偏下）。
const getOpticalOffset = (icon: string, iconSize: number) => {
  switch (icon) {
    case 'prevMusic':
      return [{ translateX: iconSize * 0.085 }, { translateY: -iconSize * 0.06 }]
    case 'nextMusic':
      return [{ translateX: iconSize * 0.1 }, { translateY: -iconSize * 0.06 }]
    case 'pause':
      return [{ translateX: iconSize * 0.14 }, { translateY: -iconSize * 0.078 }]
    case 'play':
      return [{ translateX: iconSize * 0.135 }, { translateY: -iconSize * 0.07 }]
    default:
      return []
  }
}
export default ({ icon, label, onPress, size = 48, faceSize = size, iconSize = 24, primary = false, outlined = false, opticalAlign = false, color }: {
  icon: string
  label: string
  onPress: () => void
  size?: number
  faceSize?: number
  iconSize?: number
  primary?: boolean
  outlined?: boolean
  opticalAlign?: boolean
  color?: ColorValue
}) => {
  const theme = useTheme()
  const foreground = color ?? theme['q-text-primary']
  const motion = useMotion()
  const scale = useRef(new Animated.Value(1)).current
  const press = (pressed: boolean) => {
    scale.stopAnimation()
    if (!motion) { scale.setValue(1); return }
    Animated.spring(scale, { toValue: pressed ? 0.9 : 1, ...Q_UI.motion.press, useNativeDriver: true }).start()
  }
  useEffect(() => {
    if (!motion) { scale.stopAnimation(); scale.setValue(1) }
    return () => { scale.stopAnimation() }
  }, [motion, scale])
  // 播放／暂停等图标切换时轻弹一下，让状态变化可感知
  const iconScale = useRef(new Animated.Value(1)).current
  const lastIcon = useRef(icon)
  useEffect(() => {
    if (lastIcon.current == icon) return
    lastIcon.current = icon
    iconScale.stopAnimation()
    if (!motion) { iconScale.setValue(1); return }
    iconScale.setValue(0.72)
    Animated.spring(iconScale, { toValue: 1, stiffness: 420, damping: 18, mass: 0.7, useNativeDriver: true }).start()
  }, [icon, iconScale, motion])
  useEffect(() => () => { iconScale.stopAnimation() }, [iconScale])
  const iconTransform = opticalAlign
    ? [...getOpticalOffset(icon, iconSize), { scale: iconScale }]
    : [{ scale: iconScale }]
  return <Button
    accessibilityLabel={label}
    ripple={null}
    onPress={onPress}
    onPressIn={() => { press(true) }}
    onPressOut={() => { press(false) }}
    // 横向相邻按钮共用连续栏位，不扩张到另一按钮的点击区域。
    hitSlop={{ top: Math.max(0, (44 - size) / 2), bottom: Math.max(0, (44 - size) / 2), left: 0, right: 0 }}
    pressRetentionOffset={{ top: 12, bottom: 12, left: 0, right: 0 }}
    style={[styles.button, { width: size, height: size }]}
  >
    <Animated.View pointerEvents="none" style={[styles.button, {
      width: faceSize,
      height: faceSize,
      borderRadius: faceSize / 2,
      backgroundColor: primary && !outlined ? foreground : 'transparent',
      borderWidth: outlined ? 1 : 0,
      borderColor: foreground,
      transform: [{ scale }],
    }]}>
      <Animated.View style={{ transform: iconTransform }}>
        <Icon accessible={false} name={icon} rawSize={iconSize}
          color={primary && !outlined ? theme['c-content-background'] : foreground}
          style={!opticalAlign && icon == 'play' ? { marginLeft: 2 } : undefined} />
      </Animated.View>
    </Animated.View>
  </Button>
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', justifyContent: 'center' },
})
