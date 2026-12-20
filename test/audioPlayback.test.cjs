const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const flush = () => new Promise(resolve => setImmediate(resolve))
function harness() {
  let audio
  const decks = []
  const requests = []
  class Audio extends EventTarget {
    constructor() { super(); audio = this; decks.push(this); this.src = ''; this.error = null; this.paused = false; this.duration = 100; this.currentTime = 96; this.playbackRate = 1 }
    play() { return new Promise((resolve, reject) => { requests.push({ resolve, reject }) }) }
    pause() { this.paused = true }
    load() {}
    removeAttribute() { this.src = '' }
  }
  const exports = {}
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/plugins/player/index.ts'), 'utf8').replaceAll('import.meta.url', JSON.stringify('file:///test/player.js'))
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, window: { Audio }, DOMException, Event, performance, setInterval, clearInterval })
  exports.createAudio()
  return { api: exports, audio, requests, decks }
}
test('交叉淡化期间暂停、定位和停止均释放尾轨，尾轨结束只通知一次队列', () => {
  for (const action of ['setPause', 'setCurrentTime', 'setStop']) {
    const { api, audio, decks } = harness()
    let ended = 0
    api.onEnded(() => { ended++ })
    assert.equal(api.beginCrossfade(), true)
    audio.dispatchEvent(new Event('ended'))
    assert.equal(ended, 0)
    assert.equal(decks[1].volume, 0)
    api[action](10)
    assert.equal(audio.paused, true)
    assert.equal(decks[1].volume, 1)
    decks[1].dispatchEvent(new Event('ended'))
    assert.equal(ended, 1)
  }
})
test('续播地址在加载前失效后，下一首从头开始', () => {
  const { api, audio } = harness()
  api.setResource('https://example.test/expired.mp3', 42)
  assert.equal(audio.currentTime, 42)
  api.setStop()
  api.setResource('https://example.test/next.mp3')
  assert.equal(audio.currentTime, 0)
})

test('获取地址后明确开始播放，拒绝启动时发出错误而不是静默停在 0:00', async() => {
  const { api, requests } = harness()
  let failures = 0
  api.onError(() => { failures++ })
  api.setResource('https://example.test/audio.mp3')
  assert.equal(requests.length, 1)
  requests[0].reject(new DOMException('Not allowed', 'NotAllowedError'))
  await flush()
  assert.equal(failures, 1)
  assert.equal(api.getErrorCode(), 1)
})

