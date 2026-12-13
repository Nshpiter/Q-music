import Content from './Content'
import PlayerBar from '@/components/player/PlayerBar'
import BottomNav from './BottomNav'
import { useCallback, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, TextInput, View } from 'react-native'
import { DockInsetContext } from '@/components/common/DockInset'
import Aside from '../Horizontal/Aside'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import FloatingNav from './FloatingNav'
import { useKeyboard } from '@/utils/hooks'
import { useTheme } from '@/store/theme/hook'
import { useStableNavigationBarHeight } from '@/store/common/hook'

export default () => {
  const [dockHeight, setDockHeight] = useState(0)
  const [restingMain, setRestingMain] = useState({ width: 0, height: 0 })
  const { wide, navigationPosition } = useAdaptiveLayout()
  const { keyboardShown } = useKeyboard()
  const navBarHeight = useStableNavigationBarHeight()
  const theme = useTheme()
  // 窗口随键盘缩放时，贴底的播放条和导航会被顶到键盘上方遮住搜索结果。
  const hideDock = !wide && keyboardShown
  const gestureSafeBottom = Math.max(0, navBarHeight - 4)

  const handleMainLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    if (width <= 0 || height <= 0) return
    setRestingMain(prev => {
      if (prev.width != width || prev.height <= 0 || height >= prev.height) {
        return prev.width == width && prev.height == height ? prev : { width, height }
      }
      const inputFocused = Boolean(TextInput.State.currentlyFocusedInput?.())
      // 软键盘 adjustResize 在原生第 0 帧缩小窗口时（早于 keyboardDidShow 约 240ms），保留全屏静止高度锚点，
      // 让底栏固定在物理屏幕底部并被 main 的 overflow:hidden 直接裁切，彻底消除播放条跳到键盘上方闪一下消失的问题
      if (keyboardShown || inputFocused || (prev.height - height) >= 110) {
        return prev
      }
      return { width, height }
    })
  }, [keyboardShown])

  const pinnedDockPosition = !wide && restingMain.height > 0 && dockHeight > 0
    ? { top: Math.max(0, restingMain.height - dockHeight), bottom: undefined }
    : null

  return (
    <DockInsetContext.Provider value={wide || hideDock ? 0 : dockHeight}>
      <View style={styles.shell}>
        {navigationPosition == 'left' ? <Aside /> : null}
        <View style={styles.main} onLayout={handleMainLayout}>
          <Content />
          <View
            pointerEvents={hideDock ? 'none' : 'box-none'}
            importantForAccessibility={hideDock ? 'no-hide-descendants' : 'auto'}
            style={[
              wide ? styles.wideDock : styles.dock,
              pinnedDockPosition,
              gestureSafeBottom > 0 && { paddingBottom: gestureSafeBottom },
              hideDock && styles.hidden,
            ]}
            onLayout={event => { setDockHeight(event.nativeEvent.layout.height) }}
          >
            {!wide && !hideDock && gestureSafeBottom > 0 ? (
              <View
                pointerEvents="none"
                style={[
                  styles.dockBottomSkirt,
                  {
                    height: gestureSafeBottom + 2,
                    backgroundColor: theme['c-content-background'],
                  },
                ]}
              />
            ) : null}
            <PlayerBar isHome />
            {navigationPosition == 'bottom' ? <BottomNav /> : null}
          </View>
          {navigationPosition == 'floating' ? <FloatingNav bottomInset={dockHeight} /> : null}
        </View>
        {navigationPosition == 'right' ? <Aside /> : null}
      </View>
    </DockInsetContext.Provider>
  )
}

const styles = StyleSheet.create({
  shell: { flex: 1, flexDirection: 'row' },
  main: { flex: 1, minWidth: 0, overflow: 'hidden' },
  wideDock: { paddingTop: 8, flexShrink: 0 },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 8 },
  dockBottomSkirt: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  hidden: { opacity: 0 },
})
