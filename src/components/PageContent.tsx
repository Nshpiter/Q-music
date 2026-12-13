// import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import ImageBackground from '@/components/common/ImageBackground'
import { useWindowSize } from '@/utils/hooks'
import { useMemo } from 'react'
import { scaleSizeAbsHR } from '@/utils/pixelRatio'
import { defaultHeaders } from './common/Image'
import SizeView from './SizeView'
import { useBgPic } from '@/store/common/hook'
import { useSettingValue } from '@/store/setting/hook'
import { Q_BLUR_PRESETS } from '@/theme/ui'
import { refreshGestureBarColor } from '@/utils/nativeModules/utils'

interface Props {
  children: React.ReactNode
}

const MIN_BLUR_RADIUS = 10

export default ({ children }: Props) => {
  const theme = useTheme()
  const windowSize = useWindowSize()
  const pic = useBgPic()
  const performanceMode = useSettingValue('theme.performanceMode')
  const blurLevel = useSettingValue('theme.blurLevel')

  const blurPreset = Q_BLUR_PRESETS[blurLevel]
  const blurRadius = Math.max(scaleSizeAbsHR(blurPreset.radius), MIN_BLUR_RADIUS)
  // 亮色主题叠白色柔光，暗色主题叠暗色底，档位越沉浸叠色越轻
  const overlayColor = theme.isDark
    ? `rgba(12, 16, 15, ${(0.24 + blurPreset.overlayAlpha).toFixed(2)})`
    : `rgba(255, 255, 255, ${blurPreset.overlayAlpha.toFixed(2)})`
  // const [wh, setWH] = useState<{ width: number | string, height: number | string }>({ width: '100%', height: Dimensions.get('screen').height })

  // 固定宽高度 防止弹窗键盘时大小改变导致背景被缩放
  // useEffect(() => {
  //   const onChange = () => {
  //     setWH({ width: '100%', height: '100%' })
  //   }

  //   const changeEvent = Dimensions.addEventListener('change', onChange)
  //   return () => {
  //     changeEvent.remove()
  //   }
  // }, [])
  // const handleLayout = (e: LayoutChangeEvent) => {
  //   // console.log('handleLayout', e.nativeEvent)
  //   // console.log(Dimensions.get('screen'))
  //   setWH({ width: e.nativeEvent.layout.width, height: Dimensions.get('screen').height })
  // }
  // console.log('render page content')

  const resizeMode = theme['bg-image-size'] == 'contain' ? 'contain' : 'cover'
  // 图片主题叠 70% 主题底色：保留插画氛围，同时保证副标题等次要文字的可读性
  const themeOverlayColor = theme['bg-image']
    ? theme['c-primary-light-1000-alpha-300']
    : theme['c-main-background']

  const themeComponent = useMemo(() => (
    <View onLayout={refreshGestureBarColor} style={{ flex: 1, overflow: 'hidden', backgroundColor: theme['c-content-background'] }}>
      <ImageBackground
        style={{ position: 'absolute', left: 0, top: 0, height: windowSize.height, width: windowSize.width, backgroundColor: theme['c-app-background'] }}
        source={theme['bg-image']}
        onLoadEnd={refreshGestureBarColor}
        resizeMode={resizeMode}
      >
      </ImageBackground>
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: themeOverlayColor }}>
        <View style={styles.phoneFrame}>
          {children}
        </View>
      </View>
    </View>
  ), [children, resizeMode, theme, themeOverlayColor, windowSize.height, windowSize.width])
  const picComponent = useMemo(() => {
    return (
      <View onLayout={refreshGestureBarColor} style={{ flex: 1, overflow: 'hidden', backgroundColor: theme['c-content-background'] }}>
        <ImageBackground
          style={{ position: 'absolute', left: 0, top: 0, height: windowSize.height, width: windowSize.width, backgroundColor: theme['c-app-background'] }}
          source={{ uri: pic!, headers: defaultHeaders }}
          onLoadEnd={refreshGestureBarColor}
          resizeMode="cover"
          blurRadius={blurRadius}
        >
          <View style={{ flex: 1, flexDirection: 'column', backgroundColor: overlayColor }}></View>
        </ImageBackground>
        <View style={styles.phoneFrameHost}>
          {/* 动态背景只叠半透明表面色，不透明的主背景会把模糊封面完全盖住 */}
          <View style={{ ...styles.phoneFrame, backgroundColor: theme['q-surface-base'] }}>
            {children}
          </View>
        </View>
      </View>
    )
  }, [blurRadius, children, overlayColor, pic, theme, windowSize.height, windowSize.width])

  return (
    <>
      <SizeView />
      {pic && !performanceMode ? picComponent : themeComponent}
    </>
  )
}

const styles = StyleSheet.create({
  phoneFrameHost: {
    flex: 1,
    alignItems: 'center',
  },
  phoneFrame: {
    width: '100%',
    flex: 1,
    alignSelf: 'center',
    overflow: 'hidden',
  },
})
