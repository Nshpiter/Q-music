const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const loadTips = musicSdk => {
  const filename = path.resolve(__dirname, '..', 'src/core/search/tipSuggestions.ts')
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  })
  const context = { exports: {}, require: name => {
    if (name == '@/utils/musicSdk') return { __esModule: true, default: musicSdk }
    throw Error(name)
  } }
  vm.runInNewContext(outputText, context, { filename })
  return context.exports
}

// 沙箱里创建的数组属于另一个 realm，比较前转成普通数据。
const plain = value => JSON.parse(JSON.stringify(value))

const deferred = () => {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

test('聚合联想并行请求，QQ 为空时直接用已在途的酷我结果', async () => {
  const calls = []
  const tx = deferred()
  const kw = deferred()
  const tips = loadTips({
    tx: { tipSearch: { search: keyword => { calls.push(['tx', keyword]); return tx.promise } } },
    kw: { tipSearch: { search: keyword => { calls.push(['kw', keyword]); return kw.promise } } },
  })
  const pending = tips.fetchRemoteTips('all', 'jay')
  // 两个平台在同一轮同时发出，不需要等 QQ 返回后再请求酷我。
  assert.deepEqual(calls, [['tx', 'jay'], ['kw', 'jay']])
  kw.resolve(['JAY', 'jay chou'])
  tx.resolve([])
  assert.deepEqual([...await pending], ['JAY', 'jay chou'])
})

test('优先使用 QQ 结果；结果去重；非空结果命中缓存，空结果不缓存', async () => {
  let txCalls = 0
  let kwCalls = 0
  const tips = loadTips({
    tx: { tipSearch: { search: async keyword => { txCalls++; return keyword == 'none' ? [] : ['晴天 - 周杰伦', '晴天 - 周杰伦', ' ', 3] } } },
    kw: { tipSearch: { search: async() => { kwCalls++; return [] } } },
  })
  assert.deepEqual([...await tips.fetchRemoteTips('all', '晴天')], ['晴天 - 周杰伦'])
  assert.deepEqual([...await tips.fetchRemoteTips('all', '晴天')], ['晴天 - 周杰伦'])
  assert.equal(txCalls, 1)
  assert.deepEqual([...tips.readCachedTips('all', '晴天')], ['晴天 - 周杰伦'])

  await tips.fetchRemoteTips('all', 'none')
  await tips.fetchRemoteTips('all', 'none')
  // 被取消或真正为空的结果都不缓存，下次仍会重新请求。
  assert.equal(txCalls, 3)
  // 聚合模式始终并行请求酷我：首次“晴天”1 次 + 两次“none”。
  assert.equal(kwCalls, 3)
  assert.equal(tips.readCachedTips('all', 'none'), undefined)
})

test('平台接口抛错或未注册时按无结果处理', async () => {
  const tips = loadTips({
    tx: { tipSearch: { search: async() => { throw new Error('Aborted') } } },
    kw: {},
  })
  assert.deepEqual([...await tips.fetchRemoteTips('all', 'abc')], [])
  assert.deepEqual([...await tips.fetchRemoteTips('wy', 'abc')], [])
})

test('历史匹配在前、远端去重，歌名与歌手拆分，关键词高亮忽略大小写', () => {
  const tips = loadTips({})
  const history = tips.matchHistoryWords(['周杰伦', 'Jay Chou', 'jay', '陈奕迅', 'JAYWALK', 'jay z'], 'Jay')
  // 与输入完全相同的历史词不再重复提示，最多 3 条。
  assert.deepEqual([...history], ['Jay Chou', 'JAYWALK', 'jay z'])

  const items = tips.buildSuggestions(history, ['jay chou', 'Infinity - Jaymes Young', 'A - B - C'])
  assert.deepEqual(plain(items.map(item => [item.kind, item.title, item.subtitle])), [
    ['history', 'Jay Chou', ''],
    ['history', 'JAYWALK', ''],
    ['history', 'jay z', ''],
    ['remote', 'Infinity', 'Jaymes Young'],
    ['remote', 'A - B', 'C'],
  ])

  assert.deepEqual(plain(tips.splitHighlight('Jay and JAY', 'jay').map(part => [part.text, part.match])), [
    ['Jay', true], [' and ', false], ['JAY', true],
  ])
  assert.deepEqual(plain(tips.splitHighlight('晴天', '').map(part => part.text)), ['晴天'])
})
