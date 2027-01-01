const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const target = 'https://nplserver.kuwo.cn/pl.svc'
const host = new URL(target).hostname
const partition = 'persist:qmusic-account-kuwo'
const incoming = { userid: '67890', t3: 'new-session', uname3: '%E6%96%B0', t3kwid: 'device', logintype: '1' }
const existing = [
  { name: 'userid', value: '12345', domain: '.kuwo.cn', hostOnly: false, path: '/', secure: true, httpOnly: false, sameSite: 'lax', expirationDate: 2100000000 },
  { name: 'sid', value: 'old-session', domain: host, hostOnly: true, path: '/pl.svc', secure: true, httpOnly: true, sameSite: 'strict' },
  { name: 'theme', value: 'light', domain: host, hostOnly: true, path: '/', secure: true, httpOnly: false },
]
const plain = value => JSON.parse(JSON.stringify(value))

function load(file, deps = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file + '.ts'), 'utf8')
  const script = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const exports = {}
  vm.runInNewContext(script.outputText, { exports, URL, Error, require(id) {
    if (!(id in deps)) throw Error('Unexpected dependency: ' + id)
    return deps[id]
  } })
  return exports
}

const snapshot = load('common/utils/cloudSnapshot')
function setup(fault, initial = existing) {
  let jar = structuredClone(initial)
  const mutations = []
  let triggered = false
  const inject = kind => {
    if (triggered || kind !== fault) return false
    triggered = true
    return true
  }
  const cookies = {
    async get({ url }) {
      assert.equal(url, target)
      return structuredClone(jar)
    },
    async remove(url, name) {
      assert.equal(url, target)
      mutations.push(['remove', name])
      if (name === 'sid' && inject('stale')) return
      jar = jar.filter(cookie => cookie.name !== name)
    },
    async set({ url, ...cookie }) {
      assert.equal(url, target)
      mutations.push(['set', cookie.name])
      if (cookie.name === 't3' && inject('write')) throw Error('write')
      if (cookie.name === 'uname3' && inject('missing')) return
      const item = { ...cookie, domain: cookie.domain ?? host, hostOnly: !cookie.domain }
      jar = jar.filter(c => c.name !== item.name || c.domain !== item.domain || c.path !== item.path)
      jar.push(item)
    },
    async flushStore() {
      mutations.push(['flush'])
      if (inject('flush')) throw Error('flush')
    },
  }
  const deps = {
    electron: { session: { fromPartition(name) {
      assert.equal(name, partition)
      return { cookies }
    } } },
    '@common/utils/cloudSnapshot': snapshot,
  }
  const account = load('main/modules/winMain/kuwoAccount', deps)
  const backup = load('main/modules/winMain/kuwoBackup', { ...deps, './kuwoAccount': account })
  return { ...backup, mutations, read: () => plain(jar).sort((a, b) => a.name.localeCompare(b.name)) }
}

test('PC 酷我账号备份仅带允许字段，只有设备标记不算登录', async() => {
  const { exportKuwoAccount, mutations } = setup()
  assert.deepEqual(plain(await exportKuwoAccount()), { userid: '12345', sid: 'old-session' })
  assert.deepEqual(mutations, [])
  const anonymous = setup(null, [existing[0], { name: 't3kwid', value: 'device' }])
  assert.equal(await anonymous.exportKuwoAccount(), undefined)
})

test('PC 恢复安卓快照会替换旧账号，保留无关 Cookie 并持久化安全属性', async() => {
  const h = setup()
  const raw = snapshot.serializeCloudSnapshot({
    format: 'qmusic-config', version: 1, platform: 'android', createdAt: 123, accounts: { kw: incoming },
  })
  await h.restoreKuwoAccount(snapshot.parseCloudSnapshot(raw).accounts.kw)
  assert.deepEqual(plain(await h.exportKuwoAccount()), incoming)
  assert.deepEqual(h.read().find(item => item.name === 'theme'), existing[2])
  assert.ok(h.read().filter(item => item.name !== 'theme').every(item => item.secure && item.httpOnly && item.hostOnly && item.path === '/'))
  assert.deepEqual(h.mutations.at(-1), ['flush'])
  assert.ok(h.mutations.every(([, name]) => name !== 'theme'))
})

test('PC 酷我账号凭据缺失或身份冲突时，不能先清空当前账号', async() => {
  const h = setup()
  for (const data of [{ userid: '67890', t3kwid: 'device' }, { ...incoming, uid: '99999' }]) {
    await assert.rejects(h.restoreKuwoAccount(data), /login_required/)
  }
  assert.deepEqual(h.mutations, [])
})

for (const fault of ['write', 'missing', 'flush', 'stale']) {
  test(`PC 酷我恢复失败（${fault}）时清除部分写入并还原原账号及 Cookie 范围`, async() => {
    const h = setup(fault)
    const before = h.read()
    await assert.rejects(h.restoreKuwoAccount(incoming), /write|flush|credential_storage/)
    assert.deepEqual(h.read(), before)
    assert.deepEqual(h.mutations.at(-1), ['flush'])
  })
}

test('PC 首次导入中断后不残留半套酷我账号', async() => {
  const h = setup('write', [])
  await assert.rejects(h.restoreKuwoAccount(incoming), /write/)
  assert.deepEqual(h.read(), [])
  assert.equal(await h.exportKuwoAccount(), undefined)
})
