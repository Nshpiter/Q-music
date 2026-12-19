const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.join(__dirname, '..')
const mobile = fs.existsSync(path.join(root, 'src/core/music/utils.ts'))
function load(file, dependencies = {}, globals = {}) {
  const context = { exports: {}, Error, URL, AbortController, setTimeout, clearTimeout, console: { log() {}, warn() {} }, ...globals,
    require: id => { if (!(id in dependencies)) throw Error('Missing dependency: ' + id); return dependencies[id] },
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context)
  return context.exports
}
function requestTimeout(maxDelay = Infinity) {
  return load('src/utils/musicRequest.ts', {
    'react-native-background-timer': { setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, maxDelay)), clearTimeout },
    './message': { requestMsg: { cancelRequest: 'Cancel request' } },
  })
}
function harness({ primaryFails = true, officialAvailable = true, backups = ['user_api_backup'], signal, officialResponse, settings = {}, quality = '128k', allowToggleSource = false, requestUrl, alternatives = [], search = () => alternatives, builtinRequest, maxWait, failedUrls = [] } = {}) {
  const calls = []
  const routes = []
  const setting = { 'common.apiSource': 'user_api_primary', 'common.apiBackupSources': backups, 'player.playQuality': '128k', 'player.autoQualityFallback': true, 'player.autoSourceFallback': true, ...settings }
  const song = { id: 'tx_test', source: 'tx', name: 'test', singer: 'artist', meta: {} }
  const fallback = load(mobile ? 'src/utils/userApiFallback.ts' : 'src/common/utils/userApiFallback.ts')
  const resolveCustomMusicUrl = async(info, quality, options, mobileSignal, mobileScope, allowQualityFallback, unavailableProviders) => {
    const scope = mobile ? mobileScope : options.providerScope
    const providers = scope === 'primary' ? ['user_api_primary'] : scope === 'backup' ? backups : ['user_api_primary', ...backups]
    return fallback.resolveUserApiFallback({
      ...(mobile ? { allowQualityFallback, unavailableProviders } : options), preferQuality: setting['common.apiPreferQuality'], providers, source: info.source, quality, signal: mobile ? mobileSignal : options.signal,
      getInfo: async id => ({ id, name: id, sources: { [info.source]: { type: 'music', actions: ['musicUrl'], qualitys: ['flac', '320k', '128k'] } } }),
      request: (id, type) => {
        calls.push(id)
        routes.push(`${info.source}:${id}:${type}`)
        if (requestUrl) return { promise: requestUrl(info.source, type, id) }
        return { promise: id === 'user_api_primary' && primaryFails ? Promise.reject(Error('unavailable')) : Promise.resolve(`https://audio.test/${id}.mp3`) }
      },
    })
  }
  const official = async(...args) => {
    calls.push('official')
    if (officialResponse) return officialResponse(...args)
    return officialAvailable ? { status: 'available', url: 'https://audio.test/official.mp3', quality: '128k' } : null
  }
  const requestMsg = { cancelRequest: 'Cancel request', tooManyRequests: '429', timeout: 'timeout', notConnectNetwork: 'offline', unachievable: 'unreachable' }
  const policy = load(mobile ? 'src/utils/playbackPolicy.ts' : 'src/common/utils/playbackPolicy.ts')
  const sdk = { findMusic: async() => { calls.push('search'); return search() } }
  for (const source of ['tx', 'wy']) sdk[source] = { getMusicUrl: () => builtinRequest(source) }
  const deps = mobile ? {
    '@/utils/playbackPolicy': policy,
    './userApiFallback': { resolveCustomMusicUrl, isFailedPlaybackUrl: url => failedUrls.includes(url) }, '@/utils/musicSdk': sdk, '@/utils/data': {},
    '@/utils': { toNewMusicInfo: info => info, toOldMusicInfo: info => info }, '@/utils/tools': { assertApiSupport: () => true }, '@/store/setting/state': { setting },
    '@/utils/musicRequest': requestTimeout(maxWait),
    '@/utils/message': { requestMsg }, 'react-native-background-timer': { setTimeout, clearTimeout }, '@/utils/musicSdk/api-source': {},
    './official': { getOfficialMusicUrl: official },
    './sourceMemory': load('src/core/music/sourceMemory.ts'),
  } : {
    '@common/utils/playbackPolicy': policy,
    './userApiFallback': { resolveCustomMusicUrl }, '@renderer/store': { apiSource: { value: 'user_api_primary' } },
    '@renderer/store/utils': {}, '@renderer/utils/musicSdk': sdk, '@renderer/utils/ipc': { getMusicAccountMusicUrl: official, getMusicUrl: async() => null },
    '@renderer/store/setting': { appSetting: setting }, '@renderer/utils': { toNewMusicInfo: info => info }, '@renderer/utils/message': { requestMsg }, '@renderer/utils/musicSdk/api-source': {},
  }
  const api = load(mobile ? 'src/core/music/utils.ts' : 'src/renderer/core/music/utils.ts', deps, { window: { i18n: { t: key => key } }, global: { i18n: { t: key => key }, lx: { apiInitPromise: [Promise.resolve(true)], qualityList: {} } } })
  return { calls, routes,
    search: signal => api.getOtherSource(song, false, signal),
    run: (overrides = {}) => api.handleGetOnlineMusicUrl({ musicInfo: song, quality, isRefresh: true, allowToggleSource, onToggleSource() {}, signal, ...overrides }),
    alternate: () => api.getOnlineOtherSourceMusicUrl({ musicInfos: alternatives.length ? alternatives : [song], quality, isRefresh: true, onToggleSource() {}, signal, requestOptions: { signal } }),
  }
}

