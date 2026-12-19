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
function harness({ primaryFails = true, officialAvailable = true, backups = ['user_api_backup'], signal, officialResponse, settings = {}, quality = '128k', allowToggleSource = false, requestUrl, alternatives = [], maxWait = Infinity } = {}) {
  const calls = []
  const routes = []
  const setting = { 'common.apiSource': 'user_api_primary', 'common.apiBackupSources': backups, 'player.playQuality': '128k', 'player.autoQualityFallback': true, 'player.autoSourceFallback': true, ...settings }
  const song = { id: 'tx_test', source: 'tx', name: 'test', singer: 'artist', meta: {} }
  const fallback = load(mobile ? 'src/utils/userApiFallback.ts' : 'src/common/utils/userApiFallback.ts')
  const resolveCustomMusicUrl = async(info, quality, options, mobileSignal, mobileScope, allowQualityFallback) => {
    const scope = mobile ? mobileScope : options.providerScope
    const providers = scope === 'primary' ? ['user_api_primary'] : scope === 'backup' ? backups : ['user_api_primary', ...backups]
    return fallback.resolveUserApiFallback({
      ...(mobile ? { allowQualityFallback } : options), preferQuality: setting['common.apiPreferQuality'], providers, source: info.source, quality, signal: mobile ? mobileSignal : options.signal,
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
  const sdk = { findMusic: async() => { calls.push('search'); return alternatives } }
  const deps = mobile ? {
    '@/utils/playbackPolicy': policy,
    './userApiFallback': { resolveCustomMusicUrl }, '@/utils/musicSdk': sdk, '@/utils/data': {},
    '@/utils': { toNewMusicInfo: info => info }, '@/utils/tools': {}, '@/store/setting/state': { setting },
    '@/utils/message': { requestMsg }, 'react-native-background-timer': { setTimeout, clearTimeout }, '@/utils/musicSdk/api-source': {},
    './official': { getOfficialMusicUrl: official },
  } : {
    '@renderer/utils/musicRequest': load('src/renderer/utils/musicRequest.ts', { './message': { requestMsg } }, { setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, maxWait)) }),
    '@common/utils/playbackPolicy': policy,
    './userApiFallback': { resolveCustomMusicUrl }, '@renderer/store': { apiSource: { value: 'user_api_primary' } },
    '@renderer/store/utils': {}, '@renderer/utils/musicSdk': sdk, '@renderer/utils/ipc': { getMusicAccountMusicUrl: official, getMusicUrl: async() => null },
    '@renderer/store/setting': { appSetting: setting }, '@renderer/utils': { toNewMusicInfo: info => info }, '@renderer/utils/message': { requestMsg }, '@renderer/utils/musicSdk/api-source': {},
  }
  const api = load(mobile ? 'src/core/music/utils.ts' : 'src/renderer/core/music/utils.ts', deps, { window: { i18n: { t: key => key } }, global: { i18n: { t: key => key } } })
  return { calls, routes,
    run: (overrides = {}) => api.handleGetOnlineMusicUrl({ musicInfo: song, quality, isRefresh: true, allowToggleSource, onToggleSource() {}, signal, requestOptions: { signal, blockedApiProviders: new Map(), ...overrides } }),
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
    '@renderer/utils/musicRequest': load('src/renderer/utils/musicRequest.ts', { './message': { requestMsg: {} } }),
    '@common/utils/playbackPolicy': load('src/common/utils/playbackPolicy.ts'),
    './userApiFallback': { resolveCustomMusicUrl: async() => {} }, '@renderer/store': { apiSource: { value: 'user_api_primary' }, qualityList: { value: { tx: ['128k', '320k', 'flac', 'flac24bit'] } } },
    '@renderer/store/utils': {},
    '@renderer/utils/musicSdk': {}, '@renderer/utils/ipc': {}, '@renderer/store/setting': { appSetting: setting },
    '@renderer/utils': { toNewMusicInfo: i => i }, '@renderer/utils/message': { requestMsg: {} }, '@renderer/utils/musicSdk/api-source': {},
  }
  const api = load('src/renderer/core/music/utils.ts', deps, { window: { i18n: { t: k => k } } })
  const sqOnly = { id: 'tx_1', source: 'tx', meta: { _qualitys: { '128k': {}, '320k': {}, flac: {} } } }
  const hiRes = { id: 'tx_2', source: 'tx', meta: { _qualitys: { '128k': {}, '320k': {}, flac: {}, flac24bit: {} } } }
  assert.deepEqual(Array.from(api.getPlayQualityCandidates('flac24bit', sqOnly)), ['flac', '320k', '128k'])
  assert.deepEqual(Array.from(api.getPlayQualityCandidates('flac24bit', hiRes)), ['flac24bit', 'flac', '320k', '128k'])
})


