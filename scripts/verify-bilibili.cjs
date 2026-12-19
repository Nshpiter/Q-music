const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const root = path.resolve(__dirname, '..')
const file = fs.existsSync(path.join(root, 'src/core/player/session.ts')) ? 'src/utils/bilibili.ts' : 'src/common/utils/bilibili.ts'
const context = { exports: {}, AbortController }
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file),'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context)
const { createBilibiliClient, isBilibiliMediaUrl } = context.exports
const bvid = 'BV1xx411c7mD'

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

test('安卓真实请求封装与 RN fetch 从生成到扫码确认不误判跳转，不混入已有会话', async() => {
  const load = (file, deps, global) => {
    const sandbox = { exports: {}, require: id => deps[id], global }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, sandbox)
    return sandbox.exports
  }
  let redirect = '', step = 0
  // 只模拟原生网络，保留 whatwg-fetch 对 URL、响应头和 credentials 的实际处理。
  class XMLHttpRequest {
    headers = {}
    open(method, url) { this.url = url }
    setRequestHeader(key, value) { this.headers[key.toLowerCase()] = value }
    getAllResponseHeaders() { return 'Set-Cookie: DedeUserID=42; HttpOnly, SESSDATA=fixture%2Cvalue; Secure\r\n' }
    send() {
      this.status = 200
      this.responseURL = redirect || this.url
      assert.equal(this.withCredentials, false)
      const path = new URL(this.url).pathname
      assert.equal(this.headers.cookie, path.endsWith('/nav') ? 'SESSDATA=fixture%2Cvalue; DedeUserID=42' : undefined)
      let data
      if (path.endsWith('/generate')) data = { url: 'https://www.bilibili.com/', qrcode_key: 'fixture' }
      else if (path.endsWith('/poll')) data = { code: [86101, 86090, 0][step++] ?? 0, url: '' }
      else if (path.endsWith('/nav')) data = { isLogin: true, mid: 42 }
      else throw Error('unexpected request')
      this.response = JSON.stringify({ code: 0, data })
      this.onload()
    }
  }
  const rn = { XMLHttpRequest, setTimeout, AbortController }
  vm.runInNewContext(fs.readFileSync(require.resolve('whatwg-fetch'), 'utf8'), rn)
  const request = load('src/utils/request.js', {
    'react-native-background-timer': { default: { setTimeout, clearTimeout } },
    './musicSdk/options': {}, './message': {}, pako: {},
  }, rn)
  const { bilibiliClient } = load('src/utils/musicSdk/bi/index.ts', {
    '@/utils/bilibili': context.exports,
    '@/core/musicAccount/bilibili': { getBilibiliAuthCookie: () => 'SESSDATA=old' },
    '../../request': request,
  }, rn)
  const { qrcodeKey } = await bilibiliClient.generateQrLogin()
  assert.equal((await bilibiliClient.pollQrLogin(qrcodeKey)).status, 'waiting')
  assert.equal((await bilibiliClient.pollQrLogin(qrcodeKey)).status, 'scanned')
  const result = await bilibiliClient.pollQrLogin(qrcodeKey)
  assert.equal((await bilibiliClient.verifyQrLogin(result)).mid, '42')
  for (redirect of ['https://example.com/', 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=other']) {
    await assert.rejects(bilibiliClient.pollQrLogin(qrcodeKey), /qr_status_unavailable/)
  }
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

test('B站评论按视频AV号请求公开预览，不使用分P CID或伪造全量分页', async() => {
  const calls = []
  const item = { rpid_str: '999999999999999999', content: { message: '不错 <3' }, member: { uname: '听众', avatar: 'https://i0.hdslb.com/bfs/test.jpg' }, like: 12 }
  const client = createBilibiliClient(async(url, headers) => {
    calls.push(url)
    assert.equal(headers.Cookie, undefined)
    if (url.includes('/view?')) return { code: 0, data: { aid: 80433022, pages: [{ cid: 55 }] } }
    const parsed = new URL(url)
    assert.equal(parsed.searchParams.get('oid'), '80433022')
    assert.equal(parsed.searchParams.get('sort'), '2')
    return { code: 0, data: { page: { count: 100000 }, replies: [item, item, { rpid: 2, content: {} }] } }
  })
  const result = await client.comments(bvid + ':55')
  assert.equal(result.comments.length, 1)
  assert.equal(result.comments[0].id, item.rpid_str)
  assert.equal(result.comments[0].text, '不错 <3')
  assert.equal(result.comments[0].likedCount, 12)
  assert.equal(result.total, undefined)
  assert.equal(calls.length, 2)
  const cancelled = new AbortController(); cancelled.abort()
  await assert.rejects(client.comments(bvid, cancelled.signal), /cancelled/)
  assert.equal(calls.length, 2)
})

test('B站评论区空结果和访问失败分别处理', async() => {
  let denied = false
  const client = createBilibiliClient(async url => url.includes('/view?') ? { code: 0, data: { aid: 1, pages: [{ cid: 1 }] } } : denied ? { code: -412 } : { code: 0, data: { replies: null } })
  assert.equal((await client.comments(bvid)).comments.length, 0)
  denied = true
  await assert.rejects(client.comments(bvid), /-412/)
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

test('主音频为非常规节点时，使用接口提供的常规 CDN 备用地址', async() => {
  const client = createBilibiliClient(async(url) => url.includes('/view')
    ? { code: 0, data: { pages: [{ cid: 1 }] } }
    : { code: 0, data: { dash: { audio: [{ codecs: 'mp4a.40.2', bandwidth: 128000, baseUrl: 'https://node.edge.mountaintoys.cn/audio', backupUrl: ['https://upos-sz-mirrorcos.bilivideo.com/audio.m4a'] }] } } })
  assert.equal((await client.playback(bvid + ':1')).url, 'https://upos-sz-mirrorcos.bilivideo.com/audio.m4a')
})

test('B站 WBI 签名与官方协议向量一致，正确过滤特殊字符并生成 w_rid', () => {
  const { computeWbiMixinKey, signWbiParams } = context.exports
  const imgUrl = 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png'
  const subUrl = 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'
  const mixinKey = computeWbiMixinKey(imgUrl, subUrl)
  assert.equal(mixinKey, 'ea1db124af3c7062474693fa704f4ff8')
  const signed = signWbiParams({ foo: '114', bar: '514', zab: '1919810' }, mixinKey, 1702204169)
  assert.equal(signed.w_rid, '8f6f2b5b3d485fe1886cec6a0be8c5d4')
  assert.equal(signed.wts, '1702204169')
})

test('B站扫码登录、大会员资料读取、私密/公开收藏夹列表与失效视频跳过', async() => {
  const { parseBilibiliCollection, extractBilibiliShortUrl } = context.exports
  assert.equal(parseBilibiliCollection('【我的收藏夹】 https://www.bilibili.com/list/ml98765').id, '98765')
  assert.equal(parseBilibiliCollection('https://m.bilibili.com/space/123?tab=fav&fid=456').id, '456')
  assert.equal(extractBilibiliShortUrl('分享给你一个收藏夹 https://b23.tv/AbCd123 快来看看'), 'https://b23.tv/AbCd123')

  let pollStep = 0
  const client = createBilibiliClient(async(url, headers) => {
    if (url.includes('/qrcode/generate')) {
      return { code: 0, data: { url: 'https://passport.bilibili.com/h5-app/passport/login/scan?navhide=1', qrcode_key: 'qr-key-1' } }
    }
    if (url.includes('/qrcode/poll')) {
      pollStep++
      if (pollStep === 1) return { code: 0, data: { code: 86101, message: '未扫码' } }
      if (pollStep === 2) return { code: 0, data: { code: 86090, message: '已扫码' } }
      return {
        code: 0,
        data: {
          code: 0,
          refresh_token: 'ref-tok-1',
          url: 'https://passport.biligame.com/x/passport-login/web/crossDomain?DedeUserID=424242&DedeUserID__ckMd5=abc&SESSDATA=sess_token_1&bili_jct=csrf_1',
        },
      }
    }
    if (url.includes('/x/web-interface/nav')) {
      assert.match(headers.Cookie || '', /SESSDATA=sess_token_1/)
      return {
        code: 0,
        data: {
          isLogin: true,
          mid: 424242,
          uname: 'B站听友',
          face: 'http://i0.hdslb.com/bfs/face/avatar.jpg',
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
    if (url.includes('/x/v3/fav/folder/created/list-all')) {
      assert.match(headers.Cookie || '', /SESSDATA=sess_token_1/)
      return {
        code: 0,
        data: {
          list: [
            { id: 1001, title: '私密歌单', media_count: 12, attr: 1, cover: 'http://i0.hdslb.com/c1.jpg' },
            { id: 1002, title: '公开音乐', media_count: 8, attr: 0, cover: '//i0.hdslb.com/c2.jpg' },
          ],
        },
      }
    }
    if (url.includes('/x/v3/fav/folder/collected/list')) {
      return {
        code: 0,
        data: {
          list: [
            { id: 2001, mid: 999, type: 21, title: '订阅音乐合集', media_count: 5, cover: 'https://i0.hdslb.com/c3.jpg', upper: { name: '音乐UP' } },
          ],
        },
      }
    }
    if (url.includes('/x/v3/fav/resource/list')) {
      assert.match(headers.Cookie || '', /SESSDATA=sess_token_1/)
      return {
        code: 0,
        data: {
          info: { title: '私密歌单', media_count: 3 },
          has_more: false,
          medias: [
            { type: 2, bvid: 'BV1xx411c7mD', title: '有效歌曲1', upper: { name: 'UP1' }, duration: 180, attr: 0 },
            { type: 2, bvid: 'BV1xx411c7mE', title: '已失效视频', upper: { name: 'UP2' }, duration: 180, attr: 9 },
            { type: 2, bvid: 'BV1xx411c7mF', title: '有效歌曲2', upper: { name: 'UP3' }, duration: 200, attr: 0 },
          ],
        },
      }
    }
    throw new Error('unexpected url: ' + url)
  }, {
    getAuthCookie: () => 'SESSDATA=sess_token_1; DedeUserID=424242',
    resolveRedirect: async shortUrl => shortUrl.includes('b23.tv/FavShort') ? 'https://www.bilibili.com/medialist/detail/ml1001' : shortUrl,
  })

  const qr = await client.generateQrLogin()
  assert.equal(qr.qrcodeKey, 'qr-key-1')
  assert.equal((await client.pollQrLogin(qr.qrcodeKey)).status, 'waiting')
  assert.equal((await client.pollQrLogin(qr.qrcodeKey)).status, 'scanned')
  const connected = await client.pollQrLogin(qr.qrcodeKey)
  assert.equal(connected.status, 'connected')
  assert.match(connected.cookie, /SESSDATA=sess_token_1/)
  assert.equal(connected.mid, '424242')

  const profile = await client.getNavProfile(connected.cookie)
  assert.equal(profile.connected, true)
  assert.equal(profile.name, 'B站听友')
  assert.equal(profile.avatar, 'https://i0.hdslb.com/bfs/face/avatar.jpg')
  assert.equal(profile.vip, true)
  assert.equal(profile.vipLabel, '年度大会员')

  const folders = await client.getUserFavoriteFolders()
  assert.equal(folders.length, 3)
  assert.equal(folders[0].isPrivate, true)
  assert.equal(folders[1].cover, 'https://i0.hdslb.com/c2.jpg')
  assert.equal(folders[2].kind, 'season')

  // 支持 b23.tv 短链解析并自动跳过单个失效稿件（attr=9），正常导入其余有效曲目
  const imported = await client.importCollection('来看看 https://b23.tv/FavShort')
  assert.equal(imported.name, '私密歌单')
  assert.equal(imported.list.length, 2)
  assert.equal(imported.skipped, 1)
})

test('B站登录后走 WBI 签名 playurl 优先获取大会员 Hi-Res FLAC，并支持 192k 显式降级', async() => {
  const seenUrls = []
  const client = createBilibiliClient(async(url, headers) => {
    seenUrls.push({ url, cookie: headers.Cookie || '' })
    if (url.includes('/finger/spi')) return { code: 0, data: { b_3: 'b3', b_4: 'b4' } }
    if (url.includes('/x/web-interface/nav')) {
      return {
        code: 0,
        data: {
          isLogin: true,
          mid: 424242,
          wbi_img: {
            img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
            sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
          },
        },
      }
    }
    if (url.includes('/view')) return { code: 0, data: { bvid, pages: [{ cid: 88 }] } }
    if (url.includes('/x/player/wbi/playurl')) {
      const parsed = new URL(url)
      assert.equal(parsed.searchParams.get('fnval'), '4048')
      assert.equal(parsed.searchParams.get('fourk'), '1')
      assert.ok(parsed.searchParams.get('w_rid'))
      assert.ok(parsed.searchParams.get('wts'))
      assert.match(headers.Cookie || '', /SESSDATA=vip_sess/)
      return {
        code: 0,
        data: {
          dash: {
            flac: {
              display: true,
              audio: {
                id: 30251,
                codecs: 'fLaC',
                bandwidth: 1450000,
                baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/hires.m4s',
              },
            },
            audio: [
              { id: 30280, codecs: 'mp4a.40.2', bandwidth: 192000, baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/192k.m4s' },
            ],
          },
        },
      }
    }
    throw new Error('unexpected url: ' + url)
  }, { getAuthCookie: () => 'SESSDATA=vip_sess; DedeUserID=424242' })

  const hiRes = await client.playback(bvid + ':88', undefined, 'flac24bit')
  assert.equal(hiRes.quality, 'flac24bit')
  assert.equal(hiRes.url, 'https://upos-sz-mirrorcos.bilivideo.com/hires.m4s')
  assert.equal(hiRes.fallbackUrl, 'https://upos-sz-mirrorcos.bilivideo.com/192k.m4s')

  const downgraded = await client.playback(bvid + ':88', undefined, '192k')
  assert.equal(downgraded.quality, '192k')
  assert.equal(downgraded.url, 'https://upos-sz-mirrorcos.bilivideo.com/192k.m4s')
})
