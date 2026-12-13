import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, type GestureResponderEvent, Keyboard, PanResponder, Pressable, StyleSheet, View } from 'react-native'
import { setNavActiveId } from '@/core/common'
import { useI18n } from '@/lang'
import { useNavActiveId } from '@/store/common/hook'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import GlassSurface, { type SelectionMotion } from '@/components/common/GlassSurface'
import { useTheme } from '@/store/theme/hook'
import { useMotion } from '@/utils/useMotion'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { clampBottomNavLensLeft, resolveBottomNavSlot } from '@/utils/floatingNavigation'
import { useStandaloneSettingReturn } from '@/store/setting/navigation'

export const MOBILE_NAV = [
  { id: 'nav_discover', icon: 'discover', label: 'mobile_discover' },
  { id: 'nav_search', icon: 'nav-search', label: 'mobile_search' },
  { id: 'nav_songlist', icon: 'album', label: 'nav_songlist' },
  { id: 'nav_love', icon: 'user', label: 'mobile_library' },
] as const

const BAR_INSET = 6
const LONG_PRESS_MS = 165

interface NavItemProps {
  id: typeof MOBILE_NAV[number]['id']
  icon: typeof MOBILE_NAV[number]['icon']
  label: typeof MOBILE_NAV[number]['label']
  selected: boolean
  active: boolean
  itemIndex: number
  cellWidth: number
  onTouchAnchor: (itemIndex: number, locationX: number, pageX: number, pageY: number) => void
  onSelectTab: (id: typeof MOBILE_NAV[number]['id']) => void
}

const NavItem = memo(({ id, icon, label, selected, active, itemIndex, cellWidth, onTouchAnchor, onSelectTab }: NavItemProps) => {
  const { isCar } = useAdaptiveLayout()
  const theme = useTheme()
  const t = useI18n()
  const activeColor = theme['q-accent-text']
  const inactiveColor = theme.isDark ? 'rgba(226, 232, 240, 0.72)' : '#4c5766'

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={t(label)}
      accessibilityState={{ selected }}
      style={[styles.touchTarget, isCar && { minHeight: 64 }]}
      onTouchStart={(event) => {
        if (cellWidth > 0) {
          onTouchAnchor(itemIndex, event.nativeEvent.locationX, event.nativeEvent.pageX, event.nativeEvent.pageY)
        }
      }}
      onPressIn={(event) => {
        if (cellWidth > 0 && !event.defaultPrevented) {
          onTouchAnchor(itemIndex, event.nativeEvent.locationX, event.nativeEvent.pageX, event.nativeEvent.pageY)
        }
      }}
      onPress={() => {
        onSelectTab(id)
      }}
    >
      <View pointerEvents="none" style={styles.item}>
        <View style={styles.iconFace}>
          <Icon
            accessible={false}
            name={icon}
            selected={active}
            rawSize={isCar ? 25 : 20}
            color={active ? activeColor : inactiveColor}
          />
        </View>
        <Text
          style={[styles.label, active && styles.activeLabel]}
          size={isCar ? 14 : 10.5}
          color={active ? activeColor : inactiveColor}
          numberOfLines={1}
        >
          {t(label)}
        </Text>
      </View>
    </Pressable>
  )
})

