import { memo, useEffect, useState } from 'react'
import { AppState, Platform, requireNativeComponent, StyleSheet, View, type ViewProps } from 'react-native'
import { Navigation } from 'react-native-navigation'
import { useTheme } from '@/store/theme/hook'
import { useComponentIds } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useMotion } from '@/utils/useMotion'
import { Q_BLUR_PRESETS } from '@/theme/ui'
import { HOME_SCREEN, PACT_MODAL, SYNC_MODE_MODAL, VERSION_MODAL } from '@/navigation/screenNames'

export type SelectionMotion = 'idle' | 'dragging' | 'settling'

interface NativeGlassProps extends ViewProps {
  glassSelection: boolean
  glassActiveIndex: number
  glassSelectionMotion: SelectionMotion
  glassTabCount: number
  glassFrosted: boolean
  glassEnabled: boolean
  glassSamplingPaused: boolean
  glassDark: boolean
  glassMotion: boolean
  glassRadius: number
  glassBlur: number
}
const NativeGlass = Platform.OS == 'android' ? requireNativeComponent<NativeGlassProps>('QGlassView') : null

// 半透明底栏会经过深浅封面，材质与前景共同保证文字对比。
export const useGlassColors = () => {
  const theme = useTheme()
  return theme.isDark
    ? {
        primary: '#ffffff',
        secondary: 'rgba(241, 245, 249, 0.84)',
        active: '#ffffff',
        shadow: 'rgba(0, 0, 0, 0.28)',
      }
    : {
        primary: '#141a1f',
        secondary: '#3e4c54',
        active: '#0f171c',
        shadow: 'rgba(255, 255, 255, 0.65)',
      }
}

// 共享前台与顶层路由状态：所有 GlassSurface 共用一对监听器，
// 切后台、离开首页或进入任意全屏页（播放页/评论/歌单详情/音乐账号）时立即暂停采样，消除转场卡顿（#67/#58）。
const pauseListeners = new Set<() => void>()
let glassHostInstalled = false
let appIsActive = AppState.currentState === 'active'
let homeIsTopScreen = true
let homeTransitionPaused = false
let transitionLockedUntil = 0
let transitionReleaseTimer: ReturnType<typeof setTimeout> | null = null

const emitGlassPauseChange = () => {
  for (const listener of pauseListeners) listener()
}

export const pauseHomeGlassDuringTransition = (durationMs = 460) => {
  homeTransitionPaused = true
  transitionLockedUntil = Math.max(transitionLockedUntil, Date.now() + durationMs)
  if (transitionReleaseTimer) clearTimeout(transitionReleaseTimer)
  transitionReleaseTimer = setTimeout(() => {
    transitionReleaseTimer = null
    transitionLockedUntil = 0
    homeTransitionPaused = false
    emitGlassPauseChange()
  }, Math.max(0, transitionLockedUntil - Date.now()))
  emitGlassPauseChange()
}

const ensureGlassHostListeners = () => {
  if (glassHostInstalled) return
  glassHostInstalled = true
  AppState.addEventListener('change', next => {
    const active = next === 'active'
    if (active === appIsActive) return
    appIsActive = active
    emitGlassPauseChange()
  })
  Navigation.events().registerComponentDidAppearListener(({ componentName }) => {
    // RNN 关闭 overlay 不会再次触发下层页面的 didAppear，不能覆盖栈顶状态。
    if (componentName === PACT_MODAL || componentName === SYNC_MODE_MODAL || componentName === VERSION_MODAL) return
    const isHome = componentName === HOME_SCREEN
    if (isHome && Date.now() >= transitionLockedUntil) {
      homeTransitionPaused = false
      if (transitionReleaseTimer) {
        clearTimeout(transitionReleaseTimer)
        transitionReleaseTimer = null
      }
    }
    if (isHome !== homeIsTopScreen) {
      homeIsTopScreen = isHome
      emitGlassPauseChange()
    }
  })
}

const useGlassHostPaused = (homeOnly: boolean) => {
  const [, setVersion] = useState(0)
  useEffect(() => {
    ensureGlassHostListeners()
    const notify = () => { setVersion(v => v + 1) }
    pauseListeners.add(notify)
    return () => { pauseListeners.delete(notify) }
  }, [])
  return !appIsActive || homeTransitionPaused || (homeOnly && !homeIsTopScreen)
}

// 导航与迷你播放器共用真实背景采样和材质，文字作为原生玻璃的子节点保持清晰。
export default memo(({ children, style, radius = 24, selection = false, selectionMotion = 'idle', activeIndex = -1, tabCount = 4, frosted = false, homeOnly = true, ...props }: ViewProps & { radius?: number, selection?: boolean, selectionMotion?: SelectionMotion, activeIndex?: number, tabCount?: number, frosted?: boolean, homeOnly?: boolean }) => {
  const theme = useTheme()
  const performanceMode = useSettingValue('theme.performanceMode')
  const liquidGlass = useSettingValue('theme.liquidGlass')
  const blurLevel = useSettingValue('theme.blurLevel')
  const screens = useComponentIds()
  const hostPaused = useGlassHostPaused(homeOnly)
  const motion = useMotion()
  const panelStyle = [styles.panel, { borderRadius: radius }, style]
  const samplingPaused = hostPaused || !!screens.playDetail || !!screens.comment || (homeOnly && !!screens.songlistDetail)
  return NativeGlass
    ? <NativeGlass {...props} glassSelection={selection} glassSelectionMotion={selectionMotion} glassActiveIndex={activeIndex} glassTabCount={tabCount} glassFrosted={frosted} glassEnabled={liquidGlass && !performanceMode} glassSamplingPaused={samplingPaused} glassDark={theme.isDark} glassMotion={motion} glassRadius={radius} glassBlur={Q_BLUR_PRESETS[blurLevel].radius} style={panelStyle}>{children}</NativeGlass>
    : <View {...props} style={[panelStyle, { backgroundColor: theme['c-content-background'], borderWidth: StyleSheet.hairlineWidth, borderColor: theme['q-outline'] }]}>{children}</View>
})

const styles = StyleSheet.create({
  panel: { overflow: 'hidden' },
})
