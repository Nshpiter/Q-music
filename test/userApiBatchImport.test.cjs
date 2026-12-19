const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, dependencies = {}, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8')
  const code = file.endsWith('.vue') ? source.match(/<script>([\s\S]*?)<\/script>/)[1] : source
  const context = { exports: {}, Buffer, Error, require: key => dependencies[key], ...globals }
  vm.runInNewContext(ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context, { filename: file })
  return context.exports
}

function fixture() {
  const reloaded = []
  const store = {
    get() { return this.list },
    set(key, list) {
      if (this.fail) throw Error('disk full')
      this.list = structuredClone(list)
    },
  }
  const imports = load('common/utils/userApiImport.ts')
  const utils = load('main/modules/userApi/utils.ts', {
    '@common/utils/userApiImport': imports,
    '@common/constants': { STORE_NAMES: { USER_API: 'userApi' } },
    '@main/utils/store': () => store,
    './config': { userApis: [] },
    'node:zlib': require('node:zlib'),
  })
  const api = load('main/modules/userApi/index.ts', {
    '@common/utils/userApiImport': imports,
    './runtime': { reloadLoadedApi: async id => reloaded.push(id) },
    './utils': utils,
  })
  const handlers = {}
  load('main/modules/winMain/rendererEvent/userApi.ts', {
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: { import_user_api: 'import' } },
    '@common/mainIpc': { mainOn() {}, mainHandle: (name, handler) => { handlers[name] = handler } },
    '@main/modules/userApi': api,
  }).default()
  return { api, utils, store, reloaded, run: async params => structuredClone(await handlers.import({ params })) }
}

const script = (version, author = 'A') => `/**\n * @name Demo\n * @author ${author}\n * @version ${version}\n */\nvoid 0`

test('PC 备用转主只更新一次，快速切换和同 ID 热加载保留当前脚本状态', async() => {
  const a = 'user_api_a', b = 'user_api_b'
  const changes = [], pending = []
  const window = { lxData: {}, lx: { apiInitPromise: [Promise.resolve(false), true] } }
  const store = { apiSource: {}, qualityList: {}, userApi: {} }
  let onStatus, rejectOld
  const notify = (id, status) => onStatus({ params: { status, apiInfo: {
    id, sources: { tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } },
  } } })
  const ipc = {
    onUserApiStatus: fn => { onStatus = fn },
    onShowUserApiUpdateAlert() {},
    updateSetting: patch => {
      changes.push(structuredClone(patch))
      setting.mergeSetting(patch)
      pending.push(core.setUserApi(patch['common.apiSource']))
    },
    setUserApi: async id => {
      if (!rejectOld) return new Promise((resolve, reject) => { rejectOld = reject })
      notify(id, true)
    },
  }
  const deps = {
    '@common/utils/vueTools': { reactive: x => x, computed: fn => fn, onBeforeUnmount() {} },
    '@common/defaultSetting': { 'common.apiSource': a, 'common.apiBackupSources': [b, 'user_api_c'] },
    '@renderer/plugins/i18n': { useI18n() {} },
    '@renderer/utils/ipc': ipc,
    '@renderer/store': store,
    './music/userApiFallback': { userApiHealth: { reset() {} } },
  }
  const setting = deps['@renderer/store/setting'] = load('renderer/store/setting.ts', deps, { window })
  const core = deps['@renderer/core/apiSource'] = load('renderer/core/apiSource.ts', deps, { window })
  load('renderer/core/useApp/useInitUserApi.ts', deps, { window }).default()
  const modal = load('renderer/views/Setting/components/UserApiModal.vue', deps, { window }).default.methods
  modal.setPrimary(b)
  assert.deepEqual(changes, [{ 'common.apiSource': b, 'common.apiBackupSources': ['user_api_c'] }])
  modal.setPrimary(a)
  modal.setPrimary(b)
  rejectOld(Error('stale failure'))
  await Promise.all(pending)
  notify(a, false)
  assert.equal(changes.length, 3)
  assert.equal(store.apiSource.value, b)
  assert.equal(store.userApi.status, true)
  assert.equal(window.lx.apiInitPromise[1], true)
  assert.equal(await window.lx.apiInitPromise[0], true)
  notify(b, false)
  assert.equal(await window.lx.apiInitPromise[0], false)
  assert.equal(store.qualityList.value.tx, undefined)
  assert.equal(store.userApi.apis.tx, undefined)
  notify(b, true)
  assert.equal(await window.lx.apiInitPromise[0], true)
  assert.equal(store.qualityList.value.tx[0], '128k')
})

