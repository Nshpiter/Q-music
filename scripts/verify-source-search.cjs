const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, modules = {}) {
  const context = { exports: {}, Error, require: key => {
    if (!(key in modules)) throw Error('Missing dependency: ' + key)
    return modules[key]
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context, { filename: file })
  return context.exports
}

const song = { id: 'tx_test', name: '测试', singer: '歌手', interval: '03:20', source: 'tx', meta: {} }
const sources = items => Array.from(items, item => item.source)
const flush = () => new Promise(resolve => setImmediate(resolve))

function harness() {
  const timers = new Map(), pending = {}, calls = []
  const timer = {
    setTimeout(fn, ms) { timers.set(fn, ms); return fn },
    clearTimeout(fn) { timers.delete(fn) },
  }
  const requestMsg = { cancelRequest: 'cancelled', timeout: 'timeout' }
  const timeout = load('src/utils/musicRequest.ts', {
    './message': { requestMsg }, 'react-native-background-timer': timer,
  })
  const platform = id => ({ musicSearch: { search() {
    calls.push(id)
    return new Promise(resolve => { pending[id] = resolve })
  } } })
  const sdk = load('src/utils/musicSdk/index.js', {
    '../musicRequest': timeout, './api-source': {}, './bi': platform('bi'), './xm': {}, './tx': platform('tx'),
    './kw': platform('kw'), './kg': platform('kg'), './wy': platform('wy'), './mg': platform('mg'),
  })
  const api = load('src/core/music/utils.ts', {
    '@/utils/musicRequest': timeout, '@/utils/message': { requestMsg }, '@/utils/musicSdk': sdk,
    '@/utils': { toNewMusicInfo: item => item }, '@/utils/tools': {}, '@/utils/musicSdk/api-source': {},
    '@/utils/data': {}, '@/utils/playbackPolicy': {}, '@/store/setting/state': {}, './official': {},
    './userApiFallback': {}, './sourceMemory': load('src/core/music/sourceMemory.ts'),
  })
  return {
    calls, timers, sdk,
    lookup: (onCandidates, signal) => api.getOtherSource(song, false, signal, onCandidates),
    async finish(id, name = song.name) {
      pending[id]({ list: [Object.freeze({ ...song, source: id, name })] })
      await flush()
    },
    async fire(ms) {
      for (const [fn, delay] of timers) if (delay === ms) fn()
      await flush()
    },
  }
}

test('首秒内全部返回只走完整列表，乱序响应不改变匹配顺序', async() => {
  const h = harness(), early = []
  const full = h.lookup(items => early.push(sources(items)))
  await flush()
  for (const id of ['wy', 'kg', 'mg', 'kw']) await h.finish(id)
  assert.deepEqual(sources(await full), ['kw', 'kg', 'wy', 'mg'])
  assert.deepEqual(early, [])
  assert.equal(h.timers.size, 0)
})

test('共享查询先给有效候选，迟到订阅获得首批，取消方不收到回调；缓存仍是全量', async() => {
  const h = harness(), first = [], joined = [], cancelled = []
  const manual = h.lookup()
  const controller = new AbortController()
  const aborted = assert.rejects(h.lookup(items => cancelled.push(items), controller.signal), /cancelled/)
  const auto = h.lookup(items => first.push(sources(items)))
  await flush()
  controller.abort()
  await aborted
  await h.finish('wy')
  await h.finish('kg')
  await h.fire(1000)
  assert.deepEqual(first, [['kg', 'wy']])
  const late = h.lookup(items => joined.push(sources(items)))
  await flush()
  assert.deepEqual(joined, first)
  await h.finish('kw')
  await h.finish('mg')
  for (const full of [manual, auto, late, h.lookup()]) assert.deepEqual(sources(await full), ['kw', 'kg', 'wy', 'mg'])
  assert.deepEqual(first, [['kg', 'wy']])
  assert.deepEqual(cancelled, [])
  assert.deepEqual(h.calls, ['kw', 'kg', 'wy', 'mg'])
  assert.equal(h.timers.size, 0)
})

test('只有非匹配结果时等待慢源，命中即通知，其余无响应来源有硬时限', async() => {
  const h = harness(), early = []
  const full = h.lookup(items => early.push(sources(items)))
  await flush()
  await h.finish('kw', '其他歌曲')
  await h.fire(1000)
  assert.deepEqual(early, [])
  await h.finish('wy')
  assert.deepEqual(early, [['wy']])
  await h.fire(8000)
  assert.deepEqual(sources(await full), ['wy'])
  assert.equal(h.timers.size, 0)
})

test('手动搜索不截断结果，不改原始列表或保留自动回退的临时字段', async() => {
  const h = harness()
  const full = h.sdk.searchMusic(song)
  await flush()
  await h.finish('wy')
  await h.fire(1000)
  await h.finish('kg')
  await h.fire(8000)
  const lists = await full
  assert.deepEqual(Array.from(lists, item => item.list[0].source), ['kg', 'wy'])
  assert.equal(lists[0].list[0].fMusicName, undefined)
})
