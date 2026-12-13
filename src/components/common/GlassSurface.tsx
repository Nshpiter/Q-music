import { memo } from 'react'
import { Platform, requireNativeComponent, StyleSheet, View, type ViewProps } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import { useComponentIds } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useMotion } from '@/utils/useMotion'
import { Q_BLUR_PRESETS } from '@/theme/ui'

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

// 导航与迷你播放器共用真实背景采样和材质，文字作为原生玻璃的子节点保持清晰。
export default memo(({ children, style, radius = 24, selection = false, selectionMotion = 'idle', activeIndex = -1, tabCount = 4, frosted = false, ...props }: ViewProps & { radius?: number, selection?: boolean, selectionMotion?: SelectionMotion, activeIndex?: number, tabCount?: number, frosted?: boolean }) => {
  const theme = useTheme()
  const performanceMode = useSettingValue('theme.performanceMode')
  const liquidGlass = useSettingValue('theme.liquidGlass')
  const blurLevel = useSettingValue('theme.blurLevel')
  const screens = useComponentIds()
  const motion = useMotion()
  const panelStyle = [styles.panel, { borderRadius: radius }, style]
  return NativeGlass
    ? <NativeGlass {...props} glassSelection={selection} glassSelectionMotion={selectionMotion} glassActiveIndex={activeIndex} glassTabCount={tabCount} glassFrosted={frosted} glassEnabled={liquidGlass && !performanceMode} glassSamplingPaused={!!screens.playDetail || !!screens.comment} glassDark={theme.isDark} glassMotion={motion} glassRadius={radius} glassBlur={Q_BLUR_PRESETS[blurLevel].radius} style={panelStyle}>{children}</NativeGlass>
    : <View {...props} style={[panelStyle, { backgroundColor: theme['c-content-background'], borderWidth: StyleSheet.hairlineWidth, borderColor: theme['q-outline'] }]}>{children}</View>
})

const styles = StyleSheet.create({
  panel: { overflow: 'hidden' },
})
