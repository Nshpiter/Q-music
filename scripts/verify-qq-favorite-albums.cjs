// 离线回归：真实 QQ 收藏专辑目录、请求封装、凭证归一化与按勾选分桶持久化保护，网络和存储使用夹具。
const test = require('node:test')
const assert = require('node:assert/strict')
const harness = require('./verify-account-playlists.cjs')

const { load, requests, cookies, qq, wy, utils, setHandler, setCookie } = harness
const qqCredentials = load('core/musicAccount/qqCredentials.ts', {})
const qqCatalog = load('utils/qqAccountCatalog.ts', {})
const playlists = load('core/musicAccount/playlists.ts', {
  './requests': requests,
  './cookies': cookies,
  './bilibili': { assertBilibiliSession: async() => {}, requireBilibiliSession: async() => null, saveBilibiliSession: async s => s },
  '@/utils/musicSdk/bi': { bilibiliClient: {} },
  '@/utils/musicSdk/tx/songList': qq,
  '@/utils/musicSdk/wy/songList': wy,
  '@/utils': utils,
})

function createFavoriteAlbumsFixture(storage = {}) {
  let persistedStore = {}
  const accountListeners = new Set()
  const data = load('utils/data.ts', {
    '@/plugins/storage': {
      getData: async() => {
        if (storage.beforeRead) await storage.beforeRead()
        return JSON.parse(JSON.stringify(persistedStore))
      },
      writeAtomicData: async([[key, store]]) => {
        assert.equal(key, '@account_favorite_albums')
        if (storage.beforeWrite) await storage.beforeWrite()
        persistedStore = JSON.parse(JSON.stringify(store))
      },
    },
    '@/config/constant': { storageDataPrefix: { accountFavoriteAlbums: '@account_favorite_albums' }, NAV_MENUS: [] },
    './common': { throttle: fn => fn },
    './userApiImport': {},
  })
  const favoriteAlbums = load('core/musicAccount/favoriteAlbums.ts', {
    '@/utils/qqAccountCatalog': qqCatalog,
    '@/utils/data': data,
    './cookies': cookies,
    './qqCredentials': qqCredentials,
    './playlists': playlists,
    './profile': {
      subscribeMusicAccountChange: listener => {
        accountListeners.add(listener)
        return () => { accountListeners.delete(listener) }
      },
    },
    './requests': requests,
  })
  return {
    api: favoriteAlbums,
    getStore: () => persistedStore,
    notifyAccountChange: provider => { for (const listener of accountListeners) listener(provider) },
  }
}

function pause() {
  let resume
  let markStarted
  const started = new Promise(resolve => { markStarted = resolve })
  const blocked = new Promise(resolve => { resume = resolve })
  return { started, resume, wait: () => { markStarted(); return blocked } }
}

async function prepareAlbums(storage = {}) {
  const fixture = createFavoriteAlbumsFixture(storage)
  setCookie('uin=123456; qqmusic_key=test-key')
  setHandler(url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    return { code: 0, data: { totalalbum: 3, albumlist: ['A', 'B', 'C'].map(id => ({ albummid: id, albumname: id })) } }
  })
  const session = await playlists.openPlaylistSession('tx')
  const albums = await fixture.api.getQQFavoriteAlbums(session)
  await fixture.api.importQQFavoriteAlbums(session, albums.slice(0, 2))
  return { ...fixture, albums, session }
}

test('刷新写入中同时移出与导入，最终集合以队列内最新数据为准', async() => {
  const storage = {}
  const { api, getStore, session, albums } = await prepareAlbums(storage)
  const write = pause()
  storage.beforeWrite = write.wait
  const refresh = api.refreshQQFavoriteAlbums({ force: true })
  await write.started
  const remove = api.removeQQFavoriteAlbum(albums[0])
  const add = api.importQQFavoriteAlbums(session, [albums[2]])
  await new Promise(resolve => setImmediate(resolve))
  write.resume()
  await Promise.all([refresh, remove, add])
  assert.equal(getStore()['tx:qq:2:123456'].albums.map(item => item.albumId).join(','), 'B,C')
  assert.equal(api.getQQFavoriteAlbumsState().albums.map(item => item.albumId).join(','), 'B,C')
})

