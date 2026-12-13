import { onBeforeUnmount, watch } from '@common/utils/vueTools'

// 沉浸式播放页的底部控制条（PlayerFooter）是 fixed 定位的独立组件，无法用 CSS 跟随封面列。
// 这里把封面的实际水平位置发布为根节点 CSS 变量，供控制条把进度条与播放按钮对齐到封面中轴。
const LEFT_VAR = '--q-detail-cover-left'
const WIDTH_VAR = '--q-detail-cover-width'

export default (coverRef, mainRef) => {
  const root = document.documentElement
  let observer = null

  const publish = () => {
    const el = coverRef.value
    if (!el) return
    const { left, width } = el.getBoundingClientRect()
    if (width <= 0) return
    root.style.setProperty(LEFT_VAR, `${Math.round(left)}px`)
    root.style.setProperty(WIDTH_VAR, `${Math.round(width)}px`)
  }

  const disconnect = () => {
    observer?.disconnect()
    observer = null
  }

  // 播放页为 v-if 渲染，封面节点会随显隐重建，需要随 ref 重新挂载观察
  watch([coverRef, mainRef], ([cover, main]) => {
    disconnect()
    if (!cover) {
      root.style.removeProperty(LEFT_VAR)
      root.style.removeProperty(WIDTH_VAR)
      return
    }
    // 观察 main 以覆盖窗口变宽但封面已到最大尺寸、仅水平位置变化的情况
    observer = new window.ResizeObserver(publish)
    observer.observe(cover)
    if (main) observer.observe(main)
    publish()
  }, { flush: 'post' })

  onBeforeUnmount(() => {
    disconnect()
    root.style.removeProperty(LEFT_VAR)
    root.style.removeProperty(WIDTH_VAR)
  })

  // 入场动画带位移，动画结束后需再校准一次
  return { publishCoverAnchor: publish }
}
