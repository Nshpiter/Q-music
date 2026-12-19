const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const root = path.resolve(__dirname, '..')
const file = fs.existsSync(path.join(root, 'src/core/player/session.ts')) ? 'src/utils/bilibili.ts' : 'src/common/utils/bilibili.ts'
const context = { exports: {}, AbortController }
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file),'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context)
const { createBilibiliClient, isBilibiliMediaUrl } = context.exports
const bvid = 'BV1xx411c7mD'

function loadRenderer(relativePath, dependencies) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8')
  const script = relativePath.endsWith('.vue') ? source.split('<script>')[1].split('</script>')[0] : source
  const sandbox = { exports: {}, require: id => dependencies[id] ?? {} }
  vm.runInNewContext(ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, sandbox)
  return sandbox.exports.default
}

test('PC 已登录的 B 站进入账号导入，未登录时仍可直接导入分享链接', async() => {
  const vue = require('vue')
  for (const [initialProvider, connected, expected] of [['bi', true, 'account'], ['', true, 'account'], ['bi', false, 'link']]) {
    const component = loadRenderer('src/renderer/views/List/MyList/components/ExternalImportModal.vue', {
      '@common/utils/vueTools': vue,
      '@renderer/plugins/i18n': { useI18n: () => key => key },
      '@renderer/utils/ipc': {
        getMusicAccountStatus: async() => ({ bi: connected, accounts: { bi: { hasSession: connected } } }),
        getMusicAccountPlaylists: async provider => ({ status: 'available', playlists: [{ id: provider + '-playlist' }] }),
        loginMusicAccount: async() => ({ status: 'cancelled' }),
      },
    })
    const props = vue.reactive({ visible: false, initialProvider })
    const scope = vue.effectScope()
    const modal = scope.run(() => component.setup(props, {}))
    props.visible = true
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(modal.mode.value, expected)
    if (connected) {
      await modal.handleAccountProvider('tx')
      assert.equal(modal.accountProvider.value, 'bi')
      assert.equal(modal.selectedAccountPlaylistId.value, 'bi-playlist')
    } else assert.equal(modal.source.value, 'bi')
    scope.stop()
  }
})

test('PC 同步按导入时保存的来源区分 B 站账号、订阅合集和公开链接', async() => {
  const calls = []
  const userLists = ['account:42:1', 'account:42:season:123:2', 'ml3'].map(id => ({ id, source: 'bi', sourceListId: id }))
  const sync = loadRenderer('src/renderer/store/list/syncSourceList.ts', {
    '@common/utils/vueTools': { reactive: value => value },
    '@renderer/utils/data': { getListUpdateInfo: async() => ({}), setListSourceSnapshot() {}, setListUpdateTime() {} },
    '@common/utils/playlistMerge': { mergeSourcePlaylist: (_, list) => list, createSourceSnapshot() {} },
    './state': { userLists },
    './action': { setFetchingListStatus() {}, getListMusics: async() => [], overwriteListMusics() {} },
    '@renderer/views/List/MyList/importPlaylist': { loadAccountPlaylistMusic: async(provider, id) => { calls.push([provider, id]); return [] } },
    '@renderer/utils/musicSdk/bi': { bilibiliClient: { importCollection: async id => { calls.push(['link', id]); return { list: [] } } } },
  })
  for (const list of userLists) assert.equal(await sync(list), true)
  assert.deepEqual(calls, [['bi', 'account:42:1'], ['bi', 'account:42:season:123:2'], ['link', 'ml3']])
})

test('扫码确认与空间链接不依赖浏览器 URL API；只接受官方回调与单个凭据字段', async() => {
  const origin = 'https://passport.biligame.com/x/passport-login/web/crossDomain'
  const client = createBilibiliClient(async() => ({ code: 0, data: {
    code: 0, url: origin + '?DedeUserID=42&SESSDATA=test%2Bvalue%3D%3D&bili_jct=abc#ignored',
  } }))
  const result = await client.pollQrLogin('mock')
  assert.equal(result.status, 'connected')
  assert.equal(result.mid, '42')
  assert.equal(result.cookie, 'SESSDATA=test+value==; DedeUserID=42; bili_jct=abc')
  const { extractBilibiliAuthFromQrUrl, parseBilibiliCollection } = context.exports
  assert.equal(extractBilibiliAuthFromQrUrl('https://passport.bilibili.com.example.org/x?SESSDATA=test'), null)
  assert.equal(extractBilibiliAuthFromQrUrl(origin + '?SESSDATA=test%3Bother=oops'), null)
  assert.equal(parseBilibiliCollection('https://space.bilibili.com/42/favlist?tab=3&fid=%31%32%33#foo').id, '123')
})

