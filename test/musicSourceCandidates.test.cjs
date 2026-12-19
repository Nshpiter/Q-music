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
    setTimeout(fn, ms) { assert.equal(ms, 1000); notify = fn; return 1 },
    clearTimeout() { notify = null },
  }).default
  const { getOtherSource } = load('renderer/core/music/utils.ts', {
    '@renderer/utils/musicSdk': sdk,
    '@renderer/utils': load('common/utils/tools.ts'),
    '@renderer/utils/message': { requestMsg: { cancelRequest: 'Cancel request' } },
  })
  return { calls, pending, sdk, song, softDeadline: () => notify?.(), getOtherSource }
}

test('自动换源只推一次快照；共享搜索中途加入可收到快照，缓存只保存全量', async() => {
  const h = harness()
  const batches = []
  const first = h.getOtherSource(h.song, false, undefined, items => batches.push(sources(items)))
  await flush()
  h.pending.wy()
  await flush()
  assert.deepEqual(batches, [])
  h.softDeadline()
  await flush()
  assert.deepEqual(batches, [['wy']])
  const joined = h.getOtherSource(h.song, false, undefined, items => batches.push(sources(items)))
  await flush()
  assert.deepEqual(batches, [['wy'], ['wy']])
  h.pending.mg()
  h.pending.kw()
  assert.deepEqual(sources(await first), ['kw', 'wy', 'mg'])
  assert.deepEqual(sources(await joined), ['kw', 'wy', 'mg'])
  assert.deepEqual(sources(await h.getOtherSource(h.song)), ['kw', 'wy', 'mg'])
  assert.equal(batches.length, 2)
  assert.equal(h.calls.length, 3)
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