test('读取本地记录失败不能当成空集合写回，后续重试不受阻', async() => {
  const storage = {}
  const { api, getStore, session, albums } = await prepareAlbums(storage)
  storage.beforeRead = () => { throw new Error('disk') }
  await assert.rejects(api.importQQFavoriteAlbums(session, [albums[2]]), /disk/)
  assert.equal(getStore()['tx:qq:2:123456'].albums.length, 2)
  storage.beforeRead = null
  assert.equal((await api.importQQFavoriteAlbums(session, [albums[2]])).total, 3)
})

test('旧账号刷新迟到不影响当前账号，旧详情不能移出当前账号的同名专辑', async() => {
  const { api, notifyAccountChange, albums } = await prepareAlbums()
  const response = pause()
  setHandler(async url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    await response.wait()
    return { code: 0, data: { totalalbum: 1, albumlist: [{ albummid: 'A', albumname: 'A' }] } }
  })
  const old = api.refreshQQFavoriteAlbums({ force: true })
  await response.started
  setCookie('login_type=2; wxuin=222222; qqmusic_key=W_Xtest-wx-b')
  notifyAccountChange('tx')
  await api.hydrateQQFavoriteAlbums()
  const next = await playlists.openPlaylistSession('tx')
  await api.importQQFavoriteAlbums(next, [{ albumId: 'A', name: '新账号的同名专辑' }])
  response.resume()
  assert.equal((await old).length, 0, '旧账号刷新不得读取新账号目录')
  await assert.rejects(api.removeQQFavoriteAlbum(albums[0]), /account_changed/)
  const current = api.getQQFavoriteAlbumsState()
  assert.equal(current.accountId, 'qq:1:222222')
  assert.equal(current.albums[0].name, '新账号的同名专辑')
  assert.equal(current.needsLogin, false)
  assert.equal(current.error, '')
})

test('翻页中切换账号立即停止，旧勾选不能在新账号下误报导入或移出成功', async() => {
  const { api, session, albums, getStore } = await prepareAlbums()
  let pages = 0
  setHandler(url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    pages++
    setCookie('uin=654321; qqmusic_key=test-next')
    return { code: 0, data: { totalalbum: 2, albumlist: [{ albummid: 'A', albumname: 'A' }] } }
  })
  await assert.rejects(api.getQQFavoriteAlbums(session), /account_changed/)
  assert.equal(pages, 1)
  await assert.rejects(api.removeQQFavoriteAlbum(albums[0]), /account_changed/)
  const next = await playlists.openPlaylistSession('tx')
  await assert.rejects(api.importQQFavoriteAlbums(next, albums), /account_changed/)
  assert.equal(getStore()['tx:qq:2:123456'].albums.length, 2)
  assert.equal(getStore()['tx:qq:2:654321'], undefined)
})

test('导入落盘期间退出，不得恢复旧账号显示状态', async() => {
  const storage = {}
  const { api, notifyAccountChange, session, albums } = await prepareAlbums(storage)
  const write = pause()
  storage.beforeWrite = write.wait
  const pending = api.importQQFavoriteAlbums(session, [albums[2]])
  await write.started
  setCookie('')
  notifyAccountChange('tx')
  await api.hydrateQQFavoriteAlbums()
  write.resume()
  await assert.rejects(pending, /account_changed/)
  assert.equal(api.getQQFavoriteAlbumsState().connected, false)
  assert.equal(api.getQQFavoriteAlbumsState().albums.length, 0)
})

