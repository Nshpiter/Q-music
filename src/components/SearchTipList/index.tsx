import { useRef, useState, useCallback, useMemo, forwardRef, useImperativeHandle, type Ref } from 'react'
import { StyleSheet, View, Animated } from 'react-native'
// import PropTypes from 'prop-types'
// import { AppColors } from '@/theme'
import { useTheme } from '@/store/theme/hook'
import List, { type ItemT, type ListProps, type ListType } from './List'
import { useDockInset } from '@/components/common/DockInset'
// import InsetShadow from 'react-native-inset-shadow'

export interface SearchTipListProps<T> extends ListProps<T> {
  onPressBg?: () => void
}
export interface SearchTipListType<T> {
  setList: (list: T[]) => void
  setHeight: (height: number) => void
}

const noop = () => {}

const Component = <T extends ItemT<T>>({ onPressBg = noop, ...props }: SearchTipListProps<T>, ref: Ref<SearchTipListType<T>>) => {
  const theme = useTheme()
  const dockInset = useDockInset()
  const fade = useRef(new Animated.Value(0)).current
  const translateY = useRef(new Animated.Value(-6)).current
  const [visible, setVisible] = useState(false)
  const [animatePlayed, setAnimatPlayed] = useState(true)
  const listRef = useRef<ListType<T>>(null)
  const prevListRef = useRef<T[]>([])
  const showingRef = useRef(false)
  const animTokenRef = useRef(0)

  const handleShow = useCallback(() => {
    const token = ++animTokenRef.current
    showingRef.current = true
    fade.stopAnimation()
    translateY.stopAnimation()
    if (!visible) {
      fade.setValue(0)
      translateY.setValue(-6)
    }
    setVisible(true)
    setAnimatPlayed(false)
    Animated.parallel([
      Animated.timing(fade, {
        toValue: 1,
        duration: 150,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (!finished || animTokenRef.current != token) return
      setAnimatPlayed(true)
    })
  }, [fade, translateY, visible])

  const handleHide = useCallback(() => {
    const token = ++animTokenRef.current
    showingRef.current = false
    fade.stopAnimation()
    translateY.stopAnimation()
    setAnimatPlayed(false)
    // 原地快速淡出，不在动画中途清空列表或大幅上移，避免歌曲条目向上闪跳消失
    Animated.timing(fade, {
      toValue: 0,
      duration: 110,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished || animTokenRef.current != token || showingRef.current) return
      listRef.current?.setList([])
      setVisible(false)
      setAnimatPlayed(true)
    })
  }, [fade, translateY])

  useImperativeHandle(ref, () => ({
    setList(list) {
      const hadItems = prevListRef.current.length > 0
      prevListRef.current = list
      if (list.length) {
        if (!hadItems || !showingRef.current) handleShow()
        requestAnimationFrame(() => {
          if (!showingRef.current) return
          listRef.current?.setList(list)
        })
      } else if (hadItems || showingRef.current) {
        handleHide()
      }
    },
    setHeight(_height) {
      // 列表容器采用 bottom: dockInset 自适应软键盘与底栏高度，无需依赖外部旧高度做缩放位移
    },
  }), [handleHide, handleShow])


  const component = useMemo(() => (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      style={{
        ...styles.anima,
        height: undefined,
        bottom: dockInset,
        opacity: fade,
        transform: [{ translateY }],
      }}>
      <View style={{ ...styles.container, backgroundColor: theme['c-content-background'], borderBottomColor: theme['q-outline'] }}>
        <List ref={listRef} {...props} />
      </View>
      <View style={styles.blank} onTouchStart={onPressBg}></View>
    </Animated.View>
  ), [dockInset, fade, onPressBg, props, theme, translateY, visible])

  return !visible && animatePlayed ? null : component
}

export default forwardRef(Component) as
  <T,>(p: SearchTipListProps<T> & { ref?: Ref<SearchTipListType<T>> }) => JSX.Element | null

const styles = StyleSheet.create({
  anima: {
    position: 'absolute',
    left: 0,
    top: 0,
    height: '100%',
    width: '100%',
    zIndex: 10,
  },
  container: {
    flex: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    elevation: 2,
    maxHeight: '80%',
  },
  blank: {
    flex: 1,
    flexGrow: 1,
    // backgroundColor: 'transparent',
    // backgroundColor: 'rgba(0,0,0,0.2)',
  },
})
