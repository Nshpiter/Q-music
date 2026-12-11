import { useCallback, useEffect, useMemo, useRef } from 'react'
import { Animated, AppState, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import { Navigation } from 'react-native-navigation'
import Modal, { type ModalType } from './Modal'
import { useTheme } from '@/store/theme/hook'
import { useNavigationBarHeight } from '@/store/common/hook'
import { useMotion } from '@/utils/useMotion'
import { Q_UI } from '@/theme/ui'

// 内容保持有界高度，FlatList 才能正确测量并滚动；退场结束后再关闭原生窗口。
export default ({ visible, onClose, onClosed, onOpened, onBack = onClose, transient = false, maxHeight = 680, testID = 'playlist-bottom-sheet', children }: { visible: boolean, onClose: () => void, onClosed?: () => void, onOpened?: () => void, onBack?: () => void, transient?: boolean, maxHeight?: number, testID?: string, children: React.ReactNode }) => {
  const modal = useRef<ModalType>(null)
  const { height } = useWindowDimensions()
  const navBarHeight = useNavigationBarHeight()
  const sheetBottomPad = 12 + Math.max(0, navBarHeight - 4)
  const sheetHeight = Math.min(height * 0.82, maxHeight + Math.max(0, navBarHeight - 4))
  const theme = useTheme()
  const motion = useMotion()
  const offset = useRef(new Animated.Value(sheetHeight)).current
  const shown = useRef(false)
  const dragOffset = useRef(0)
  const desired = useRef(visible)
  desired.current = visible
  const afterClose = useRef(onClosed)
  afterClose.current = onClosed
  const afterOpen = useRef(onOpened)
  afterOpen.current = onOpened

  const settle = useCallback((open: boolean) => {
    offset.stopAnimation()
    const finish = () => {
      if (open && desired.current) afterOpen.current?.()
      if (!open && !desired.current && shown.current) {
        shown.current = false
        modal.current?.setVisible(false)
        afterClose.current?.()
      }
    }
    if (!motion) { offset.setValue(open ? 0 : sheetHeight); finish(); return }
    Animated.spring(offset, { toValue: open ? 0 : sheetHeight, ...Q_UI.motion.settle, overshootClamping: !open, useNativeDriver: true }).start(({ finished }) => { if (finished) finish() })
  }, [motion, offset, sheetHeight])

  useEffect(() => {
    if (visible && !shown.current) {
      shown.current = true
      offset.setValue(motion ? sheetHeight : 0)
      modal.current?.setVisible(true)
    } else if (shown.current) settle(visible)
    return () => { offset.stopAnimation() }
  }, [visible, sheetHeight, motion, offset, settle])

  useEffect(() => {
    if (!transient) return
    const dismiss = () => {
      if (!shown.current) return
      offset.stopAnimation()
      offset.setValue(sheetHeight)
      shown.current = false
      modal.current?.setVisible(false)
      onClose()
      afterClose.current?.()
    }
    const app = AppState.addEventListener('change', state => { if (state != 'active') dismiss() })
    const page = Navigation.events().registerComponentDidDisappearListener(dismiss)
    return () => { app.remove(); page.remove() }
  }, [transient, offset, sheetHeight, onClose])

  const drag = useMemo(() => PanResponder.create({
    // 仅拖动柄捕获起点，手指离开柄后仍连续跟随；不接管下面的列表滚动。
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderGrant: () => { offset.stopAnimation(value => { dragOffset.current = value }) },
    onPanResponderMove: (_, gesture) => { offset.setValue(Math.max(0, dragOffset.current + gesture.dy)) },
    onPanResponderRelease: (_, gesture) => {
      if (dragOffset.current + gesture.dy > sheetHeight * 0.2 || (gesture.dy > 16 && gesture.vy > 0.8)) onClose()
      else settle(true)
    },
    onPanResponderTerminate: () => { settle(true) },
  }), [offset, onClose, settle, sheetHeight])

  return <Modal ref={modal} animationType="none" statusBarPadding={false} keyHide={false} bgHide={false} onRequestClose={onBack} onShow={() => { settle(desired.current) }}>
    <View style={styles.root} pointerEvents={visible ? 'box-none' : 'none'}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: offset.interpolate({ inputRange: [0, sheetHeight], outputRange: [0.3, 0], extrapolate: 'clamp' }) }]} />
      <Pressable accessible={false} importantForAccessibility="no" style={StyleSheet.absoluteFill} onPress={onClose} />
      <Animated.View testID={testID} accessibilityViewIsModal style={[styles.sheet, { height: sheetHeight, paddingBottom: sheetBottomPad, backgroundColor: theme['c-content-background'], borderColor: theme['q-outline'], transform: [{ translateY: offset }] }]}>
        <View {...drag.panHandlers} testID="bottom-sheet-handle" style={styles.gripArea} accessible={false}>
          <View style={[styles.grip, { backgroundColor: theme['q-text-secondary'] }]} />
        </View>
        {children}
      </Animated.View>
    </View>
  </Modal>
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: { width: '100%', maxWidth: 600, alignSelf: 'center', borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: StyleSheet.hairlineWidth, borderBottomWidth: 0, overflow: 'hidden', paddingBottom: 12 },
  gripArea: { height: 28, alignItems: 'center', justifyContent: 'center' },
  grip: { width: 34, height: 4, borderRadius: 2, opacity: 0.3 },
})