test('查看专辑对未挂载及已打开的歌单页各投递一次，不误选普通歌单', () => {
  const tabs = []
  const lists = []
  const events = []
  const nav = load('screens/Home/Views/Mylist/openPlaylist.ts', {
    '@/core/common': { setNavActiveId: id => tabs.push(id) },
    '@/core/list': { setActiveList: id => lists.push(id) },
  })
  nav.openFavoriteAlbumsInTab()
  const unsubscribe = nav.subscribeOpenLibrary(target => events.push(target.type))
  nav.openFavoriteAlbumsInTab()
  nav.openPlaylistInTab('someId')
  unsubscribe()
  nav.subscribeOpenLibrary(() => assert.fail('不应再次消费已处理请求'))
  assert.deepEqual(tabs, ['nav_songlist', 'nav_songlist', 'nav_songlist'])
  assert.deepEqual(lists, ['someId'])
  assert.deepEqual(events, ['favoriteAlbums', 'favoriteAlbums', 'playlist'])
})

test('QQ 收藏专辑主接口分页读取、字段映射与封面补全，不触发网页回退', async() => {
  const { api } = createFavoriteAlbumsFixture()
  const offsets = []
  setCookie('uin=123456; qqmusic_key=test-key; skey=test-web-key')
  setHandler((url, init) => {
    if (url.includes('profile_homepage')) return { code: 0, data: { creator: { encrypt_uin: 'euin_123' } } }
    if (url.includes('musicu.fcg')) {
      const body = JSON.parse(init.body)
      assert.equal(body.favoriteAlbums.module, 'music.musicasset.AlbumFavRead')
      assert.equal(body.favoriteAlbums.method, 'CgiGetAlbumFavInfo')
      assert.equal(body.favoriteAlbums.param.euin, 'euin_123')
      const offset = body.favoriteAlbums.param.offset
      offsets.push(offset)
      const count = Math.min(100, 205 - offset)
      return {
        code: 0,
        favoriteAlbums: {
          code: 0,
          data: {
            total: 205,
            hasmore: offset < 200 ? 1 : 0,
            v_list: Array.from({ length: count }, (_, i) => ({
              id: 5000 + offset + i,
              mid: `00albumMid${offset + i}`,
              pmid: `00picMid${offset + i}`,
              name: `收藏专辑 ${offset + i}`,
              v_singer: [{ name: '周杰伦' }, { name: '方文山' }],
              songnum: 12,
              pubtime: 1609459200,
            })),
          },
        },
      }
    }
    throw new Error('must not fall back to web endpoint')
  })

  const session = await playlists.openPlaylistSession('tx')
  const albums = await api.getQQFavoriteAlbums(session)
  assert.deepEqual(offsets, [0, 100, 200])
  assert.equal(albums.length, 205)
  assert.equal(albums[0].key, 'tx:qq:2:123456:00albumMid0')
  assert.equal(albums[0].albumId, '00albumMid0')
  assert.equal(albums[0].name, '收藏专辑 0')
  assert.equal(albums[0].singer, '周杰伦、方文山')
  assert.equal(albums[0].pic, 'https://y.gtimg.cn/music/photo_new/T002R500x500M00000picMid0.jpg')
  assert.equal(albums[0].count, 12)
  assert.equal(albums[0].date, '2021-01-01')

  const browseAlbum = api.toBrowseAlbum(albums[0])
  assert.deepEqual({ ...browseAlbum }, {
    id: '00albumMid0',
    source: 'tx',
    name: '收藏专辑 0',
    singer: '周杰伦、方文山',
    pic: 'https://y.gtimg.cn/music/photo_new/T002R500x500M00000picMid0.jpg',
    count: 12,
    date: '2021-01-01',
  })
})

