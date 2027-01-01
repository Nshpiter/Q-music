const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// 真实执行登录校验、分页、SDK 转换及导入逻辑；原生桥和本地写入只使用内存夹具。
function load(file, dependencies) {
  const context = { exports: {}, Error, require: id => {
    assert.ok(Object.hasOwn(dependencies, id), id)
    return dependencies[id]
  } }
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText, context, { filename: file })
  return context.exports
}

const utils = load('utils/index.ts', {
  './common': { formatPlayTime: String }, he: require('he'), '@/utils/simplify-chinese-main': {},
})
const songList = load('utils/musicSdk/kw/songList.js', {
  '../../request': {}, '../../index': utils, './util': { formatSinger: name => name }, './album': {},
})
const account = { userid: '123', t3: 'test-only', uname3: '%E6%B5%8B%E8%AF%95', other: 'ignored', logintype: 'invalid;value' }
const song = id => ({
  id, name: '歌曲' + id, artist: '歌手', album: '专辑', duration: '125',
  N_MINFO: 'level:standard,bitrate:128,format:mp3,size:1M',
})
const detail = (...ids) => ({ result: 'ok', title: '原歌单名', total: ids.length, musiclist: ids.map(song) })
const params = { source: 'kw', text: '456', listName: '', target: 'new' }

function fixture(handler) {
  const requests = [], writes = [], cancelled = []
  const bridge = {
    async getKuwoPlaylistPage(id, url, cookie) {
      const { origin, pathname, searchParams: query } = new URL(url)
      requests.push({ id, origin, pathname, query, cookie })
      return JSON.stringify(await handler(Number(query.get('pn'))))
    },
    cancelKuwoPlaylistPage(id) { cancelled.push(id) },
  }
  const native = { NativeModules: { MusicCredentialModule: bridge } }
  const cookies = load('core/musicAccount/cookies.ts', { 'react-native': native, './qqCredentials': {}, './qqImportedSession': {} })
  const kw = load('core/musicAccount/kuwo.ts', {
    'react-native': native, '@/utils': utils, '@/utils/musicSdk/kw/songList': songList, './cookies': cookies,
  })
  const importer = load('screens/Home/Views/Mylist/importPlaylist.ts', {
    '@/config/constant': {}, '@/core/list': { createList: async data => { writes.push(data) } },
    '@/core/songlist': {}, '@/core/musicAccount/kuwo': kw, '@/store/setting/state': {}, '@/utils': utils, '@/utils/musicSdk/bi': {},
  })
  return { ...kw, ...importer, requests, writes, cancelled }
}

function webSession(api, site, saved) {
  const native = { NativeModules: {
    UtilsModule: { getWebCookie: async url => url.startsWith('https://nplserver.') ? api : url === 'https://www.kuwo.cn/' ? site : null },
    MusicCredentialModule: { getKuwoAccount: async () => saved && JSON.stringify(saved) },
  } }
  return load('core/musicAccount/cookies.ts', { 'react-native': native, './qqCredentials': {}, './qqImportedSession': {} })
}

test('酷我回调只在会话一致时补账号资料，官网私有凭证不转发到歌单服务', async () => {
  const site = 'userid=123; t3=shared; sid=private; uname3=Owner; other=private'
  const web = webSession('t3=shared', site, { userid: '123', sid: '0' })
  const cookies = await web.getProviderCookies('kw')
  assert.deepEqual({ ...cookies }, { userid: '123', t3: 'shared', uname3: 'Owner' })
  const h = fixture(() => ({ result: 'ok', uid: '123', plist: [] }))
  assert.equal((await h.verifyKuwoCookie(cookies)).nickname, 'Owner')
  assert.equal(h.requests[0].cookie, 'userid=123; t3=shared')
  for (const api of ['t3=different', 't3kwid=device', '']) {
    const incomplete = webSession(api, site)
    assert.equal(h.isKuwoCookieValid(await incomplete.getProviderCookies('kw')), false)
    assert.equal(await incomplete.getKuwoLoginStage(), 'site_only')
  }
  assert.equal(await webSession('', '').getKuwoLoginStage(), 'waiting')
  const other = await webSession('userid=456; t3=shared', site).getProviderCookies('kw')
  assert.equal(other.userid, '456')
  assert.equal(other.uname3, undefined)
})