test('授权成功优先使用本次登录响应头，兼容多行与 RN / Electron 合并头', async() => {
  const rows = [
    'unrelated=skip; Path=/',
    'DedeUserID=42; Expires=Wed, 09 Jun 2032 10:18:14 GMT; Path=/',
    'SESSDATA=test%2Cvalue%2Cabc%2A==; HttpOnly; Secure',
    'bili_jct=token; Path=/; SameSite=None',
  ]
  for (const value of [rows, rows.join(', '), [rows.join(', ')]]) {
    const client = createBilibiliClient(async(url, headers, signal, onSetCookie) => {
      if (url.includes('/qrcode/poll')) {
        assert.equal(headers.Cookie, undefined)
        onSetCookie(value)
        return { code: 0, data: { code: 0, url: 'https://passport.biligame.com/login?SESSDATA=other' } }
      }
      assert.match(url, /\/x\/web-interface\/nav$/)
      assert.equal(onSetCookie, undefined)
      assert.equal(headers.Cookie, 'SESSDATA=test%2Cvalue%2Cabc%2A==; DedeUserID=42; bili_jct=token')
      return { code: 0, data: { isLogin: true, mid: 42 } }
    }, { getAuthCookie: () => 'SESSDATA=old' })
    const result = await client.pollQrLogin('mock')
    assert.equal(result.mid, '42')
    assert.equal((await client.verifyQrLogin(result)).mid, '42')
  }
})

test('扫码成功只读本次凭据；过期、缺字段和未知状态分开处理', async() => {
  const responses = [
    { code: 0, data: { code: 86090 } },
    { code: 0, data: { code: 0, url: '' } },
    { code: 0, data: { code: null } },
    { code: 0, data: { code: 12345 } },
    { code: 0, data: { code: 86038 } },
  ]
  const client = createBilibiliClient(async(url, headers, signal, onSetCookie) => {
    if (responses.length == 5) onSetCookie('SESSDATA=previous')
    return responses.shift()
  })
  assert.equal((await client.pollQrLogin('test')).status, 'scanned')
  await assert.rejects(client.pollQrLogin('test'), /missing_session_cookie/)
  await assert.rejects(client.pollQrLogin('test'), /qr_status_unavailable/)
  await assert.rejects(client.pollQrLogin('test'), /qr_status_unavailable/)
  assert.equal((await client.pollQrLogin('test')).status, 'expired')
  for (const value of ['a%2Cb', 'a%252Cb']) {
    const auth = context.exports.extractBilibiliAuthFromQrUrl('https://passport.biligame.com/crossDomain?SESSDATA=' + value)
    assert.equal(auth.cookie, 'SESSDATA=a%2Cb')
  }
})

test('扫码等待和过期兼容外层及字符串状态，但缺失、空值和外层错误不能授权', async() => {
  for (const [code, expected] of [[86101, 'waiting'], [86090, 'scanned'], [86038, 'expired']]) {
    for (const response of [{ code }, { code: String(code) }, { code: '0', data: { code: String(code) } }]) {
      const client = createBilibiliClient(async() => response)
      assert.equal((await client.pollQrLogin('fixture')).status, expected)
    }
  }
  for (const code of [null, undefined, '', false, -412]) {
    const client = createBilibiliClient(async() => ({ code, data: { code: 0, url: 'https://passport.bilibili.com/?SESSDATA=fixture' } }))
    await assert.rejects(client.pollQrLogin('fixture'), /qr_status_unavailable/)
  }
})

test('扫码校验区分登录失效、账号错配和接口暂不可用', async() => {
  const result = { status: 'connected', cookie: 'SESSDATA=test', mid: '42' }
  for (const response of [{ code: -412 }, { code: 0 }, { code: 0, data: { isLogin: true, mid: 0 } }]) {
    const client = createBilibiliClient(async() => response)
    await assert.rejects(client.getNavProfile(result.cookie), /profile_unavailable/)
    await assert.rejects(client.verifyQrLogin(result), /profile_unavailable/)
  }
  const expired = createBilibiliClient(async() => ({ code: -101 }))
  assert.equal((await expired.getNavProfile(result.cookie)).connected, false)
  await assert.rejects(expired.verifyQrLogin(result), /qr_session_invalid/)
  const mismatch = createBilibiliClient(async() => ({ code: 0, data: { isLogin: true, mid: 24 } }))
  await assert.rejects(mismatch.verifyQrLogin(result), /qr_session_invalid/)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(mismatch.verifyQrLogin(result, controller.signal), /cancelled/)
})

