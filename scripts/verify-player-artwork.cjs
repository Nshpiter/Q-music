const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { EventEmitter } = require('node:events')

const tick = () => new Promise(resolve => setImmediate(resolve))
const noop = () => {}
function load(file, deps, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const context = { exports: {}, AbortController, require: id => deps[id] ?? {}, ...globals }
  vm.runInNewContext(code, context, { filename: file })
  return context.exports
}

function player(getPicPath, getLyricInfo = () => new Promise(noop)) {
  const events = new EventEmitter()
  const timers = []
  const global = {
    state_event: { on: events.on.bind(events), off: events.off.bind(events),
      playInfoChanged: noop, playMusicInfoChanged: noop, playerMusicInfoChanged: info => events.emit('playerMusicInfoChanged', info) },
    app_event: { picUpdated: () => events.emit('picUpdated'), musicToggled: noop, lyricUpdated: noop },
    i18n: { t: key => key },
    lx: {},
  }
  const globals = { global, setTimeout(fn, ms) { if (ms) timers.push(fn) } }
  const store = load('store/player/state.ts', {})
  const state = store.default
  const actions = load('store/player/action.ts', { './state': store }, globals)
  const tracks = [{ id: 'a', source: 'tx', meta: {} }, { id: 'b', source: 'wy', meta: { picUrl: 'b.jpg' } }]
  const deps = {
    './session': { playbackSession: { reset: noop, record: noop, list: (_, list) => list } },
    './recovery': { playbackRecovery: { resetFailures: noop, cancel: noop, begin: noop } },
    '@/config/constant': { LIST_IDS: { DOWNLOAD: 'download' } },
    '@/store/player/action': actions, '@/store/player/state': store, '@/store/setting/state': { default: { setting: {} } },
    '@/core/player/progress': { setProgress: noop }, '@/utils/listManage': { getListMusicSync: () => tracks },
    '@/core/player/playStatus': { setIsPlay: noop, setIsPlayPending: noop, setStatusText: text => { state.statusText = text } },
    '@/core/player/playedList': { clearPlayedList: noop }, '@/core/player/tempPlayList': { clearTempPlayeList: noop },
    '@/plugins/player': { isInitialized: () => true, initTrackInfo: noop },
    '@/utils/tools': { debounceBackgroundTimer: () => noop, checkNotificationPermission: async() => {}, checkIgnoringBatteryOptimization: async() => {} },
    '@/core/music': { getPicPath, getLyricInfo },
    '@/core/music/online': { findMatchedTranslation: async() => null },
  }
  const info = load('core/player/playInfo.ts', deps, globals)
  const api = load('core/player/player.ts', { ...deps, '@/core/player/playInfo': info }, globals)
  const restore = async(index = 0) => {
    global.lx.restorePlayInfo = { time: 0 }
    await api.playList('list', index)
    await tick()
  }
  return { state, events, globals, info, tracks, timers, restore }
}

test('恢复播放后立即切歌，旧歌词和错误提示都不会覆盖新选择', async() => {
  for (const switchSong of [false, true]) {
    for (const error of [false, true]) {
      let finish
      const p = player(async() => 'a.jpg', () => new Promise((resolve, reject) => {
        finish = () => error ? reject(Error('offline')) : resolve({ lyric: 'old', rawlrcInfo: { lyric: 'old' } })
      }))
      await p.restore()
      if (switchSong) p.info.setPlayMusicInfo('list', p.tracks[1])
      p.info.setMusicInfo({ lrc: 'current' })
      p.state.statusText = 'current'
      finish()
      await tick()
      assert.equal(p.state.musicInfo.lrc, !switchSong && !error ? 'old' : 'current')
      assert.equal(p.state.statusText, !switchSong && error ? 'lyric__load_error' : 'current')
    }
  }
})

test('#70 恢复播放的封面迟到，不能覆盖新歌或重新选择的同一首歌', async() => {
  for (const index of [0, 1]) {
    let finish
    const p = player(() => new Promise(resolve => { finish = resolve }))
    await p.restore()
    p.info.setPlayMusicInfo('list', p.tracks[index])
    finish('old.jpg')
    await tick()
    assert.equal(p.state.musicInfo.pic, index ? 'b.jpg' : null)
  }
})