test('主接口只给总数或使用 has_more 时，按实际已收条数继续翻页', async() => {
  for (const pages of [[{ total: 3 }, {}], [{ has_more: '1' }, { has_more: '0' }]]) {
    const offsets = []
    const albums = await qqCatalog.getQQFavoriteAlbumsCatalog('euin', async(name, module, method, { offset }) => {
      offsets.push(offset)
      const ids = offset === 0 ? ['A', 'B'] : ['C']
      return { ...pages[offsets.length - 1], v_list: ids.map(mid => ({ mid, name: mid })) }
    })
    assert.deepEqual(offsets, [0, 2])
    assert.equal(albums.map(item => item.albumId).join(','), 'A,B,C')
  }
})

test('分页标记与总数冲突、空页、重复页不得悄悄截断收藏目录', async() => {
  const album = { mid: 'A', name: 'A' }
  for (const page of [
    { total: 2, has_more: 0, v_list: [album] },
    { total: 1, hasmore: 1, v_list: [album] },
    { total: 2, v_list: [] },
    { total: 2, v_list: [album] },
    { total: 1, v_list: [null] },
  ]) {
    await assert.rejects(qqCatalog.getQQFavoriteAlbumsCatalog('euin', async() => page), /incomplete/)
  }
})

test('QQ 缺少 encrypt_uin 或主接口中途失败时从零回退到官网 reqtype=2 收藏专辑接口', async() => {
  const { api } = createFavoriteAlbumsFixture()
  const webOffsets = []
  setCookie('uin=123456; qqmusic_key=test-key; skey=test-web-key')
  setHandler((url, init) => {
    if (url.includes('profile_homepage')) return { code: 0, data: { creator: { encrypt_uin: 'euin_123' } } }
    if (url.includes('musicu.fcg')) {
      const body = JSON.parse(init.body)
      if (body.favoriteAlbums.param.offset === 0) {
        return { code: 0, favoriteAlbums: { code: 0, data: { total: 2, hasmore: 1, v_list: [{ mid: '00partial', name: '半截数据' }] } } }
      }
      return { code: 0, favoriteAlbums: { code: 1306, data: {} } }
    }
    const parsed = new URL(url)
    assert.equal(parsed.origin, 'https://c.y.qq.com')
    assert.equal(parsed.pathname, '/fav/fcgi-bin/fcg_get_profile_order_asset.fcg')
    assert.equal(parsed.searchParams.get('reqtype'), '2')
    assert.equal(parsed.searchParams.get('cid'), '205360956')
    assert.equal(parsed.searchParams.get('userid'), '123456')
    const offset = Number(parsed.searchParams.get('sin'))
    assert.equal(Number(parsed.searchParams.get('ein')), offset + 99)
    webOffsets.push(offset)
    return {
      code: 0,
      data: {
        totalalbum: 2,
        has_more: 0,
        albumlist: [
          { albummid: '00webAlbum1', albumname: '范特西', singername: '周杰伦', pic: '//example.com/a1.jpg', songnum: 10, pubtime: '2001-09-14' },
          { albummid: '00webAlbum2', albumname: '叶惠美', singername: '周杰伦', songnum: 11, pubtime: '2003-07-31' },
        ],
      },
    }
  })

  const session = await playlists.openPlaylistSession('tx')
  const albums = await api.getQQFavoriteAlbums(session)
  assert.deepEqual(webOffsets, [0])
  assert.equal(albums.map(item => item.albumId).join(','), '00webAlbum1,00webAlbum2')
  assert.equal(albums[0].pic, 'https://example.com/a1.jpg')
  assert.equal(albums[1].pic, 'https://y.gtimg.cn/music/photo_new/T002R500x500M00000webAlbum2.jpg')
})