test('自建私密收藏夹与多页订阅合并，收藏夹和同编号合集各保留一项', async() => {
  const pages = []
  const client = createBilibiliClient(async(url, headers) => {
    assert.equal(headers.Cookie, 'SESSDATA=test')
    if (url.includes('/created/list-all')) return { code: 0, data: { list: [{ id: 1, attr: 1, title: '私密' }] } }
    const p = Number(new URL(url).searchParams.get('pn'))
    pages.push(p)
    const list = p == 1 ? [{ id: 1, type: 11 }, { id: 2, type: 11 }] : [{ id: 1, type: 21, mid: 33 }]
    return { code: 0, data: { list, count: 3, has_more: p == 1 } }
  })
  const folders = await client.getUserFavoriteFolders('42', 'SESSDATA=test')
  assert.deepEqual(pages, [1, 2])
  assert.deepEqual(Array.from(folders, f => f.kind + ':' + f.id), ['favorite:1', 'favorite:2', 'season:1'])
  assert.equal(folders[0].isPrivate, true)
  assert.equal(folders[0].title, '私密')
  assert.equal(folders[2].url, 'https://space.bilibili.com/33/lists/1?type=season')
})

test('订阅列表中断或取消不能静默返回第一页', async() => {
  for (const failure of ['empty', 'duplicate', 'abort']) {
    const controller = new AbortController()
    const client = createBilibiliClient(async url => {
      if (url.includes('/created/list-all')) return { code: 0, data: { list: [] } }
      const first = new URL(url).searchParams.get('pn') == '1'
      if (!first && failure == 'abort') controller.abort()
      return { code: 0, data: { list: !first && failure == 'empty' ? [] : [{ id: 2 }], count: 2 } }
    })
    await assert.rejects(client.getUserFavoriteFolders('42', 'SESSDATA=test', controller.signal), failure == 'abort' ? /cancelled/ : /incomplete/)
  }
})

test('收藏夹中断、重复页和缺损稿件不能覆盖本地快照；仅跳过明确失效项', async() => {
  const first = { type: 2, bvid, title: '第一首' }
  const next = { type: 2, bvid: 'BV0000000002', title: '下一首' }
  for (const failure of ['early', 'empty', 'duplicate', 'missing', 'changed', 'extra']) {
    const client = createBilibiliClient(async url => {
      const page = Number(new URL(url).searchParams.get('pn'))
      const info = { media_count: page == 2 && failure == 'changed' ? 3 : 2 }
      if (page == 1) return { code: 0, data: { info, has_more: failure != 'early', medias: [first] } }
      const medias = { empty: [], duplicate: [first], missing: [{ type: 2 }], extra: [next, next] }[failure] ?? [next]
      return { code: 0, data: { info, has_more: false, medias } }
    })
    await assert.rejects(client.importCollection('ml123'), /incomplete/)
  }
  const client = createBilibiliClient(async url => {
    const page = Number(new URL(url).searchParams.get('pn'))
    return { code: 0, data: { info: { media_count: 3 }, medias: page == 1 ? [first, { type: 2, attr: 9 }] : [next] } }
  })
  const result = await client.importCollection('ml123')
  assert.equal(result.skipped, 1)
  assert.equal(result.list.length, 2)
})

test('B站联想使用官方suggest，清除高亮、解码实体、去重，不掺其他平台', async() => {
  const client = createBilibiliClient(async(url, headers) => {
    const parsed = new URL(url)
    assert.equal(parsed.hostname, 's.search.bilibili.com')
    assert.equal(parsed.searchParams.get('term'), '原神 OST')
    assert.equal(headers.Referer, 'https://www.bilibili.com/')
    return { code: 0, result: { tag: [{ value: '<em>原神</em> OST' }, { value: '原神 OST' }, { term: 'It&#x27;s&#32;music&#x1f3b5;&nbsp;' }] } }
  })
  assert.deepEqual(Array.from(await client.suggest(' 原神 OST ')), ['原神 OST', "It's music🎵"])
  const failed = createBilibiliClient(async() => ({ code: -412 }))
  await assert.rejects(failed.suggest('曲名'), /invalid_suggestions/)
  assert.equal((await failed.suggest(' ')).length, 0)
})

