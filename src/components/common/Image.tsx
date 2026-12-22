import { useTheme } from '@/store/theme/hook'
import { BorderRadius } from '@/theme'
import { createStyle } from '@/utils/tools'
import { type ComponentProps, memo } from 'react'
import { View, type ViewProps, StyleSheet, Image as NativeImage } from 'react-native'
import { Icon } from './Icon'
import RetryImage from './RetryImage'
import { useLayout } from '@/utils/hooks'
import { clearImageMemoryCache } from '@/utils/nativeModules/utils'

export interface ImageProps extends ViewProps {
  style: ComponentProps<typeof NativeImage>['style']
  url?: string | number | null
  cache?: boolean
  resizeMode?: ComponentProps<typeof NativeImage>['resizeMode']
  onError?: (url: string | number) => void
}


export const defaultHeaders = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
}

const EmptyPic = memo(({ style, nativeID }: { style: ImageProps['style'], nativeID: ImageProps['nativeID'] }) => {
  const theme = useTheme()
  const { onLayout, width } = useLayout()
  const size = width * 0.36

  return (
    <View style={StyleSheet.compose({ ...styles.emptyPic, backgroundColor: theme['q-surface-tint'] }, style)} onLayout={onLayout} nativeID={nativeID}>
      <Icon accessible={false} name="album" rawSize={Math.max(18, size)} color={theme['q-accent-text']} />
    </View>
  )
})

const Image = memo(({ url, cache, resizeMode = 'cover', style, onError, nativeID }: ImageProps) => {
  const fallback = <EmptyPic style={style} nativeID={nativeID} />
  if (!url) return fallback
  return <RetryImage
    style={style}
    source={typeof url == 'number' ? url : {
      uri: url.startsWith('/') ? 'file://' + url : url,
      headers: defaultHeaders,
      cache: cache === false ? 'reload' : 'force-cache',
    }}
    fallback={fallback}
    onError={() => { onError?.(url) }}
    resizeMode={resizeMode}
    nativeID={nativeID}
  />
})

export const getSize = (uri: string, success: (width: number, height: number) => void, failure?: (error: any) => void) => {
  NativeImage.getSize(uri, success, failure)
}
export const clearMemoryCache = async() => {
  await clearImageMemoryCache().catch(() => false)
}
export default Image

const styles = createStyle({
  emptyPic: {
    borderRadius: BorderRadius.normal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