test('PC 多选脚本中含无法读取、格式错误、重复和同名不同作者的文件', async() => {
  const h = fixture()
  const userApi = {}
  const dialogs = []
  const files = [script('1.9'), script('1.10'), script('1.10'), script('1.9', 'B'), 'broken']
  const modal = load('renderer/views/Setting/components/UserApiModal.vue', {
    '@renderer/utils/ipc': {
      importUserApi: h.run,
      showSelectDialog: async options => {
        assert.ok(options.properties.includes('multiSelections'))
        return { canceled: false, filePaths: [0, 1, 2, 3, 4, 5] }
      },
    },
    '@common/utils/nodejs': { readFile: async index => {
      if (index >= files.length) throw Error('unreadable')
      return Buffer.from(files[index])
    } },
    '@renderer/store': { userApi },
    '@renderer/plugins/Dialog': { dialog: text => dialogs.push(text) },
  }).default
  const view = { ...modal.methods, $t: key => key, updatingIds: {}, importing: false }
  Object.defineProperty(view, 'importDisabled', { get: modal.computed.importDisabled })
  await view.handleImport()
  const { added, updated, skipped, failed } = view.updateSummary
  assert.deepEqual([added, updated, skipped, failed], [2, 0, 2, 2])
  assert.deepEqual(userApi.list.map(api => api.version), ['1.10', '1.9'])
  assert.deepEqual(dialogs, ['user_api__import_summary\nunreadable'])
  assert.equal(view.importDisabled, false)
  assert.equal(h.store.list.length, 2)
})

test('PC 本地升级保留原 ID、在线链接和用户偏好，只热加载一次，并可回滚到批次前', async() => {
  const h = fixture()
  const sourceUrl = 'https://example.test/demo.js'
  const { apiList: [{ id }] } = await h.run({ script: script('1.8'), sourceUrl })
  h.utils.setAutoUpdate(id, true)
  h.utils.setAllowShowUpdateAlert(id, false)
  const result = await h.run([{ script: script('1.9') }, { script: script('1.10') }])
  assert.deepEqual(result.summary, { added: 0, updated: 1, skipped: 1, failed: 0 })
  assert.deepEqual(result.updatedIds, [id])
  assert.deepEqual(h.reloaded, [id])
  const info = result.apiList[0]
  assert.deepEqual([info.id, info.sourceUrl, info.autoUpdate, info.allowShowUpdateAlert, info.previousVersion], [id, sourceUrl, true, false, '1.8'])
  assert.equal(await h.utils.getScript(id), script('1.10'))
  assert.equal((await h.run(script('1.9'))).summary.skipped, 1)
  assert.deepEqual(h.reloaded, [id])
  assert.equal((await h.api.rollbackApiScript(id)).restored, true)
  assert.equal(await h.utils.getScript(id), script('1.8'))
})

test('PC 写盘失败保留当前版本、回滚副本和已有列表，备份恢复仍允许原样导入', async() => {
  const h = fixture()
  const { apiList: [{ id }] } = await h.run(script('1'))
  await h.run(script('2'))
  h.store.fail = true
  const result = await h.run([{ script: script('3') }, { script: script('1', 'B') }])
  assert.equal(result.summary.failed, 2)
  assert.deepEqual(result.apiList.map(api => api.version), ['2'])
  assert.deepEqual(h.reloaded, [id])
  assert.equal(await h.utils.getScript(id), script('2'))
  h.store.fail = false
  assert.equal((await h.api.rollbackApiScript(id)).apiInfo.version, '1')
  const restored = await h.api.importApi(script('0'))
  assert.equal(restored.apiInfo.version, '0')
  assert.equal(restored.apiList.length, 2)
})
