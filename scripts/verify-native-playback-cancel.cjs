const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const flush = async() => { for (let i = 0; i < 50; i++) await Promise.resolve() }
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes }); return { promise, resolve } }
function harness(holdCleanup = false) {
  const gate = deferred(), cleanup = deferred(), events = [], queue = []
  let active = true
  const player = {
    getCurrentTrack: async() => null,
    add: async tracks => { events.push('add'); queue.push(...tracks); await gate.promise },
    getQueue: async() => queue,
    skip: async() => events.push('skip'),
    seekTo: async() => events.push('seek'),
    play: async() => events.push('play'),
    pause: async() => events.push('pause'),
    getState: async() => 'paused',
    updateNowPlayingMetadata: async(info, playing) => events.push(`metadata:${playing}`),
    remove: async indices => {
      if (holdCleanup) { events.push('remove'); await cleanup.promise }
      queue.splice(0, indices.length)
    },
  }
  const state = { musicInfo: {} }
  const dependencies = {
    '@/utils/bilibili': require('./load-pure-module.cjs')('src/utils/bilibili.ts'),
    'react-native-track-player': { __esModule: true, default: player, State: { Playing: 'playing' } },
    'react-native-background-timer': { setTimeout: () => 1, clearTimeout() {} },
    '@/config': { defaultUrl: 'placeholder' }, '@/store/setting/state': { setting: {} }, '@/store/player/state': state,
  }
  const global = { lx: { playerStatus: {}, gettingUrlId: '' }, app_event: { playerError: () => events.push('error') } }
  const load = file => {
    const context = { exports: {}, console: { log() {} }, global, require: id => { if (!(id in dependencies)) throw Error(id); return dependencies[id] } }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/plugins/player/' + file + '.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, context)
    return context.exports
  }
  const api = load('playList')
  return { api, events, gate, cleanup, state, global, load, dependencies, queue, player, cancel: () => { active = false; api.cancelPlayMusic() }, shouldPlay: () => active }
}
const song = { id: 'one', name: 'one', singer: 'artist', meta: {} }

async function activeService() {
  const { api, state, global, load, dependencies, queue, player, gate } = harness()
  const listeners = new Map(), received = []
  const lx = global.lx
  const select = track => {
    state.playMusicInfo = { musicInfo: track }
    state.musicInfo.id = track?.id
  }
  let register, index = 0
  const names = new Proxy({}, { get: (_, key) => key })
  Object.assign(player, {
    registerPlaybackService: fn => { register = fn },
    addEventListener: (event, fn) => listeners.set(event, fn),
    getState: async() => 'Playing',
    getCurrentTrack: async() => index,
    stop: async() => {}, skipToNext: async() => { index++ },
  })
  Object.assign(dependencies['react-native-track-player'], { State: names, Event: names })
  Object.assign(dependencies, {
    './playList': api, './hook': {}, '@/utils/fs': {}, '@/utils/tools': {},
    '@/core/common': {}, '@/core/player/player': {}, '@/core/statusBarLyric': { syncStatusBarLyricPlayback() {} },
  })
  const utils = dependencies['./utils'] = load('utils')
  global.app_event = new Proxy({}, { get: (_, key) => () => received.push(key) })
  load('service').default()
  await register()()
  select(song)
  gate.resolve()
  api.playMusic(song, 'first', 0)
  await flush()
  lx.playerTrackId = queue[0].id
  return {
    api, lx, utils, player, queue, select, received,
    playing: () => listeners.get('PlaybackState')({ state: 'Playing' }),
    changed: () => listeners.get('PlaybackTrackChanged')({ track: 0 }),
    failed: () => listeners.get('PlaybackError')({}),
    ended: () => { index = 1; return listeners.get('PlaybackTrackChanged')({ track: 0 }) },
  }
}

test('选择 B 到首次取址前拒绝 A 的播放、错误、结束回调，快速重选同一首也不复用旧队列', async() => {
  const h = await activeService()
  await h.playing()
  assert.deepEqual(h.received.splice(0), ['playerPlaying', 'play'])
  h.select({ ...song, id: 'two' })
  assert.equal(h.utils.isEmpty(), true)
  await h.playing()
  await h.failed()
  h.select(song)
  await h.playing()
  await h.utils.setStop()
  await h.ended()
  assert.deepEqual(h.received, [])
})

