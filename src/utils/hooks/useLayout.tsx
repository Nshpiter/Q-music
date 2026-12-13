import { useState, useCallback } from 'react'
import { type LayoutChangeEvent } from 'react-native'

export default (retainNonzeroSize = false) => {
  const [layout, setLayout] = useState({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  })
  const onLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    if (retainNonzeroSize && (layout.width <= 0 || layout.height <= 0)) return
    setLayout(layout)
  }, [retainNonzeroSize])

  return {
    onLayout,
    ...layout,
  }
}