function accountFixture() {
  const state = { site: '', api: '', calls: [], error: '' }
  const native = { NativeModules: {
    UtilsModule: { getWebCookie: async url => url.startsWith('https://nplserver.') ? state.api : url === 'https://www.kuwo.cn/' ? state.site : '' },
    MusicCredentialModule: { getKuwoPlaylistPage: async (id, url, cookie) => {
      const target = new URL(url)
      const query = target.searchParams
      state.calls.push({ cookie, uid: query.get('uid'), protocol: target.protocol })
      if (state.error) throw { code: state.error }
      return JSON.stringify(query.get('op') === 'getlistbyuid'
        ? { result: 'ok', uid: query.get('uid'), total: 1, plist: [{ id: '456', title: '我的歌单', musicnum: 1 }] }
        : detail(7))
    } },
  } }
  const deps = {
    'react-native': native, './qqCredentials': {}, './qqImportedSession': {}, './kugou': {}, './bilibili': {},
    '@/utils': utils, '@/utils/musicSdk/kw/songList': songList, '@/utils/musicSdk/bi': {},
    '@/utils/qqAccountCatalog': {}, '@/utils/qqPlaylistTarget': {},
    '@/utils/musicSdk/tx/songList': {}, '@/utils/musicSdk/wy/songList': {}, '@/utils/musicSdk/kg/songList': {},
    './requests': { fail: code => { throw new Error(code) } },
  }
  for (const name of ['cookies', 'kuwo', 'verify', 'profile', 'playlists']) deps['./' + name] = load('core/musicAccount/' + name + '.ts', deps)
  return { state, ...deps['./profile'], ...deps['./verify'], ...deps['./playlists'] }
}

test('酷我官网单域登录可读公开目录和详情，账号切换后原会话失效', async () => {
  const h = accountFixture()
  h.state.site = 'userid=123; t3=private-site; uname3=Test'
  const profile = await h.getMusicAccountProfile('kw')
  assert.equal(profile.webOnly, true)
  assert.equal(profile.displayName, 'Test')
  assert.equal(await h.verifyMusicAccountConnection('kw'), false)
  const session = await h.openPlaylistSession('kw')
  assert.equal(session.owner, '123')
  assert.deepEqual(Object.keys(session.cookies), [])
  const [row] = await h.getAccountPlaylists(session)
  assert.equal(row.id, '456')
  const [track] = await h.getAccountPlaylistTracks(session, row.id)
  assert.equal(track.id, 'kw_7')
  assert.equal(h.state.calls[0].uid, '123')
  assert.ok(h.state.calls.every(call => call.protocol === 'https:' && !call.cookie))
  h.state.site = 'userid=789; t3=private-other'
  await assert.rejects(h.assertPlaylistSession(session), /account_changed/)
  h.state.site = 'userid=789; t3kwid=device'
  assert.equal((await h.getMusicAccountProfile('kw')).connected, false)
  await assert.rejects(h.openPlaylistSession('kw'), /login_required/)
})

test('酷我网页已登录时服务暂不可用可恢复，显式失效、跨账号不降级为网页登录', async () => {
  const h = accountFixture()
  h.state.site = h.state.api = 'userid=123; sid=shared'
  h.state.error = 'network'
  assert.equal((await h.getMusicAccountProfile('kw', true)).webOnly, true)
  assert.equal(await h.verifyMusicAccountConnection('kw'), false)
  h.state.error = ''
  assert.equal(await h.verifyMusicAccountConnection('kw', true), true)
  assert.equal((await h.getMusicAccountProfile('kw')).webOnly, undefined)
  h.state.error = 'login_required'
  assert.equal((await h.getMusicAccountProfile('kw', true)).issue, 'expired')
  h.state.api = 'userid=456'
  assert.equal((await h.getMusicAccountProfile('kw', true)).connected, false)
})