test('选集保留CID顺序并发现所属合集；失效CID拒绝，取消后不交付旧内容', async() => {
  const data = { bvid, title: '合集&#x27;', owner: { mid: 123 }, ugc_season: { id: 456, title: '音乐合集' }, pages: [{ cid: 20, part: '第二乐章' }, { cid: 10, part: '第一乐章' }] }
  const client = createBilibiliClient(async() => ({ code: 0, data }))
  const result = await client.videoContents(bvid + ':0')
  assert.equal(result.title, "合集'")
  assert.equal(result.parts[0].songmid, bvid + ':20')
  assert.equal(result.parts[1].songmid, bvid + ':10')
  assert.equal(result.collection.url, 'https://space.bilibili.com/123/lists/456?type=season')
  const single = createBilibiliClient(async() => ({ code: 0, data: { ...data, ugc_season: undefined } }))
  assert.equal((await single.videoContents(bvid)).collection, undefined)
  await assert.rejects(client.videoContents('https://evil.test/BV1xx411c7mD'), /invalid_track/)
  const malformed = createBilibiliClient(async() => ({ code: 0, data: { ...data, pages: [{ cid: 0 }] } }))
  await assert.rejects(malformed.videoContents(bvid), /invalid_pages/)
  const controller = new AbortController()
  const cancelled = createBilibiliClient(async() => { controller.abort(); return { code: 0, data } })
  await assert.rejects(cancelled.videoContents(bvid, controller.signal), /cancelled/)
})

test('合集链接支持新旧 season 和 series，拒绝仿冒域名', () => {
  const parse = context.exports.parseBilibiliCollection
  assert.equal(parse('https://space.bilibili.com/123/lists/456?type=season').kind, 'season')
  assert.equal(parse('https://space.bilibili.com/123/channel/collectiondetail?sid=456').id, '456')
  assert.equal(parse('https://space.bilibili.com/123/lists/456?type=series').kind, 'series')
  assert.equal(parse('https://space.bilibili.com.evil.test/123/lists/456'), undefined)
})

test('跨视频合集分页导入保持顺序，页数变化或重复项拒绝部分写入', async() => {
  const seenPages = []
  const client = createBilibiliClient(async(url) => {
    const p = Number(new URL(url).searchParams.get('page_num')); seenPages.push(p)
    return { code: 0, data: { meta: { name: '音乐合集' }, page: { total: 31, page_size: 30 }, archives: Array.from({ length: p == 1 ? 30 : 1 }, (_, i) => ({ bvid: 'BV' + String((p - 1) * 30 + i).padStart(10, '0'), title: 'song' + i, duration: 30 })) } }
  })
  const result = await client.importCollection('https://space.bilibili.com/123/lists/456')
  assert.equal(result.list.length, 31); assert.equal(result.name, '音乐合集')
  assert.deepEqual(seenPages, [1, 2]); assert.equal(result.list[30].songmid, 'BV0000000030:0')
  const repeated = createBilibiliClient(async() => ({ code: 0, data: { meta: {}, page: { total: 2, page_size: 30 }, archives: [{ bvid, title: 'song' }] } }))
  await assert.rejects(repeated.importCollection('https://space.bilibili.com/123/lists/456'), /incomplete/)
  await assert.rejects(client.importCollection('https://space.bilibili.com/123/lists/456', undefined, () => true), /cancelled/)
})

