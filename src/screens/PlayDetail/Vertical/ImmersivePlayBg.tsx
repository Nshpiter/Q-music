import { memo, useEffect, useMemo, useRef } from 'react'
import { Animated, StyleSheet, View } from 'react-native'

import ImageBackground from '@/components/common/ImageBackground'
import { defaultHeaders } from '@/components/common/Image'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import useArtworkMotion from '../useArtworkMotion'
import { useMotion } from '@/utils/useMotion'
import { refreshGestureBarColor } from '@/utils/nativeModules/utils'

import { getCoverUri, getImmersiveBlurRadius } from '@/theme/immersiveBackground'

/**
 * 封面提供氛围色，整页遮罩保证歌名、歌词和操作按钮的对比度。
 * 流畅模式和无封面时使用同一底色，避免全局背景干扰阅读。
 */
export default memo(({ lyricActive }: { lyricActive: boolean }) => {
  const theme = useTheme()
  // 播放页背景无条件跟随当前歌曲封面（对齐桌面端行为，不受全局“动态背景”开关影响）
  const musicInfo = usePlayerMusicInfo()
  const pic = getCoverUri(musicInfo.pic)
  const performanceMode = useSettingValue('theme.performanceMode')
  const dimming = useSettingValue('playDetail.lyricDimming')
  const immersiveBgBlur = useSettingValue('playDetail.immersiveBgBlur')
  useEffect(refreshGestureBarColor, [lyricActive, dimming, immersiveBgBlur, performanceMode, theme])
  const { drift } = useArtworkMotion(!!pic && !performanceMode, 16000)
  const motion = useMotion()
  const fade = useRef(new Animated.Value(0)).current

  const blurRadius = useMemo(() => getImmersiveBlurRadius(immersiveBgBlur), [immersiveBgBlur])

  useEffect(() => {
    if (!pic || performanceMode) return
    fade.setValue(0)
    const animation = Animated.timing(fade, {
      toValue: 1,
      duration: motion ? 400 : 0,
      useNativeDriver: true,
    })
    animation.start()
    return () => { animation.stop() }
  }, [fade, pic, performanceMode, motion])

  const imageSource = useMemo(() => (pic ? { uri: pic, headers: defaultHeaders } : undefined), [pic])

  // 缓存原生插值节点：退到后台暂停动画时不再重建 AnimatedProps，
  // 避免原生 restoreDefaultValues 将画面重置为未缩放状态导致前后台画面跳变（#69）。
  const fadeStyle = useMemo(() => [styles.picWrap, { opacity: fade }], [fade])
  const motionStyle = useMemo(() => {
    // 起始相位保持正中（0, 0），暂停或减少动态效果时不偏斜；播放时轻柔呼吸且始终完整覆盖四角。
    const translateX = drift.interpolate({ inputRange: [0, 1], outputRange: [0, 8] })
    const translateY = drift.interpolate({ inputRange: [0, 1], outputRange: [0, -8] })
    const scale = drift.interpolate({ inputRange: [0, 1], outputRange: [1.06, 1.11] })
    return [styles.picMotion, { transform: [{ translateX }, { translateY }, { scale }] }]
  }, [drift])

  return (
    <View style={styles.root} pointerEvents="none">
      <View style={{ ...styles.base, backgroundColor: theme['q-playdetail-bg'] }} />
      {imageSource && !performanceMode ? <Animated.View style={fadeStyle}>
        <Animated.View style={motionStyle}>
          <ImageBackground
            style={styles.pic}
            source={imageSource}
            onLoadEnd={refreshGestureBarColor}
            resizeMethod="resize"
            fadeDuration={0}
            resizeMode="cover"
            blurRadius={blurRadius}
          />
        </Animated.View>
      </Animated.View> : null}
      <View style={{ ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(12,15,22,0.52)' }} />
      {lyricActive && dimming > 0 && <View style={{ ...StyleSheet.absoluteFillObject, backgroundColor: `rgba(0,0,0,${dimming / 100})` }} />}
    </View>
  )
})

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  base: {
    ...StyleSheet.absoluteFillObject,
  },
  picWrap: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'transparent',
  },
  picMotion: {
    ...StyleSheet.absoluteFillObject,
  },
  pic: {
    ...StyleSheet.absoluteFillObject,
  },
})
