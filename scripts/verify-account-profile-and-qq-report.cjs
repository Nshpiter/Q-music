// 验证三平台账号资料/会员解析、QQ 音乐官方播放回传，以及 QQ 日推 Key 自动捕获与真实校验状态。
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const vm = require('node:vm')

const root = path.join(__dirname, '..')

function loadTs(file, dependencies = {}, extra = {}) {
  const context = {
    exports: {},
    console,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    Date,
    ...extra,
    require: name => {
      if (name in dependencies) return dependencies[name]
      throw new Error(`Unmocked module: ${name}`)
    },
  }
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(compiled, context, { filename: file })
  return context.exports
}

const settle = () => new Promise(resolve => setImmediate(resolve))

test('三平台账号资料与会员标识解析、缓存失效及匿名态拒绝', async() => {
  const qqCredentials = loadTs('src/core/musicAccount/qqCredentials.ts')
  let qqCookies = { uin: 'o012345678', qm_keyst: 'qq-key', pgv_pvid: '9988776655' }
  let wyCookies = { MUSIC_U: 'wy-cookie-1', __csrf: 'csrf1' }
  let kgSession = { userId: '88776655', token: 'kg-token', mid: 'mid1', nickname: '旧酷狗名', avatar: 'https://kg.example/old.png' }
  let wyAnonymous = false
  let kgPlaylistsOk = true
  let txHomepageCalls = 0

  const profileMod = loadTs('src/core/musicAccount/profile.ts', {
    './cookies': {
      getProviderCookies: async p => (p === 'tx' ? qqCookies : wyCookies),
      isQQLoginCookieValid: c => Boolean(c.uin && c.qm_keyst),
      isNeteaseLoginCookieValid: c => Boolean(c.MUSIC_U),
    },
    './kugou': {
      readKugouSession: async() => kgSession,
      kugouApi: {
        getPlaylists: async() => { if (!kgPlaylistsOk) throw new Error('login_required'); return [] },
        getAccountProfile: async() => ({ nickname: '酷狗听友', avatar: 'https://kg.example/a.png', vipType: 6, isVip: true }),
      },
    },
    './bilibili': { readBilibiliSession: async() => null, saveBilibiliSession: async s => s },
    './kuwo': { getKuwoLoginInfo: () => null, verifyKuwoCookie: async() => {} },
    '@/utils/musicSdk/bi': { bilibiliClient: { getNavProfile: async() => ({ connected: false }) } },
    './qqCredentials': qqCredentials,
    './requests': {
      request: async url => {
        if (url.includes('fcg_get_profile_homepage')) {
          txHomepageCalls++
          return {
            data: {
              creator: {
                nick: '小Q用户',
                headpic: 'http://q.qlogo.cn/g?b=qq&nk=123',
                lvinfo: [{ iconurl: 'https://y.qq.com/mediastyle/yqq/img/svip_icon.png' }],
              },
            },
          }
        }
        return {}
      },
      wyRequest: async() => ({
        account: { id: 98765432, vipType: 11, anonimousUser: wyAnonymous },
        profile: { userId: 98765432, nickname: '云村乐迷', avatarUrl: 'http://p1.music.126.net/avatar.jpg', vipType: 11 },
      }),
    },
    './verify': {
      verifyProviderCookies: async() => true,
    },
  })

  assert.equal(profileMod.maskAccountId('12345678'), '••••5678')
  assert.equal(profileMod.maskAccountId('999'), '999')
  assert.equal(profileMod.parseQQVipLabel({ lvinfo: [{ iconurl: 'https://y.qq.com/svip.png' }] }), 'SVIP')
  assert.equal(profileMod.parseQQVipLabel({ vip: 1 }), '绿钻')
  assert.equal(profileMod.parseQQVipLabel({ vip: 0 }), '')
  assert.equal(profileMod.parseNeteaseVipLabel({ vipType: 11 }), '黑胶VIP')
  assert.equal(profileMod.parseNeteaseVipLabel({ vipType: 10 }), '音乐包')
  assert.equal(profileMod.parseNeteaseVipLabel({ vipType: 1 }), 'VIP')
  assert.equal(profileMod.parseNeteaseVipLabel({ vipType: 0 }), '')
  assert.equal(profileMod.parseKugouVipLabel({ isVip: true, vipType: 6 }), 'SVIP')
  assert.equal(profileMod.parseKugouVipLabel({ isVip: true, vipType: 1 }), 'VIP')
  assert.equal(profileMod.parseKugouVipLabel({ isVip: false, vipType: 6 }), '')

  const peekTx = await profileMod.peekMusicAccountProfile('tx')
  assert.equal(peekTx.connected, true, '有本地 QQ 凭证时 0ms 预读立即返回已连接，不闪烁去登录')
  assert.match(peekTx.avatar, /q1\.qlogo\.cn\/g\?b=qq&nk=12345678/)

  const txProfile = await profileMod.getMusicAccountProfile('tx')
  assert.equal(txProfile.connected, true)
  assert.equal(txProfile.displayName, '小Q用户')
  assert.equal(txProfile.avatar, 'https://q.qlogo.cn/g?b=qq&nk=123')
  assert.equal(txProfile.vipLabel, 'SVIP')
  assert.equal(txProfile.isVip, true)
  assert.equal(txProfile.accountHint, 'QQ · ••••5678')

  let notified = 0
  const unsub = profileMod.subscribeMusicAccountChange(() => { notified++ })
  profileMod.notifyMusicAccountChange('tx')
  assert.equal(notified, 1)
  unsub()

  await profileMod.getMusicAccountProfile('tx')
  assert.equal(txHomepageCalls, 1, '30 秒内同账号缓存复用')
  await profileMod.getMusicAccountProfile('tx', true)
  assert.equal(txHomepageCalls, 2, 'force=true 绕过缓存立即拉取')

  const wyProfile = await profileMod.getMusicAccountProfile('wy')
  assert.equal(wyProfile.connected, true)
  assert.equal(wyProfile.displayName, '云村乐迷')
  assert.equal(wyProfile.avatar, 'https://p1.music.126.net/avatar.jpg')
  assert.equal(wyProfile.vipLabel, '黑胶VIP')

  wyAnonymous = true
  profileMod.invalidateMusicAccountProfile('wy')
  const wyAnon = await profileMod.getMusicAccountProfile('wy')
  assert.equal(wyAnon.connected, false, '匿名游客 Cookie 必须判为未连接')

  const kgProfile = await profileMod.getMusicAccountProfile('kg')
  assert.equal(kgProfile.connected, true)
  assert.equal(kgProfile.displayName, '酷狗听友')
  assert.equal(kgProfile.vipLabel, 'SVIP')

  kgPlaylistsOk = false
  profileMod.invalidateMusicAccountProfile('kg')
  const kgExpired = await profileMod.getMusicAccountProfile('kg')
  assert.equal(kgExpired.connected, false, '酷狗会话失效时返回未连接')
})

