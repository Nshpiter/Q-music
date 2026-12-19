const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')

function loadTs(rel, deps = {}, extra = {}) {
  const context = {
    exports: {},
    module: { exports: {} },
    Map,
    Set,
    Promise,
    Error,
    Number,
    Math,
    Date,
    setTimeout,
    clearTimeout,
    ...extra,
    require: id => {
      if (id in deps) {
        const mod = deps[id]
        return mod && typeof mod === 'object' && 'default' in mod ? { __esModule: true, ...mod } : mod
      }
      throw new Error(`Unexpected dependency: ${id}`)
    },
  }
  context.module.exports = context.exports
  const compiled = ts.transpileModule(read(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(compiled, context, { filename: rel })
  return context.module.exports
}

test('Issue #67/#58: 内存回收、Fresco 清理、手势条防重排与逐字歌词紧致 saveLayer 均已就位', () => {
  const appJava = read('android/app/src/main/java/cn/toside/music/mobile/MainApplication.java')
  assert.match(appJava, /onTrimMemory\s*\(int level\)/)
  assert.match(appJava, /Fresco\.getImagePipeline\(\)\.clearMemoryCaches\(\)/)
  assert.match(appJava, /GlassView\.releaseBackgroundMemory\(/)
  assert.match(appJava, /level != ComponentCallbacks2\.TRIM_MEMORY_UI_HIDDEN/)
  assert.doesNotMatch(read('src/core/init/theme.ts'), /clearMemoryCache\(/)

  const gestureJava = read('android/app/src/main/java/cn/toside/music/mobile/utils/GestureBarColor.java')
  assert.match(gestureJava, /appliedLightBars == lightBars && appliedHidden == hideNavigationBar/)
  assert.match(gestureJava, /public static void forceRefresh\(Activity activity\)/)
  assert.match(gestureJava, /controller\.isAppearanceLightNavigationBars\(\) == lightBars/)

  const immersiveBg = read('src/screens/PlayDetail/Vertical/ImmersivePlayBg.tsx')
  assert.doesNotMatch(immersiveBg, /setInterval\s*\(\s*refreshGestureBarColor/, '沉浸背景不得每 2 秒轮询刷新系统导航栏')
  assert.match(immersiveBg, /resizeMethod="resize"/)

  const timedLyric = read('android/app/src/main/java/cn/toside/music/mobile/lyric/TimedLyricManager.java')
  assert.doesNotMatch(timedLyric, /canvas\.saveLayer\(null,\s*ink\)/, '逐字歌词不得使用无界 saveLayer(null, ink)')
  assert.match(timedLyric, /canvas\.saveLayer\(revealBounds,\s*ink\)/)
  assert.match(timedLyric, /getWindowVisibility\(\) == VISIBLE/)

  const lyricTsx = read('src/screens/PlayDetail/Vertical/Lyric.tsx')
  assert.match(lyricTsx, /const scrollNodes = useMemo\([\s\S]*?\}, \[cellOffset, depth, motion, scrollY, viewport\]\)/, 'NativeAnimated 节点必须与 current/adjacent 解耦')

  const glassSurface = read('src/components/common/GlassSurface.tsx')
  assert.match(glassSurface, /pauseHomeGlassDuringTransition/)
  assert.match(glassSurface, /AppState\.addEventListener/)
  assert.match(glassSurface, /registerComponentDidAppearListener/)

  const navTs = read('src/navigation/navigation.ts')
  assert.match(navTs, /pauseHomeGlassDuringTransition/)
  assert.doesNotMatch(navTs, /waitForRender:\s*true/, '播放页/评论页过渡不再因 waitForRender 阻塞半程动画')
})

test('Issue #67: 详情页 reader 缓存与歌单列表缓存具备 LRU 上限，不会随长时浏览无限增长', async() => {
  let fetched = 0
  const { createDetailCache } = loadTs('src/core/musicDetailPages.ts', {
    '@/utils': { toNewMusicInfo: s => s },
  })
  const getReader = createDetailCache(async(_source, id, page) => {
    fetched++
    return { list: [{ id: `${id}_${page}` }], page, limit: 30, total: 1 }
  })
  for (let i = 1; i <= 30; i++) {
    await getReader('tx', `album_${i}`, false).getPage(1)
  }
  const beforeHit = fetched
  // 最近访问的 album_30 命中缓存，不重新请求
  await getReader('tx', 'album_30', false).getPage(1)
  assert.equal(fetched, beforeHit)
  // 最早的 album_1 已被 LRU 淘汰（上限 24），重新请求
  await getReader('tx', 'album_1', false).getPage(1)
  assert.equal(fetched, beforeHit + 1)

  let listFetches = 0
  const songlist = loadTs('src/core/songlist.ts', {
    '@/store/songlist/state': { default: { sortList: {}, tags: {} } },
    '@/store/songlist/action': { default: {} },
    './musicDetailPages': { createDetailCache },
    '@/utils/musicSdk': {
      default: {
        tx: {
          songList: {
            getList: async(_sort, _tag, page) => {
              listFetches++
              return { list: [{ id: String(page) }], limit: 30, total: 1000, page }
            },
          },
        },
      },
    },
    './browseRequest': { withBrowseTimeout: p => p },
  })
  for (let p = 1; p <= 40; p++) {
    await songlist.getList('tx', 'all', 'hot', p)
  }
  const after40 = listFetches
  await songlist.getList('tx', 'all', 'hot', 40)
  assert.equal(listFetches, after40, '最近页命中 LRU 缓存')
  await songlist.getList('tx', 'all', 'hot', 1)
  assert.equal(listFetches, after40 + 1, '超出 32 页上限的最旧页已被 LRU 回收')
})

test('#67 首页弹窗不抢占路由，播放历史独立的迷你播放器仍可采样', () => {
  let appear, app
  const screens = loadTs('src/navigation/screenNames.ts')
  const glass = loadTs('src/components/common/GlassSurface.tsx', {
    react: { memo: f => f, useEffect: f => f(), useState: () => [0, () => {}] },
    'react/jsx-runtime': { jsx: (_, props) => props },
    'react-native': {
      AppState: { currentState: 'active', addEventListener: (_, fn) => { app = fn } },
      Platform: { OS: 'android' }, requireNativeComponent: () => 'Glass', StyleSheet: { create: s => s },
    },
    'react-native-navigation': { Navigation: { events: () => ({ registerComponentDidAppearListener: fn => { appear = fn } }) } },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/store/common/hook': { useComponentIds: () => ({}) },
    '@/store/setting/hook': { useSettingValue: () => 0 },
    '@/utils/useMotion': { useMotion: () => true },
    '@/theme/ui': { Q_BLUR_PRESETS: [{ radius: 10 }] },
    '@/navigation/screenNames': screens,
  })
  const paused = (homeOnly = true) => glass.default({ homeOnly }).glassSamplingPaused
  assert.equal(paused(), false)
  for (const componentName of [screens.PACT_MODAL, screens.VERSION_MODAL, screens.SYNC_MODE_MODAL]) {
    appear({ componentName })
    assert.equal(paused(), false)
  }
  appear({ componentName: 'lxm.PlayHistoryScreen' })
  assert.equal(paused(), true)
  assert.equal(paused(false), false)
  app('background')
  assert.equal(paused(false), true)
  app('active')
  appear({ componentName: screens.HOME_SCREEN })
  assert.equal(paused(), false)
})

test('Issue #67: App 切到后台时停止 1s 进度轮询并落盘当前进度，回前台立刻恢复', async() => {
  let intervals = 0
  let cleared = 0
  let savedCount = 0
  let appStateListener
  const events = new Map()
  const stateEvents = new Map()
  const globalStub = {
    app_event: { on: (k, fn) => events.set(k, fn) },
    state_event: { on: (k, fn) => stateEvents.set(k, fn) },
  }
  let syncedPosition = null
  let position = 42, lastSaved = null, pausedLyric = null
  const timers = new Map()
  let timerId = 0
  const state = {
    isPlay: true, musicInfo: { id: 'song1' },
    progress: { nowPlayTime: 42, maxPlayTime: 200 },
    playMusicInfo: { listId: 'default', isTempPlay: false, musicInfo: null },
    playInfo: { playIndex: 0 },
  }
  const initProgress = loadTs('src/core/init/player/playProgress.ts', {
    '@/core/statusBarLyric': { syncStatusBarLyricPlayback: async() => {} },
    '@/core/lyric': { play: () => {}, syncPosition: pos => { syncedPosition = pos }, seek: pos => { pausedLyric = pos } },
    '@/core/list': { updateListMusics: async() => {} },
    '@/core/player/progress': { setMaxplayTime: () => {}, setNowPlayTime: pos => { state.progress.nowPlayTime = pos } },
    '@/plugins/player': { setCurrentTime: async() => {}, getDuration: async() => 200, getPosition: async() => position },
    '@/utils/common': { formatPlayTime2: () => '03:20' },
    '@/utils/data': { savePlayInfo: async info => { savedCount++; lastSaved = info.time } },
    '@/utils/tools': { throttleBackgroundTimer: fn => fn },
    'react-native-background-timer': {
      default: {
        setInterval: () => ++intervals,
        clearInterval: () => { cleared++ },
        setTimeout: (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId },
        clearTimeout: id => timers.delete(id),
      },
    },
    '@/store/player/state': { default: state },
    '@/store/setting/state': { default: { setting: { 'player.isSavePlayTime': true, 'player.playbackRate': 1 } } },
    '@/utils/nativeModules/utils': { onScreenStateChange: () => {} },
    'react-native': {
      AppState: {
        currentState: 'active',
        addEventListener: (_type, cb) => { appStateListener = cb },
      },
    },
  }, { global: globalStub })

  initProgress.default()
  events.get('play')()
  assert.equal(intervals, 1, '前台播放启动定时轮询')
  savedCount = 0
  appStateListener('background')
  assert.equal(cleared, 1, '切到后台立即停止轮询')
  assert.equal(savedCount, 1, '切到后台立即落盘一次当前播放进度')
  appStateListener('active')
  assert.equal(intervals, 2, '回到前台立即恢复进度轮询')
  await Promise.resolve()
  assert.equal(syncedPosition, 42, '前台轮询应触发歌词时钟漂移校准')
  assert.equal(timers.size, 0)
  appStateListener('background')
  assert.equal(timers.size, 1)
  position = 87
  state.isPlay = false
  events.get('pause')()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(timers.size, 0)
  assert.equal(lastSaved, 87)
  assert.equal(pausedLyric, 87)
  appStateListener('active')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.progress.nowPlayTime, 87)
  assert.equal(intervals, 2, '回前台暂停时不能重启轮询')
  appStateListener('background')
  state.isPlay = true
  events.get('play')()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(timers.size, 1)
  const [{ fn, delay }] = timers.values()
  assert.equal(delay, (200 - 87 - 8) * 1000)
  timers.clear()
  position = 192
  fn()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.progress.nowPlayTime, 192)
  assert.equal(timers.size, 0, '进入末 10 秒后不再重复唤醒')
  position = 0
  state.isPlay = false
  events.get('pause')()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(lastSaved, 0)
  position = 101
  events.get('pause')()
  events.get('musicToggled')()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.progress.nowPlayTime, 0, '切歌后丢弃迟到的原曲进度')
})
