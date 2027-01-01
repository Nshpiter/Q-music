const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// 实际运行主进程分页、酷我曲目转换及本地合并；只有登录、请求、IPC 与磁盘使用夹具。
function load(file, dependencies = {}) {
  const context = { exports: {}, Error, URL, require: id => {
    assert.ok(id in dependencies, id)
    return dependencies[id]
  } }
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8')
  const script = file.endsWith('.vue') ? require('@vue/compiler-sfc').parse(source).descriptor.script.content : source
  vm.runInNewContext(ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText, context)
  return context.exports
}

const plain = value => JSON.parse(JSON.stringify(value))
const song = id => ({ id, name: '歌曲' + id, artist: '歌手', album: '专辑', duration: '123', N_MINFO: 'level:standard,bitrate:128,format:mp3,size:1M' })
const detail = (...ids) => ({ result: 'ok', title: '测试歌单', total: ids.length, musiclist: ids.map(song) })
const utils = load('common/utils/tools.ts')
const merge = load('common/utils/playlistMerge.ts')
const kw = load('renderer/utils/musicSdk/kw/songList.js', {
  '../../request': {}, '../../index': { formatPlayTime: () => '02:03', decodeName: v => v },
  './util': { formatSinger: v => v }, './album': {},
}).default
function fixture(handler, owner = '123') {
  const calls = [], writes = []
  const session = { uid: owner }
  const main = load('main/modules/winMain/kuwoPlaylists.ts', { './kuwoAccount': {
    readKuwoSession: async() => session.uid ? session : null,
    requestKuwoJson: async(url, uid) => {
      const { protocol, hostname, searchParams } = new URL(url)
      assert.equal(protocol, 'https:')
      assert.equal(hostname, 'nplserver.kuwo.cn')
      const page = Number(searchParams.get('pn'))
      calls.push([uid, searchParams.get('op'), searchParams.get('pid'), page])
      return handler(page, session)
    },
  } })
  const userLists = []
  const settings = {}
  const data = {
    getListUpdateInfo: async() => settings,
    setListSourceAccount: async(id, accountId) => { settings[id].sourceAccountId = accountId },
    setListSourceSnapshot: async(id, snapshot) => { (settings[id] ??= {}).sourceSnapshot = snapshot },
    setListUpdateTime: async(id, time) => { settings[id].updateTime = time },
  }
  const actions = {
    createUserList: async data => { writes.push(data); userLists.push(data) },
    overwriteListMusics: async data => { writes.push(data) },
    setFetchingListStatus() {},
    getListMusics: async id => userLists.find(list => list.id === id)?.list ?? [],
  }
  const deps = {
    '@renderer/utils/data': data, '@common/utils/playlistMerge': merge,
    '@renderer/utils/musicSdk/bi': {}, '@renderer/store/songList/action': {},
    '@renderer/utils': { ...utils, filterMusicList: list => list },
  }
  const importer = load('renderer/views/List/MyList/importPlaylist.ts', {
    ...deps, '@common/constants': {}, '@renderer/store/list/action': actions, '@renderer/store/list/state': { userLists },
    '@renderer/utils/musicSdk': { kw: { songList: kw } }, '@renderer/utils/musicSdk/wy/musicDetail': {},
    '@renderer/utils/musicSdk/tx/musicInfo': {}, '@common/utils/qqPlaylist': {},
    '@renderer/utils/ipc': { getMusicAccountPlaylistDetail: async(provider, id) => ({
      provider, id, status: 'available', ...await main.getKuwoPlaylistDetail(id),
    }) },
  })
  const sync = load('renderer/store/list/syncSourceList.ts', {
    ...deps, './action': actions, './state': { userLists },
    '@renderer/store/leaderboard/action': {}, '@common/utils/vueTools': { reactive: v => v },
    '@common/utils/accountFailure': { accountFailureKind: () => null },
    '@renderer/views/List/MyList/importPlaylist': importer,
  }).default
  return { ...main, ...importer, sync, userLists, settings, session, calls, writes }
}

test('酷我目录按 0 起始分页，喜欢与创建的歌单均绑定账号', async() => {
  const h = fixture(pn => ({ result: 'ok', pn, total: '2', plist: [{ id: pn + 1, title: '歌单', musicnum: '8', type: pn ? 'MYFAVORITE' : 'NORMAL' }] }))
  const lists = await h.getKuwoPlaylists()
  assert.deepEqual(plain(lists.map(item => [item.id, item.kind, item.trackCount])), [['account:123:1', 'created', 8], ['account:123:2', 'favorite', 8]])
  assert.deepEqual(h.calls, [['123', 'getlistbyuid', null, 0], ['123', 'getlistbyuid', null, 1]])
  await assert.rejects(fixture(() => ({ result: 'ok', total: 2, plist: [{ id: 7, title: '重复' }] })).getKuwoPlaylists(), /playlist_incomplete/)
  const legacy = { result: 'ok', plist: [{ id: '70', title: '单页目录' }] }
  assert.equal((await fixture(() => legacy).getKuwoPlaylists())[0].id, 'account:123:70')
  await assert.rejects(fixture(() => ({ ...legacy, more: true })).getKuwoPlaylists(), /playlist_incomplete/)
  await assert.rejects(fixture(() => ({ ...legacy, uid: '999' })).getKuwoPlaylists(), /account_changed/)
})