test('酷我登录要求有效 UID 和会话，只向指定 HTTPS 接口传递必要凭据', async () => {
  const h = fixture(() => ({ result: 'ok', uid: '123', plist: [] }))
  for (const cookies of [{}, { userid: '123' }, { uid: '123', sid: '0' }, { uid: '123', websid: 'a;b' }, { uid: '0', t3: 'x' }]) {
    assert.equal(h.isKuwoCookieValid(cookies), false)
    await assert.rejects(h.verifyKuwoCookie(cookies), /login_required/)
  }
  assert.equal(h.requests.length, 0)
  for (const field of ['t3', 'sid', 'websid']) assert.ok(h.isKuwoCookieValid({ uid: '123', [field]: 'test-only' }))
  const info = await h.verifyKuwoCookie(account)
  assert.equal(info.nickname, '测试')
  const { origin, pathname, query, cookie } = h.requests[0]
  assert.equal(origin + pathname, 'https://nplserver.kuwo.cn/pl.svc')
  assert.equal(query.get('op'), 'getlistbyuid')
  assert.equal(query.get('uid'), '123')
  assert.equal(query.get('rn'), '1')
  assert.equal(cookie, 'userid=123; t3=test-only')
  await assert.rejects(fixture(() => ({ result: 'ok', uid: '999', plist: [] })).verifyKuwoCookie(account), /account_changed/)
  await assert.rejects(fixture(() => ({ result: 'ok' })).verifyKuwoCookie(account), /unavailable/)
  for (const code of ['login_required', 'network', 'restricted']) {
    await assert.rejects(fixture(() => { throw { code } }).verifyKuwoCookie(account), new RegExp(code))
  }
})

test('酷我账号目录按页读取并区分自建和喜欢，兼容没有 total 的单页目录', async () => {
  const catalogue = pn => ({ result: 'ok', pn, total: '2', plist: [{ id: pn + 1, title: '歌单', type: pn ? 'MYFAVORITE' : 'NORMAL' }] })
  const h = fixture(catalogue)
  const lists = await h.fetchKuwoUserPlaylists(account)
  assert.deepEqual(Array.from(lists, row => [row.id, row.kind]), [['1', 'created'], ['2', 'favorite']])
  assert.deepEqual(h.requests.map(req => req.query.get('pn')), ['0', '1'])
  assert.ok(h.requests.every(req => req.cookie === 'userid=123; t3=test-only'))
  const legacy = { ...catalogue(0), total: undefined }
  assert.equal((await fixture(() => legacy).fetchKuwoUserPlaylists(account)).length, 1)
  await assert.rejects(fixture(() => ({ ...legacy, uid: 999 })).fetchKuwoUserPlaylists(account), /account_changed/)
  await assert.rejects(fixture(() => ({ ...legacy, hasMore: true })).fetchKuwoUserPlaylists(account), /incomplete/)
  await assert.rejects(fixture(pn => ({ ...catalogue(0), pn })).fetchKuwoUserPlaylists(account), /incomplete/)
})

