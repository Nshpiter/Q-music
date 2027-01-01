const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
function load(name, deps) {
  const exports = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/core/musicAccount', `${name}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, Date, require: id => { if (!(id in deps)) throw Error(id); return deps[id] } })
  return exports
}
const identity = load('qqCredentials', {})
const valid = { qqmusic_key: 'W_X_test', musickey: 'W_X_test', qqmusic_uin: '9876', musicid: '9876', wxuin: '9876', login_type: '2' }
test('导入 Cookie 拒绝通用 QQ 凭据、头注入、身份混淆和空令牌', () => {
  const api = load('qqImportedSession', { 'react-native': { NativeModules: {} }, './qqCredentials': identity })
  assert.equal(identity.getQQCredentials(api.parseQQImportedCookies(valid)).isWeChat, true)
  for (const changes of [{ skey: 'general-qq-secret' }, { qqmusic_key: 'bad; injection=yes' }, { qqmusic_key: 'bad\r\nX: 1' }, { qqmusic_uin: '1234' }, { qqmusic_key: '' }]) assert.throws(() => api.parseQQImportedCookies({ ...valid, ...changes }))
})
test('登录导入原子保存，存储失败保留原账号；退出后不再读取导入账号', async () => {
  let saved = null
  let fail = false
  const api = load('qqImportedSession', { 'react-native': { NativeModules: { MusicCredentialModule: {
    getQQAccount: async () => saved,
    setQQAccount: async value => { if (fail) throw Error('credential_storage'); saved = value },
    clearQQAccount: async () => { saved = null },
  } } }, './qqCredentials': identity })
  await api.saveQQImportedCookies(valid)
  assert.equal((await api.getQQImportedCookies()).wxuin, '9876')
  fail = true
  await assert.rejects(api.saveQQImportedCookies({ ...valid, qqmusic_key: 'W_X_other', musickey: 'W_X_other' }), /credential_storage/)
  assert.equal((await api.getQQImportedCookies()).qqmusic_key, valid.qqmusic_key)
  await api.clearQQImportedCookies()
  assert.equal(await api.getQQImportedCookies(), null)
})
test('验证失败、过期和账号已变化时不保存；有效导入才清理账号相关缓存', async () => {
  let saved = 0
  let cleared = 0
  let current = valid
  const api = load('accountTransfer', {
    'react-native': { NativeModules: {} }, './cookies': { getProviderCookies: async () => current }, './qqCredentials': identity,
    './qqImportedSession': { saveQQImportedCookies: async () => { saved++ } }, './requests': {},
    './cache': { clearOfficialUrlCache: () => { cleared++ } }, './daily': { clearDailyCache: () => { cleared++ } },
  })
  const candidate = { cookies: valid, expiresAt: Date.now() + 10000 }
  await assert.rejects(api.saveAccountTransfer({ ...candidate, expiresAt: 1 }, valid), /transfer_expired/)
  current = { ...valid, wxuin: '1234' }
  await assert.rejects(api.saveAccountTransfer(candidate, valid), /account_changed/)
  assert.equal(saved, 0)
  current = valid
  await api.saveAccountTransfer(candidate, valid)
  assert.equal(saved, 1)
  assert.equal(cleared, 2)
})

test('QQ 与网易云登录必须通过官方鉴权接口核验，拒绝公开 uin + 伪造密钥或匿名会话', async () => {
  let qqFanState = 0
  let wyProfile = { userId: 889900 }
  let wyAccount = { id: 889900, anonimousUser: false }
  const verifier = load('verify', {
    './cookies': {
      getProviderCookies: async p => (p == 'tx'
        ? { uin: '1008611', qm_keyst: 'Q_H_L_valid_secret_token_1234' }
        : { MUSIC_U: 'valid_netease_music_u_token_1234567890' }),
      isQQLoginCookieValid: c => Boolean(c.uin && c.qm_keyst),
      isNeteaseLoginCookieValid: c => Boolean(c.MUSIC_U),
    },
    './kugou': { readKugouSession: async () => null, kugouApi: {} },
    './kuwo': {},
    './bilibili': { readBilibiliSession: async () => null },
    '@/utils/musicSdk/bi': { bilibiliClient: { getNavProfile: async () => ({ connected: false }) } },
    './qqCredentials': identity,
    './requests': {
      qqRequest: async () => ({
        status: { code: 0, data: { v_playlist: [] } },
        verify: { code: 0, data: { m_fan: qqFanState == null ? {} : { '0039MnYb0qxYhV': qqFanState } } },
      }),
      wyRequest: async () => ({
        code: 200,
        profile: wyProfile,
        account: wyAccount,
      }),
    },
  })

  const qqOk = await verifier.verifyProviderCookies('tx', {
    uin: '1008611',
    qm_keyst: 'Q_H_L_valid_secret_token_1234',
  })
  assert.equal(qqOk.accountId, '2:1008611')

  qqFanState = null
  await assert.rejects(
    verifier.verifyProviderCookies('tx', { uin: '1008611', qm_keyst: 'Q_H_L_forged_secret_token_0000' }),
    /login_required/,
  )
  await assert.rejects(
    verifier.verifyProviderCookies('tx', { uin: '1008611', qm_keyst: 'short' }),
    /login_required/,
  )

  const wyOk = await verifier.verifyProviderCookies('wy', {
    MUSIC_U: 'valid_netease_music_u_token_1234567890',
  })
  assert.equal(wyOk.accountId, '889900')

  wyAccount = { id: 889900, anonimousUser: true }
  await assert.rejects(
    verifier.verifyProviderCookies('wy', { MUSIC_U: 'anon_netease_music_u_token_1234567890' }),
    /login_required/,
  )
  wyAccount = { id: 889900, anonimousUser: false }
  wyProfile = null
  await assert.rejects(
    verifier.verifyProviderCookies('wy', { MUSIC_U: 'expired_netease_music_u_token_1234567' }),
    /login_required/,
  )
})
