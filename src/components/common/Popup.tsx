import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import { Animated, View, StyleSheet } from 'react-native'

import Modal, { type ModalType } from './Modal'
import IconButton from '@/components/common/IconButton'
import { useKeyboard } from '@/utils/hooks'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { useMotion } from '@/utils/useMotion'
import { Q_UI } from '@/theme/ui'
import { useNavigationBarHeight } from '@/store/common/hook'
import Text from './Text'

const styles = createStyle({
  centeredView: {
    flex: 1,
  },
  modalView: {
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 10,
    flexGrow: 0,
    flexShrink: 1,
    overflow: 'hidden',
  },
  header: {
    flex: 0,
    flexDirection: 'row',
    minHeight: 50,
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  gripArea: {
    height: 20,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 2,
  },
  grip: {
    width: 34,
    height: 4,
    borderRadius: 2,
    opacity: 0.28,
  },
  title: {
    flexShrink: 1,
    paddingLeft: 16,
    paddingRight: 56,
    paddingTop: 12,
    paddingBottom: 12,
    fontWeight: '600',
  },
  closeBtn: {
    position: 'absolute',
    top: 0,
    right: 4,
    flexGrow: 0,
    flexShrink: 0,
    height: 48,
    width: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
})

export interface PopupProps {
  onHide?: () => void
  onShow?: () => void
  keyHide?: boolean
  bgHide?: boolean
  closeBtn?: boolean
  position?: 'top' | 'left' | 'right' | 'bottom'
  title?: string
  transient?: boolean
  children: React.ReactNode
}

export interface PopupType {
  setVisible: (visible: boolean) => void
}

export default forwardRef<PopupType, PopupProps>(({
  onHide = () => {},
  onShow,
  keyHide = true,
  bgHide = true,
  closeBtn = true,
  position = 'bottom',
  title = '',
  transient = false,
  children,
}: PopupProps, ref) => {
  const theme = useTheme()
  const motion = useMotion()
  const { keyboardShown, keyboardHeight } = useKeyboard()
  // 弹窗窗口已延伸到系统导航栏下方，底部面板自行避让手势条
  const navBarHeight = useNavigationBarHeight()
  const navBarInset = position == 'bottom' ? Math.max(0, navBarHeight - 4) : 0

  const modalRef = useRef<ModalType>(null)
  const reveal = useRef(new Animated.Value(1)).current

  useEffect(() => {
    if (!motion) {
      reveal.stopAnimation()
      reveal.setValue(1)
    }
    return () => { reveal.stopAnimation() }
  }, [motion, reveal])

  useImperativeHandle(ref, () => ({
    setVisible(visible: boolean) {
      reveal.stopAnimation()
      if (visible) reveal.setValue(motion ? 0 : 1)
      modalRef.current?.setVisible(visible)
    },
  }))

  const closeBtnComponent = useMemo(() => closeBtn
    ? <IconButton
        accessibilityLabel={global.i18n.t('close')}
        name="close"
        iconSize={16}
        variant="plain"
        style={styles.closeBtn}
        onPress={() => modalRef.current?.setVisible(false)}
        iconColor={theme['q-text-secondary']}
      />
    : null, [closeBtn, theme])

  const [centeredViewStyle, modalViewStyle] = useMemo(() => {
    switch (position) {
      case 'top':
        return [
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            top: 0,
            justifyContent: 'flex-start',
          },
          {
            width: '100%',
            maxWidth: 620,
            alignSelf: 'center',
            maxHeight: '78%',
            minHeight: '20%',
            borderBottomLeftRadius: 24,
            borderBottomRightRadius: 24,
          },
        ] as const
      case 'left':
        return [
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            top: 0,
            flexDirection: 'row',
            justifyContent: 'flex-start',
          },
          {
            minWidth: '45%',
            maxWidth: '78%',
            height: '100%',
            borderTopRightRadius: 22,
            borderBottomRightRadius: 22,
          },
        ] as const
      case 'right':
        return [
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            top: 0,
            flexDirection: 'row',
            justifyContent: 'flex-end',
          },
          {
            minWidth: '45%',
            maxWidth: '78%',
            height: '100%',
            borderTopLeftRadius: 22,
            borderBottomLeftRadius: 22,
          },
        ] as const
      case 'bottom':
      default:
        return [
          {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            top: 0,
            justifyContent: 'flex-end',
          },
          {
            width: '100%',
            maxWidth: 620,
            alignSelf: 'center',
            maxHeight: '78%',
            minHeight: '20%',
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
          },
        ] as const
    }
  }, [position])

  const panelTransform = useMemo(() => {
    switch (position) {
      case 'top':
        return [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [-32, 0] }) }]
      case 'left':
        return [{ translateX: reveal.interpolate({ inputRange: [0, 1], outputRange: [-36, 0] }) }]
      case 'right':
        return [{ translateX: reveal.interpolate({ inputRange: [0, 1], outputRange: [36, 0] }) }]
      case 'bottom':
      default:
        return [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [34, 0] }) }]
    }
  }, [position, reveal])

  return (
    <Modal
      onHide={onHide}
      onShow={() => {
        if (motion) {
          Animated.spring(reveal, {
            toValue: 1,
            ...Q_UI.motion.settle,
            overshootClamping: true,
            useNativeDriver: true,
          }).start()
        }
        onShow?.()
      }}
      animationType="fade"
      keyHide={keyHide}
      bgHide={bgHide}
      transient={transient}
      bgColor={theme['q-scrim']}
      ref={modalRef}
    >
      <View pointerEvents="box-none" style={{ ...styles.centeredView, ...centeredViewStyle, paddingBottom: keyboardShown ? keyboardHeight : 0 }}>
        <Animated.View
          style={{
            ...styles.modalView,
            ...modalViewStyle,
            backgroundColor: theme['c-content-background'],
            borderColor: theme['q-outline'],
            transform: panelTransform,
            paddingBottom: keyboardShown ? 0 : navBarInset,
          }}
        >
          {position == 'bottom' ? <View style={styles.gripArea} pointerEvents="none">
            <View style={[styles.grip, { backgroundColor: theme['q-text-secondary'] }]} />
          </View> : null}
          <View
            style={{
              ...styles.header,
              backgroundColor: theme['c-content-background'],
              borderBottomColor: theme['q-outline'],
            }}
          >
            <Text size={15} color={theme['q-text-primary']} style={styles.title} numberOfLines={1}>{title}</Text>
            {closeBtnComponent}
          </View>
          {children}
        </Animated.View>
      </View>
    </Modal>
  )
})