test('同曲暂停恢复与复用资源继续接收事件，热切提交后只接受新原生曲目', async() => {
  const h = await activeService()
  const old = h.lx.playerTrackId
  await h.utils.setPause()
  assert.equal(h.utils.isEmpty(), false)
  await h.utils.setPlay()
  await h.playing()
  assert.deepEqual(h.received.splice(0), ['playerPlaying', 'play'])
  h.api.playMusic(song, 'second', 0)
  assert.equal(h.api.isExpectedTrack(old), false)
  await flush()
  await h.playing()
  assert.equal(h.lx.playerTrackId, h.queue[0].id)
  assert.deepEqual(h.received.splice(0), ['playerPlaying', 'play'])
  await h.ended()
  assert.deepEqual(h.received, ['playerPause', 'pause', 'playerEnded', 'playerEmptied'])
})

test('旧原生曲目查询迟到，不能覆盖更新的曲目事件或误触发结束', async() => {
  const h = await activeService(), late = deferred()
  const id = h.lx.playerTrackId
  h.player.getCurrentTrack = () => late.promise
  const oldRead = h.changed()
  h.player.getCurrentTrack = async() => 0
  await h.changed()
  late.resolve(1)
  await oldRead
  assert.equal(h.lx.playerTrackId, id)
  assert.deepEqual(h.received, [])
})

test('原生结束时正在等待 pause，之后的选歌不会被迟到的自动下一首覆盖', async() => {
  const h = await activeService(), paused = deferred()
  h.player.pause = () => paused.promise
  const ending = h.ended()
  await flush()
  h.select({ ...song, id: 'two' })
  paused.resolve()
  await ending
  assert.deepEqual(h.received, [])
})

test('冷启动恢复历史曲目只装载暂停占位曲目，不发起播放，元数据也报告暂停', async() => {
  const h = harness()
  const restored = h.api.initTrackInfo(song, { id: 'one', name: 'one', singer: 'artist' })
  await flush()
  assert.deepEqual(h.events, ['pause', 'add'])
  h.gate.resolve()
  await restored
  await flush()
  assert.deepEqual(h.events, ['pause', 'add', 'skip', 'metadata:false'])
})

test('恢复占位曲目时立即选歌，恢复任务不再跳回旧歌或覆盖通知', async() => {
  const h = harness()
  void h.api.initTrackInfo(song, { id: 'one', name: 'one' })
  await flush()
  h.api.playMusic({ ...song, id: 'two' }, 'https://example.test/two.mp3', 0)
  h.gate.resolve()
  await flush()
  assert.deepEqual(h.events, ['pause', 'add', 'add', 'skip', 'play'])
})
test('安卓原生队列 add 尚未完成时取消，不再 skip/seek/play', async() => {
  const h = harness()
  h.api.playMusic(song, 'https://example.test/one.mp3', 12, h.shouldPlay)
  await flush()
  assert.deepEqual(h.events, ['add'])
  h.cancel()
  h.gate.resolve()
  await flush()
  assert.deepEqual(h.events, ['add'])
})
test('安卓快速切歌串行处理，旧任务不启动，最新歌曲只播放一次', async() => {
  const h = harness()
  h.api.playMusic(song, 'https://example.test/one.mp3', 0)
  await flush()
  h.api.playMusic({ ...song, id: 'two' }, 'https://example.test/two.mp3', 0)
  h.gate.resolve()
  await flush()
  assert.deepEqual(h.events, ['add', 'add', 'skip', 'play'])
})

test('安卓清理旧队列完成后才加入新歌曲，避免迟到删除影响新队列', async() => {
  const h = harness(true)
  h.gate.resolve()
  h.api.playMusic(song, 'https://example.test/one.mp3', 0)
  await flush()
  h.api.playMusic({ ...song, id: 'two' }, 'https://example.test/two.mp3', 0)
  await flush()
  assert.equal(h.events.at(-1), 'remove')
  const before = [...h.events]
  h.api.playMusic({ ...song, id: 'three' }, 'https://example.test/three.mp3', 0)
  await flush()
  assert.deepEqual(h.events, before)
  h.cleanup.resolve()
  await flush()
  assert.equal(h.events.filter(event => event == 'play').length, 3)
  assert.equal(h.events.filter(event => event == 'add').length, 3)
})
