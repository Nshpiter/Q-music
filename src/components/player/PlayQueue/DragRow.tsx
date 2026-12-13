import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, PanResponder, View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'

export default ({ children, enabled, index, count, onMove, height, longPress = false, onDragChange, highlight }: { children: ReactNode, enabled: boolean, index: number, count: number, height: number, longPress?: boolean, onDragChange?: (value: boolean) => void, onMove: (steps: number) => void, /** 整行高亮底色（当前播放），覆盖到行尾按钮 */ highlight?: string }) => {
  const theme = useTheme()
  const translation = useRef(new Animated.Value(0)).current
  const [dragging, setDragging] = useState(false)
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null)
  const armed = useRef(false)
  useEffect(() => () => {
    if (hold.current) clearTimeout(hold.current)
    if (armed.current) onDragChange?.(false)
  }, [onDragChange])
  const latest = useRef({ enabled, index, count, onMove })
  latest.current = { enabled, index, count, onMove }
  const responder = useMemo(() => {
    const finish = (dy: number, cancelled: boolean) => {
      if (hold.current) clearTimeout(hold.current)
      if (!armed.current) return
      armed.current = false
      onDragChange?.(false)
      const state = latest.current
      const steps = cancelled || !state.enabled ? 0 : Math.max(-state.index, Math.min(state.count - state.index - 1, Math.round(dy / height)))
      Animated.spring(translation, { toValue: steps * height, stiffness: 380, damping: 32, mass: 0.8, useNativeDriver: true }).start(({ finished }) => {
        if (finished && steps) latest.current.onMove(steps)
        translation.setValue(0)
        setDragging(false)
      })
    }
    return PanResponder.create({
      onStartShouldSetPanResponder: () => latest.current.enabled,
      onPanResponderGrant: () => {
        const start = () => { translation.stopAnimation(); armed.current = true; setDragging(true); onDragChange?.(true) }
        if (longPress) hold.current = setTimeout(start, 250)
        else start()
      },
      onPanResponderMove: (_, gesture) => {
        if (!armed.current) {
          if (hold.current && Math.abs(gesture.dy) > 8) clearTimeout(hold.current)
          return
        }
        translation.setValue(Math.max(-latest.current.index * height, Math.min((latest.current.count - latest.current.index - 1) * height, gesture.dy)))
      },
      onPanResponderRelease: (_, gesture) => { finish(gesture.dy, false) },
      onPanResponderTerminate: () => { finish(0, true) },
      onPanResponderTerminationRequest: () => !armed.current,
    })
  }, [translation, height, longPress, onDragChange])
  return <Animated.View style={{ height, flexDirection: 'row', alignItems: 'center', borderRadius: 14, backgroundColor: dragging ? theme['q-surface-raised'] : (highlight ?? 'transparent'), transform: [{ translateY: translation }], zIndex: dragging ? 20 : 0, elevation: dragging ? 6 : 0 }}>
    {children}
    {enabled ? <View {...responder.panHandlers} accessible accessibilityRole="adjustable" accessibilityLabel={global.i18n.t('playlist_order_title')} accessibilityActions={[{ name: 'increment', label: global.i18n.t('playlist_order_down') }, { name: 'decrement', label: global.i18n.t('playlist_order_up') }]} onAccessibilityAction={event => {
      const steps = event.nativeEvent.actionName == 'increment' ? 1 : -1
      if (index + steps >= 0 && index + steps < count) onMove(steps)
    }} style={{ width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }}><Icon name="menu" size={20} color={theme['q-accent-text']} /></View> : null}
  </Animated.View>
}