test('酷我公开链接拒绝跨平台或歧义链接，导入与更新不要求账号，不保存分享参数', async() => {
  const h = fixture(() => detail(1, 2), null)
  for (const link of ['567', 'https://m.kuwo.cn/h5app/playlist/567?x=1', 'https://kuwo.cn/share?playlistId=567', '分享 https://www.kuwo.cn/playlist_detail/567。']) {
    assert.equal(h.parseKuwoPlaylistLink(link), '567')
  }
  for (const link of ['account:123:567', 'https://kuwo.cn.example.org/playlist/567', 'https://kuwo.cn/playlist/567?pid=3', 'https://www.kuwo.cn/?pid=3z', 'https://h5app.kuwo.cn/m/bodian/collection.html?playlistId=123']) {
    assert.throws(() => h.parseKuwoPlaylistLink(link), /invalid_link/)
  }
  const result = await h.importExternalPlaylist({ source: 'kw', text: 'https://www.kuwo.cn/share?pid=567&extra=unneeded', target: 'new' })
  assert.equal(result.listName, '测试歌单')
  assert.equal(h.writes[0].sourceListId, '567')
  assert.deepEqual(plain(h.writes[0].list.map(item => item.id)), ['kw_1', 'kw_2'])
  assert.equal(h.writes[0].list[0].meta.songId, 1)
  assert.equal(h.writes[0].list[0].meta._qualitys['128k'].size, '1M')
  await h.sync(h.writes[0])
  assert.deepEqual(h.calls, [[null, 'getlistinfo', '567', 0], [null, 'getlistinfo', '567', 0]])
})

test('酷我弹窗从账号切换到链接保留平台，未起名时沿用歌单名', async t => {
  const h = fixture(() => detail(1, 2))
  const vue = require('vue')
  const component = load('renderer/views/List/MyList/components/ExternalImportModal.vue', {
    '@common/utils/vueTools': vue, '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/utils/ipc': {
      getMusicAccountStatus: async() => ({ kw: true, accounts: { kw: { hasSession: true } } }),
      getMusicAccountPlaylists: async() => ({ status: 'available', playlists: [{ id: 'account:123:456' }] }),
    },
    '@renderer/store/list/state': {}, '@renderer/plugins/Dialog': { dialog: async() => {} },
    '../importPlaylist': h, '@common/utils/accountFailure': {},
    '@renderer/components/common/SourceIcon.vue': {}, '@renderer/components/common/KugouVerifyButton.vue': {},
  })
  const props = vue.reactive({ visible: false, initialProvider: 'kw' })
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const modal = scope.run(() => component.default.setup(props, { emit() {} }))
  props.visible = true
  await new Promise(setImmediate)
  assert.equal(modal.selectedAccountPlaylist.value.id, 'account:123:456')
  modal.mode.value = 'link'
  await vue.nextTick()
  assert.equal(modal.source.value, 'kw')
  modal.text.value = '567'
  await modal.handleSubmit()
  assert.equal(h.writes[0].name, '测试歌单')
  assert.equal(h.writes[0].sourceListId, '567')
})

test('安卓格式酷我歌单在 PC 拉取全量后保留本地增补，更新过程中退出或换号不写盘', async() => {
  const h = fixture(pn => ({ ...detail(pn ? 2 : 1), total: 2 }))
  const playlist = { id: 'account:123:456', name: '测试', accountId: '123' }
  await h.importAccountPlaylist({ provider: 'kw', playlist, target: 'new' })
  assert.deepEqual(h.calls, [['123', 'getlistinfo', '456', 0], ['123', 'getlistinfo', '456', 1]])
  const target = h.writes[0]
  assert.equal(target.sourceListId, playlist.id)
  target.list.push({ id: 'mine', source: 'local' })
  await h.sync(target)
  assert.deepEqual(plain(h.writes[1].musicInfos.map(t => t.id)), ['kw_1', 'kw_2', 'mine'])
  h.session.uid = '777'
  await assert.rejects(h.sync(target), /account_changed/)
  h.session.uid = null
  await assert.rejects(h.sync(target), /login_required/)
  assert.equal(h.writes.length, 2)
  const changed = fixture((_, session) => { session.uid = '678'; return detail(3) })
  await assert.rejects(changed.importAccountPlaylist({ provider: 'kw', playlist, target: 'new' }), /account_changed/)
  assert.equal(changed.writes.length, 0)
})

test('酷我重页、缺页、伪空、总数变化和缺曲目 ID 不覆盖原列表和快照', async() => {
  const lastPage = { ...detail(2), total: 2 }
  for (const bad of [
    { ...detail(1), total: 2 }, { ...detail(), total: 2 }, { ...lastPage, total: null }, { ...lastPage, pn: 4 },
    { ...detail(undefined), total: 2 }, { ...lastPage, total: 3 }, { ...lastPage, hasMore: true }, { ...lastPage, id: '789' },
  ]) {
    const h = fixture(pn => pn ? bad : { ...detail(1), total: 2 })
    const target = { id: 'local', source: 'kw', sourceListId: 'account:123:456' }
    h.userLists.push(target)
    await assert.rejects(h.sync(target), /playlist_incomplete/)
    assert.equal(h.writes.length, 0)
    assert.deepEqual(h.settings, {})
  }
  await assert.rejects(fixture(() => detail()).getKuwoPlaylistDetail('456'), /playlist_incomplete/)
})
