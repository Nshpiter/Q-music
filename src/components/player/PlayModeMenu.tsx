import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import Modal, { type ModalType } from '@/components/common/Modal'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import { MUSIC_TOGGLE_MODE, type MUSIC_TOGGLE_MODE_LIST } from '@/config/constant'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { useInteractionMotion } from '@/utils/useMotion'
import { qFloatingShadow } from '@/theme/ui'

export type PlayModeValue = typeof MUSIC_TOGGLE_MODE_LIST[number]
export type PlayModeMessage = 'play_list_loop' | 'play_list_random' | 'play_list_order' | 'play_single_loop' | 'play_single'

export interface PlayModeAnchor {
  x: number
  y: number
  w: number
  h: number
}

export const PLAY_MODE_OPTIONS: ReadonlyArray<{
  mode: PlayModeValue
  icon: string
  messageKey: PlayModeMessage
}> = [
  { mode: MUSIC_TOGGLE_MODE.random, icon: 'list-random', messageKey: 'play_list_random' },
  { mode: MUSIC_TOGGLE_MODE.listLoop, icon: 'list-loop', messageKey: 'play_list_loop' },
  { mode: MUSIC_TOGGLE_MODE.list, icon: 'list-order', messageKey: 'play_list_order' },
  { mode: MUSIC_TOGGLE_MODE.singleLoop, icon: 'single-loop', messageKey: 'play_single_loop' },
  { mode: MUSIC_TOGGLE_MODE.none, icon: 'single', messageKey: 'play_single' },
]

export const getPlayModeMessage = (mode: PlayModeValue): PlayModeMessage => {
  switch (mode) {
    case MUSIC_TOGGLE_MODE.listLoop:
      return 'play_list_loop'
    case MUSIC_TOGGLE_MODE.random:
      return 'play_list_random'
    case MUSIC_TOGGLE_MODE.list:
      return 'play_list_order'
    case MUSIC_TOGGLE_MODE.singleLoop:
      return 'play_single_loop'
    default:
      return 'play_single'
  }
}

export const getPlayModeIcon = (mode: PlayModeValue): string => {
  switch (mode) {
    case MUSIC_TOGGLE_MODE.listLoop:
      return 'list-loop'
    case MUSIC_TOGGLE_MODE.random:
      return 'list-random'
    case MUSIC_TOGGLE_MODE.list:
      return 'list-order'
    case MUSIC_TOGGLE_MODE.singleLoop:
      return 'single-loop'
    default:
      return 'single'
  }
}

const getShortModeLabel = (rawLabel: string, mode: PlayModeValue): string => {
  if (mode == MUSIC_TOGGLE_MODE.listLoop && rawLabel == '列表循环播放') return '列表循环'
  if (mode == MUSIC_TOGGLE_MODE.singleLoop && rawLabel == '单曲循环播放') return '单曲循环'
  if (mode == MUSIC_TOGGLE_MODE.none && rawLabel == '禁用歌曲切换') return '播完暂停'
  return rawLabel
}

const EDGE_MARGIN = 14
const PANEL_WIDTH = 160
const ESTIMATED_HEIGHT = PLAY_MODE_OPTIONS.length * 44 + 16