test('手选平台网络失败仍可用同一脚本播放原曲，关闭跨平台则不回退', async() => {
  const originalMusicInfo = { id: 'wy_original', source: 'wy', meta: {} }
  const options = {
    backups: [], officialAvailable: false, allowToggleSource: true,
    requestUrl: async source => {
      if (source === 'tx') throw Error('network error')
      return 'https://audio.test/original'
    },
  }
  for (const order of ['platform', 'quality']) {
    const h = harness({ ...options, settings: { 'player.fallbackOrder': order } })
    assert.equal((await h.run({ originalMusicInfo })).musicInfo, originalMusicInfo)
    assert.deepEqual(h.calls, ['user_api_primary', 'official', 'user_api_primary'])
    assert.deepEqual(h.routes, ['tx:user_api_primary:128k', 'wy:user_api_primary:128k'])
    const locked = harness({ ...options, settings: { 'player.fallbackOrder': order, 'player.autoSourceFallback': false } })
    await assert.rejects(locked.run({ originalMusicInfo }))
    assert.deepEqual(locked.calls, ['user_api_primary', 'official'])
  }
})

test('音质优先时同一平台同一脚本超时只等一次，其他平台可继续降档', async() => {
  const h = harness({
    settings: { 'player.fallbackOrder': 'quality' }, quality: 'flac', backups: [],
    officialAvailable: false, allowToggleSource: true, alternatives: [{ id: 'kg_test', source: 'kg', meta: {} }],
    requestUrl: async(source, quality) => {
      if (source === 'tx') throw Error('music API request timeout')
      return quality === '128k' ? 'https://audio.test/kg' : ''
    },
  })
  assert.equal((await h.run()).url, 'https://audio.test/kg')
  assert.deepEqual(h.routes, ['tx:user_api_primary:flac', 'kg:user_api_primary:flac', 'kg:user_api_primary:320k', 'kg:user_api_primary:128k'])
})

