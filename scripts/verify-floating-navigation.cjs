const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
function load(name) {
  const context = { exports: {} }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils', name), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context)
  return context.exports
}
const { floatingPosition, snapFloatingPosition, resolveBottomNavSlot, clampBottomNavLensLeft, resolveStartupNavId } = load('floatingNavigation.ts')
const { resolveAdaptiveLayout } = load('adaptiveLayout.ts')
test('悬浮导航可左右吸附、保存相对高度，旋转后保持可见', () => {
  const left = snapFloatingPosition(60, 180, 393, 600, 64, 44)
  assert.equal(left.side, 'left')
  assert.equal(left.x, 12)
  const right = snapFloatingPosition(1000, 1000, 393, 600, 64, 44)
  assert.equal(right.side, 'right')
  assert.equal(right.x, 317)
  assert.equal(right.y, 556)
  assert.equal(right.offset, 1)
  const rotated = floatingPosition(800, 240, 64, 220, right.side, right.offset)
  assert.equal(rotated.y, 20)
  assert.equal(rotated.x, 724)
})
test('面板变高、窄分屏和非法保存值都不会产生负坐标或 NaN', () => {
  for (const offset of [-1, 2, NaN, Infinity]) {
    const point = floatingPosition(240, 80, 64, 220, 'right', offset)
    assert.equal(point.y, 0)
    assert.ok(Number.isFinite(point.x))
  }
  const point = snapFloatingPosition(-1, -100, 240, 80, 64, 220)
  assert.equal(point.y, 0)
  assert.equal(point.offset, 0.5)
})
test('展开保持手柄位置，靠近底部只移动必要距离，收起恢复锚点', () => {
  const collapsed = floatingPosition(393, 600, 64, 44, 'left', 0.3, 44)
  const expanded = floatingPosition(393, 600, 64, 276, 'left', 0.3, 44)
  assert.equal(expanded.y, collapsed.y)
  assert.equal(floatingPosition(393, 600, 64, 276, 'left', 1, 44).y, 324)
  const moved = snapFloatingPosition(20, 200, 393, 600, 64, 276, 44)
  assert.equal(floatingPosition(393, 600, 64, 44, moved.side, moved.offset, 44).y, 200)
})
test('悬浮模式释放侧栏宽度并禁用横向翻页，关闭后恢复原导航', () => {
  for (const [w, h, mode] of [[393, 800, 'phone'], [800, 600, 'tablet'], [800, 360, 'car']]) {
    const result = resolveAdaptiveLayout(w, h, mode, w > h, false, 'right', true)
    assert.equal(result.navigationPosition, 'floating')
    assert.equal(result.railWidth, 0)
    assert.equal(result.canSwipePages, false)
    assert.equal(resolveAdaptiveLayout(w, h, mode, w > h, false, 'right', false).navigationPosition, mode === 'phone' ? 'bottom' : 'right')
  }
})
test('底栏液态玻璃长按自由拖拽按手指坐标切换四栏，且水滴边缘不会越界', () => {
  const barWidth = 372
  const inset = 6
  const cellWidth = (barWidth - inset * 2) / 4 // 90
  const pillWidth = cellWidth - 4 // 86
  assert.equal(resolveBottomNavSlot(-30, barWidth, 4, inset), 0)
  assert.equal(resolveBottomNavSlot(20, barWidth, 4, inset), 0)
  assert.equal(resolveBottomNavSlot(inset + cellWidth + 2, barWidth, 4, inset), 1)
  assert.equal(resolveBottomNavSlot(inset + cellWidth * 2 + 2, barWidth, 4, inset), 2)
  assert.equal(resolveBottomNavSlot(inset + cellWidth * 3 + 2, barWidth, 4, inset), 3)
  assert.equal(resolveBottomNavSlot(999, barWidth, 4, inset), 3)

  assert.equal(clampBottomNavLensLeft(-100, barWidth, pillWidth, inset), inset + 2)
  assert.equal(clampBottomNavLensLeft(999, barWidth, pillWidth, inset), barWidth - inset - pillWidth - 2)
  assert.equal(clampBottomNavLensLeft(186, barWidth, pillWidth, inset), 186 - pillWidth / 2)
})
test('启动默认页支持发现、歌单、搜索、我的与上次停留页，自动迁移旧版废弃标识', () => {
  assert.equal(resolveStartupNavId('nav_discover', 'nav_love', 'nav_discover'), 'nav_discover')
  assert.equal(resolveStartupNavId('nav_songlist', 'nav_discover', 'nav_discover'), 'nav_songlist')
  assert.equal(resolveStartupNavId('nav_search', 'nav_discover', 'nav_discover'), 'nav_search')
  assert.equal(resolveStartupNavId('nav_love', 'nav_discover', 'nav_discover'), 'nav_love')
  assert.equal(resolveStartupNavId('last', 'nav_songlist', 'nav_discover'), 'nav_songlist')
  assert.equal(resolveStartupNavId('last', 'nav_top', 'nav_discover'), 'nav_discover')
  assert.equal(resolveStartupNavId('last', 'nav_setting', 'nav_discover'), 'nav_discover')
  assert.equal(resolveStartupNavId(undefined, undefined, 'nav_discover'), 'nav_discover')
})
test('发现子栏目切换不广播全局切页通知，我的页不重复罗列歌单导入，宽屏底栏保留手势安全间距', () => {
  const discoverSrc = fs.readFileSync(path.join(__dirname, '../src/screens/Home/Views/Discover/index.tsx'), 'utf8')
  assert.equal(discoverSrc.includes('navActiveIdUpdated'), false, 'Discover sub-tabs must not broadcast global navActiveIdUpdated')

  const meSrc = fs.readFileSync(path.join(__dirname, '../src/screens/Home/Views/Me/index.tsx'), 'utf8')
  assert.equal(meSrc.includes('list_name_love'), false)
  assert.equal(meSrc.includes('play_history_title'), true)
  assert.equal(meSrc.includes('DownloadEntry'), true)
  assert.equal(meSrc.includes('nav_setting'), true)
  assert.equal(meSrc.includes('setting_accounts_entry'), false, 'Me tab should not duplicate platform account import entry')
  assert.equal(meSrc.includes('setting_cloud'), false, 'Me tab should not duplicate cloud library entry')
  assert.equal(meSrc.includes('mobile_playlists'), false, 'Me tab should not duplicate playlists tab entry')

  const homeShellSrc = fs.readFileSync(path.join(__dirname, '../src/screens/Home/Vertical/index.tsx'), 'utf8')
  assert.equal(homeShellSrc.includes('wide ? 0 : Math.max(0, navBarHeight'), false, 'Wide layout bottom dock must keep gesture safe inset')

  const bottomNavSrc = fs.readFileSync(path.join(__dirname, '../src/screens/Home/Vertical/BottomNav.tsx'), 'utf8')
  const navOrder = Array.from(bottomNavSrc.matchAll(/\{\s*id:\s*'(nav_[a-z]+)'/g), m => m[1])
  assert.deepEqual(navOrder, ['nav_discover', 'nav_search', 'nav_songlist', 'nav_love'], 'BottomNav order must be Discover -> Search -> Playlists -> Me')

  const mainSrc = fs.readFileSync(path.join(__dirname, '../src/screens/Home/Vertical/Main.tsx'), 'utf8')
  const pagerKeys = Array.from(mainSrc.matchAll(/key="(nav_[a-z]+)"/g), m => m[1])
  assert.deepEqual(pagerKeys, ['nav_discover', 'nav_search', 'nav_songlist', 'nav_love'], 'PagerView order must match BottomNav order')

  // 发现页保留顶部搜索栏：音源选择 + 搜索入口 + 听歌识曲。
  assert.equal(discoverSrc.includes('requestSearchFocus'), true)
  assert.equal(discoverSrc.includes('SourceSelector'), true)
  assert.equal(discoverSrc.includes('MusicRecognition'), true)
  assert.match(discoverSrc, /requestSearch\(\{ keyword: trimmed/)
  const dragMove = bottomNavSrc.slice(bottomNavSrc.indexOf('const applyDragPosition'), bottomNavSrc.indexOf('const activateDrag'))
  assert.match(dragMove, /setPreviewSlot\(slot\)/)
  assert.doesNotMatch(dragMove, /setNavActiveId/)
  assert.match(bottomNavSrc, /if \(commit && finalSlot != indexRef.current\)/)
  assert.match(bottomNavSrc, /onPanResponderTerminate: .*finishTouch\(false\)/)
  assert.match(bottomNavSrc, /onPanResponderRelease: .*finishTouch\(true, event\)/)
  assert.equal(meSrc.includes('pushMusicAccountScreen'), true, 'Me tab must provide direct 3-platform account login cards')
  assert.equal(homeShellSrc.includes('restingMain.height - dockHeight'), true, 'Mobile dock must anchor to resting height to avoid adjustResize keyboard flash')

  const dropdownSrc = fs.readFileSync(path.join(__dirname, '../src/components/common/DorpDownMenu.tsx'), 'utf8')
  assert.equal(dropdownSrc.includes('blurTextInput'), true, 'DorpDownMenu must blur focused TextInput before opening Android Modal dialog')
})