test('PC 接口超时后立即返回取消错误，依然尝试下一个平台', async() => {
  const requestMsg = { cancelRequest: 'cancel http', timeout: 'socket timeout', tooManyRequests: '429', notConnectNetwork: 'offline', unachievable: 'unreachable' }
  const boundedWait = load('src/renderer/utils/musicRequest.ts', { './message': { requestMsg } }, {
    setTimeout: (callback, ms) => setTimeout(callback, Math.min(ms, 25)),
  })
  const song = { id: 'a', source: 'kg', name: 'song', singer: 'artist', meta: {} }
  const other = { ...song, id: 'b', source: 'wy' }
  let cancelled = 0
  const api = load('src/renderer/core/music/utils.ts', {
    '@common/utils/playbackPolicy': load('src/common/utils/playbackPolicy.ts'),
    '@renderer/utils/musicRequest': boundedWait,
    './userApiFallback': {},
    '@renderer/store': { apiSource: { value: 'temp' }, qualityList: { value: { kg: ['128k'], wy: ['128k'] } } },
    '@renderer/store/utils': { assertApiSupport: () => true },
    '@renderer/utils/musicSdk': { findMusic: async() => [other] },
    '@renderer/utils/ipc': {
      getMusicUrl: () => new Promise(() => {}),
      getMusicAccountStatus: () => new Promise(() => {}),
      getMusicAccountMusicUrl: async() => ({ status: 'available', url: 'https://audio.test/backup', quality: '128k' }),
    },
    '@renderer/store/setting': { appSetting: { 'common.apiSource': 'temp', 'player.playQuality': '128k' } },
    '@renderer/utils': { toNewMusicInfo: v => v, toOldMusicInfo: v => v }, '@renderer/utils/message': { requestMsg },
    '@renderer/utils/musicSdk/api-source': { apis: () => ({
      getMusicUrl() {
        let rejectPending
        return {
          promise: new Promise((resolve, reject) => { rejectPending = reject }),
          canceleFn() { cancelled++; rejectPending(new Error(requestMsg.cancelRequest)) },
        }
      },
    }) },
  }, { window: { i18n: { t: key => key }, lx: { apiInitPromise: [Promise.resolve(true)] } } })
  const result = await api.handleGetOnlineMusicUrl({ musicInfo: song, isRefresh: false, allowToggleSource: true, onToggleSource() {} })
  assert.equal(result.url, 'https://audio.test/backup')
  assert.equal(cancelled, 1)
})

test('PC 匹配同一首歌时保留及时返回的候选，慢平台和异常数据不拖垮换源', async() => {
  const shortTimer = (callback, ms) => setTimeout(callback, Math.min(ms, 15))
  const kw = { musicSearch: { search: () => new Promise(() => {}) } }
  const kg = { musicSearch: { search: async() => ({ list: [{ source: 'kg', name: 'Song', singer: 'Singer', interval: '04:15' }] }) } }
  const mg = { musicSearch: { search: async() => ({}) } }
  const sdk = load('src/renderer/utils/musicSdk/index.js', {
    '../musicRequest': load('src/renderer/utils/musicRequest.ts', { './message': { requestMsg: {} } }, { setTimeout: shortTimer }),
    './bi': {}, './kw/index': kw, './kg/index': kg, './mg/index': mg, './wy/index': {}, './tx/index': {}, './bd/index': {}, './xm': {}, './api-source': {},
  }).default
  const result = await sdk.findMusic({ name: 'Song', singer: 'Singer', source: 'wy', interval: '04:15' })
  assert.deepEqual(Array.from(result, song => song.source), ['kg'])
})