test('按音质降档时不会反复等待已超时的官方线路', async() => {
  const h = harness({
    settings: { 'player.fallbackOrder': 'quality' }, quality: '320k', maxWait: 15, backups: [],
    officialResponse: () => new Promise(() => {}),
    requestUrl: async(_source, quality) => quality === '128k' ? 'https://audio.test/standard' : '',
  })
  assert.equal((await h.run()).quality, '128k')
  assert.deepEqual(h.calls, ['user_api_primary', 'official', 'user_api_primary'])
})

test('自定义主备全部不可用才走官方；未选备用或未启用自定义时保持原有兜底', async() => {
  const none = harness({ backups: [] })
  assert.equal((await none.run()).url, 'https://audio.test/official.mp3')
  assert.deepEqual(none.calls, ['user_api_primary', 'official'])
  const failed = harness({ backups: ['user_api_backup', 'user_api_second'], requestUrl: async() => '' })
  assert.equal((await failed.run()).url, 'https://audio.test/official.mp3')
  assert.deepEqual(failed.calls, ['user_api_primary', 'user_api_backup', 'user_api_second', 'official'])
  const builtin = harness({ settings: { 'common.apiSource': 'builtin' } })
  assert.equal((await builtin.run()).url, 'https://audio.test/official.mp3')
  assert.deepEqual(builtin.calls, ['official'])
})

test('主源成功不请求其他线路，主源失败直接用已选备用，不等官方', async() => {
  const healthy = harness({ primaryFails: false })
  assert.equal((await healthy.run()).url, 'https://audio.test/user_api_primary.mp3')
  assert.deepEqual(healthy.calls, ['user_api_primary'])
  const fallback = harness()
  assert.equal((await fallback.run()).url, 'https://audio.test/user_api_backup.mp3')
  assert.deepEqual(fallback.calls, ['user_api_primary', 'user_api_backup'])
})

test('已取消的播放不能发出官方或备用请求', async() => {
  const controller = new AbortController()
  controller.abort()
  const h = harness({ signal: controller.signal })
  await assert.rejects(h.run(), /Cancel request/)
  assert.deepEqual(h.calls, [])
})

test('脚本内部取消只结束这条线路，不等同于切歌', async() => {
  const h = harness({
    requestUrl: async(_source, _quality, id) => {
      if (id === 'user_api_primary') throw Error('Cancel request')
      return 'https://audio.test/ok'
    },
  })
  assert.equal((await h.run()).url, 'https://audio.test/ok')
  assert.deepEqual(h.calls, ['user_api_primary', 'user_api_backup'])
})

test('默认播放入口在主源长时间未返回时启用已选备用', async() => {
  const h = harness({
    requestUrl: async(_source, _quality, id) => id === 'user_api_primary'
      ? new Promise(() => {})
      : 'https://audio.test/backup.mp3',
  })
  const result = await h.run()
  assert.equal(result.url, 'https://audio.test/backup.mp3')
  assert.deepEqual(h.calls, ['user_api_primary', 'user_api_backup'])
})

test('等待官方地址期间取消，迟到的结果不能恢复旧歌曲或启动备用源', async() => {
  for (const route of ['run', 'alternate']) {
    const controller = new AbortController()
    let started, release
    const ready = new Promise(resolve => { started = resolve })
    const pending = new Promise(resolve => { release = resolve })
    const h = harness({ backups: [], signal: controller.signal, officialResponse: () => { started(); return pending } })
    const result = h[route]()
    await ready
    const rejected = assert.rejects(result, /Cancel request/)
    controller.abort()
    release({ status: 'available', url: 'https://audio.test/stale.mp3', quality: '128k' })
    await rejected
    assert.deepEqual(h.calls, ['user_api_primary', 'official'])
  }
})

test('跨平台候选也先尝试已勾选的脚本', async() => {
  const h = harness()
  assert.equal((await h.alternate()).url, 'https://audio.test/user_api_backup.mp3')
  assert.deepEqual(h.calls, ['user_api_primary', 'user_api_backup'])
})

