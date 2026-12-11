import { useCallback, useEffect, useMemo, useRef } from 'react'
import { Animated, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import Modal, { type ModalType } from './Modal'
import { useTheme } from '@/store/theme/hook'
import { useNavigationBarHeight } from '@/store/common/hook'
import { useInteractionMotion } from '@/utils/useMotion'
import { qFloatingShadow } from '@/theme/ui'

export interface DropdownAnchor {
  x: number
  y: number
  w: number
  h: number
}

const EDGE_MARGIN = 12

export default ({
  visible,
  anchor,
  onClose,
  width,
  fullWidth = false,
  maxHeight = 460,
  testID = 'anchored-dropdown',
  children,
}: {
  visible: boolean
  anchor: DropdownAnchor | null
  onClose: () => void
  width?: number
  fullWidth?: boolean
  maxHeight?: number
  testID?: string
  children: React.ReactNode
}) => {
  const modalRef = useRef<ModalType>(null)
  const theme = useTheme()
  const motion = useInteractionMotion()
  const { width: windowWidth, height: windowHeight } = useWindowDimensions()
  const navBarHeight = useNavigationBarHeight()
  const progress = useRef(new Animated.Value(0)).current
  const shownRef = useRef(false)
  const desiredRef = useRef(visible)
  desiredRef.current = visible

  const settle = useCallback((open: boolean) => {
    progress.stopAnimation()
    const finish = () => {
      if (!open && !desiredRef.current && shownRef.current) {
        shownRef.current = false
        modalRef.current?.setVisible(false)
      }
    }
    if (!motion) {
      progress.setValue(open ? 1 : 0)
      finish()
      return
    }
    if (open) {
      Animated.spring(progress, {
        toValue: 1,
        stiffness: 430,
        damping: 32,
        mass: 0.72,
        overshootClamping: true,
        useNativeDriver: true,
      }).start(({ finished }) => { if (finished) finish() })
    } else {
      Animated.timing(progress, {
        toValue: 0,
        duration: 135,
        useNativeDriver: true,
      }).start(({ finished }) => { if (finished) finish() })
    }
  }, [motion, progress])

  useEffect(() => {
    if (visible && !shownRef.current) {
      shownRef.current = true
      progress.setValue(motion ? 0 : 1)
      modalRef.current?.setVisible(true)
    } else if (shownRef.current) {
      settle(visible)
    }
    return () => { progress.stopAnimation() }
  }, [visible, motion, progress, settle])

  const layout = useMemo(() => {
    const safeWidth = Math.max(180, windowWidth - EDGE_MARGIN * 2)
    const panelWidth = fullWidth
      ? Math.min(safeWidth, 560)
      : Math.min(safeWidth, Math.max(width ?? ((anchor?.w ?? 180) + 44), 216))

    const topAnchor = anchor ? Math.round(anchor.y + anchor.h + 6) : 112
    const safeBottom = Math.max(24, navBarHeight + 18)
    const availableBelow = Math.max(160, windowHeight - topAnchor - safeBottom)
    const panelHeight = Math.min(maxHeight, availableBelow, Math.round(windowHeight * 0.62))
    const top = Math.max(EDGE_MARGIN, Math.min(topAnchor, windowHeight - panelHeight - safeBottom))

    const rawLeft = fullWidth
      ? Math.round((windowWidth - panelWidth) / 2)
      : anchor
        ? Math.round(anchor.x)
        : EDGE_MARGIN
    const left = Math.max(EDGE_MARGIN, Math.min(rawLeft, windowWidth - panelWidth - EDGE_MARGIN))

    return { left, top, width: panelWidth, height: panelHeight }
  }, [anchor, fullWidth, maxHeight, navBarHeight, width, windowHeight, windowWidth])

  return (
    <Modal
      ref={modalRef}
      animationType="none"
      statusBarPadding={false}
      keyHide={false}
      bgHide={false}
      onRequestClose={onClose}
      onShow={() => { settle(desiredRef.current) }}
    >
      <View style={styles.root} pointerEvents={visible ? 'box-none' : 'none'}>
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: theme.isDark ? '#000000' : '#0f172a',
              opacity: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [0, theme.isDark ? 0.34 : 0.14],
                extrapolate: 'clamp',
              }),
            },
          ]}
        />
        <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View
          testID={testID}
          accessibilityViewIsModal
          style={[
            styles.panel,
            qFloatingShadow,
            {
              left: layout.left,
              top: layout.top,
              width: layout.width,
              maxHeight: layout.height,
              backgroundColor: theme['c-content-background'],
              borderColor: theme['q-outline'],
              opacity: progress.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 0.9, 1], extrapolate: 'clamp' }),
              transform: [
                { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-12, 0], extrapolate: 'clamp' }) },
                { scaleY: progress.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1], extrapolate: 'clamp' }) },
              ],
            },
          ]}
        >
          {children}
        </Animated.View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  panel: {
    position: 'absolute',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
})