function eventHarness(streamUrl = 'https://example.test/audio.mp3') {
  const { EventEmitter } = require('node:events')
  const events = new EventEmitter(), timers = new Map()
  let retries = 0, timerId = 0, cancelled = false, token = 1, now = 0
  const playbackSourceInfo = { value: { streamUrl } }
  const dependencies = {
    '@common/utils/vueTools': { onBeforeUnmount() {} },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/store/player/state': { playbackSourceInfo, musicInfo: { id: 'song' }, playMusicInfo: { musicInfo: { id: 'song', source: 'tx' } }, isPlayPending: { value: false } },
    '@renderer/store/player/playProgress': { playProgress: { maxPlayTime: 0 } },
    '@common/utils/audioStreamProbe': { parseIntervalSeconds: () => 0, probeRemoteAudioStream: async() => null },
    '@renderer/plugins/player': { setStop() {}, isEmpty: () => false },
    '@renderer/core/player': { retryMusicUrl() { retries++ }, handlePlaybackFailure() {} },
    '@renderer/core/player/recovery': { playbackRecovery: { token: () => token, isCurrent: id => !cancelled && id === token, isCancelled: () => cancelled, resetFailures() {} } },
    '@renderer/store/player/action': { setAllStatus() {} },
    '@renderer/store/setting': { appSetting: { 'player.autoSkipOnError': false } },
  }
  const api = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/renderer/core/useApp/usePlayer/usePlayEvent.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: api, require: id => dependencies[id], window: { app_event: events, lx: {} },
    Date: { now: () => now }, AbortController, setTimeout: (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId }, clearTimeout: id => timers.delete(id),
  })
  api.default()
  return { events, timers, playbackSourceInfo, get retries() { return retries }, cancel() { cancelled = true; token++ }, resume() { cancelled = false }, at(ms) { now = ms } }
}
test('首声耗时从拿到地址算到首次 playing，重复加载、拖动、恢复和断流不重计', () => {
  const h = eventHarness()
  const timing = h.playbackSourceInfo.value.startupTiming = { token: 1, resolveMs: 1240, resolvedAt: 2000 }
  h.events.emit('playerLoadstart')
  h.at(2200)
  h.events.emit('playerWaiting')
  h.events.emit('playerLoadstart')
  h.at(2310)
  h.events.emit('playerPlaying')
  assert.equal(timing.bufferMs, 310)
  h.at(9000)
  h.events.emit('setProgress', 20)
  h.events.emit('playerWaiting')
  h.events.emit('playerPlaying')
  h.cancel()
  h.resume()
  h.events.emit('playerPlaying')
  assert.deepEqual(h.playbackSourceInfo.value.startupTiming, { token: 1, resolveMs: 1240, resolvedAt: 2000, bufferMs: 310 })
})
test('首次出声前的主动暂停、定位和错误不产生虚假缓冲耗时', () => {
  for (const event of ['pause', 'setProgress', 'playerError']) {
    const h = eventHarness()
    h.playbackSourceInfo.value.startupTiming = { token: 1, resolveMs: 420, resolvedAt: 100 }
    h.events.emit('playerLoadstart')
    if (event === 'pause') {
      h.cancel()
      h.events.emit('playerPause')
      h.resume()
    } else h.events.emit(event, 4)
    h.at(60000)
    h.events.emit('playerPlaying')
    assert.equal(h.playbackSourceInfo.value.startupTiming?.bufferMs, undefined)
  }
})
test('同地址热切不重计缓冲，系统时钟回拨不产生负数', () => {
  const h = eventHarness()
  const source = h.playbackSourceInfo.value
  source.startupTiming = { token: 1, resolveMs: 500, resolvedAt: 1000, bufferMs: 0 }
  h.at(2400)
  h.events.emit('playerPlaying')
  assert.equal(source.startupTiming.bufferMs, 0)
  source.startupTiming = { token: 1, resolveMs: 120, resolvedAt: 2800 }
  h.events.emit('playerPlaying')
  assert.equal(source.startupTiming.bufferMs, 0)
})
test('关闭自动跳歌时加载仍有超时，暂停后旧超时不再重试', () => {
  const h = eventHarness()
  const { events, timers } = h
  events.emit('playerLoadstart')
  assert.equal(timers.size, 1)
  const firstTimer = [...timers.keys()][0]
  assert.equal(timers.get(firstTimer).delay, 10000)
  events.emit('playerWaiting')
  events.emit('playerEmptied')
  events.emit('playerPause')
  assert.deepEqual([...timers.keys()], [firstTimer], '原生重复缓冲或旧资源退出不能推迟当前加载期限')
  for (const { fn } of timers.values()) fn()
  assert.equal(h.retries, 1)
  events.emit('playerWaiting')
  h.cancel()
  events.emit('playerPause')
  assert.equal(timers.size, 0)
})
test('成功播放后的断流等待 14 秒；恢复后已入队的旧计时器不得再次换源', () => {
  const h = eventHarness()
  h.events.emit('playerLoadstart')
  const first = [...h.timers.values()][0]
  h.events.emit('playerPlaying')
  assert.equal(h.timers.size, 0)
  h.events.emit('playerWaiting')
  const waiting = [...h.timers.values()][0]
  assert.equal(waiting.delay, 14000)
  first.fn()
  assert.equal(h.timers.size, 1)
  h.events.emit('playerPlaying')
  waiting.fn()
  assert.equal(h.retries, 0)
})
test('同一首歌换到新线路后独立计算加载期限，本地音频保持原等待时间', () => {
  const h = eventHarness('file:///music/audio.flac')
  h.events.emit('playerLoadstart')
  const first = [...h.timers.values()][0]
  assert.equal(first.delay, 25000)
  h.playbackSourceInfo.value = { streamUrl: 'https://example.test/retry.mp3' }
  h.events.emit('playerLoadstart')
  first.fn()
  assert.equal(h.retries, 0)
  assert.equal(h.timers.size, 1)
  const next = [...h.timers.values()][0]
  assert.equal(next.delay, 10000)
  next.fn()
  assert.equal(h.retries, 1)
})
test('暂停或切歌后旧播放 Promise 的拒绝不会影响新歌曲，浏览器原生错误不重复上报', async() => {
  const { api, requests, audio } = harness()
  let failures = 0
  api.onError(() => { failures++ })
  api.setResource('https://example.test/one.mp3')
  api.setPause()
  requests[0].reject(new DOMException('Interrupted', 'AbortError'))
  api.setPlay()
  api.setResource('https://example.test/two.mp3')
  requests[1].reject(new DOMException('Old', 'NotSupportedError'))
  await flush()
  assert.equal(failures, 0)
  audio.error = { code: 4 }
  audio.dispatchEvent(new Event('error'))
  requests[2].reject(new DOMException('Unsupported', 'NotSupportedError'))
  await flush()
  assert.equal(failures, 1)
})

test('当前媒体的播放请求意外中断时通知换源流程', async() => {
  const { api, requests } = harness()
  const errors = []
  api.onError(() => errors.push(api.getErrorCode()))
  api.setResource('https://example.test/interrupted.mp3')
  requests[0].reject(new DOMException('Interrupted', 'AbortError'))
  await flush()
  assert.deepEqual(errors, [4])
})
