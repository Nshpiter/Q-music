const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { EventEmitter } = require('node:events')
const root = path.join(__dirname, '..')
const primary = 'user_api_primary', backup = 'user_api_backup', unused = 'user_api_unused'
const info = id => ({ id, name: id, sources: { tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } } })
const flush = async() => { for (let i = 0; i < 30; i++) await Promise.resolve() }
function harness(t, cleanup = async() => {}) {
  const handlers = new Map(), windows = new Map(), sent = [], statuses = [], created = []
  const failed = new Set()
  const installed = new Set([primary, backup, unused])
  const appSetting = { 'common.apiBackupSources': [backup] }
  const event_app = new EventEmitter()
  const dependencies = {
    '@common/mainIpc': { mainOn: (name, handler) => handlers.set(name, handler) },
    '@common/utils/userApiImport': {},
    './rendererEvent/name': { init: 'init', response: 'response', request: 'request', openDevTools: 'dev', getProxy: 'proxy', showUpdateAlert: 'update' },
    './utils': {
      getUserApis: () => Array.from(installed, info),
      removeApi: ids => { for (const id of ids) installed.delete(id) },
      replaceApiScript: async() => ({ changed: true }),
      rollbackApiScript: async() => ({ restored: true }),
    },
    '@main/modules/winMain': { sendStatusChange: value => statuses.push(value), sendShowUpdateAlert() {} },
    './main': {
      createWindow: async(api, isCurrent) => {
        if (!isCurrent()) throw Error('source changed')
        const window = new EventEmitter()
        window.webContents = new EventEmitter()
        window.isDestroyed = () => false
        window.destroy = () => { windows.delete(api.id); window.emit('closed') }
        windows.set(api.id, window)
        created.push(api.id)
        queueMicrotask(() => handlers.get('init')({ event: { sender: window.webContents }, params: { status: !failed.has(api.id), data: info(api.id) } }))
        return window
      },
      closeWindow: async id => { windows.get(id)?.destroy(); await cleanup(id) },
      getRuntimeId: sender => [...windows].find(([, window]) => window.webContents === sender)?.[0] ?? null,
      getProxy: () => ({}), openDevTools() {}, sendEvent: (id, name, params) => sent.push({ id, name, params }),
    },
  }
  const load = name => {
    const context = { exports: {}, require: id => { assert.ok(id in dependencies, id); return dependencies[id] },
      setTimeout, clearTimeout, Date, global: { lx: { appSetting, event_app } },
    }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, 'src/main/modules/userApi', name), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, context)
    return context.exports
  }
  const runtime = dependencies['./runtime'] = load('runtime.ts')
  const api = load('index.ts')
  runtime.init()
  t.after(() => runtime.closeApis())
  const response = (id, key, value) => handlers.get('response')({ event: { sender: windows.get(id)?.webContents ?? {} }, params: { status: true, data: { requestKey: key, result: value } } })
  const configure = (source, backups) => {
    appSetting['common.apiSource'] = source
    appSetting['common.apiBackupSources'] = backups
    event_app.emit('updated_config', ['common.apiSource', 'common.apiBackupSources'], appSetting)
  }
  return { runtime, api, setApi: api.setApi, sent, created, statuses, response, appSetting, event_app, windows, failed, configure }
}
test('设置一次提交主备列表后再切换，保留已运行的新主源和其他备用，立即取消停用源', async t => {
  const h = harness(t)
  h.configure(primary, [backup, unused])
  await h.setApi(primary)
  await h.runtime.getStatus(backup)
  await h.runtime.getStatus(unused)
  const window = h.windows.get(backup)
  const stopped = assert.rejects(h.runtime.request({ apiId: primary, requestKey: 'old', data: {} }), /Cancel request/)
  const kept = h.runtime.request({ apiId: backup, requestKey: 'download', data: {} }).catch(error => error.message)
  h.configure(backup, [unused])
  assert.equal(h.windows.has(primary), false)
  assert.equal(h.windows.get(backup), window)
  await assert.rejects(h.runtime.getStatus(primary), /not enabled/)
  await h.setApi(backup)
  h.response(backup, 'download', 'ok')
  assert.equal(await kept, 'ok')
  await stopped
  assert.deepEqual(h.created, [primary, backup, unused])
  assert.deepEqual(h.statuses.map(item => item.apiInfo.id), [primary, backup])
  await h.setApi(primary)
  assert.deepEqual(h.created, [primary, backup, unused], '旧通知不能抢回选择')
  assert.equal((await h.runtime.getStatus()).apiInfo.id, backup)
})
test('明确重新选择相同主源或提升初始化失败的备用都重建该脚本', async t => {
  const h = harness(t)
  h.configure(primary, [backup])
  await h.setApi(primary)
  await h.setApi(primary)
  h.failed.add(backup)
  assert.equal((await h.runtime.getStatus(backup)).status, false)
  h.failed.clear()
  h.configure(backup, [])
  await h.setApi(backup)
  assert.deepEqual(h.created, [primary, primary, backup, backup])
  assert.equal((await h.runtime.getStatus()).status, true)
})
test('单独取消备用后不可再复用，切内置时即使保留备用配置也不再授权脚本', async t => {
  const h = harness(t)
  h.configure(primary, [backup])
  await h.setApi(primary)
  await h.runtime.getStatus(backup)
  h.appSetting['common.apiBackupSources'] = []
  h.event_app.emit('updated_config', ['common.apiBackupSources'])
  assert.equal(h.windows.has(backup), false)
  h.configure(backup, [primary])
  await h.setApi(backup)
  await h.runtime.getStatus(primary)
  assert.deepEqual(h.created, [primary, backup, backup])
  h.configure('builtin', [primary])
  await h.setApi('builtin')
  assert.equal(h.windows.size, 0)
  await assert.rejects(h.runtime.getStatus(primary), /not enabled/)
})
test('已提升的主源在脚本更新和回滚后重载，删除时取消旧请求和实例', async t => {
  let release, deleting = false
  const cleanup = new Promise(resolve => { release = resolve })
  const h = harness(t, id => deleting && id === backup ? cleanup : undefined)
  h.configure(primary, [backup])
  await h.setApi(primary)
  await h.runtime.getStatus(backup)
  h.configure(backup, [])
  await h.setApi(backup)
  await h.api.replaceApiScript(backup, 'updated')
  await h.api.rollbackApiScript(backup)
  assert.deepEqual(h.created, [primary, backup, backup, backup])
  const pending = assert.rejects(h.runtime.request({ requestKey: 'delete', data: {} }), /Cancel request/)
  deleting = true
  const removed = h.api.removeApi([backup])
  try {
    await pending
    await assert.rejects(h.runtime.getStatus(backup), /api not found/)
  } finally {
    release()
    await removed
  }
  assert.equal(h.windows.size, 0)
  await assert.rejects(h.runtime.getStatus(backup), /api not found/)
})
test('desktop allows playback on the newly selected source before old session cleanup finishes', async t => {
  let release
  const cleanup = new Promise(resolve => { release = resolve })
  const h = harness(t, id => id === primary ? cleanup : undefined)
  await h.setApi(primary)
  h.appSetting['common.apiSource'] = backup
  h.appSetting['common.apiBackupSources'] = []
  const switching = h.setApi(backup)
  try {
    assert.equal((await h.runtime.getStatus(backup)).status, true)
    await assert.rejects(h.runtime.getStatus(primary), /not enabled/)
    assert.deepEqual(h.created, [primary, backup])
  } finally {
    release()
    await switching
  }
})
test('desktop keeps one isolated runtime per enabled script and deduplicates initialization', async t => {
  const h = harness(t)
  await h.runtime.loadApi(primary)
  await Promise.all([h.runtime.getStatus(backup), h.runtime.getStatus(backup)])
  assert.deepEqual(h.created, [primary, backup])
  assert.deepEqual(h.statuses.map(status => status.apiInfo.id), [primary])
  await assert.rejects(h.runtime.getStatus(unused), /not enabled/)
})
test('a script cannot resolve another script’s request with a forged request key', async t => {
  const h = harness(t)
  await h.runtime.loadApi(primary)
  await h.runtime.getStatus(backup)
  let settled = false
  const pending = h.runtime.request({ apiId: primary, requestKey: 'a', data: {} }).then(result => { settled = true; return result })
  h.response(backup, 'a', 'forged')
  await flush()
  assert.equal(settled, false)
  h.response(primary, 'a', 'correct')
  assert.equal(await pending, 'correct')
})
test('desktop reports missing scripts and replays init when promoting a warm backup', async t => {
  const h = harness(t)
  await assert.rejects(h.runtime.loadApi('user_api_missing'), /api not found/)
  await h.runtime.loadApi(primary)
  await h.runtime.getStatus(backup)
  await h.runtime.loadApi(backup)
  assert.deepEqual(h.statuses.map(status => status.apiInfo.id), [primary, backup])
  assert.deepEqual(h.created, [primary, backup])
})
test('stale desktop windows cannot close the script reloaded with the same id', async t => {
  const h = harness(t)
  await h.runtime.loadApi(primary)
  const old = h.windows.get(primary)
  await h.runtime.reloadLoadedApi(primary)
  old.webContents.emit('render-process-gone')
  const pending = h.runtime.request({ apiId: primary, requestKey: 'new', data: {} })
  h.response(primary, 'new', 'current')
  assert.equal(await pending, 'current')
})
test('cancellation and removal reject only affected requests; concurrent playback/download remains intact', async t => {
  const h = harness(t)
  await h.runtime.loadApi(primary)
  await h.runtime.getStatus(backup)
  const a = h.runtime.request({ apiId: primary, requestKey: 'a', data: {} })
  const b = h.runtime.request({ apiId: backup, requestKey: 'b', data: {} })
  const cancelled = assert.rejects(a, /Cancel request/)
  h.runtime.cancelRequest('a')
  h.response(primary, 'a', 'late')
  h.response(backup, 'b', 'download')
  await cancelled
  assert.equal(await b, 'download')
  const removed = h.runtime.request({ apiId: backup, requestKey: 'removed', data: {} })
  const rejected = assert.rejects(removed, /Cancel request/)
  h.appSetting['common.apiBackupSources'] = []
  h.event_app.emit('updated_config', ['common.apiBackupSources'])
  await rejected
  await assert.rejects(h.runtime.getStatus(backup), /not enabled/)
})
