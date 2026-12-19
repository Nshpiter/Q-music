import { memo, useMemo, useState } from 'react'
import { Image, StyleSheet, View } from 'react-native'
import { useKeyboard } from '@/utils/hooks'

import Pic from './components/Pic'
import Title from './components/Title'
import ControlBtn from './components/ControlBtn'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { Q_UI } from '@/theme/ui'
import { usePlayerMusicInfo } from '@/store/player/hook'
import GlassSurface from '@/components/common/GlassSurface'
import { defaultHeaders } from '@/components/common/Image'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'


export default memo(({ isHome = false, onOpenDetail }: { isHome?: boolean, onOpenDetail?: () => void }) => {
  const { keyboardShown } = useKeyboard()
  const autoHidePlayBar = useSettingValue('common.autoHidePlayBar')
  const liquidGlass = useSettingValue('theme.liquidGlass')
  const performanceMode = useSettingValue('theme.performanceMode')
  const theme = useTheme()
  const musicInfo = usePlayerMusicInfo()
  const { isCar, wide } = useAdaptiveLayout()
  const [compact, setCompact] = useState(false)
  const artworkUri = musicInfo.pic?.startsWith('/') ? `file://${musicInfo.pic}` : musicInfo.pic
  const glassActive = liquidGlass && !performanceMode

  const playerComponent = useMemo(() => (
    <GlassSurface
      homeOnly={isHome}
      frosted
      radius={Q_UI.radius.miniPlayer}
      onLayout={event => { setCompact(event.nativeEvent.layout.width < (isCar ? 480 : wide ? 390 : 288)) }}
      style={[styles.container, wide && styles.wideContainer]}
    >
      {artworkUri ? (
        <Image
          source={{ uri: artworkUri, headers: defaultHeaders }}
          resizeMode="cover"
          resizeMethod="resize"
          blurRadius={36}
          style={[
            styles.ambientArt,
            { opacity: glassActive ? (theme.isDark ? 0.12 : 0.06) : (theme.isDark ? 0.44 : 0.30) },
          ]}
        />
      ) : null}
      {!glassActive ? (
        <View
          pointerEvents="none"
          style={[
            styles.contrastVeil,
            {
              backgroundColor: artworkUri
                ? (theme.isDark ? 'rgba(12, 16, 24, 0.34)' : 'rgba(248, 251, 255, 0.28)')
                : (theme.isDark ? 'rgba(16, 22, 32, 0.20)' : 'rgba(244, 249, 255, 0.26)'),
            },
          ]}
        />
      ) : null}
      <View style={styles.topRow}>
        <Pic isHome={isHome} onOpenDetail={onOpenDetail} />
        <View style={styles.trackInfo}>
          <Title isHome={isHome} onOpenDetail={onOpenDetail} />
        </View>
        <View style={[styles.controls, { width: isCar ? (compact ? 176 : 232) : wide ? (compact ? 148 : 196) : compact ? 124 : 164 }]}>
          <ControlBtn compact={compact} />
        </View>
      </View>
    </GlassSurface>
  ), [artworkUri, glassActive, isHome, compact, onOpenDetail, isCar, wide, theme.isDark])

  if (!musicInfo.id) return null
  // 键盘弹出时只收起不卸载：播放队列弹窗挂在控制按钮内，卸载会连带关闭正在搜索的队列。
  const hidden = autoHidePlayBar && keyboardShown
  return <View pointerEvents={hidden ? 'none' : 'box-none'} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'} style={hidden ? styles.collapsed : null}>{playerComponent}</View>
})


const styles = StyleSheet.create({
  collapsed: { height: 0, opacity: 0, overflow: 'hidden' },
  wideContainer: { marginHorizontal: 20, marginBottom: 12, paddingHorizontal: 12 },
  ambientArt: {
    ...StyleSheet.absoluteFillObject,
    transform: [{ scale: 1.44 }],
  },
  contrastVeil: {
    ...StyleSheet.absoluteFillObject,
  },
  container: {
    minHeight: 60,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginLeft: 16,
    marginRight: 16,
    marginBottom: 8,
    borderRadius: Q_UI.radius.miniPlayer,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  topRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
  },
  trackInfo: {
    flex: 1,
    flexBasis: 0,
    flexShrink: 1,
    paddingLeft: 10,
    paddingRight: 4,
    minWidth: 0,
    overflow: 'hidden',
  },
  controls: {
    width: 164,
    flexShrink: 0,
    alignItems: 'center',
  },
})