const availableAt = async(source, quality) => {
  if ((source === 'tx' && quality === '128k') || (source === 'wy' && quality === 'flac')) return `https://audio.test/${source}-${quality}.mp3`
  throw Error('unavailable')
}
const other = ['kg', 'wy'].map(source => ({ id: `${source}_test`, source, meta: {} }))

test('优先当前平台先降档，优先音质先跨平台，候选搜索只执行一次', async() => {
  for (const order of ['source', 'quality']) {
    const h = harness({ quality: 'flac', allowToggleSource: true, officialAvailable: false, backups: [], alternatives: other, requestUrl: availableAt,
      settings: { 'player.fallbackOrder': order, 'player.fallbackPlatforms': 'wy,kg' },
    })
    const result = await h.run()
    assert.equal(result.musicInfo.source, order === 'source' ? 'tx' : 'wy')
    assert.equal(result.quality, order === 'source' ? '128k' : 'flac')
    assert.equal(h.calls.filter(call => call === 'search').length, order === 'source' ? 0 : 1)
    if (order === 'quality') assert.deepEqual(h.routes, ['tx:user_api_primary:flac', 'wy:user_api_primary:flac'])
  }
})

test('关闭降档时脚本不请求低音质；关闭跨平台时不发搜索请求', async() => {
  const h = harness({ quality: 'flac', allowToggleSource: true, officialAvailable: false, backups: [], alternatives: other, requestUrl: availableAt,
    settings: { 'player.autoQualityFallback': false, 'player.autoSourceFallback': false, 'player.fallbackOrder': 'quality' },
  })
  await assert.rejects(h.run())
  assert.deepEqual(h.routes, ['tx:user_api_primary:flac'])
  assert.ok(!h.calls.includes('search'))
})

test('优先音质允许逐档回退，每档仍先主源、备用、官方', async() => {
  const h = harness({ quality: '320k', allowToggleSource: true, officialAvailable: false, alternatives: [], requestUrl: availableAt,
    settings: { 'player.fallbackOrder': 'quality' },
  })
  const result = await h.run()
  assert.equal(result.quality, '128k')
  assert.deepEqual(h.calls.slice(0, 4), ['user_api_primary', 'user_api_backup', 'official', 'search'])
  assert.equal(h.calls.filter(call => call === 'search').length, 1)
})

test('自动换源成功后本次运行内记住命中的歌曲：再次播放直接试它，不再逐个尝试排在前面的失败平台', async() => {
  const alternatives = [
    { id: 'wy_1', source: 'wy', name: 'test', singer: 'artist', meta: {} },
    { id: 'kg_1', source: 'kg', name: 'test', singer: 'artist', meta: {} },
  ]
  let kgAvailable = true
  const h = harness({ allowToggleSource: true, officialAvailable: false, backups: [], alternatives,
    requestUrl: async source => { if (source === 'kg' && kgAvailable) return 'https://audio.test/kg.mp3'; throw Error('failed') },
  })
  assert.equal((await h.run()).musicInfo.source, 'kg')
  assert.ok(h.routes.some(route => route.startsWith('wy:')), '首次需要按顺序尝试网易云')
  h.routes.length = 0
  assert.equal((await h.run()).musicInfo.source, 'kg')
  assert.deepEqual(h.routes.filter(route => !route.startsWith('tx:')), ['kg:user_api_primary:128k'], '再次播放直接命中上次成功的酷狗')

  kgAvailable = false
  h.routes.length = 0
  await assert.rejects(h.run())
  assert.ok(h.routes.some(route => route.startsWith('wy:')), '记忆失效后回到正常换源顺序')
})

test('平台优先级包含该平台的官方兜底，不能被较低优先级的平台抢占', async() => {
  const h = harness({ alternatives: other, backups: [], settings: { 'player.fallbackPlatforms': 'wy,kg' },
    requestUrl: async source => { if (source === 'kg') return 'https://audio.test/kg.mp3'; throw Error('failed') },
    officialResponse: async info => info.source === 'wy' ? { status: 'available', url: 'https://audio.test/wy.mp3', quality: '128k' } : null,
  })
  assert.equal((await h.alternate()).musicInfo.source, 'wy')
  assert.deepEqual(h.routes, ['wy:user_api_primary:128k'])
})