test('退出单一平台 Cookie 严格按域名隔离，绝不误清其他平台登录态，且 QQ 资料支持多端点回退', async() => {
  const utilsJava = fs.readFileSync(path.join(root, 'android/app/src/main/java/cn/toside/music/mobile/utils/UtilsModule.java'), 'utf8')
  assert.doesNotMatch(utilsJava, /\.removeAllCookies\s*\(/, 'clearWebCookie 绝不能调用 removeAllCookies() 清掉其他平台账号')
  assert.match(utilsJava, /collectCookieDomains/)
  assert.match(utilsJava, /Max-Age=0/)

  const clearedUrls = []
  const cookiesMod = loadTs('src/core/musicAccount/cookies.ts', {
    'react-native': {
      NativeModules: {
        UtilsModule: {
          getWebCookie: async() => '',
          clearWebCookie: async url => { clearedUrls.push(url) },
        },
      },
    },
    './qqCredentials': loadTs('src/core/musicAccount/qqCredentials.ts'),
    './qqImportedSession': {
      getQQImportedCookies: async() => null,
      clearQQImportedCookies: async() => {},
    },
  })
  await cookiesMod.clearProviderCookies('tx')
  assert.ok(clearedUrls.length > 0 && clearedUrls.every(u => u.includes('qq.com')), '退出 QQ 只清理 qq.com 域名')
  assert.equal(clearedUrls.some(u => u.includes('163.com')), false, '退出 QQ 绝不触碰网易云域名')

  clearedUrls.length = 0
  await cookiesMod.clearProviderCookies('wy')
  assert.ok(clearedUrls.length > 0 && clearedUrls.every(u => u.includes('163.com')), '退出网易云只清理 163.com 域名')
  assert.equal(clearedUrls.some(u => u.includes('qq.com')), false, '退出网易云绝不触碰 QQ 域名')

  // QQ 主页 c6 失败时自动回退 musicu GetHomepageHeader / GetVipInfo，并保留网络瞬断时的连接态
  const qqCredentials = loadTs('src/core/musicAccount/qqCredentials.ts')
  let verifyMode = 'ok'
  const fallbackProfile = loadTs('src/core/musicAccount/profile.ts', {
    './cookies': {
      getProviderCookies: async() => ({ uin: 'o098765432', qm_keyst: 'qq-valid-key', login_type: '1' }),
      isQQLoginCookieValid: () => true,
      isNeteaseLoginCookieValid: () => false,
    },
    './kugou': { readKugouSession: async() => null, kugouApi: {} },
    './bilibili': { readBilibiliSession: async() => null, saveBilibiliSession: async s => s },
    './kuwo': { getKuwoLoginInfo: () => null, verifyKuwoCookie: async() => {} },
    '@/utils/musicSdk/bi': { bilibiliClient: { getNavProfile: async() => ({ connected: false }) } },
    './qqCredentials': qqCredentials,
    './requests': {
      request: async(url, _cookies, init) => {
        assert.match(init.headers['User-Agent'], /Chrome\//, 'QQ 资料请求必须携带浏览器 UA')
        if (url.includes('fcg_get_profile_homepage')) throw new Error('unavailable')
        if (url.includes('musicu.fcg')) {
          return {
            header: { data: { creator: { nick: '微信转QQ用户', headpic: 'http://y.gtimg.cn/avatar.jpg' } } },
            vip: { data: { is_vip: 1 } },
          }
        }
        return {}
      },
      wyRequest: async() => ({}),
    },
    './verify': {
      verifyProviderCookies: async() => {
        if (verifyMode === 'network') throw new Error('network')
        if (verifyMode === 'expired') throw new Error('login_required')
        return { accountId: '2:98765432' }
      },
    },
  })

  const prof = await fallbackProfile.getMusicAccountProfile('tx', true)
  assert.equal(prof.connected, true)
  assert.equal(prof.displayName, '微信转QQ用户')
  assert.equal(prof.avatar, 'https://y.gtimg.cn/avatar.jpg')
  assert.equal(prof.vipLabel, '绿钻')

  verifyMode = 'network'
  const duringOutage = await fallbackProfile.getMusicAccountProfile('tx', true)
  assert.equal(duringOutage.connected, true, '网络抖动时保留已知有效登录态，不误报去登录')
  assert.equal(duringOutage.displayName, '微信转QQ用户')

  verifyMode = 'expired'
  const afterReject = await fallbackProfile.getMusicAccountProfile('tx', true)
  assert.equal(afterReject.connected, false, '服务器明确返回 login_required 时立即标记断开')
})

test('QQ 音乐官方播放回传：数字 ID 解析缓存、参数组装、错误识别与播放器节流', async() => {
  const qqCredentials = loadTs('src/core/musicAccount/qqCredentials.ts')
  let detailCalls = 0
  const statCalls = []
  let statResponse = { ok: true, status: 200, text: async() => 'ok' }

  const qqReport = loadTs('src/core/musicAccount/qqPlaybackReport.ts', {
    './cookies': {
      buildCookieHeader: cookies => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '),
      getQQCredentials: qqCredentials.getQQCredentials,
    },
    './requests': {
      assertAccountSession: async() => {},
      fail: (reason = 'unavailable') => { throw new Error(reason) },
      openAccountSession: async() => ({ provider: 'tx', cookies: { uin: '123456', qm_keyst: 'k', pgv_pvid: '7654321098' } }),
      qqRequest: async(_, calls) => {
        detailCalls++
        assert.equal(calls.detail.module, 'music.pf_song_detail_svr')
        assert.equal(calls.detail.method, 'get_song_detail_yqq')
        return { detail: { data: { track_info: { id: 44556677 } } } }
      },
    },
  }, {
    fetch: async(url, init) => {
      statCalls.push({ url, init })
      return statResponse
    },
  })

  assert.equal(qqReport.originalQQPlaybackIdentity({ id: 'wy_1', source: 'wy', meta: { songId: '1' } }), null)
  assert.equal(qqReport.originalQQPlaybackIdentity({ id: 'tx_1', source: 'tx', progress: 1, meta: { songId: '0039MnYb0qxYhV' } }), null)
  const identity = qqReport.originalQQPlaybackIdentity({
    id: 'tx_0039MnYb0qxYhV',
    source: 'tx',
    meta: { songId: '0039MnYb0qxYhV', strMediaMid: '0039MnYb0qxYhV' },
  })
  assert.deepEqual({ ...identity }, {
    key: 'tx_0039MnYb0qxYhV',
    songMid: '0039MnYb0qxYhV',
    numericSongId: '',
    mediaId: '0039MnYb0qxYhV',
  })

  const session = await qqReport.openQQPlaybackSession()
  await qqReport.reportQQPlaybackStart(session, identity, 4.9, 1700000000)
  assert.equal(statCalls.length, 0, '未满 5 秒不上报')

  await qqReport.reportQQPlaybackStart(session, identity, 6.2, 1700000000)
  assert.equal(detailCalls, 1)
  assert.equal(statCalls.length, 1)
  const parsedUrl = new URL(statCalls[0].url)
  assert.equal(parsedUrl.origin + parsedUrl.pathname, 'https://stat6.y.qq.com/pc/fcgi-bin/cgi_music_webreport.fcg')
  assert.equal(parsedUrl.searchParams.get('Fqq'), '123456')
  assert.equal(parsedUrl.searchParams.get('Fguid'), '7654321098')
  assert.equal(parsedUrl.searchParams.get('Fsong_id'), '44556677')
  assert.equal(parsedUrl.searchParams.get('Ffromtag1'), '10050')
  assert.equal(parsedUrl.searchParams.get('Fplay_time'), '6')
  assert.equal(parsedUrl.searchParams.get('Fstart_time'), '1700000000')
  assert.equal(parsedUrl.searchParams.get('Ftype'), '3')
  assert.equal(statCalls[0].init.headers.Referer, 'https://y.qq.com/')
  assert.match(statCalls[0].init.headers.Cookie, /qm_keyst=k/)

  await qqReport.reportQQPlaybackStart(session, identity, 10, 1700000000)
  assert.equal(detailCalls, 1, '同 songMid 数字 ID 命中缓存不重复查详情')

  statResponse = { ok: true, status: 200, text: async() => 'login required' }
  await assert.rejects(qqReport.reportQQPlaybackStart(session, identity, 8, 1700000000), /login_required/)
  statResponse = { ok: true, status: 200, text: async() => 'error: bad param' }
  await assert.rejects(qqReport.reportQQPlaybackStart(session, identity, 8, 1700000000), /unavailable/)

  // 测试 init/player/qqPlaybackReport.ts 播放器生命周期驱动
  const events = new EventEmitter()
  const timers = new Map()
  let timerId = 0
  let now = 0
  let position = 0
  const reported = []
  const music = { id: 'tx_mid9', source: 'tx', meta: { songId: 'mid9', strMediaMid: 'media9' } }
  const state = { playMusicInfo: { musicInfo: music }, musicInfo: { id: music.id }, isPlay: true }
  let track = { id: 'tx_mid9__//real', musicId: music.id, url: 'https://stream.qqmusic.qq.com/song.flac' }

  loadTs('src/core/init/player/qqPlaybackReport.ts', {
    'react-native-background-timer': {
      default: {
        setInterval: fn => { timers.set(++timerId, fn); return timerId },
        clearInterval: id => timers.delete(id),
      },
    },
    '@/store/player/state': { default: state },
    '@/plugins/player': { getPosition: async() => position },
    '@/plugins/player/playList': { getCurrentTrack: async() => track, isTempTrack: id => id.endsWith('//default') },
    '@/core/musicAccount/qqPlaybackReport': {
      QQ_MIN_REPORT_SECONDS: 5,
      originalQQPlaybackIdentity: qqReport.originalQQPlaybackIdentity,
      openQQPlaybackSession: async() => ({ provider: 'tx' }),
      reportQQPlaybackStart: async(_, id, sec, startedAt) => { reported.push({ id, sec, startedAt }) },
    },
  }, { global: { app_event: events }, performance: { now: () => now } }).default()

  events.emit('playerPlaying')
  await settle()
  for (let i = 0; i < 4; i++) {
    now += 1000
    position += 1
    for (const fn of [...timers.values()]) fn()
    await settle()
  }
  assert.equal(reported.length, 0, '4 秒时不触发上报')
  now += 1000
  position += 1
  for (const fn of [...timers.values()]) fn()
  await settle()
  assert.equal(reported.length, 1, '满 5 秒触发一次上报')
  assert.equal(reported[0].id.songMid, 'mid9')
  assert.equal(timers.size, 0, '上报成功后停止本曲后台轮询节省电量')

  // 本地缓存路径不触发上报
  track = { id: 'tx_local__//real', musicId: 'tx_local', url: 'file:///storage/emulated/0/a.mp3' }
  state.playMusicInfo.musicInfo = { id: 'tx_local', source: 'tx', meta: { songId: 'midLocal' } }
  state.musicInfo.id = 'tx_local'
  events.emit('musicToggled')
  events.emit('playerPlaying')
  await settle()
  assert.equal(timers.size, 0, '本地缓存歌曲不开启后台轮询')
})

test('QQ 日推 Key 多通道自动捕获（剪贴板/fetch/XHR）与真实在线校验状态', async() => {
  const auth = loadTs('src/core/musicAccount/dailyAuthorization.ts')
  const keyClip = 'qmk-clipboard_captured_key_9988'
  const keyFetch = 'qmk-fetch_api_captured_key_7766'
  const keyXhr = 'qmk-xhr_api_captured_key_5544'

  assert.equal(auth.extractQQDailyKey(`prefix ${keyClip} suffix`), keyClip)
  assert.equal(auth.extractQQDailyKey('no key here'), '')

  // 1. 剪贴板 writeText + fetch 响应自动捕获（不依赖页面明文显示）
  const messages = []
  const clipboard = { writeText: async() => {} }
  const windowObj = {
    ReactNativeWebView: { postMessage: v => messages.push(JSON.parse(v)) },
    fetch: async() => ({
      clone: () => ({ text: async() => JSON.stringify({ code: 0, data: { api_key: keyFetch } }) }),
    }),
  }
  function FakeXHR() {
    this._listeners = {}
  }
  FakeXHR.prototype.open = function(method, url) { this._url = url }
  FakeXHR.prototype.addEventListener = function(type, fn) { this._listeners[type] = fn }
  FakeXHR.prototype.send = function() {
    this.responseText = JSON.stringify({ key: keyXhr })
    this._listeners.load?.()
  }

  vm.runInNewContext(auth.QQ_DAILY_BRIDGE, {
    location: { href: 'https://y.qq.com/n/ryqq_v2/qqmusic_skills' },
    document: { body: { innerText: '已生成 API Key：qmk-****（点击复制）' }, querySelectorAll: () => [], addEventListener: () => {} },
    navigator: { clipboard },
    window: windowObj,
    XMLHttpRequest: FakeXHR,
    setInterval: () => 1,
  })
  assert.equal(messages.length, 0, '打码占位符不会误触发')

  // 触发页面 fetch 接口返回已有 Key
  await windowObj.fetch('https://a.y.qq.com/skills/list')
  await settle()
  assert.equal(messages.length, 1)
  assert.equal(messages[0].key, keyFetch)

  // 触发页面点击“复制 Key”写入剪贴板
  await clipboard.writeText(keyClip)
  assert.equal(messages.length, 2)
  assert.equal(messages[1].key, keyClip)

  // 同一 Key 不重复上报
  await clipboard.writeText(keyClip)
  assert.equal(messages.length, 2)

  // 触发同域 XHR 接口返回 Key
  const xhr = new FakeXHR()
  xhr.open('GET', '/api/skills/token')
  xhr.send()
  assert.equal(messages.length, 3)
  assert.equal(messages[2].key, keyXhr)

  // 2. verifyQQDailyKeyStatus 真实校验状态（含成功首数与失效原因，且不误删原 Key）
  const credentials = new Map()
  let dailyMixResponse = { ret: 0, sub_ret: 0, songlist: [{ songMid: 'midA' }, { songMid: 'midB' }] }
  let mixCalls = 0
  const qqCredentials = loadTs('src/core/musicAccount/qqCredentials.ts')
  const daily = loadTs('src/core/musicAccount/daily.ts', {
    '@react-native-async-storage/async-storage': { default: { getItem: async() => null, setItem: async() => {} } },
    'react-native': {
      NativeModules: {
        MusicCredentialModule: {
          getQQDailyKey: async owner => credentials.get(owner) ?? null,
          setQQDailyKey: async(owner, value) => { credentials.set(owner, value) },
          clearQQDailyKey: async() => { credentials.clear() },
        },
      },
    },
    './cookies': {
      getQQCredentials: qqCredentials.getQQCredentials,
      getProviderCookies: async() => ({ uin: '10086', qm_keyst: 'valid-key' }),
      isQQLoginCookieValid: () => true,
      isNeteaseLoginCookieValid: () => false,
    },
    './requests': {
      assertAccountSession: async() => {},
      openAccountSession: async() => ({ provider: 'tx', cookies: { uin: '10086', qm_keyst: 'valid-key' } }),
      qqRequest: async() => ({}),
      wyRequest: async() => ({}),
      fail: (reason = 'unavailable') => { throw new Error(reason) },
      request: async() => { mixCalls++; return dailyMixResponse },
    },
    '@/utils/musicSdk/tx/songList': {},
    './kugou': {},
    '@/utils/musicSdk/kg/songList': {},
    '@/utils/musicSdk/wy/songList': {},
    '@/utils': {},
    '@/core/dailyRecommend': { getDailyRecommend: async() => [] },
  })

  const emptyStatus = await daily.verifyQQDailyKeyStatus()
  assert.equal(emptyStatus.configured, false)
  assert.equal(emptyStatus.verified, false)

  await daily.saveQQDailyKey(keyClip)
  assert.equal(mixCalls, 1)

  const cachedVerified = await daily.verifyQQDailyKeyStatus(false)
  assert.equal(cachedVerified.configured, true)
  assert.equal(cachedVerified.verified, true)
  assert.equal(cachedVerified.songCount, 2)
  assert.equal(mixCalls, 1, '刚保存校验成功后的状态应直接命中缓存')

  dailyMixResponse = { ret: 1 }
  const expiredStatus = await daily.verifyQQDailyKeyStatus(true)
  assert.equal(expiredStatus.configured, true)
  assert.equal(expiredStatus.verified, false)
  assert.equal(expiredStatus.reason, 'invalid_key')
  assert.equal(credentials.get('10086'), keyClip, '校验失败不擅自删除已存 Key')
})