test('酷我公开导入不带账号或分享参数，按原顺序保留原名、歌单 ID 和音质', async () => {
  const h = fixture(pn => ({ ...detail(pn ? 2 : 1), pn, total: '2', title: pn ? '' : '原歌单名' }))
  const progress = []
  const result = await h.importExternalPlaylist({ ...params, text: '分享 https://www.kuwo.cn/playlist_detail/456?extra=ignored。' },
    ({ stage, current, total }) => progress.push([stage, current, total]))
  assert.equal(result.listName, '原歌单名')
  assert.deepEqual(progress, [['fetch', 1, 2], ['fetch', 2, 2], ['save', 0, 2], ['save', 2, 2]])
  assert.deepEqual(h.requests.map(req => req.query.get('pn')), ['0', '1'])
  for (const { query, cookie } of h.requests) {
    assert.equal(query.get('op'), 'getlistinfo')
    assert.equal(query.get('pid'), '456')
    assert.ok(!query.has('extra') && !query.has('uid'))
    assert.equal(cookie, '')
  }
  const [list] = h.writes
  assert.equal(list.source, 'kw')
  assert.equal(list.sourceListId, '456')
  assert.equal(list.name, '原歌单名')
  assert.deepEqual(Array.from(list.list, item => item.id), ['kw_1', 'kw_2'])
  assert.equal(list.list[0].meta._qualitys['128k'].size, '1M')
  for (const text of ['456', 'https://m.kuwo.cn/h5app/playlist/456', 'https://kuwo.cn/share?playlistId=456', 'https://kuwo.cn/share?pid=456']) {
    await h.importExternalPlaylist({ ...params, text, listName: '自定义' })
    assert.equal(h.writes.at(-1).sourceListId, '456')
    assert.equal(h.writes.at(-1).name, '自定义')
  }
})

test('酷我拒绝跨域、其他服务、账号绑定 ID 和歧义链接，不发请求', async () => {
  const h = fixture(() => detail(1))
  for (const text of [
    'account:123:456', 'https://kuwo.cn.example.org/playlist/456', 'https://kuwo.cn@other.test/?pid=456',
    'https://www.kuwo.cn/?pid=456z', 'https://h5app.kuwo.cn/m/bodian/collection.html?playlistId=456',
    'https://kuwo.cn/playlist/456?pid=789', 'https://kuwo.cn/share?pid=456&playlistId=789',
  ]) await assert.rejects(h.importExternalPlaylist({ ...params, text }), { code: 'invalid_link' }, text)
  assert.equal(h.requests.length, 0)
  assert.equal(h.writes.length, 0)
})

test('酷我重页、空页、总数漂移、错页、错歌单和无效曲目均不落盘', async () => {
  const last = { ...detail(2), total: 2 }
  for (const bad of [
    { ...detail(1), total: 2 }, { ...detail(), total: 2 }, { ...last, total: 3 }, { ...last, total: null },
    { ...last, total: [2] }, { ...last, pn: 3 }, { ...last, id: 789 }, { ...last, more: '1' },
    { ...detail(undefined), total: 2 }, { ...last, musiclist: [{ id: 2, name: ' ' }] },
  ]) {
    const h = fixture(pn => pn ? bad : { ...detail(1), total: 2 })
    await assert.rejects(h.importExternalPlaylist(params), { code: 'playlist_incomplete' }, JSON.stringify(bad))
    assert.equal(h.writes.length, 0)
  }
  await assert.rejects(fixture(() => detail()).getKuwoPlaylistDetail('456', account), /incomplete/)
})

test('酷我取消在途请求只中止对应原生任务，导入取消后不继续翻页或保存', async () => {
  const controller = new AbortController()
  const h = fixture(() => { controller.abort(); return detail(1) })
  await assert.rejects(h.getKuwoPlaylistDetail('456', account, controller.signal), /cancelled/)
  assert.deepEqual(h.cancelled, [h.requests[0].id])
  await assert.rejects(h.getKuwoPlaylistDetail('456', account, controller.signal), /cancelled/)
  assert.equal(h.requests.length, 1)
  for (const total of [1, 2]) {
    const f = fixture(() => ({ ...detail(1), total }))
    let cancelled = false
    await assert.rejects(f.importExternalPlaylist(params, () => { cancelled = true }, () => cancelled), { code: 'cancelled' })
    assert.equal(f.requests.length, 1)
    assert.equal(f.writes.length, 0)
  }
})
