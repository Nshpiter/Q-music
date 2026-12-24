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

function createFavoriteAlbumsFixture() {
  let persistedStore = {}
  const accountListeners = new Set()
  const favoriteAlbums = load('core/musicAccount/favoriteAlbums.ts', {
    '@/utils/qqAccountCatalog': qqCatalog,
    '@/utils/data': {
      getAccountFavoriteAlbumsStore: async() => JSON.parse(JSON.stringify(persistedStore)),
      saveAccountFavoriteAlbumsBucket: async(bucketKey, bucket) => {
        persistedStore = { ...persistedStore, [bucketKey]: JSON.parse(JSON.stringify(bucket)) }
        return persistedStore
      },
    },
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