test('系列使用独立接口，BV 导入保留各分 P 的 CID', async() => {
  const client = createBilibiliClient(async(url) => {
    const p = new URL(url)
    if (p.pathname.endsWith('/view')) return { code: 0, data: { bvid, title: '多P', pages: [{ cid: 10, part: 'one' }, { cid: 20, part: 'two' }] } }
    if (p.pathname == '/x/series/series') return { code: 0, data: { meta: { name: '系列' } } }
    assert.equal(p.pathname, '/x/series/archives')
    return { code: 0, data: { page: { total: 1, size: 20 }, archives: [{ bvid, title: 'single' }] } }
  })
  assert.equal((await client.search('https://space.bilibili.com/123/lists/456?type=series')).info.name, '系列')
  assert.equal((await client.importCollection(bvid)).list[1].songmid, bvid + ':20')
})
test('B 站搜索处理标题和封面，指纹请求合并，错误不伪装成无结果', async() => {
  let fingers = 0
  const client = createBilibiliClient(async(url, headers) => {
    if (url.includes('/finger/')) { fingers++; return { code: 0, data: { b_3: 'anonymous3', b_4: 'anonymous4' } } }
    assert.match(headers.Cookie, /buvid3=/)
    return { code: 0, data: { result: [{ bvid, title: '<em>曲名</em> &amp; Live', pic: '//i0.hdslb.com/test.jpg', duration: '3:02', author: 'UP' }], numPages: 2, numResults: 30 } }
  })
  const [result] = await Promise.all([client.search('test'), client.search('test')])
  assert.equal(fingers, 1)
  assert.equal(result.list[0].name, '曲名 & Live')
  assert.equal(result.list[0].interval, '03:02')
  assert.equal(result.list[0].songmid, bvid + ':0')
  const failed = createBilibiliClient(async() => ({ code: -412 }))
  await assert.rejects(failed.search('test'), /-412/)
})
test('B 站 BV 链接分 P，播放按 CID 精确取址，不回退到第一个 P', async() => {
  let queries = []
  const client = createBilibiliClient(async(url) => {
    const parsed = new URL(url)
    if (parsed.pathname.endsWith('/view')) return { code: 0, data: { bvid, title: '合辑', pages: [{ cid: 1, part: '第一首' }, { cid: 2, part: '第二首' }] } }
    queries.push(parsed.searchParams.get('cid'))
    return { code: 0, data: { dash: { audio: [{ codecs: 'mp4a.40.2', bandwidth: 192000, baseUrl: 'https://example.bilivideo.com/audio.m4a' }] } } }
  })
  assert.equal((await client.search('https://www.bilibili.com/video/' + bvid, 2, 1)).list[0].songmid, bvid + ':2')
  await client.playback(bvid + ':2')
  await client.playback(bvid + ':2')
  assert.deepEqual(queries, ['2', '2'])
  await assert.rejects(client.playback(bvid + ':3'), /part_removed/)
  const controller = new AbortController(); controller.abort()
  await assert.rejects(client.playback(bvid + ':2', controller.signal), /cancelled/)
  assert.equal(isBilibiliMediaUrl('https://example.bilivideo.com.evil.test/a'), false)
  assert.equal(isBilibiliMediaUrl('https://example.bilivideo.com/a'), true)
})

test('没有分 P 标题时使用视频标题，避免结果列表出现空歌名', async() => {
  const client = createBilibiliClient(async() => ({ code: 0, data: { bvid, title: '视频标题', pages: [{ cid: 1, part: '' }] } }))
  assert.equal((await client.search(bvid)).list[0].name, '视频标题')
})

test('背景 MV 保留分 P，选择可信的 720p AVC 视频流并响应取消', async() => {
  const client = createBilibiliClient(async(url) => {
    const route = new URL(url)
    if (route.pathname.endsWith('/view')) return { code: 0, data: { pages: [{ cid: 1 }, { cid: 2 }] } }
    assert.equal(route.searchParams.get('cid'), '2')
    return { code: 0, data: { dash: { video: [
      { height: 720, codecs: 'av01', baseUrl: 'https://cdn.bilivideo.com/av1' },
      { height: 1080, codecs: 'avc1', base_url: 'https://cdn.bilivideo.com/1080' },
      { height: 720, codecs: 'avc1', base_url: 'https://invalid.example/video', backup_url: ['https://cdn.bilivideo.com/720'] },
    ] } } }
  })
  assert.equal(await client.backgroundVideo(bvid + ':2'), 'https://cdn.bilivideo.com/720')
  await assert.rejects(client.backgroundVideo(bvid + ':4'), /part_removed/)
  const stopped = new AbortController()
  stopped.abort()
  await assert.rejects(client.backgroundVideo(bvid + ':2', stopped.signal), /cancelled/)
})

test('标题相同但歌手不同不加载背景 MV，空歌名不发请求', async() => {
  const client = createBilibiliClient(async(url) => {
    if (url.includes('/finger/')) return { code: 0, data: { b_3: '3', b_4: '4' } }
    assert.match(url, /search\/type/)
    return { code: 0, data: { result: [{ bvid, title: '同名 MV', author: '乙' }] } }
  })
  assert.equal(await client.findBackgroundVideo('同名', '甲'), '')
  assert.equal(await client.findBackgroundVideo(' ', '甲'), '')
})