test('优先音质把精确档位参数传入官方接口', async() => {
  const requested = []
  const h = harness({ quality: '320k', allowToggleSource: true, backups: [],
    settings: { 'player.fallbackOrder': 'quality', 'player.autoQualityFallback': false },
    requestUrl: async() => { throw Error('failed') },
    officialResponse: async(info, quality, refresh, downgrade) => { requested.push({ quality, downgrade }); return null },
  })
  await assert.rejects(h.run())
  assert.deepEqual(requested, [{ quality: '320k', downgrade: false }])
})

test('启用音源音质优先后，先尝试同平台备用的无损档，再考虑主源降档', async() => {
  const h = harness({ quality: 'flac', settings: { 'common.apiPreferQuality': true },
    requestUrl: async(source, quality, id) => {
      if (id === 'user_api_primary' && quality === 'flac') throw Error('quality unavailable')
      return 'https://audio.test/song'
    },
  })
  const result = await h.run()
  assert.equal(result.quality, 'flac')
  assert.deepEqual(h.routes, ['tx:user_api_primary:flac', 'tx:user_api_backup:flac'])
})

test('关闭跨平台后，播放设置的优先保持音质仍先查备用无损再降级主源', async() => {
  const h = harness({
    quality: 'flac',
    allowToggleSource: true,
    officialAvailable: false,
    settings: { 'player.fallbackOrder': 'quality', 'player.autoSourceFallback': false, 'player.autoQualityFallback': true },
    requestUrl: async(source, quality, id) => {
      if (id === 'user_api_primary' && quality === 'flac') throw Error('quality unavailable')
      return `https://audio.test/${id}-${quality}`
    },
  })
  const result = await h.run()
  assert.equal(result.quality, 'flac')
  assert.deepEqual(h.routes, ['tx:user_api_primary:flac', 'tx:user_api_backup:flac'])
  assert.ok(!h.calls.includes('search'))
})

test('getPlayQualityCandidates 对缺少 24-bit 元数据的歌屏蔽 24-bit，有真实 24-bit 时正常可选', () => {
  const setting = { 'common.apiSource': 'user_api_primary', 'common.apiBackupSources': ['user_api_backup'], 'common.apiPreferQuality': true }
  const deps = {
    '@/utils/playbackPolicy': load('src/utils/playbackPolicy.ts'),
    './userApiFallback': { resolveCustomMusicUrl: async() => {} }, '@/utils/musicSdk': {}, '@/utils/data': {},
    '@/utils': { toNewMusicInfo: i => i }, '@/utils/tools': {}, '@/store/setting/state': { setting },
    '@/utils/musicRequest': requestTimeout(),
    '@/utils/message': { requestMsg: {} }, 'react-native-background-timer': { setTimeout, clearTimeout }, '@/utils/musicSdk/api-source': {},
    './official': { getOfficialMusicUrl: async() => null },
    './sourceMemory': load('src/core/music/sourceMemory.ts'),
  }
  const api = load('src/core/music/utils.ts', deps, { global: { i18n: { t: k => k }, lx: { qualityList: { tx: ['128k', '320k', 'flac', 'flac24bit'] } } } })
  const sqOnly = { id: 'tx_1', source: 'tx', meta: { _qualitys: { '128k': {}, '320k': {}, flac: {} } } }
  const hiRes = { id: 'tx_2', source: 'tx', meta: { _qualitys: { '128k': {}, '320k': {}, flac: {}, flac24bit: {} } } }
  assert.deepEqual(Array.from(api.getPlayQualityCandidates('flac24bit', sqOnly)), ['flac', '320k', '128k'])
  assert.deepEqual(Array.from(api.getPlayQualityCandidates('flac24bit', hiRes)), ['flac24bit', 'flac', '320k', '128k'])
})

