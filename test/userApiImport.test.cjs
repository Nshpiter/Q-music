const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.join(__dirname, '..')
const mobile = fs.existsSync(path.join(root, 'src/utils/userApiImport.ts'))
const source = mobile ? 'src/utils/userApiImport.ts' : 'src/common/utils/userApiImport.ts'
const sandbox = { exports: {}, Promise, Error }
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, source), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, sandbox)
const { createUserApiImporter, normalizeUserApiUrl, runUserApiUpdates } = sandbox.exports
const script = '/** @name fixture */'
const makeSource = (name, version, author = '甲') => ({
  script: ['/**', ' * @name ' + name, ' * @author ' + author, ' * @version ' + version, ' */', 'throw Error("must not execute")'].join('\n'),
})

function importFixture(list = []) {
  const writes = []
  const options = {
    getInstalled: () => list,
    readScript: async id => list.find(item => item.id === id).script,
    async add(script, sourceUrl) {
      writes.push(['add', script, sourceUrl])
      list.push({ id: String(list.length), ...sandbox.exports.parseUserApiScriptMeta(script), script })
    },
    async replace(id, script, sourceUrl) {
      writes.push([id, script, sourceUrl])
      Object.assign(list.find(item => item.id === id), sandbox.exports.parseUserApiScriptMeta(script), { script })
    },
  }
  return { writes, run: async entries => sandbox.exports.runUserApiImports({ ...options, entries }) }
}

test('导入同名音源按版本排序，只写入最高有效版本，作者不同则保留', async() => {
  const newest = makeSource('示例', 'v1.10.0')
  const other = makeSource('示例', '1', '乙')
  const invalid = makeSource('示例', '2.0')
  invalid.script += '\nconst ='
  for (const order of [[makeSource('示例', '1.9'), newest], [newest, makeSource('示例', '1.9')]]) {
    const h = importFixture()
    const result = await h.run([...order, invalid, newest, other])
    assert.deepEqual(h.writes.map(item => item[1]), [newest.script, other.script])
    assert.deepEqual([result.added, result.updated, result.skipped, result.failed], [2, 0, 2, 1])
    assert.match(result.firstError, /语法/)
    assert.equal((await h.run([newest, other])).skipped, 2)
  }
})

test('非标准版本不阻挡同批明确版本，但不会被静默覆盖', async() => {
  const unknown = makeSource('示例', '秋季版')
  const explicit = makeSource('示例', 'v2')
  for (const entries of [[unknown, explicit], [explicit, unknown]]) {
    const h = importFixture()
    assert.equal((await h.run(entries)).skipped, 1)
    assert.equal(h.writes[0][1], explicit.script)
  }
  const installed = importFixture()
  await installed.run([unknown])
  assert.equal((await installed.run([explicit])).skipped, 1)
  assert.equal(installed.writes.length, 1)
})

test('列表已满时仍可原位升级，稳定版优先，同版和降级跳过，原始排序与设置保留', async() => {
  const list = Array.from({ length: 20 }, (_, i) => ({ id: 'id' + i, name: '源' + i, author: '甲', version: '1.0.0-rc.2', autoUpdate: true }))
  const h = importFixture(list)
  const update = { ...makeSource('源8', '1.0.0'), sourceUrl: ' https://example.test/test.js ' }
  const result = await h.run([makeSource('新源', '1'), makeSource('源8', '1.0.0-rc.11'), update])
  assert.deepEqual([result.added, result.updated, result.skipped, result.failed], [0, 1, 1, 1])
  assert.deepEqual(h.writes, [['id8', update.script, update.sourceUrl.trim()]])
  assert.equal(list[8].autoUpdate, true)
  for (const version of ['1', 'v1.0+build', '0.9.9', '1.0.0-rc.12', '未知']) {
    assert.equal((await h.run([makeSource('源8', version)])).skipped, 1)
  }
})