test('PC 切歌能中止无响应的自定义脚本清单，旧任务不会调用脚本', async() => {
  const requestMsg = { cancelRequest: 'cancel http' }
  let cleaned = 0
  const controller = new AbortController()
  const resolve = load('src/renderer/core/music/userApiFallback.ts', {
    '@common/utils/userApiFallback': load('src/common/utils/userApiFallback.ts'),
    '@renderer/utils/musicRequest': load('src/renderer/utils/musicRequest.ts', { './message': { requestMsg } }),
    '@renderer/utils/ipc': { getUserApiList: () => new Promise(() => {}) },
    '@common/utils/vueTools': { watch: () => () => { cleaned++ } },
    '@renderer/store/setting': {}, '@renderer/utils': {}, '@renderer/utils/message': { requestMsg },
  }).resolveCustomMusicUrl
  const pending = resolve({ source: 'kg' }, '128k', { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { message: requestMsg.cancelRequest })
  assert.equal(cleaned, 1)
})


test('PC 首选本地匹配卡住会继续联网取址；手动切歌后不再启动联网播放', async() => {
  const requestMsg = { cancelRequest: 'cancel http' }
  let probesCancelled = 0
  let online = 0
  const api = load('src/renderer/core/music/index.ts', {
    './online': { getMusicUrl: async() => { online++; return 'https://audio.test/song' } },
    './local': {}, './download': {}, './utils': {}, './lyricFile': {}, '@renderer/store/coverOverrides': {},
    '@renderer/store/setting': { appSetting: { 'player.preferLocal': true } }, '@renderer/utils/message': { requestMsg },
    '@renderer/utils/musicRequest': load('src/renderer/utils/musicRequest.ts', { './message': { requestMsg } }, {
      setTimeout: fn => setTimeout(fn, 15),
    }),
    './preferLocal': { findLocalPlayback: (_song, _quality, { signal }) => new Promise(() => {
      signal.addEventListener('abort', () => { probesCancelled++ })
    }) },
  })
  const musicInfo = { id: 'wy_1', source: 'wy' }
  assert.equal(await api.getMusicUrl({ musicInfo }), 'https://audio.test/song')
  const controller = new AbortController()
  const pending = api.getMusicUrl({ musicInfo, requestOptions: { signal: controller.signal } })
  controller.abort()
  await assert.rejects(pending, { message: requestMsg.cancelRequest })
  assert.equal(online, 1)
  assert.equal(probesCancelled, 2)
})

test('本地与下载条目的磁盘无响应后能回退到线上，手动取消不会启动回退', async() => {
  const requestMsg = { cancelRequest: 'cancelled' }
  const wait = load('src/renderer/utils/musicRequest.ts', { './message': { requestMsg } }, {
    setTimeout: (callback, delay) => setTimeout(callback, delay === 3500 ? 5 : delay),
  })
  const online = { id: 'song', source: 'tx', meta: {} }
  const downloaded = { id: 'd', progress: 100, metadata: { musicInfo: online } }
  const local = { id: 'l', source: 'local', meta: { filePath: '/media/song.mp3' } }
  let calls = 0
  const pending = () => new Promise(() => {})
  const deps = {
    '@renderer/utils/musicRequest': wait, '@renderer/utils/message': { requestMsg },
    '@renderer/utils/music': { getLocalFilePath: pending, getDownloadFilePath: pending },
    '@renderer/store/download/utils': { buildSavePath: () => '/media' },
    '@common/utils/common': {}, '@renderer/store/list/action': {}, '@renderer/utils/ipc': {}, '@renderer/store/setting': {},
    './online': { getMusicUrl: async() => { calls++; return 'online' } },
    './utils': { getOnlineOtherSourceMusicUrlByLocal: async() => { calls++; return { url: 'online', isFromCache: true } } },
  }
  for (const [file, musicInfo] of [['local', local], ['download', downloaded]]) {
    const api = load('src/renderer/core/music/' + file + '.ts', deps)
    const options = { musicInfo, isRefresh: false }
    assert.equal(await api.getMusicUrl(options), 'online')
    const controller = new AbortController()
    const active = api.getMusicUrl({ ...options, requestOptions: { signal: controller.signal } })
    controller.abort()
    await assert.rejects(active, /cancelled/)
  }
  assert.equal(calls, 2)
})
