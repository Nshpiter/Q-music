const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { EventEmitter } = require('node:events')
const primary = 'user_api_primary', backup = 'user_api_backup', unused = 'user_api_unused'
const info = id => ({ id, name: id, sources: { tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } } })
const flush = async() => { for (let i = 0; i < 30; i++) await Promise.resolve() }
function harness(t) {
  let runtime, counter = 0
  const sent = [], http = [], created = [], destroyed = [], nativeIds = new Map()
  const state = { list: [info(primary), info(backup), info(unused)] }
  const setting = { 'common.apiSource': primary, 'common.apiBackupSources': [backup] }
  const dependencies = {
    '@/utils/nativeModules/userApi': {
      loadScript: api => {
        const runtimeId = `${api.id}:${++counter}`
        created.push(api.id)
        nativeIds.set(api.id, runtimeId)
        queueMicrotask(() => runtime.handleUserApiRuntimeEvent({ runtimeId, action: 'init', data: { status: true, info: info(api.id) } }))
        return runtimeId
      },
      destroy: id => destroyed.push(id), sendAction: (action, data, runtimeId) => sent.push({ action, data, runtimeId }),
    },
    '@/utils/data': { getUserApiScript: async() => '// fixture' },
    '@/store/userApi': { state }, '@/store/setting/state': { setting },
    'react-native-background-timer': { setTimeout, clearTimeout },
    '@/core/init/userApi/request': { fetchData: () => {
      let resolve
      const request = new Promise(res => { resolve = res })
      const item = { resolve, aborted: false }
      http.push(item)
      return { request, abort: () => { item.aborted = true } }
    } },
  }
  const context = { exports: {}, setTimeout, clearTimeout, Date, require: id => { assert.ok(id in dependencies, id); return dependencies[id] } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/core/userApiRuntime.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context)
  runtime = context.exports
  t.after(() => runtime.resetUserApiRuntimes())
  const event = (id, action, data) => runtime.handleUserApiRuntimeEvent({ runtimeId: nativeIds.get(id), action, data })
  return { runtime, event, created, sent, http, destroyed, nativeIds, state, setting }
}
test('Android 主备选择原子更新，过期通知不能覆盖当前源，热更新失败可恢复', async() => {
  const frames = [], updates = [], changes = []
  const setting = { 'common.apiSource': primary, 'common.apiBackupSources': [backup, unused] }
  const state_event = new EventEmitter()
  state_event.apiSourceUpdated = id => updates.push(id)
  const lx = { apiInitPromise: [Promise.resolve(false), true] }
  let emit
  const apis = { setUserApi: async() => {}, setUserApiStatus() {}, setUserApiList() {} }
  const deps = {
    './common': { updateSetting: patch => {
      Object.assign(setting, patch)
      changes.push(structuredClone(patch))
    } },
    './userApi': apis, '@/core/userApi': apis,
    '@/store/setting/state': { setting },
    '@/utils/nativeModules/userApi': { onScriptAction: fn => { emit = fn } },
    '@/core/userApiRuntime': { handleUserApiRuntimeEvent: () => true },
    '@/utils/data': { getUserApiList: async() => [] },
  }
  const load = file => {
    const context = {
      exports: {}, global: { lx, state_event }, require: id => deps[id],
      requestAnimationFrame: fn => frames.push(fn),
    }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/core', file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, context)
    return context.exports
  }
  const { setApiSource } = load('apiSource.ts')
  await load('init/userApi/index.ts').default(setting)
  setApiSource(backup)
  assert.deepEqual(changes, [{ 'common.apiSource': backup, 'common.apiBackupSources': [unused] }])
  setApiSource(primary)
  frames.forEach(fn => fn())
  assert.deepEqual(updates, [primary])
  const notify = (id, status) => emit({ action: 'init', data: { info: info(id), status } })
  notify(backup, false)
  assert.equal(lx.apiInitPromise[1], false)
  notify(primary, true)
  assert.equal(await lx.apiInitPromise[0], true)
  assert.equal(lx.qualityList.tx[0], '128k')
  notify(primary, false)
  assert.equal(await lx.apiInitPromise[0], false)
  assert.equal(lx.qualityList.tx, undefined)
  assert.equal(lx.apis.tx, undefined)
  notify(primary, true)
  assert.equal(await lx.apiInitPromise[0], true)
  assert.equal(typeof lx.apis.tx.getMusicUrl, 'function')
})
test('android initializes selected runtimes once and does not execute unselected imports', async t => {
  const h = harness(t)
  await h.runtime.loadUserApiRuntime(primary, true)
  await Promise.all([h.runtime.loadUserApiRuntime(backup), h.runtime.loadUserApiRuntime(backup)])
  assert.deepEqual(h.created, [primary, backup])
  await assert.rejects(h.runtime.loadUserApiRuntime(unused), /not enabled/)
})
test('native runtime identity prevents cross-script response injection', async t => {
  const h = harness(t)
  await Promise.all([h.runtime.loadUserApiRuntime(primary, true), h.runtime.loadUserApiRuntime(backup)])
  const a = h.runtime.requestUserApi(primary, { requestKey: 'a', data: {} })
  let settled = false
  a.promise.then(() => { settled = true })
  h.event(backup, 'response', { status: true, requestKey: 'a', result: 'forged' })
  await flush()
  assert.equal(settled, false)
  h.event(primary, 'response', { status: true, requestKey: 'a', result: 'correct' })
  assert.equal(await a.promise, 'correct')
})
test('HTTP requests with the same key are isolated by runtime and cancelled on removal', async t => {
  const h = harness(t)
  await Promise.all([h.runtime.loadUserApiRuntime(primary, true), h.runtime.loadUserApiRuntime(backup)])
  const request = { requestKey: 'same', url: 'https://example.invalid/test', options: {} }
  h.event(primary, 'request', request)
  h.event(backup, 'request', request)
  h.http[0].resolve({ body: 'primary' })
  h.http[1].resolve({ body: 'backup' })
  await flush()
  assert.equal(h.sent[0].runtimeId, h.nativeIds.get(primary))
  assert.equal(h.sent[0].data.response.body, 'primary')
  assert.equal(h.sent[1].runtimeId, h.nativeIds.get(backup))
  assert.equal(h.sent[1].data.response.body, 'backup')
  h.event(backup, 'request', request)
  h.setting['common.apiBackupSources'] = []
  h.runtime.pruneUserApiRuntimes()
  assert.equal(h.http[2].aborted, true)
  h.http[2].resolve({ body: 'late' })
  await flush()
  assert.equal(h.sent.length, 2)
})
test('cancelling playback leaves concurrent download alive; source removal cancels its own requests', async t => {
  const h = harness(t)
  await Promise.all([h.runtime.loadUserApiRuntime(primary, true), h.runtime.loadUserApiRuntime(backup)])
  const a = h.runtime.requestUserApi(primary, { requestKey: 'play', data: {} })
  const b = h.runtime.requestUserApi(backup, { requestKey: 'download', data: {} })
  const rejected = assert.rejects(a.promise, /Cancel request/)
  a.canceleFn()
  h.event(backup, 'response', { status: true, requestKey: 'download', result: 'ok' })
  await rejected
  assert.equal(await b.promise, 'ok')
  const c = h.runtime.requestUserApi(backup, { requestKey: 'removed', data: {} })
  const removed = assert.rejects(c.promise, /Cancel request/)
  h.state.list = h.state.list.filter(api => api.id !== backup)
  h.runtime.pruneUserApiRuntimes()
  await removed
})

