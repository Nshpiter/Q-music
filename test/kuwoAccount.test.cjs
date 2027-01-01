const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, deps) {
  const exports = {}
  const code = fs.readFileSync(path.join(__dirname, '../src/main/modules/winMain', file + '.ts'), 'utf8')
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  vm.runInNewContext(js.outputText, {
    exports, require: id => deps[id] ?? {}, URL, Error, AbortController, Buffer, setTimeout, clearTimeout,
  })
  return exports
}

const apiUrl = 'https://nplserver.kuwo.cn/pl.svc'
function harness() {
  const owner = { userid: '12345678', sid: 'test-session', uname3: '%25u6211%25u7684', pic3: '//img.kuwo.cn/avatar.jpg', unrelated: 'not-for-export' }
  const calls = []
  const isolated = {
    cookies: { get: async({ url }) => {
      assert.equal(url, apiUrl)
      return Object.entries(owner).map(([name, value]) => ({ name, value }))
    } },
    setProxy: async() => {},
    clearStorageData: async() => { for (const key of Object.keys(owner)) delete owner[key] },
    clearCache: async() => {},
    fetch: async(url, options) => {
      calls.push({ url, options })
      return { ok: true, status: 200, json: async() => ({ result: 'ok', plist: [], total: 0 }) }
    },
  }
  const electron = { session: { fromPartition: name => name === 'persist:qmusic-account-kuwo' ? isolated : { cookies: { get: async() => [] } } } }
  const kw = load('kuwoAccount', { electron, '@common/utils/cloudSnapshot': load('../../../common/utils/cloudSnapshot', {}) })
  const main = load('musicAccount', {
    electron, './kuwoAccount': kw, '@main/utils': { getProxy: () => null },
    '@common/utils/qqCredentials': { getQQCredentials: () => ({}) },
    '@common/utils/neteaseFavorite': { createNeteaseFavoriteClient: () => () => {} },
    './bilibiliAccount': { inspectBilibiliAccount: async() => ({ state: 'disconnected' }) },
    './kugouAccount': { readKugouSession: () => null },
    './officialAccountLogin': {
      closeOfficialAccountLogin: provider => assert.equal(provider, 'kw'),
      openOfficialAccountLogin: async(provider, settings) => {
        assert.equal(provider, 'kw')
        assert.equal(settings.session, isolated)
        assert.equal(new URL(settings.url).origin, 'https://www.kuwo.cn')
        return await settings.verify() ? 'connected' : 'cancelled'
      },
    },
  })
  return { kw, main, isolated, owner, calls }
}

test('酷我网页授权独立分区，昵称和头像正常显示，退出只清本平台', async() => {
  const { kw, main, owner, calls } = harness()
  assert.equal(kw.parseKuwoSession({ userid: '1234', t3kwid: 'device', logintype: '1' }), null)
  assert.equal(kw.parseKuwoSession({ ...owner, pic3: 'file:///test' }).avatar, '')
  assert.equal((await kw.readKuwoCookies()).unrelated, undefined)
  assert.equal((await main.openMusicAccountLogin('kw')).status, 'connected')
  const status = await main.getMusicAccountStatus()
  assert.equal(status.kw, true)
  assert.equal(status.accounts.kw.displayName, '我的')
  assert.equal(status.accounts.kw.avatar, 'https://img.kuwo.cn/avatar.jpg')
  assert.ok(!JSON.stringify(status).includes(owner.sid))
  assert.ok(calls.every(({ url, options }) => url.startsWith(apiUrl + '?') && options.credentials === 'include' && options.redirect === 'error' && !options.headers.Cookie))
  assert.equal((await main.logoutMusicAccount('kw')).status, 'disconnected')
  assert.equal((await main.getMusicAccountStatus()).accounts.kw.state, 'disconnected')
})

test('酷我临时失败和登录过期不会误报已连接，不能误用其他平台取址、上报或推荐', async() => {
  const { main, isolated } = harness()
  let requests = 0
  for (const [code, state] of [[401, 'expired'], [403, 'expired'], [429, 'unavailable'], [500, 'unavailable']]) {
    isolated.fetch = async() => ({ status: code, ok: false })
    const status = await main.getMusicAccountStatus()
    assert.equal(status.kw, false)
    assert.equal(status.accounts.kw.state, state)
  }
  isolated.fetch = async() => { requests++; throw Error('timeout') }
  assert.equal((await main.openMusicAccountLogin('kw')).status, 'cancelled')
  assert.equal((await main.getMusicAccountStatus()).accounts.kw.state, 'unavailable')
  const song = { provider: 'kw', songId: '42', quality: '128k', playedSeconds: 10, startedAt: 1 }
  assert.equal((await main.reportMusicAccountPlayback(song)).status, 'unavailable')
  assert.equal((await main.getMusicAccountMusicUrl(song)).status, 'unavailable')
  assert.equal((await main.getMusicAccountDailySongIds('kw')).status, 'unavailable')
  assert.equal(requests, 2)
})

test('酷我公开详情不携带凭据；跨账号、非 HTTPS 和跨域请求均拒绝', async() => {
  const { kw, calls, isolated, owner } = harness()
  const target = apiUrl + '?op=getlistinfo&pid=123'
  await kw.requestKuwoJson(target, null)
  assert.equal(calls[0].options.credentials, 'omit')
  assert.equal(calls[0].options.headers.Cookie, undefined)
  for (const bad of [target.replace('https:', 'http:'), target.replace('kuwo.cn', 'kuwo.cn.test'), apiUrl + '?op=getlistbyuid&uid=123']) {
    await assert.rejects(kw.requestKuwoJson(bad, null), /unavailable/)
  }
  await assert.rejects(kw.requestKuwoJson(target, '9999'), /account_changed/)
  assert.equal(calls.length, 1)
  isolated.fetch = async() => {
    owner.userid = '12345999'
    return { ok: true, json: async() => ({ result: 'ok' }) }
  }
  await assert.rejects(kw.requestKuwoJson(target, '12345678'), /account_changed/)
})

test('酷我授权保留回调参数，限定官方页面和 HTTPS 跳转', () => {
  const policy = load('../../utils/navigationPolicy', {})
  const navigation = load('accountLoginNavigation', { '../../utils/navigationPolicy': policy })
  const callback = 'http://i.kuwo.cn/US/platform/qq.jsp?state=example&code=test'
  assert.equal(navigation.upgradeAccountLoginNavigation('kw', callback), callback.replace('http:', 'https:'))
  for (const url of [callback, 'https://www.kuwo.cn/', 'https://graph.qq.com/oauth2.0/authorize', 'https://open.weixin.qq.com/']) {
    assert.equal(navigation.allowAccountLoginNavigation('kw', url, ['kuwo.cn']), true)
  }
  for (const url of ['http://www.kuwo.cn/', 'https://www.kuwo.cn.test/', 'https://y.qq.com/']) {
    assert.equal(navigation.allowAccountLoginNavigation('kw', url, ['kuwo.cn']), false)
  }
})
