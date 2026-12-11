import { memo, useCallback, useRef, useEffect } from 'react'
import { type LayoutChangeEvent, StyleSheet, View, StatusBar, Dimensions, Keyboard } from 'react-native'
import commonState from '@/store/common/state'
import settingState from '@/store/setting/state'
import { setNavigationBarHeight, setStatusbarHeight } from '@/core/common'
import { windowSizeTools, getWindowSize } from '@/utils/windowSizeTools'

const getStatusbarHeight = (winHeight: number, layoutHeight: number) => {
  const height = (!settingState.setting['common.alwaysKeepStatusbarHeight'] &&
          parseFloat(winHeight.toFixed(2)) >= parseFloat(layoutHeight.toFixed(2)))
    ? 0
    : (StatusBar.currentHeight ?? 0)

  return height
}

export default memo(() => {
  const currentHeightRef = useRef(commonState.statusbarHeight)
  const currentNavHeightRef = useRef(commonState.navigationBarHeight)
  const sizeRef = useRef([0, 0])
  const dimensionsChangedRef = useRef(true)
  const syncNavigationBarInset = useCallback(() => {
    void getWindowSize().then(size => {
      const navHeight = settingState.setting['theme.hideNavigationBar']
        ? 0
        : Math.max(0, Math.round(size.navigationBarHeight ?? 0))
      if (currentNavHeightRef.current != navHeight) {
        currentNavHeightRef.current = navHeight
        setNavigationBarHeight(navHeight)
      }
    })
  }, [])
  const handleLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent | { nativeEvent: { layout: { width: number, height: number } } }) => {
    // console.log('handleLayout')
    if (!dimensionsChangedRef.current) return
    void getWindowSize().then(size => {
      dimensionsChangedRef.current = false
      // console.log(layout, size)
      sizeRef.current = [size.height, layout.height]
      const height = getStatusbarHeight(size.height, layout.height)

      if (currentHeightRef.current != height) {
        currentHeightRef.current = height
        setStatusbarHeight(height)
      }
      const navHeight = settingState.setting['theme.hideNavigationBar']
        ? 0
        : Math.max(0, Math.round(size.navigationBarHeight ?? 0))
      if (currentNavHeightRef.current != navHeight) {
        currentNavHeightRef.current = navHeight
        setNavigationBarHeight(navHeight)
      }
      // console.log(layout, size)
      const currentSize = windowSizeTools.getSize()
      if (currentSize.width != layout.width || currentSize.height != layout.height) {
        windowSizeTools.setWindowSize(layout.width, layout.height)
      }
    })
  }, [])
  useEffect(() => {
    let navSyncTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleNavSync = () => {
      syncNavigationBarInset()
      if (navSyncTimer) clearTimeout(navSyncTimer)
      navSyncTimer = setTimeout(() => {
        navSyncTimer = null
        syncNavigationBarInset()
      }, 180)
    }
    const subscription = Dimensions.addEventListener('change', () => {
      dimensionsChangedRef.current = true
      scheduleNavSync()
    })
    const keyboardHideSub = Keyboard.addListener('keyboardDidHide', scheduleNavSync)

    const handleSettingUpdate = (keys: Array<keyof LX.AppSetting>) => {
      if (keys.includes('theme.hideNavigationBar')) {
        scheduleNavSync()
      }
      if (!keys.includes('common.alwaysKeepStatusbarHeight') || !sizeRef.current[1]) return
      const height = getStatusbarHeight(sizeRef.current[0], sizeRef.current[1])

      if (currentHeightRef.current != height) {
        currentHeightRef.current = height
        setStatusbarHeight(height)
      }
    }
    global.state_event.on('configUpdated', handleSettingUpdate)

    return () => {
      if (navSyncTimer) clearTimeout(navSyncTimer)
      subscription.remove()
      keyboardHideSub.remove()
      global.state_event.off('configUpdated', handleSettingUpdate)
    }
  }, [syncNavigationBarInset])
  return (<View style={StyleSheet.absoluteFill} onLayout={handleLayout} />)
}, () => true)