test('不需要等待无响应的官方取址就能使用已选备用脚本', async() => {
  const h = harness({ officialResponse: () => new Promise(() => {}), maxWait: 15 })
  assert.equal((await h.run()).url, 'https://audio.test/user_api_backup.mp3')
  assert.deepEqual(h.calls, ['user_api_primary', 'user_api_backup'])
})

test('SDK 内部取消或取址超时仍会尝试已找到的其他平台', async() => {
  for (const failure of ['cancel', 'timeout']) {
    let cancelled = 0
    const h = harness({
      settings: { 'common.apiSource': 'builtin' }, backups: [], officialAvailable: false,
      allowToggleSource: true, alternatives: [{ id: 'wy_test', source: 'wy', meta: {} }], maxWait: 15,
      builtinRequest: source => {
        if (source === 'wy') return { promise: Promise.resolve({ url: 'https://audio.test/wy', type: '128k' }) }
        let cancel
        const promise = new Promise((_resolve, reject) => {
          cancel = () => reject(Error('Cancel request'))
          if (failure === 'cancel') cancel()
        })
        return { promise, canceleFn: () => { cancelled++; cancel() } }
      },
    })
    assert.equal((await h.run()).musicInfo.source, 'wy')
    assert.equal(cancelled, failure === 'timeout' ? 1 : 0)
    assert.ok(h.calls.includes('search'))
  }
})

test('相同歌曲的并发搜索可以分别取消，空结果允许下次重试', async() => {
  let finish
  let attempts = 0
  const h = harness({ search: () => {
    if (++attempts === 1) return new Promise(resolve => { finish = resolve })
    return [{ source: 'wy', id: 'available' }]
  } })
  const controller = new AbortController()
  const cancelled = assert.rejects(h.search(controller.signal), /Cancel request/)
  const shared = h.search()
  controller.abort()
  await cancelled
  finish([])
  assert.equal((await shared).length, 0)
  assert.equal((await h.search())[0].id, 'available')
  assert.equal((await h.search())[0].id, 'available')
  assert.equal(attempts, 2)
})

test('单个平台搜索超时或返回坏数据时，其他平台匹配的歌曲仍可用', async() => {
  const result = Object.freeze({ name: ' 测试 ', source: 'wy', interval: '03:15' })
  const sdk = load('src/utils/musicSdk/index.js', {
    './bi': {}, './kw': {}, './tx': {}, './xm': {}, './api-source': {},
    '../musicRequest': requestTimeout(15),
    './kg': { musicSearch: { search: () => new Promise(() => {}) } },
    './mg': { musicSearch: { search: () => ({ list: 'bad' }) } },
    './wy': { musicSearch: { search: () => ({ list: [null, result] }) } },
  })
  const matches = await sdk.findMusic({ name: '测试', singer: '', source: 'tx', interval: '03:15' })
  assert.equal(matches.length, 1)
  assert.equal(matches[0].source, 'wy')
  assert.equal(matches[0].name, '测试')
  assert.equal(result.name, ' 测试 ')
})

test('播放失败的官方地址或内置地址被排除后仍能用下一个源', async() => {
  const bad = 'https://audio.test/broken'
  const h = harness({
    failedUrls: [bad], allowToggleSource: true, settings: { 'common.apiSource': 'builtin' },
    alternatives: [{ source: 'wy', id: 'wy_song', meta: {} }],
    officialResponse: async() => ({ url: bad, quality: '128k' }),
    builtinRequest: source => ({ promise: Promise.resolve({ url: source === 'tx' ? bad : 'https://audio.test/wy', type: '128k' }) }),
  })
  assert.equal((await h.run()).url, 'https://audio.test/wy')
  assert.equal(h.calls.filter(call => call === 'search').length, 1)
})
