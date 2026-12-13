import { useRef, useState, useEffect, forwardRef, useImperativeHandle, type Ref } from 'react'
import { StyleSheet, View, Animated } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import List, { type ListProps } from './List'
import { useDockInset } from '@/components/common/DockInset'

export interface SearchTipListProps<T> extends ListProps<T> {
  onPressBg?: () => void
}
export interface SearchTipListType<T> {
  setList: (list: T[]) => void
  setHeight: (height: number) => void
}

const noop = () => {}
const FADE_IN_DURATION = 150

const Component = <T,>({ onPressBg = noop, ...props }: SearchTipListProps<T>, ref: Ref<SearchTipListType<T>>) => {
  const theme = useTheme()
  const dockInset = useDockInset()
  const fade = useRef(new Animated.Value(0)).current
  const [items, setItems] = useState<T[]>([])
  const hasItems = items.length > 0

  // 列表是否显示只由数据决定：旧的命令式显隐状态机在“收起动画未结束又来新数据”时会卡在不可见状态，导致联想词偶发不出现。
  useImperativeHandle(ref, () => ({
    setList(list) {
      setItems(list)
    },
    setHeight(_height) {
      // 列表容器采用 bottom: dockInset 自适应软键盘与底栏高度
    },
  }), [])

  // 淡入必须在视图挂载后启动，否则原生驱动动画可能绑定不到新挂载的视图而停在透明状态。
  useEffect(() => {
    if (!hasItems) return
    fade.setValue(0)
    const animation = Animated.timing(fade, {
      toValue: 1,
      duration: FADE_IN_DURATION,
      useNativeDriver: true,
    })
    animation.start()
    return () => { animation.stop() }
  }, [fade, hasItems])

  if (!hasItems) return null
  return (
    <Animated.View
      style={{
        ...styles.anima,
        bottom: dockInset,
        opacity: fade,
      }}>
      <View style={{ ...styles.container, backgroundColor: theme['c-content-background'], borderBottomColor: theme['q-outline'] }}>
        <List data={items} {...props} />
      </View>
      <View style={styles.blank} onTouchStart={onPressBg}></View>
    </Animated.View>
  )
}

export default forwardRef(Component) as
  <T,>(p: SearchTipListProps<T> & { ref?: Ref<SearchTipListType<T>> }) => JSX.Element | null

const styles = StyleSheet.create({
  anima: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100%',
    zIndex: 10,
  },
  container: {
    flexShrink: 1,
    borderBottomWidth: StyleSheet.hairlineWidth,
    elevation: 2,
    maxHeight: '80%',
  },
  blank: {
    flex: 1,
    flexGrow: 1,
  },
})
