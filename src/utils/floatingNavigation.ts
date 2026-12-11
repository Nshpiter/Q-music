export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(min, max), Math.max(min, Number.isFinite(value) ? value : min))

// 保存相对高度，旋转、分屏和导航展开时仍停在屏幕内。
export const floatingBounds = (width: number, height: number, panelWidth: number, panelHeight: number) => ({
  minX: 12,
  maxX: Math.max(12, width - panelWidth - 12),
  maxY: Math.max(0, height - panelHeight),
})

export const floatingPosition = (width: number, height: number, panelWidth: number, panelHeight: number, side: string, offset: number, anchorHeight = panelHeight) => {
  const bounds = floatingBounds(width, height, panelWidth, panelHeight)
  const anchorRange = Math.max(0, height - anchorHeight)
  return { x: side == 'left' ? bounds.minX : bounds.maxX, y: clamp(anchorRange * clamp(offset, 0, 1), 0, bounds.maxY) }
}

export const snapFloatingPosition = (x: number, y: number, width: number, height: number, panelWidth: number, panelHeight: number, anchorHeight = panelHeight) => {
  const bounds = floatingBounds(width, height, panelWidth, panelHeight)
  const side = x + panelWidth / 2 < width / 2 ? 'left' : 'right'
  const anchorRange = Math.max(0, height - anchorHeight)
  const offset = anchorRange ? clamp(y, 0, bounds.maxY) / anchorRange : 0.5
  return { side, offset, ...floatingPosition(width, height, panelWidth, panelHeight, side, offset, anchorHeight) } as const
}

/** 根据手指在底部导航栏内的局部 X 坐标计算当前落入的 Tab 序号。 */
export const resolveBottomNavSlot = (localX: number, barWidth: number, count: number, inset = 6): number => {
  if (count <= 1 || barWidth <= inset * 2) return 0
  const cellWidth = (barWidth - inset * 2) / count
  if (cellWidth <= 0) return 0
  const raw = Math.floor((localX - inset) / cellWidth)
  return clamp(raw, 0, count - 1)
}

/** 计算长按拖拽液态玻璃水滴时的左边缘坐标，限制在导航栏安全边距内。 */
export const clampBottomNavLensLeft = (localX: number, barWidth: number, pillWidth: number, inset = 6): number => {
  const minLeft = inset + 2
  const maxLeft = Math.max(minLeft, barWidth - inset - pillWidth - 2)
  return clamp(localX - pillWidth / 2, minLeft, maxLeft)
}

const PRIMARY_STARTUP_TABS = new Set(['nav_discover', 'nav_songlist', 'nav_search', 'nav_love'])
const ALLOWED_PREV_TABS = new Set(['nav_discover', 'nav_songlist', 'nav_search', 'nav_love', 'download'])

/** 解析启动后默认进入的导航页 ID，自动兜底旧版本已废弃的页面标识。 */
export const resolveStartupNavId = <T extends string>(
  startupPage: string | undefined,
  prevSavedId: string | undefined,
  fallback: T,
): T => {
  if (startupPage && startupPage != 'last' && PRIMARY_STARTUP_TABS.has(startupPage)) {
    return startupPage as T
  }
  if (prevSavedId && ALLOWED_PREV_TABS.has(prevSavedId)) {
    return prevSavedId as T
  }
  return fallback
}