test('android rejects a failed media URL on refresh, then caches the backup separately', async() => {
  const setting = { 'common.apiSource': primary, 'common.apiBackupSources': [backup] }
  const cache = new Map()
  const events = new EventEmitter()
  const shared = { exports: {}, setTimeout, clearTimeout, Date, AbortController }
  const transpile = file => ts.transpileModule(fs.readFileSync(path.join(__dirname, '../', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  vm.runInNewContext(transpile('src/utils/userApiFallback.ts'), shared)
  const dependencies = {
    '@/utils/userApiFallback': shared.exports,
    '@/core/userApiRuntime': {
      loadUserApiRuntime: async id => info(id),
      requestUserApi: id => ({ promise: Promise.resolve({ data: { url: `https://music.example/${id}.mp3` } }), canceleFn() {} }),
    },
    '@/store/setting/state': { setting }, '@/store/userApi': { state: { list: [info(primary), info(backup)] } },
    '@/utils': { toOldMusicInfo: value => value },
    '@/utils/data': { getMusicUrl: async(music, quality, id) => cache.get(id), saveMusicUrl: async(music, quality, url, id) => cache.set(id, url) },
    '@/utils/message': { requestMsg: { cancelRequest: 'cancelled' } },
  }
  const ctx = { exports: {}, AbortController, Date, global: { state_event: events }, require: id => dependencies[id] }
  vm.runInNewContext(transpile('src/core/music/userApiFallback.ts'), ctx)
  const song = { id: 'one', source: 'tx' }
  const first = await ctx.exports.resolveCustomMusicUrl(song, '128k', false)
  assert.equal(first.providerId, primary)
  ctx.exports.excludeFailedUserApiUrl(first.url)
  const refreshed = await ctx.exports.resolveCustomMusicUrl(song, '128k', true)
  assert.equal(refreshed.providerId, backup)
  assert.equal(setting['common.apiSource'], primary)
  assert.equal(cache.get(backup), refreshed.url)
  assert.notEqual(cache.get(primary), cache.get(backup))
  assert.equal(events.listenerCount('configUpdated'), 0)
})

test('Android picker and online imports share validation, replacement, rollback and storage', async() => {
  const saved = new Map()
  const messages = [], loaded = []
  const setting = { 'common.apiBackupSources': [] }
  const state = { list: [] }
  let failWrite = false, failCleanup = false
  const cleanups = []
  const name = 'Long source name with a common prefix '
  const script = (suffix, version) => `\uFEFF  /**\n * @name ${name}${suffix}\n * @version ${version}\n * @author Fixture\n */\nvoid 0`
  const files = {
    'content://first': script('A', '1.0'),
    'content://second': script('A', '2.0'),
    '/storage/B.MJS': script('B', '1.0'),
  }
  const dependencies = {
    '@/config/constant': { storageDataPrefix: { userApi: 'api:' }, USER_API_SOURCE_FILE_EXT_RXP: ['js', 'mjs'], NAV_MENUS: [] },
    '@react-native-async-storage/async-storage': {
      getItem: async key => saved.get(key) ?? null,
      removeItem: async key => saved.delete(key),
      multiGet: async keys => keys.map(key => [key, saved.get(key) ?? null]),
      multiRemove: async keys => {
        cleanups.push([...keys])
        if (failCleanup) throw new Error('cleanup failed')
        keys.forEach(key => saved.delete(key))
      },
      multiSet: async pairs => {
        if (failWrite) throw new Error('simulated storage failure')
        for (const [key, value] of pairs) saved.set(key, value)
      },
    },
    './common': { throttle: fn => fn },
    './state': { state },
    './event': { event: { list_changed() {} } },
    '@/store/setting/state': { setting },
    './userApiRuntime': {
      hasUserApiRuntime: () => false,
      resetUserApiRuntimes() {},
      loadUserApiRuntime: async id => loaded.push(id),
    },
    './music/userApiFallback': { userApiHealth: { reset() {} } },
    '@/utils/log': { log: { warn() {} } }, '@/utils/request': {},
    '@/utils/tools': { toast: message => messages.push(message) },
    '@/utils/fs': {
      stat: async id => ({ name: id.startsWith('content://') ? 'same.js' : id, size: 123 }),
      readFile: async id => {
        if (!files[id]) throw new Error('unreadable')
        return files[id]
      },
    },
  }
  const load = file => {
    const context = {
      exports: {},
      global: { i18n: { t: (key, args) => ({ key, ...args }) } },
      require: id => { assert.ok(id in dependencies, id); return dependencies[id] },
    }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, context)
    return context.exports
  }
  dependencies['@/store/userApi'] = { state, action: load('store/userApi/action.ts') }
  dependencies['@/utils/userApiImport'] = dependencies['./userApiImport'] = load('utils/userApiImport.ts')
  const storage = dependencies['@/plugins/storage'] = load('plugins/storage.ts')
  const data = dependencies['@/utils/data'] = load('utils/data.ts')
  const core = dependencies['@/core/userApi'] = load('core/userApi.ts')
  const ui = load('screens/Home/Views/Setting/settings/Basic/UserApiEditModal/action.ts')
  await ui.handleImportLocalFiles(['content://first', '/lost.js', 'content://second', '/storage/B.MJS', '/not-js.txt'])
  assert.deepEqual(messages.pop(), { key: 'user_api_import_summary', added: 2, updated: 0, skipped: 1, failed: 2 })
  const ids = state.list.map(api => api.id)
  assert.equal(state.list[0].version, '2.0')
  setting['common.apiSource'] = ids[0]
  setting['common.apiBackupSources'] = [ids[1]]
  await ui.handleImportScript(script('A', '3.0'), 'https://example.com/source.js')
  assert.equal(messages.pop().key, 'user_api_status_updated')
  assert.deepEqual([...state.list].map(api => api.id), ids)
  assert.equal(state.list[0].previousVersion, '2.0')
  assert.deepEqual(loaded, [ids[0]])
  await ui.handleImportLocalFiles(['content://first'])
  assert.equal(messages.pop().key, 'user_api_import_unchanged')
  assert.equal(state.list[0].version, '3.0')
  await core.rollbackUserApiScriptContent(ids[0])
  assert.equal(state.list[0].version, '2.0')
  assert.equal(await data.getUserApiScript(ids[0]), files['content://second'].trimStart())
  const before = new Map(saved)
  failWrite = true
  await ui.handleImportScript(script('A', '4.0'))
  assert.equal(messages.pop().key, 'user_api_import_failed_tip')
  assert.deepEqual(saved, before)
  assert.equal(state.list[0].version, '2.0')
  assert.equal(setting['common.apiSource'], ids[0])
  assert.deepEqual(setting['common.apiBackupSources'], [ids[1]])

  failWrite = false
  const big = 'x'.repeat(1100000), smaller = 'y'.repeat(600000)
  await storage.saveUserApiData([['source', big]])
  assert.equal(await storage.getData('source'), big)
  failWrite = true
  await assert.rejects(storage.saveUserApiData([['source', smaller]]), /storage failure/)
  assert.equal(await storage.getData('source'), big)
  assert.equal(cleanups.length, 0)
  failWrite = false
  await storage.saveUserApiData([['source', smaller]])
  assert.equal(await storage.getData('source'), smaller)
  assert.deepEqual(cleanups.pop(), ['@___PART_A___source2'])
  failCleanup = true
  await storage.saveUserApiData([['source', 'small']])
  assert.equal(await storage.getData('source'), 'small')
  assert.deepEqual(cleanups.pop(), ['@___PART_A___source0', '@___PART_A___source1'])
  failCleanup = false
  saved.set('legacy', '@___PART___old1,old2')
  await storage.saveUserApiData([['legacy', 'current']])
  assert.deepEqual(cleanups.pop(), ['old1', 'old2'])
  assert.equal(await storage.getData('legacy'), 'current')
})
