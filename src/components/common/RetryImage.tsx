import { forwardRef, type ReactElement, useLayoutEffect, useRef, useState } from 'react'
import { Image, type ImageProps } from 'react-native'

const retryDelays = [400, 1400]

interface Props extends ImageProps {
  fallback?: ReactElement
}

const ImageRequest = forwardRef<Image, Props & { remote: boolean }>(({ remote, fallback, onError, onLoad, onLoadEnd, ...props }, ref) => {
  const [attempt, setAttempt] = useState(0)
  const active = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useLayoutEffect(() => {
    active.current = attempt
    return () => {
      active.current = -1
      clearTimeout(timer.current)
    }
  }, [attempt])

  if (attempt < 0) return fallback ?? null
  return <Image
    key={attempt}
    {...props}
    ref={ref}
    onLoad={onLoad && (event => { if (active.current === attempt) onLoad(event) })}
    onError={event => {
      if (active.current !== attempt) return
      active.current = -1
      // Android 会跳过相同 URI 的更新，重试只重建原生图片，不重建背景上的内容。
      if (remote && attempt < retryDelays.length) {
        timer.current = setTimeout(() => { setAttempt(attempt + 1) }, retryDelays[attempt])
        return
      }
      setAttempt(-1)
      onError?.(event)
      // Android 加载失败时只派发 onError。
      onLoadEnd?.()
    }}
    onLoadEnd={() => { if (active.current === attempt) onLoadEnd?.() }}
  />
})

export default forwardRef<Image, Props>((props, ref) => {
  const { source } = props
  const uri = typeof source == 'object' && !Array.isArray(source) ? source?.uri : undefined
  const remote = !!uri && /^https?:\/\//i.test(uri)
  if (!remote && !props.fallback) return <Image {...props} ref={ref} />
  return <ImageRequest key={uri ?? String(source)} {...props} ref={ref} remote={remote} />
})