test('同名同歌手的 MV 根据当前录音时长排除其他版本', async() => {
  const client = createBilibiliClient(async(url) => {
    const address = new URL(url)
    if (url.includes('/finger/')) return { code: 0, data: { b_3: '3', b_4: '4' } }
    if (url.includes('/search/type')) return { code: 0, data: { result: [
      { bvid: 'BV0000000000', title: '同名 Live', author: '甲', duration: '03:05' },
      { bvid, title: '同名 MV', author: '甲', duration: '03:02' },
    ] } }
    assert.equal(address.searchParams.get('bvid'), bvid)
    if (url.includes('/view')) return { code: 0, data: { pages: [{ cid: 2 }] } }
    return { code: 0, data: { dash: { video: [{ codecs: 'avc1', baseUrl: 'https://cdn.bilivideo.com/mv', height: 720 }] } } }
  })
  assert.equal(await client.findBackgroundVideo('同名', '甲', undefined, '03:00'), 'https://cdn.bilivideo.com/mv')
})

test('主音频为非常规节点时，使用接口提供的常规 CDN 备用地址', async() => {
  const client = createBilibiliClient(async(url) => url.includes('/view')
    ? { code: 0, data: { pages: [{ cid: 1 }] } }
    : { code: 0, data: { dash: { audio: [{ codecs: 'mp4a.40.2', bandwidth: 128000, baseUrl: 'https://node.edge.mountaintoys.cn/audio', backupUrl: ['https://upos-sz-mirrorcos.bilivideo.com/audio.m4a'] }] } } })
  assert.equal((await client.playback(bvid + ':1')).url, 'https://upos-sz-mirrorcos.bilivideo.com/audio.m4a')
})

test('PC端 B站 WBI 签名、扫码登录、收藏夹失效项跳过与大会员 Hi-Res FLAC 取流', async() => {
  const { computeWbiMixinKey, signWbiParams, parseBilibiliCollection } = context.exports
  const mixinKey = computeWbiMixinKey(
    'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
    'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
  )
  assert.equal(mixinKey, 'ea1db124af3c7062474693fa704f4ff8')
  assert.equal(signWbiParams({ foo: '114', bar: '514', zab: '1919810' }, mixinKey, 1702204169).w_rid, '8f6f2b5b3d485fe1886cec6a0be8c5d4')
  assert.equal(parseBilibiliCollection('分享收藏夹 https://www.bilibili.com/list/ml556677').id, '556677')

  const client = createBilibiliClient(async(url, headers) => {
    if (url.includes('/finger/spi')) return { code: 0, data: { b_3: 'b3', b_4: 'b4' } }
    if (url.includes('/x/web-interface/nav')) {
      return {
        code: 0,
        data: {
          isLogin: true,
          mid: 10086,
          uname: '桌面大会员',
          face: 'http://i0.hdslb.com/a.jpg',
          vipStatus: 1,
          vipType: 2,
          vip_label: { text: '年度大会员' },
          wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
          },
        },
      }
    }
    if (url.includes('/x/v3/fav/resource/list')) {
      return {
        code: 0,
        data: {
          info: { title: 'B站私密收藏', media_count: 2 },
          has_more: false,
          medias: [
            { type: 2, bvid, title: '有效歌曲', upper: { name: 'UP' }, duration: 210, attr: 0 },
            { type: 2, bvid: 'BV1xx411c7mE', title: '失效稿件', upper: { name: 'UP' }, duration: 0, attr: 9 },
          ],
        },
      }
    }
    if (url.includes('/view')) return { code: 0, data: { bvid, pages: [{ cid: 99 }] } }
    if (url.includes('/x/player/wbi/playurl')) {
      assert.match(headers.Cookie || '', /SESSDATA=pc_vip/)
      return {
        code: 0,
        data: {
          dash: {
            flac: { audio: { id: 30251, codecs: 'fLaC', baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/pc-hires.m4s' } },
            audio: [{ id: 30280, codecs: 'mp4a.40.2', bandwidth: 192000, baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/pc-192k.m4s' }],
          },
        },
      }
    }
    throw new Error('unexpected url: ' + url)
  }, { getAuthCookie: () => 'SESSDATA=pc_vip; DedeUserID=10086' })

  const nav = await client.getNavProfile()
  assert.equal(nav.vip, true)
  assert.equal(nav.vipLabel, '年度大会员')

  const fav = await client.importCollection('ml556677')
  assert.equal(fav.list.length, 1)
  assert.equal(fav.skipped, 1)

  const stream = await client.playback(bvid + ':99', undefined, 'flac24bit')
  assert.equal(stream.quality, 'flac24bit')
  assert.equal(stream.url, 'https://upos-sz-mirrorcos.bilivideo.com/pc-hires.m4s')
  assert.equal(stream.fallbackUrl, 'https://upos-sz-mirrorcos.bilivideo.com/pc-192k.m4s')
})