test('严格按勾选导入：未勾选专辑不会自动加入，刷新仅更新已导入专辑元数据，移出后不反弹', async() => {
  const { api, getStore } = createFavoriteAlbumsFixture()
  setCookie('login_type=1; uin=555555; qqmusic_key=test-qq-555')
  let remoteTitle = '魔杰座'
  let remoteCount = 11
  setHandler(url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    return {
      code: 0,
      data: {
        totalalbum: 2,
        albumlist: [
          { albummid: '00pick1', albumname: remoteTitle, singername: '周杰伦', songnum: remoteCount },
          { albummid: '00pick2', albumname: '不想导入的专辑', singername: '周杰伦', songnum: 12 },
        ],
      },
    }
  })

  // 未导入任何专辑时，刷新不能把远端未勾选专辑塞进本地
  const beforeImport = await api.refreshQQFavoriteAlbums({ force: true })
  assert.equal(beforeImport.length, 0)
  assert.equal(api.getQQFavoriteAlbumsState().albums.length, 0)

  // 只勾选导入第一张
  const session = await playlists.openPlaylistSession('tx')
  const remote = await api.getQQFavoriteAlbums(session)
  const imported = await api.importQQFavoriteAlbums(session, [remote[0]])
  assert.equal(imported.count, 1)
  assert.equal(api.getQQFavoriteAlbumsState().albums.map(item => item.albumId).join(','), '00pick1')

  // 手动强制刷新：仅更新已导入专辑的最新信息，绝不把未勾选的 00pick2 拉进来
  remoteTitle = '魔杰座（重制版）'
  remoteCount = 13
  const refreshed = await api.refreshQQFavoriteAlbums({ force: true })
  assert.equal(refreshed.map(item => item.albumId).join(','), '00pick1')
  assert.equal(refreshed[0].name, '魔杰座（重制版）')
  assert.equal(refreshed[0].count, 13)

  // 重复勾选导入第一张不产生重复记录
  await api.importQQFavoriteAlbums(session, [remote[0]])
  assert.equal(getStore()['tx:qq:2:555555'].albums.length, 1)

  // 本地移出后，不论被动还是主动刷新都不会把已移出的专辑自动加回
  const removed = await api.removeQQFavoriteAlbum(remote[0])
  assert.equal(removed.removed, true)
  assert.equal(api.getQQFavoriteAlbumsState().albums.length, 0)
  const afterRemoveRefresh = await api.refreshQQFavoriteAlbums({ force: true })
  assert.equal(afterRemoveRefresh.length, 0)
})

test('刷新已导入专辑遇到网络异常、登录失效或不完整响应时保留上次成功记录，不误清空', async() => {
  const { api, getStore } = createFavoriteAlbumsFixture()
  setCookie('uin=123456; qqmusic_key=test-key; skey=test-web-key')
  setHandler(url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    return {
      code: 0,
      data: {
        totalalbum: 1,
        albumlist: [{ albummid: '00keepMe', albumname: '七里香', singername: '周杰伦', songnum: 10 }],
      },
    }
  })

  const session = await playlists.openPlaylistSession('tx')
  const remote = await api.getQQFavoriteAlbums(session)
  await api.importQQFavoriteAlbums(session, remote)
  assert.equal(getStore()['tx:qq:2:123456'].albums.length, 1)

  // 1) 网络异常
  setHandler(() => { throw new Error('network') })
  await api.refreshQQFavoriteAlbums({ force: true })
  let current = api.getQQFavoriteAlbumsState()
  assert.equal(current.albums.length, 1)
  assert.equal(current.albums[0].albumId, '00keepMe')
  assert.equal(current.error, 'network')
  assert.equal(current.needsLogin, false)
  assert.equal(getStore()['tx:qq:2:123456'].albums.length, 1)

  // 2) 登录失效（104401）
  setHandler(() => ({ code: 104401 }))
  await api.refreshQQFavoriteAlbums({ force: true })
  current = api.getQQFavoriteAlbumsState()
  assert.equal(current.albums.length, 1)
  assert.equal(current.albums[0].albumId, '00keepMe')
  assert.equal(current.error, 'login_required')
  assert.equal(current.needsLogin, true)
  assert.equal(getStore()['tx:qq:2:123456'].albums.length, 1)

  // 3) 分页不完整
  setHandler(url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    return { code: 0, data: { totalalbum: 5, albumlist: [{ albummid: '00onlyOne', albumname: '残缺' }], has_more: 0 } }
  })
  await api.refreshQQFavoriteAlbums({ force: true })
  current = api.getQQFavoriteAlbumsState()
  assert.equal(current.albums.length, 1)
  assert.equal(current.albums[0].albumId, '00keepMe')
  assert.equal(current.error, 'incomplete')
  assert.equal(getStore()['tx:qq:2:123456'].albums.length, 1)
})

