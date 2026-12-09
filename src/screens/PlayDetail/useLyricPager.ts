import { useState } from 'react'
import type { PageScrollStateChangedNativeEvent } from 'react-native-pager-view'

export default (page: number) => {
  const [moving, setMoving] = useState(false)
  // 两页横滑时歌词已经可见；回到封面并停稳后才暂停逐字更新。
  const onPageScrollStateChanged = ({ nativeEvent }: PageScrollStateChangedNativeEvent) => {
    setMoving(nativeEvent.pageScrollState !== 'idle')
  }
  return { lyricVisible: page === 1 || moving, onPageScrollStateChanged }
}
