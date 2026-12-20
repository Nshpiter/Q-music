const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, deps = {}, globals = {}) {
  const context = { exports: {}, setTimeout, clearTimeout, console, ...globals, require: name => deps[name] ?? {} }
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context, { filename: file })
  return context.exports
}

const flush = () => new Promise(resolve => setImmediate(resolve))
const sources = list => Array.from(list, item => item.source)
function harness() {
  let notify
  const calls = [], pending = {}
  const song = { source: 'tx', name: 'Song', singer: 'Artist', id: 'tx_1', interval: '03:00', meta: {} }
  const provider = source => ({ musicSearch: { search: async() => {
    calls.push(source)
    return new Promise(resolve => {
      pending[source] = (name = song.name) => resolve({ list: [{ ...song, name, source, songmid: '1', _types: {}, types: [] }] })
    })
  } } })
  const sdk = load('renderer/utils/musicSdk/index.js', {
    '../musicRequest': { withMusicRequestTimeout: promise => promise },
    './kw/index': provider('kw'), './wy/index': provider('wy'), './mg/index': provider('mg'),
  }, {
    setTimeout(fn, ms) { assert.equal(ms, 180); notify = fn; return 1 },
    clearTimeout() { notify = null },
  }).default
  const { getOtherSource } = load('renderer/core/music/utils.ts', {
    '@renderer/utils/musicSdk': sdk,
    '@renderer/utils': load('common/utils/tools.ts'),
    '@renderer/utils/message': { requestMsg: { cancelRequest: 'Cancel request' } },
  })
  return { calls, pending, sdk, song, softDeadline: () => notify?.(), getOtherSource }
}

test('咪咕尚未完成时迟到的酷我立即加入；中途订阅仅回放最新快照，缓存只保存全量', async() => {
  const h = harness()
  const batches = [], replay = []
  const first = h.getOtherSource(h.song, false, undefined, items => batches.push(sources(items)))
  await flush()
  h.pending.wy()
  await flush()
  assert.deepEqual(batches, [])
  h.softDeadline()
  await flush()
  assert.deepEqual(batches, [['wy']])
  h.pending.kw()
  await flush()
  assert.deepEqual(batches, [['wy'], ['kw', 'wy']])
  const joined = h.getOtherSource(h.song, false, undefined, items => replay.push(sources(items)))
  await flush()
  assert.deepEqual(replay, [['kw', 'wy']])
  h.pending.mg()
  assert.deepEqual(sources(await first), ['kw', 'wy', 'mg'])
  assert.deepEqual(sources(await joined), ['kw', 'wy', 'mg'])
  assert.deepEqual(sources(await h.getOtherSource(h.song)), ['kw', 'wy', 'mg'])
  assert.deepEqual(batches, [['wy'], ['kw', 'wy'], ['kw', 'wy', 'mg']])
  assert.deepEqual(replay, batches.slice(1))
  assert.equal(h.calls.length, 3)
})

test('快速匹配按平台顺序合并；重复的候选不重推，收到首批后取消不影响其他订阅', async() => {
  const h = harness()
  const batches = [], stopped = []
  const controller = new AbortController()
  const find = h.sdk.findMusic.bind(h.sdk)
  h.sdk.findMusic = (song, { onCandidates }) => find(song, {
    onCandidates(items) {
      onCandidates(items)
      onCandidates([...items])
    },
  })
  const active = h.getOtherSource(h.song, false, undefined, items => batches.push(sources(items)))
  const cancelled = h.getOtherSource(h.song, false, controller.signal, items => stopped.push(sources(items)))
  await flush()
  h.pending.wy()
  h.pending.kw()
  await flush()
  assert.deepEqual(batches, [])
  h.softDeadline()
  await flush()
  assert.deepEqual(batches, [['kw', 'wy']])
  controller.abort()
  await assert.rejects(cancelled, /Cancel request/)
  h.pending.mg()
  assert.deepEqual(sources(await active), ['kw', 'wy', 'mg'])
  assert.deepEqual(batches, [['kw', 'wy'], ['kw', 'wy', 'mg']])
  assert.deepEqual(stopped, [['kw', 'wy']])
})

