import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import PlayerBar from '@/components/player/PlayerBar'
import { DockInsetContext, useDockInset } from '@/components/common/DockInset'
import { useStableNavigationBarHeight } from '@/store/common/hook'

/**
 * 独立页面（歌单详情、播放历史等）的悬浮迷你播放条。
 * 与首页一致：播放条绝对定位浮在列表上方，液态玻璃才能采样到下面滚动的内容；
 * 实测高度通过 DockInsetContext 下发，列表据此留出底部空间。
 */
interface FloatingPlayerDockProps {
  children: React.ReactNode
  onOpenDetail?: () => void
  /** 是否自行避让系统手势条；外层已有 SafeAreaView 时传 false */
  safeBottom?: boolean
}

export default ({ children, onOpenDetail, safeBottom = true }: FloatingPlayerDockProps) => {
  const [dockHeight, setDockHeight] = useState(0)
  const navBarHeight = useStableNavigationBarHeight()
  const gestureSafeBottom = safeBottom ? Math.max(0, navBarHeight - 4) : 0
  return (
    <DockInsetContext.Provider value={dockHeight}>
      <View style={styles.body}>{children}</View>
      <View
        pointerEvents="box-none"
        style={[styles.dock, { paddingBottom: gestureSafeBottom }]}
        onLayout={event => { setDockHeight(event.nativeEvent.layout.height) }}
      >
        <PlayerBar onOpenDetail={onOpenDetail} />
      </View>
    </DockInsetContext.Provider>
  )
}

/** 放在列表末尾，占出悬浮播放条的高度（列表与 Dock 在同一组件内、读不到 Context 时使用） */
export const DockSpacer = () => <View style={{ height: useDockInset() }} />

const styles = StyleSheet.create({
  body: { flex: 1 },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
})