export default ({
  visible,
  anchor,
  currentMode,
  surfaceTone = 'theme',
  onSelect,
  onClose,
}: {
  visible: boolean
  anchor: PlayModeAnchor | null
  currentMode: PlayModeValue
  surfaceTone?: 'theme' | 'immersive'
  onSelect: (mode: PlayModeValue) => void
  onClose: () => void
}) => {
  const modalRef = useRef<ModalType>(null)
  const theme = useTheme()
  const t = useI18n()
  const motion = useInteractionMotion()
  const { width: windowWidth, height: dimensionHeight } = useWindowDimensions()
  // 弹窗窗口高度以实测为准（窗口延伸到导航栏下方后与 useWindowDimensions 不一致）
  const [rootHeight, setRootHeight] = useState(0)
  const windowHeight = rootHeight || dimensionHeight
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
        stiffness: 460,
        damping: 32,
        mass: 0.68,
        overshootClamping: true,
        useNativeDriver: true,
      }).start(({ finished }) => { if (finished) finish() })
    } else {
      Animated.timing(progress, {
        toValue: 0,
        duration: 130,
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
    const rawLeft = anchor ? Math.round(anchor.x - 4) : EDGE_MARGIN
    const left = Math.max(EDGE_MARGIN, Math.min(rawLeft, windowWidth - PANEL_WIDTH - EDGE_MARGIN))
    const openUpward = !anchor || anchor.y >= ESTIMATED_HEIGHT + 24
    if (openUpward) {
      const bottom = anchor
        ? Math.max(EDGE_MARGIN, Math.round(windowHeight - anchor.y + 10))
        : 108
      return { left, bottom, top: undefined as number | undefined, openUpward: true }
    }
    const top = Math.min(windowHeight - ESTIMATED_HEIGHT - EDGE_MARGIN, Math.round(anchor.y + anchor.h + 8))
    return { left, top: Math.max(EDGE_MARGIN, top), bottom: undefined as number | undefined, openUpward: false }
  }, [anchor, windowHeight, windowWidth])

  const isDarkCard = surfaceTone == 'immersive' || theme.isDark
  const cardBg = surfaceTone == 'immersive'
    ? 'rgba(26, 30, 38, 0.92)'
    : theme.isDark
      ? 'rgba(34, 38, 46, 0.96)'
      : 'rgba(255, 255, 255, 0.98)'
  const cardBorder = surfaceTone == 'immersive'
    ? 'rgba(255, 255, 255, 0.16)'
    : theme.isDark
      ? 'rgba(255, 255, 255, 0.12)'
      : 'rgba(15, 23, 42, 0.08)'
  const activeBg = surfaceTone == 'immersive'
    ? 'rgba(255, 255, 255, 0.16)'
    : theme.isDark
      ? 'rgba(255, 255, 255, 0.12)'
      : 'rgba(15, 23, 42, 0.065)'
  const activeText = isDarkCard ? '#ffffff' : '#111827'
  const normalText = isDarkCard ? 'rgba(241, 245, 249, 0.82)' : '#26303d'
  const dividerColor = isDarkCard ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.06)'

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
      <View style={styles.root} pointerEvents={visible ? 'box-none' : 'none'} onLayout={event => { setRootHeight(event.nativeEvent.layout.height) }}>
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <Animated.View
          testID="play-mode-popover"
          accessibilityViewIsModal
          style={[
            styles.panel,
            qFloatingShadow,
            {
              left: layout.left,
              bottom: layout.bottom,
              top: layout.top,
              width: PANEL_WIDTH,
              backgroundColor: cardBg,
              borderColor: cardBorder,
              opacity: progress.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0.92, 1], extrapolate: 'clamp' }),
              transform: [
                {
                  translateY: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [layout.openUpward ? 12 : -12, 0],
                    extrapolate: 'clamp',
                  }),
                },
                {
                  scale: progress.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.92, 1],
                    extrapolate: 'clamp',
                  }),
                },
              ],
            },
          ]}
        >
          {PLAY_MODE_OPTIONS.map((item, index) => {
            const active = item.mode == currentMode
            const nextActive = PLAY_MODE_OPTIONS[index + 1]?.mode == currentMode
            const showDivider = index < PLAY_MODE_OPTIONS.length - 1 && !active && !nextActive
            const label = getShortModeLabel(t(item.messageKey), item.mode)
            return (
              <View key={item.mode}>
                <Button
                  pressScale={0.97}
                  ripple={null}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ checked: active }}
                  onPress={() => {
                    onSelect(item.mode)
                    onClose()
                  }}
                  style={[
                    styles.row,
                    active && { backgroundColor: activeBg },
                  ]}
                >
                  <Icon
                    accessible={false}
                    name={item.icon}
                    rawSize={18}
                    color={active ? activeText : normalText}
                  />
                  <Text
                    size={13.5}
                    color={active ? activeText : normalText}
                    style={{ fontWeight: active ? '700' : '500', flex: 1 }}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                </Button>
                {showDivider ? <View style={[styles.divider, { backgroundColor: dividerColor }]} /> : null}
              </View>
            )
          })}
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
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 6,
  },
  row: {
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 10,
  },
})