test('还原被截短的旧名称，无名脚本只跳过相同内容，并发导入只新增一次', async() => {
  const prefix = 'A'.repeat(24)
  const original = makeSource(prefix + '1', '1')
  const h = importFixture([{ id: 'old', name: prefix + '...', version: '1', author: '甲', ...original }])
  const entry = makeSource(prefix + '2', '2')
  const results = await Promise.all([h.run([entry]), h.run([entry])])
  assert.deepEqual(results.map(r => [r.added, r.skipped]), [[1, 0], [0, 1]])
  assert.equal((await h.run([makeSource(prefix + '1', '2')])).updated, 1)
  const unnamed = { script: '/** no name */\nvoid 0' }
  const generated = importFixture([{ id: 'auto', name: 'user_api_2026', ...unnamed }])
  assert.equal((await generated.run([unnamed, { script: unnamed.script + ';' }])).added, 1)
})

const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }

test('更新提示按发起源 ID 替换，下载失败保留之前的地址', async() => {
  const list = [{ id: 'first', name: '同名源' }, { id: 'second', name: '同名源' }]
  const commits = [], messages = []
  let alert
  const context = {
    exports: {}, Error, Promise,
    require: key => ({
      '@common/utils/vueTools': { onBeforeUnmount() {} },
      '@renderer/plugins/i18n': { useI18n: () => k => k },
      '@renderer/store': { userApi: { list } },
      '@renderer/plugins/Dialog': { dialog: async options => { messages.push(options.message); return true } },
      '@common/utils/userApiImport': sandbox.exports,
      '@renderer/utils/request': { httpFetch: url => ({ promise: Promise.resolve({ statusCode: url.endsWith('bad.js') ? 404 : 200, body: script }) }) },
      '@renderer/utils/ipc': {
        onUserApiStatus() {},
        onShowUserApiUpdateAlert(fn) { alert = fn },
        async replaceUserApiScript(params) { commits.push(params); return { apiList: list, changed: false } },
      },
    })[key] ?? {},
  }
  const init = fs.readFileSync(path.join(root, 'src/renderer/core/useApp/useInitUserApi.ts'), 'utf8')
  vm.runInNewContext(ts.transpileModule(init, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context)
  context.exports.default()
  for (const url of ['https://example.test/bad.js', 'https://example.test/good.js']) {
    alert({ params: { id: 'second', name: '同名源', log: 'update', updateUrl: url } })
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.ok(messages.includes('user_api__status_failed'))
  assert.deepEqual(commits.map(({ id, sourceUrl }) => [id, sourceUrl]), [['second', 'https://example.test/good.js']])
})

test('accepts a successful script response and trims pasted links', async() => {
  const calls = []
  const importer = createUserApiImporter(url => { calls.push(url); return { promise: Promise.resolve({ statusCode: 200, body: script }) } })
  assert.equal(await importer.load('  HTTPS://example.test/source.js  '), script)
  assert.deepEqual(calls, ['HTTPS://example.test/source.js'])
})

test('invalid addresses never send requests', async() => {
  const importer = createUserApiImporter(() => { throw Error('must not request') })
  for (const url of ['', 'file:///test.js', 'javascript:alert(1)', 'https://', 'https://bad host/source']) {
    await assert.rejects(importer.load(url), /Invalid HTTP/)
  }
})

test('HTTP errors and non-text responses cannot be imported', async() => {
  for (const [statusCode, body, message] of [[403, script, /HTTP 403/], [404, script, /HTTP 404/], [500, script, /HTTP 500/],
    [200, null, /Invalid script/], [200, { error: 'denied' }, /Invalid script/], [204, '', /Invalid script/], [200, ' '.repeat(4), /Invalid script/],
    [200, 'x'.repeat(9_000_001), /Too large/]]) {
    const importer = createUserApiImporter(() => ({ promise: Promise.resolve({ statusCode, body }) }))
    await assert.rejects(importer.load('https://example.test/source'), message)
  }
})

test('repeated submissions share one pending operation instead of importing twice', async() => {
  const pending = deferred()
  let requests = 0
  const importer = createUserApiImporter(() => { requests++; return { promise: pending.promise } })
  const first = importer.load('https://example.test/first')
  assert.equal(await importer.load('https://example.test/second'), null)
  pending.resolve({ statusCode: 200, body: script })
  assert.equal(await first, script)
  assert.equal(requests, 1)
})

test('closing cancels the request and suppresses the cancellation error', async() => {
  const pending = deferred()
  let cancelled = 0
  const importer = createUserApiImporter(() => ({ promise: pending.promise, cancelHttp() { cancelled++; pending.reject(Error('Aborted')) } }))
  const first = importer.load('https://example.test/first')
  importer.cancel()
  importer.cancel()
  assert.equal(await first, null)
  assert.equal(cancelled, 1)
})

test('late results after closing cannot import or cancel the next operation', async() => {
  for (const fail of [false, true]) {
    const requests = [deferred(), deferred()]
    let count = 0
    const importer = createUserApiImporter(() => ({ promise: requests[count++].promise }))
    const first = importer.load('https://example.test/first')
    importer.cancel()
    const second = importer.load('https://example.test/second')
    if (fail) requests[0].reject(Error('offline'))
    else requests[0].resolve({ statusCode: 200, body: 'old script' })
    assert.equal(await first, null)
    assert.equal(await importer.load('https://example.test/duplicate'), null)
    requests[1].resolve({ statusCode: 200, body: script })
    assert.equal(await second, script)
    assert.equal(count, 2)
  }
})

test('network failure releases the operation for retry', async() => {
  let attempts = 0
  const importer = createUserApiImporter(() => ({ promise: ++attempts === 1 ? Promise.reject(Error('offline')) : Promise.resolve({ statusCode: 200, body: script }) }))
  await assert.rejects(importer.load('https://example.test/source'), /offline/)
  assert.equal(await importer.load('https://example.test/source'), script)
})

test('normalizeUserApiUrl trims whitespace and rejects non-http links', () => {
  assert.equal(normalizeUserApiUrl('  https://example.test/api.js  '), 'https://example.test/api.js')
  assert.throws(() => normalizeUserApiUrl('   '), /Invalid HTTP/)
  assert.throws(() => normalizeUserApiUrl('ftp://example.test/api.js'), /Invalid HTTP/)
})

test('runUserApiUpdates reports updated, unchanged, failed, and skipped sources and keeps old script on failure', async() => {
  const store = new Map([
    ['s1', { id: 's1', name: 'Source 1', sourceUrl: 'https://example.test/s1.js', autoUpdate: true, script: '/** @name s1 v1 */' }],
    ['s2', { id: 's2', name: 'Source 2', sourceUrl: 'https://example.test/s2.js', autoUpdate: false, script: '/** @name s2 v1 */' }],
    ['s3', { id: 's3', name: 'Source 3', sourceUrl: 'https://example.test/s3.js', autoUpdate: true, script: '/** @name s3 old */' }],
    ['s4', { id: 's4', name: 'Local Source', sourceUrl: '', autoUpdate: false, script: '/** @name local */' }],
  ])
  const order = ['s1', 's2', 's3', 's4']

  const outcome = await runUserApiUpdates({
    apis: order.map(id => store.get(id)),
    fetchScript: (url) => {
      if (url.endsWith('s1.js')) return { promise: Promise.resolve({ statusCode: 200, body: '/** @name s1 v2 */' }) }
      if (url.endsWith('s2.js')) return { promise: Promise.resolve({ statusCode: 200, body: '/** @name s2 v1 */' }) }
      return { promise: Promise.resolve({ statusCode: 500, body: 'server error' }) }
    },
    replaceScript: async(id, nextScript) => {
      const current = store.get(id)
      const changed = current.script !== nextScript
      if (changed) {
        store.set(id, { ...current, name: 'Source 1 v2', script: nextScript })
      }
      return { changed, apiInfo: store.get(id) }
    },
  })

  assert.deepEqual({ ...outcome.summary }, { updated: 1, unchanged: 1, failed: 1, skipped: 1 })
  assert.deepEqual(
    [...outcome.results].map(item => [item.id, item.status]),
    [['s1', 'updated'], ['s2', 'unchanged'], ['s3', 'failed'], ['s4', 'skipped']],
  )
  assert.match(outcome.results[2].message, /HTTP 500/)
  assert.equal(store.get('s1').script, '/** @name s1 v2 */')
  assert.equal(store.get('s1').autoUpdate, true)
  assert.equal(store.get('s3').script, '/** @name s3 old */')
  assert.deepEqual(order, ['s1', 's2', 's3', 's4'])
})

test('runUserApiUpdates leaves existing script intact if replaceScript rejects invalid script', async() => {
  let stored = '/** @name stable */'
  const outcome = await runUserApiUpdates({
    apis: [{ id: 's1', name: 'Stable', sourceUrl: 'https://example.test/bad.js' }],
    fetchScript: () => ({ promise: Promise.resolve({ statusCode: 200, body: 'not valid header' }) }),
    replaceScript: async() => {
      throw Error('无效的自定义源文件')
    },
  })

  assert.deepEqual({ ...outcome.summary }, { updated: 0, unchanged: 0, failed: 1, skipped: 0 })
  assert.equal(outcome.results[0].status, 'failed')
  assert.match(outcome.results[0].message, /无效的自定义源文件/)
  assert.equal(stored, '/** @name stable */')
})


test('rejects HTML gateway pages, validates JS syntax, and extracts @version/@update metadata on update', async() => {
  const { isDirectUserApiScriptUrl, parseUserApiScriptMeta, validateUserApiScriptSyntax } = sandbox.exports
  const importer = createUserApiImporter(() => ({
    promise: Promise.resolve({ statusCode: 200, body: '<!DOCTYPE html><html><body>502 Bad Gateway</body></html>' }),
  }))
  await assert.rejects(importer.load('https://example.test/source.js'), /HTML page/)

  assert.throws(() => validateUserApiScriptSyntax('/* @name broken */\nconst x = {'), /语法错误/)
  assert.throws(() => validateUserApiScriptSyntax('/* @name conflict */\n<<<<<<< HEAD\nconst a = 1\n'), /冲突标记/)
  assert.doesNotThrow(() => validateUserApiScriptSyntax('/* @name ok */\nconst x = { a: 1 }'))

  assert.equal(isDirectUserApiScriptUrl('https://cdn.example.test/lx-source.js?v=2'), true)
  assert.equal(isDirectUserApiScriptUrl('https://cdn.example.test/lx/vers.php'), false)

  const v2Script = '/*!\n * @name 星海源\n * @version v3.2.23\n * @update 切换新域名并修复无损解析\n */\nconst ok = 1'
  const meta = parseUserApiScriptMeta(v2Script)
  assert.equal(meta.name, '星海源')
  assert.equal(meta.version, 'v3.2.23')
  assert.equal(meta.updateLog, '切换新域名并修复无损解析')

  const outcome = await runUserApiUpdates({
    apis: [{ id: 's1', name: '星海源', version: 'v3.2.22', sourceUrl: 'https://example.test/s1.js' }],
    fetchScript: () => ({ promise: Promise.resolve({ statusCode: 200, body: v2Script }) }),
    replaceScript: async(_id, next) => ({ changed: true, apiInfo: { name: '星海源', version: parseUserApiScriptMeta(next).version } }),
  })
  assert.equal(outcome.results[0].status, 'updated')
  assert.equal(outcome.results[0].previousVersion, 'v3.2.22')
  assert.equal(outcome.results[0].nextVersion, 'v3.2.23')
  assert.equal(outcome.results[0].updateLog, '切换新域名并修复无损解析')
  assert.equal(outcome.results[0].canRollback, true)
})