export default memo(() => {
  const activeId = useNavActiveId()
  const { isCar } = useAdaptiveLayout()
  const motion = useMotion()
  const [width, setWidth] = useState(0)
  const pillX = useRef(new Animated.Value(0)).current
  const dragBoost = useRef(new Animated.Value(0)).current

  const draggingRef = useRef(false)
  const settlingRef = useRef(false)
  const [selectionMotion, setSelectionMotion] = useState<SelectionMotion>('idle')
  const settleAnimation = useRef<Animated.CompositeAnimation | null>(null)
  const draggedInGestureRef = useRef(false)
  const [previewSlot, setPreviewSlot] = useState<number | null>(null)
  const activeDragSlotRef = useRef(-1)
  const originLocalXRef = useRef(0)
  const originPageXRef = useRef(0)
  const originPageYRef = useRef(0)
  const anchorSyncedRef = useRef(false)
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cellWidth = Math.max(0, (width - BAR_INSET * 2) / MOBILE_NAV.length)
  const pillWidth = Math.max(0, cellWidth - 4)
  const standaloneReturn = useStandaloneSettingReturn()
  const resolvedActiveId = activeId == 'nav_setting' && standaloneReturn ? standaloneReturn : activeId
  const index = Math.max(0, MOBILE_NAV.findIndex(item => item.id == resolvedActiveId || (item.id == 'nav_love' && (resolvedActiveId == 'download' || resolvedActiveId == 'nav_setting'))))
  const indexRef = useRef(index)
  indexRef.current = index
  const metricsRef = useRef({ width, cellWidth, pillWidth, motion })
  metricsRef.current = { width, cellWidth, pillWidth, motion }

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }, [])

  const applyDragPosition = useCallback((localX: number) => {
    const { width: w, pillWidth: pw } = metricsRef.current
    if (w <= 0 || pw <= 0) return
    const clampedLeft = clampBottomNavLensLeft(localX, w, pw, BAR_INSET)
    pillX.setValue(clampedLeft)

    const slot = resolveBottomNavSlot(localX, w, MOBILE_NAV.length, BAR_INSET)
    if (slot != activeDragSlotRef.current) {
      activeDragSlotRef.current = slot
      setPreviewSlot(slot)
    }
  }, [pillX])

  const activateDrag = useCallback((localX: number) => {
    const { width: w, pillWidth: pw, motion: allowMotion } = metricsRef.current
    if (w <= 0 || pw <= 0) return
    clearLongPressTimer()
    if (!draggingRef.current) {
      draggingRef.current = true
      settleAnimation.current?.stop()
      settlingRef.current = false
      setSelectionMotion('dragging')
      draggedInGestureRef.current = true
      activeDragSlotRef.current = -1
      dragBoost.stopAnimation()
      if (allowMotion) {
        Animated.spring(dragBoost, {
          toValue: 1,
          stiffness: 400,
          damping: 35,
          mass: 0.72,
          overshootClamping: true,
          isInteraction: false,
          useNativeDriver: true,
        }).start()
      } else {
        dragBoost.setValue(1)
      }
    }
    applyDragPosition(localX)
  }, [applyDragPosition, clearLongPressTimer, dragBoost])

  const settleToSlot = useCallback((targetSlot: number) => {
    const { width: w, cellWidth: cw, pillWidth: pw, motion: allowMotion } = metricsRef.current
    if (w <= 0 || pw <= 0) return
    const target = BAR_INSET + 2 + cw * targetSlot
    pillX.stopAnimation()
    dragBoost.stopAnimation()
    if (!allowMotion) {
      settlingRef.current = false
      setSelectionMotion('idle')
      pillX.setValue(target)
      dragBoost.setValue(0)
      return
    }
    settlingRef.current = true
    setSelectionMotion('settling')
    const spring = { stiffness: 420, damping: 32, mass: 0.72, overshootClamping: true, useNativeDriver: true, isInteraction: false }
    const animation = Animated.parallel([
      Animated.spring(pillX, { ...spring, toValue: target, restDisplacementThreshold: 0.3, restSpeedThreshold: 3 }),
      Animated.spring(dragBoost, { ...spring, toValue: 0, restDisplacementThreshold: 0.01, restSpeedThreshold: 0.1 }),
    ])
    settleAnimation.current = animation
    animation.start(({ finished }) => {
      if (!finished || settleAnimation.current !== animation) return
      settleAnimation.current = null
      settlingRef.current = false
      setSelectionMotion('idle')
    })
  }, [dragBoost, pillX])

  const finishTouch = useCallback((commit: boolean, event?: GestureResponderEvent) => {
    clearLongPressTimer()
    anchorSyncedRef.current = false
    if (!draggingRef.current) return
    draggingRef.current = false
    // 只拦截本次抬手派发的 press，后续无触摸的键盘和读屏激活仍可切页。
    setTimeout(() => { if (!draggingRef.current) draggedInGestureRef.current = false }, 0)
    const { width: barWidth } = metricsRef.current
    const pageX = event?.nativeEvent.pageX
    const releaseSlot = pageX == null ? activeDragSlotRef.current : resolveBottomNavSlot(originLocalXRef.current + pageX - originPageXRef.current, barWidth, MOBILE_NAV.length, BAR_INSET)
    const finalSlot = commit && releaseSlot >= 0 ? releaseSlot : indexRef.current
    activeDragSlotRef.current = -1
    settleToSlot(finalSlot)
    setPreviewSlot(null)
    if (commit && finalSlot != indexRef.current) {
      Keyboard.dismiss()
      setNavActiveId(MOBILE_NAV[finalSlot].id)
    }
  }, [clearLongPressTimer, settleToSlot])

  const handleTouchAnchor = useCallback((itemIndex: number, locationX: number, pageX: number, pageY: number) => {
    const { cellWidth: cw } = metricsRef.current
    if (cw <= 0) return
    originLocalXRef.current = BAR_INSET + itemIndex * cw + locationX
    originPageXRef.current = pageX
    originPageYRef.current = pageY
    anchorSyncedRef.current = true
  }, [])

  const handleTouchStart = useCallback((event: GestureResponderEvent) => {
    clearLongPressTimer()
    draggedInGestureRef.current = false
    const { pageX, pageY, locationX } = event.nativeEvent
    if (!anchorSyncedRef.current) {
      originLocalXRef.current = locationX
      originPageXRef.current = pageX
      originPageYRef.current = pageY
    }
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null
      activateDrag(originLocalXRef.current)
    }, LONG_PRESS_MS)
  }, [activateDrag, clearLongPressTimer])

  const handleTouchMove = useCallback((event: GestureResponderEvent) => {
    const { pageX, pageY } = event.nativeEvent
    const dx = pageX - originPageXRef.current
    const dy = pageY - originPageYRef.current
    const currentLocalX = originLocalXRef.current + dx
    if (!draggingRef.current) {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
        clearLongPressTimer()
        return
      }
      if (Math.abs(dx) > 9 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        activateDrag(currentLocalX)
      }
      return
    }
    applyDragPosition(currentLocalX)
  }, [activateDrag, applyDragPosition, clearLongPressTimer])

  const handleSelectTab = useCallback((id: typeof MOBILE_NAV[number]['id']) => {
    if (draggedInGestureRef.current) return
    if (settlingRef.current) {
      settleAnimation.current?.stop()
      settleAnimation.current = null
      settlingRef.current = false
      setSelectionMotion('idle')
      dragBoost.stopAnimation()
      dragBoost.setValue(0)
    }
    Keyboard.dismiss()
    setNavActiveId(id)
  }, [dragBoost])

  // 拖拽态拦截父级 PagerView 横滑手势，确保底栏液态玻璃水滴顺畅跟手
  const dragCapture = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onStartShouldSetPanResponderCapture: () => false,
    onMoveShouldSetPanResponderCapture: (_, gesture) =>
      draggingRef.current || (Math.abs(gesture.dx) > 9 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.15),
    onPanResponderTerminationRequest: () => false,
    onPanResponderRelease: event => { finishTouch(true, event) },
    onPanResponderTerminate: () => { finishTouch(false) },
  }), [finishTouch])

  useEffect(() => () => { clearLongPressTimer(); settleAnimation.current?.stop() }, [clearLongPressTimer])

  useEffect(() => {
    if (draggingRef.current || settlingRef.current) return
    const target = BAR_INSET + 2 + cellWidth * index
    pillX.stopAnimation()
    // 点击切页已由原生 GlassView.setActiveIndex 统一驱动单段丝滑滑行，
    // 这里直接对齐坐标供下次长按拖拽接管，避免与原生动画并发触发多余重绘
    pillX.setValue(target)
  }, [cellWidth, index, pillX])

  const boostScale = useMemo(() => dragBoost.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.14],
    extrapolate: 'clamp',
  }), [dragBoost])

  return (
    <GlassSurface
      {...dragCapture.panHandlers}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={event => { finishTouch(true, event) }}
      onTouchCancel={() => { finishTouch(false) }}
      selection
      activeIndex={index}
      selectionMotion={selectionMotion}
      tabCount={MOBILE_NAV.length}
      radius={31}
      onLayout={event => { setWidth(event.nativeEvent.layout.width) }}
      style={[styles.container, isCar && { minHeight: 72, borderRadius: 36 }]}
    >
      {pillWidth > 0 ? <Animated.View nativeID="qmusic-glass-selection" collapsable={false} pointerEvents="none" style={[styles.activePill, {
        width: pillWidth,
        transform: [
          { translateX: pillX },
          { scaleX: boostScale },
          { scaleY: boostScale },
        ],
      }]} /> : null}
      {MOBILE_NAV.map((item, itemIndex) => (
        <NavItem
          key={item.id}
          {...item}
          active={itemIndex == (previewSlot ?? index)}
          selected={itemIndex == index}
          itemIndex={itemIndex}
          cellWidth={cellWidth}
          onTouchAnchor={handleTouchAnchor}
          onSelectTab={handleSelectTab}
        />
      ))}
    </GlassSurface>
  )
})

const styles = StyleSheet.create({
  activePill: { position: 'absolute', left: 0, top: 4, bottom: 4, borderRadius: 27 },
  container: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: BAR_INSET,
    paddingVertical: 4,
    marginHorizontal: 16,
    marginBottom: 10,
  },
  touchTarget: {
    flex: 1,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 26,
  },
  item: {
    width: '100%',
    maxWidth: 96,
    minHeight: 48,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconFace: {
    width: 42,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeLabel: { fontWeight: '700' },
  label: {
    width: '100%',
    marginTop: 2,
    textAlign: 'center',
    fontWeight: '500',
  },
})