test('按账号与平台分桶隔离收藏记录，切换 QQ/微信账号不串号、不覆盖原账号数据', async() => {
  const { api, getStore } = createFavoriteAlbumsFixture()

  // 账号 A：QQ 登录并勾选导入账号 A 专辑
  setCookie('login_type=1; uin=111111; qqmusic_key=test-qq-a')
  setHandler(url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    return {
      code: 0,
      data: {
        totalalbum: 1,
        albumlist: [{ albummid: '00albumA', albumname: '账号A专辑', singername: '歌手A' }],
      },
    }
  })
  const sessionA = await playlists.openPlaylistSession('tx')
  await api.importQQFavoriteAlbums(sessionA, await api.getQQFavoriteAlbums(sessionA))
  assert.equal(api.getQQFavoriteAlbumsState().accountId, 'qq:2:111111')
  assert.equal(api.getQQFavoriteAlbumsState().albums.map(item => item.albumId).join(','), '00albumA')

  // 切换到账号 B：微信登录
  setCookie('login_type=2; wxuin=222222; qqmusic_key=W_Xtest-wx-b')
  await api.hydrateQQFavoriteAlbums()
  assert.equal(api.getQQFavoriteAlbumsState().accountId, 'qq:1:222222')
  assert.equal(api.getQQFavoriteAlbumsState().albums.length, 0, '切号后不能把账号 A 的专辑展示给账号 B')

  setHandler(url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    return {
      code: 0,
      data: {
        totalalbum: 1,
        albumlist: [{ albummid: '00albumB', albumname: '账号B专辑', singername: '歌手B' }],
      },
    }
  })
  const sessionB = await playlists.openPlaylistSession('tx')
  await api.importQQFavoriteAlbums(sessionB, await api.getQQFavoriteAlbums(sessionB))
  assert.equal(api.getQQFavoriteAlbumsState().albums.map(item => item.albumId).join(','), '00albumB')
  assert.equal(getStore()['tx:qq:2:111111'].albums[0].albumId, '00albumA', '账号 A 的持久化数据保留完整')
  assert.equal(getStore()['tx:qq:1:222222'].albums[0].albumId, '00albumB')

  // 切回账号 A，无需网络即可恢复账号 A 的持久化记录
  setCookie('login_type=1; uin=111111; qqmusic_key=test-qq-a')
  await api.hydrateQQFavoriteAlbums()
  assert.equal(api.getQQFavoriteAlbumsState().albums.map(item => item.albumId).join(','), '00albumA')
})

test('明确返回空收藏（totalalbum=0）被视为有效完整结果，而掉登录不触发回退', async() => {
  const { api } = createFavoriteAlbumsFixture()
  setCookie('uin=333333; qqmusic_key=test-key')
  setHandler(url => {
    if (url.includes('profile_homepage')) return { code: 1306 }
    return { code: 0, data: { totalalbum: 0, albumlist: null } }
  })
  const session = await playlists.openPlaylistSession('tx')
  const empty = await api.getQQFavoriteAlbums(session)
  assert.equal(empty.length, 0)

  let fallbackCalls = 0
  await assert.rejects(qqCatalog.getQQFavoriteAlbumsCatalog('euin', async() => {
    throw new Error('login_required')
  }, async() => {
    fallbackCalls++
    return { v_list: [], total: 0 }
  }), /login_required/)
  assert.equal(fallbackCalls, 0)
})