test('#70 缺图时只重试一次，成功后通知更新；失败和空结果保留已有封面', async() => {
  for (const recovered of [true, false]) {
    let calls = 0, updates = 0
    const p = player(async() => {
      if (++calls === 1) throw Error('offline')
      return recovered ? 'a.jpg' : ''
    })
    p.events.on('picUpdated', () => updates++)
    await p.restore()
    assert.equal(p.timers.length, 1)
    p.timers.shift()()
    await tick()
    assert.equal(p.state.musicInfo.pic, recovered ? 'a.jpg' : null)
    assert.equal(updates, recovered ? 1 : 0)
    assert.equal(p.timers.length, 0)
    assert.equal(calls, 2)
  }
  for (const result of [async() => '', async() => { throw Error('offline') }]) {
    const p = player(result)
    await p.restore(1)
    assert.equal(p.state.musicInfo.pic, 'b.jpg')
    assert.equal(p.timers.length, 0)
    p.info.setPlayMusicInfo('list', p.tracks[0])
    assert.equal(p.state.musicInfo.pic, null)
  }
})

test('#70 点击切歌后不再为旧选择补发取图请求', async() => {
  let calls = 0
  const p = player(async() => { calls++; return '' })
  await p.restore()
  p.info.setPlayMusicInfo('list', p.tracks[0])
  p.timers.shift()()
  await tick()
  assert.equal(calls, 1)
})

test('#70 底栏缩略图加载失败不影响播放页封面', () => {
  const p = player(noop)
  p.info.setPlayMusicInfo('list', p.tracks[1])
  const render = load('components/player/PlayerBar/components/Pic.tsx', {
    'react/jsx-runtime': { jsx: (_, props) => props }, react: { useCallback: fn => fn },
    'react-native': { StyleSheet: { create: styles => styles }, Animated: { View: 'AnimatedView' } },
    '@/store/player/hook': { usePlayerMusicInfo: () => p.state.musicInfo },
    '@/core/player/playInfo': p.info, '@/config/constant': { NAV_SHEAR_NATIVE_IDS: {} },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/utils/hooks/useAdaptiveLayout': { default: () => ({}) },
    '@/components/player/useTrackChangeAnimation': { useTrackChangeAnimation: noop },
  }, p.globals).default
  const image = render({ isHome: true }).children.children
  assert.equal(image.url, 'b.jpg')
  image.onError?.(image.url)
  assert.equal(p.state.musicInfo.pic, 'b.jpg')
})

test('#70 封面在播放页首次渲染到订阅之间更新也能显示', () => {
  const p = player(noop)
  let effect, value, updates = 0
  const hook = load('store/player/hook.ts', {
    './state': { default: p.state },
    react: {
      useState(init) {
        value = typeof init === 'function' ? init() : init
        return [value, next => {
          const updated = typeof next === 'function' ? next(value) : next
          if (updated !== value) updates++
          value = updated
        }]
      },
      useEffect(fn) { effect = fn },
    },
  }, p.globals)
  assert.equal(hook.usePlayerMusicInfo().pic, null)
  p.info.setMusicInfo({ pic: 'first.jpg' })
  const cleanup = effect()
  assert.equal(updates, 1)
  assert.equal(value.pic, 'first.jpg')
  p.info.setMusicInfo({ pic: 'updated.jpg' })
  assert.equal(value.pic, 'updated.jpg')
  cleanup()
  assert.equal(p.events.listenerCount('playerMusicInfoChanged'), 0)
  hook.usePlayerMusicInfo()
  p.info.setMusicInfo({ lrc: 'first lyric' })
  const detach = effect()
  assert.equal(value.lrc, 'first lyric')
  detach()
})

test('#70 动态背景只跟随有效封面变化，关闭后不残留，再次打开取当前封面', async() => {
  const p = player(noop)
  const seen = []
  const init = load('core/init/common.ts', {
    '@/store/player/state': { default: p.state }, '@/core/common': { setBgPic: pic => seen.push(pic) },
  }, p.globals).default
  await init({ 'theme.dynamicBg': true })
  p.info.setMusicInfo({ pic: '/music/a.jpg' })
  p.info.setMusicInfo({ lrc: 'lyrics' })
  p.events.emit('configUpdated', ['theme.dynamicBg'], { 'theme.dynamicBg': false })
  p.info.setMusicInfo({ pic: 'https://example.test/b.jpg' })
  p.events.emit('configUpdated', ['theme.dynamicBg'], { 'theme.dynamicBg': true })
  p.info.setMusicInfo({ pic: null })
  assert.deepEqual(seen, ['file:///music/a.jpg', null, 'https://example.test/b.jpg', null])
})
