import { useEffect, useRef } from 'react'
import { Animated, Easing } from 'react-native'
import { useDetailVisible } from './detailVisibility'
import { useIsPlay } from '@/store/player/hook'
import { useMotion } from '@/utils/useMotion'

// 只在播放详情可见且应用在前台时驱动装饰动画，不占用后台播放资源。
export default (enabled: boolean, duration: number) => {
  const visible = useDetailVisible()
  const playing = useIsPlay()
  const motion = useMotion()
  const moving = enabled && visible && playing && motion
  const drift = useRef(new Animated.Value(0)).current
  const target = useRef(1)
  useEffect(() => {
    if (!moving) return
    let cancelled = false
    // 恢复时读取原生当前相位，沿暂停前的方向走完剩余距离。
    const advance = (position: number) => {
      if (cancelled) return
      if (position === target.current) target.current = 1 - target.current
      const dest = target.current
      Animated.timing(drift, {
        toValue: dest,
        duration: Math.max(1, Math.round(duration * Math.abs(dest - position))),
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: true,
        isInteraction: false,
      }).start(({ finished }) => { if (finished) advance(dest) })
    }
    drift.stopAnimation(advance)
    return () => { cancelled = true; drift.stopAnimation() }
  }, [drift, duration, moving])
  return { drift, moving }
}