test('软时限到达但尚未匹配时，等待首个有效候选；单个调用取消不影响其他订阅者', async() => {
  const h = harness()
  const batches = []
  const controller = new AbortController()
  const cancelled = h.getOtherSource(h.song, false, controller.signal, () => batches.push('stale'))
  const active = h.getOtherSource(h.song, false, undefined, items => batches.push(sources(items)))
  await flush()
  h.pending.kw('Different')
  await flush()
  h.softDeadline()
  assert.deepEqual(batches, [])
  controller.abort()
  await assert.rejects(cancelled, /Cancel request/)
  h.pending.mg()
  await flush()
  assert.deepEqual(batches, [['mg']])
  h.pending.wy()
  assert.deepEqual(sources(await active), ['wy', 'mg'])
  assert.deepEqual(batches, [['mg'], ['wy', 'mg']])
  assert.deepEqual(sources(await h.getOtherSource(h.song)), ['wy', 'mg'])
  assert.equal(h.calls.length, 3)
})

test('所有平台快速返回时不发提前通知，普通查找仍等待完整结果', async() => {
  for (const early of [true, false]) {
    const h = harness()
    const batches = []
    const full = h.sdk.findMusic(h.song, early ? { onCandidates: items => batches.push(items) } : undefined)
    await flush()
    h.pending.mg()
    h.pending.wy()
    h.pending.kw()
    assert.deepEqual(sources(await full), ['kw', 'wy', 'mg'])
    h.softDeadline()
    assert.deepEqual(batches, [])
  }
})

test('同一首歌从列表、下载和手动刷新进入时共用在途搜索，只有显式刷新绕过完整缓存', async() => {
  const h = harness()
  const copy = { ...h.song, meta: {} }
  const download = { id: 'task_1', progress: 100, metadata: { musicInfo: copy } }
  const initial = h.getOtherSource(h.song)
  const refresh = h.getOtherSource(copy, true)
  const joined = h.getOtherSource(download)
  await flush()
  h.pending.kw()
  h.pending.wy()
  h.pending.mg()
  assert.equal(h.calls.length, 3)
  for (const result of await Promise.all([initial, refresh, joined])) assert.deepEqual(sources(result), ['kw', 'wy', 'mg'])
  assert.deepEqual(sources(await h.getOtherSource({ ...copy })), ['kw', 'wy', 'mg'])
  assert.equal(h.calls.length, 3)
  const next = h.getOtherSource(download, true)
  await flush()
  assert.equal(h.calls.length, 6)
  h.pending.kw('Different')
  h.pending.wy()
  h.pending.mg('Different')
  assert.deepEqual(sources(await next), ['wy'])
  assert.deepEqual(sources(await h.getOtherSource(h.song)), ['wy'])
  assert.equal(h.calls.length, 6)
})

test('同 ID 的不同录音独立匹配，显式刷新空结果后再次查询不沿用过期候选', async() => {
  const h = harness()
  let count = 0
  h.sdk.findMusic = async() => ++count === 3 ? [] : [{ ...h.song, source: 'kw', songmid: '1', _types: {}, types: [] }]
  assert.equal((await h.getOtherSource(h.song)).length, 1)
  assert.equal((await h.getOtherSource({ ...h.song, interval: '04:00' })).length, 1)
  assert.equal((await h.getOtherSource(h.song, true)).length, 0)
  assert.equal((await h.getOtherSource(h.song)).length, 1)
  assert.equal(count, 4)
})

test('50 首匹配缓存按最近访问逐条淘汰，不整表清空', async() => {
  const h = harness()
  let count = 0
  h.sdk.findMusic = async() => {
    count++
    return [{ ...h.song, source: 'kw', songmid: '1', _types: {}, types: [] }]
  }
  const read = async id => h.getOtherSource({ ...h.song, id: 'tx_' + id })
  for (let id = 0; id < 50; id++) await read(id)
  await read(0)
  await read(50)
  await read(0)
  await read(2)
  assert.equal(count, 51)
  await read(1)
  assert.equal(count, 52)
})

test('唯一订阅者已取消，迟到的完整结果不会写入缓存', async() => {
  const h = harness()
  const controller = new AbortController()
  const pending = h.getOtherSource(h.song, false, controller.signal)
  controller.abort()
  await assert.rejects(pending, /Cancel request/)
  h.pending.kw()
  h.pending.wy()
  h.pending.mg()
  await flush()
  const next = h.getOtherSource(h.song)
  await flush()
  h.pending.kw()
  h.pending.wy()
  h.pending.mg()
  assert.equal((await next).length, 3)
  assert.equal(h.calls.length, 6)
})
