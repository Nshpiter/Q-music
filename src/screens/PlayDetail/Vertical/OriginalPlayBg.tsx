import { memo, useEffect, useMemo, useRef } from 'react'
import { Animated, StyleSheet, View } from 'react-native'

import ImageBackground from '@/components/common/ImageBackground'
import { defaultHeaders } from '@/components/common/Image'
import { usePlayerMusicInfo } from '@/store/player/hook'
import useArtworkMotion from '../useArtworkMotion'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { Q_BLUR_PRESETS } from '@/theme/ui'
import { scaleSizeAbsHR } from '@/utils/pixelRatio'
import { useMotion } from '@/utils/useMotion'
import { refreshGestureBarColor } from '@/utils/nativeModules/utils'

const BG_OPACITY = 0.88
const MIN_BLUR_RADIUS = 10

/**
 * 封面提供氛围色，整页遮罩保证歌名、歌词和操作按钮的对比度。
 * 流畅模式和无封面时使用同一底色，避免全局背景干扰阅读。
 */
export default memo(({ lyricActive }: { lyricActive: boolean }) => {
  const theme = useTheme()
  // 播放页背景无条件跟随当前歌曲封面（对齐桌面端行为，不受全局“动态背景”开关影响）
  const musicInfo = usePlayerMusicInfo()
  const pic = musicInfo.pic ?? null
  const performanceMode = useSettingValue('theme.performanceMode')
  const dimming = useSettingValue('playDetail.lyricDimming')
  useEffect(refreshGestureBarColor, [lyricActive, dimming, performanceMode, theme])
  const blurLevel = useSettingValue('theme.blurLevel')
  const motion = useMotion()
  const fade = useRef(new Animated.Value(0)).current
  const detailShade = useRef(new Animated.Value(1)).current
  const { drift } = useArtworkMotion(lyricActive && !!pic && !performanceMode, 9000)

  const blurRadius = useMemo(() => {
    const preset = Q_BLUR_PRESETS[blurLevel]
    return Math.max(scaleSizeAbsHR(preset.radius), MIN_BLUR_RADIUS)
  }, [blurLevel])

  useEffect(() => {
    if (!pic || performanceMode) return
    fade.setValue(0)
    const animation = Animated.timing(fade, {
      toValue: 1,
      duration: 400,
      useNativeDriver: true,
    })
    animation.start()
    return () => { animation.stop() }
  }, [fade, pic, performanceMode])

  useEffect(() => {
    const animation = Animated.timing(detailShade, {
      toValue: lyricActive ? 0 : 1,
      duration: motion ? 420 : 0,
      useNativeDriver: true,
    })
    animation.start()
    return () => { animation.stop() }
  }, [detailShade, lyricActive, motion])

  const imageSource = useMemo(() => (pic ? { uri: pic, headers: defaultHeaders } : undefined), [pic])
  const lyricOpacity = useMemo(() => detailShade.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), [detailShade])
  const fadeStyle = useMemo(() => [styles.picWrap, { opacity: fade }], [fade])
  const detailShadeStyle = useMemo(() => [styles.picMotion, { opacity: detailShade }], [detailShade])
  const lyricMotionStyle = useMemo(() => {
    const translateX = drift.interpolate({ inputRange: [0, 1], outputRange: [-18, 18] })
    const translateY = drift.interpolate({ inputRange: [0, 1], outputRange: [22, -22] })
    const scale = drift.interpolate({ inputRange: [0, 1], outputRange: [1.18, 1.28] })
    return [styles.picMotion, { opacity: lyricOpacity, transform: [{ translateX }, { translateY }, { scale }] }]
  }, [drift, lyricOpacity])

  return (
    <View style={styles.root} pointerEvents="none">
      <View style={{ ...styles.base, backgroundColor: theme['q-playdetail-bg'] }} />
      {imageSource && !performanceMode ? <Animated.View style={fadeStyle}>
        <Animated.View style={detailShadeStyle}>
          <ImageBackground
            style={styles.pic}
            imageStyle={styles.coverPic}
            source={imageSource}
            onLoadEnd={refreshGestureBarColor}
            resizeMethod="resize"
            fadeDuration={0}
            resizeMode="cover"
            blurRadius={blurRadius}
          />
        </Animated.View>
        <Animated.View style={lyricMotionStyle}>
          <ImageBackground
            style={styles.pic}
            source={imageSource}
            resizeMethod="resize"
            fadeDuration={0}
            resizeMode="stretch"
            blurRadius={Math.max(blurRadius, 64)}
          />
        </Animated.View>
      </Animated.View> : null}
      <View style={{ ...StyleSheet.absoluteFillObject, backgroundColor: theme.isDark ? 'rgba(22,26,29,0.60)' : 'rgba(251,252,247,0.68)' }} />
      <View style={{ ...StyleSheet.absoluteFillObject, backgroundColor: theme.isDark ? 'rgba(22,26,29,0.65)' : 'rgba(251,252,247,0.69)' }} />
      {dimming > 0 && <Animated.View style={{ ...StyleSheet.absoluteFillObject, opacity: lyricOpacity, backgroundColor: `rgba(0,0,0,${dimming / 100})` }} />}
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
    opacity: BG_OPACITY,
  },
  coverPic: {
    transform: [{ scale: 1.2 }],
  },
})
