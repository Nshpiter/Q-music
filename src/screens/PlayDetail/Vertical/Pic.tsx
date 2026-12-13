import { useEffect, useMemo, useState } from 'react'
import { Animated, View } from 'react-native'
// import { useLayout } from '@/utils/hooks'
import { createStyle } from '@/utils/tools'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useLayout, useWindowSize } from '@/utils/hooks'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { useNavigationComponentDidAppear } from '@/navigation'
import { HEADER_HEIGHT } from './components/Header'
import Image from '@/components/common/Image'
import { useStatusbarHeight } from '@/store/common/hook'
import commonState from '@/store/common/state'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import { useTrackChangeAnimation } from '@/components/player/useTrackChangeAnimation'
import { useCoverPlayScale } from '@/components/player/useCoverPlayScale'
import { qFloatingShadow } from '@/theme/ui'
import { SongMetadata } from '../components/SongActions'

export default ({ componentId, wide = false }: { componentId: string, wide?: boolean }) => {
  const musicInfo = usePlayerMusicInfo()
  const { width: winWidth, height: winHeight } = useWindowSize()
  const statusBarHeight = useStatusbarHeight()
  const theme = useTheme()
  const { onLayout, height: availableHeight, width: availableWidth } = useLayout(true)

  const [animated, setAnimated] = useState(!!commonState.componentIds.playDetail)
  const [pic, setPic] = useState(musicInfo.pic)
  useEffect(() => {
    if (animated) setPic(musicInfo.pic)
  }, [musicInfo.pic, animated])

  useNavigationComponentDidAppear(componentId, () => {
    setAnimated(true)
  })

  const coverAnimation = useTrackChangeAnimation(pic, 0)
  const infoAnimation = useTrackChangeAnimation(musicInfo.id)
  const coverScale = useCoverPlayScale(animated)
  // console.log('render pic')

  const style = useMemo(() => {
    const imageSpace = availableHeight > 0 ? Math.max(72, availableHeight - Math.max(108, 100 * global.lx.fontSize)) : winHeight
    const imgWidth = wide
      ? Math.max(0, Math.min(availableWidth * 0.78, availableHeight - 94, 360))
      : Math.min(winWidth * 0.76, (winHeight - statusBarHeight - HEADER_HEIGHT) * 0.43, imageSpace)
    return {
      width: imgWidth,
      height: imgWidth,
      borderRadius: 18,
    }
  }, [availableHeight, availableWidth, statusBarHeight, winHeight, winWidth, wide])

  return (
    <View style={styles.container} onLayout={onLayout}>
      <Animated.View style={[styles.shadowWrap, qFloatingShadow, { opacity: coverAnimation.opacity, transform: [{ scale: coverScale }] }]}>
        <View style={[styles.content, { borderColor: theme['q-outline'] }]}>
          <Image url={pic} nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_pic} style={style} />
        </View>
      </Animated.View>
      <Animated.View style={[styles.trackInfo, wide && { width: '84%', marginTop: 12 }, infoAnimation]}>
        <Text size={20} style={styles.title} color={theme['q-text-primary']} numberOfLines={1}>{musicInfo.name}</Text>
        <SongMetadata size={13} />
        {musicInfo.album && musicInfo.album != musicInfo.name
          ? <SongMetadata album size={12} />
          : null}
      </Animated.View>
    </View>
  )
}

const styles = createStyle({
  container: {
    flexGrow: 1,
    flexShrink: 1,
    justifyContent: 'center',
    alignItems: 'center',
    // backgroundColor: 'rgba(0,0,0,0.1)',
  },
  shadowWrap: {
    borderRadius: 18,
  },
  content: {
    backgroundColor: 'rgba(0,0,0,0)',
    borderRadius: 18,
    borderWidth: 0.5,
    overflow: 'hidden',
  },
  trackInfo: {
    width: '76%',
    alignItems: 'flex-start',
    marginTop: 20,
  },
  title: {
    fontWeight: '700',
    marginBottom: 6,
  },
})
