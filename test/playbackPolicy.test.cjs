const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.join(__dirname, '..')
const mobile = fs.existsSync(path.join(root, 'src/utils/playbackPolicy.ts'))
function load(file, deps = {}) {
  const context = {
    exports: {},
    Error,
    Number,
    Date,
    Math,
    String,
    Array,
    Uint8Array,
    AbortController,
    setTimeout,
    clearTimeout,
    globalThis,
    console: { warn() {} },
    require: id => {
      if (!(id in deps)) throw Error(id)
      return deps[id]
    },
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context)
  return context.exports
}
const policy = load(mobile ? 'src/utils/playbackPolicy.ts' : 'src/common/utils/playbackPolicy.ts')
const streamProbe = load(mobile ? 'src/utils/audioStreamProbe.ts' : 'src/common/utils/audioStreamProbe.ts')

test('平台顺序去重、过滤未知值并补齐，候选原数组不被修改', () => {
  assert.deepEqual(Array.from(policy.fallbackPlatformOrder('kg,kg,invalid,tx')), ['kg', 'tx', 'wy', 'kw', 'mg'])
  const items = Object.freeze([{ source: 'wy', id: 1 }, { source: 'kg', id: 2 }, { source: 'kg', id: 3 }])
  assert.deepEqual(Array.from(policy.orderFallbackCandidates(items, 'kg,wy'), item => item.id), [2, 3, 1])
  assert.equal(items[0].id, 1)
})

test('跨平台回退优先尝试已登录音乐账号的平台，并保持多个已登录平台间的配置顺序', () => {
  const items = Object.freeze([
    { source: 'kw', id: 'kw1' },
    { source: 'wy', id: 'wy1' },
    { source: 'kg', id: 'kg1' },
    { source: 'tx', id: 'tx1' },
  ])
  assert.deepEqual(
    Array.from(policy.orderFallbackCandidates(items, 'kw,kg,wy,tx', ['tx']), item => item.id),
    ['tx1', 'kw1', 'kg1', 'wy1'],
  )
  assert.deepEqual(
    Array.from(policy.orderFallbackCandidates(items, 'kw,kg,wy,tx', ['tx', 'wy']), item => item.id),
    ['wy1', 'tx1', 'kw1', 'kg1'],
  )
  assert.deepEqual(
    Array.from(policy.orderFallbackCandidates(items, 'kw,kg,wy,tx', []), item => item.id),
    ['kw1', 'kg1', 'wy1', 'tx1'],
  )
})

test('二进制音频流嗅探可精确区分 16-bit/24-bit FLAC、WAV 与伪无损 MP3，且对忽略 Range 的大流立即中止下载', async() => {
  const flac16 = new Uint8Array(42)
  flac16.set([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 0x22], 0)
  flac16.set([0x0a, 0xc4, 0x42, 0xf0], 18) // 44.1kHz, stereo, 16-bit
  const res16 = streamProbe.inspectAudioStreamBytes(flac16)
  assert.equal(res16.quality, 'flac')
  assert.equal(res16.spec, 'FLAC · 16-bit / 44.1kHz')

  const flac24 = new Uint8Array(42)
  flac24.set([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 0x22], 0)
  flac24.set([0x17, 0x70, 0x03, 0x70], 18) // 96kHz, stereo, 24-bit
  const res24 = streamProbe.inspectAudioStreamBytes(flac24)
  assert.equal(res24.quality, 'flac24bit')
  assert.equal(res24.spec, 'FLAC · 24-bit / 96kHz')

  const wav24 = new Uint8Array(44)
  wav24.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 0)
  wav24.set([0x80, 0xbb, 0x00, 0x00], 24) // 48kHz
  wav24.set([24, 0], 34) // 24-bit
  const resWav = streamProbe.inspectAudioStreamBytes(wav24)
  assert.equal(resWav.quality, 'wav')
  assert.equal(resWav.spec, 'WAV · 24-bit / 48kHz')

  // 无后缀代理流实为 128kbps MP3 时如实揭露，不再沿用虚标的 flac
  const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x00])
  const fakeFlac = await streamProbe.probeRemoteAudioStream('https://proxy.example/stream?track=99', {
    durationSec: 200,
    fallbackQuality: 'flac',
    fetchImpl: async() => ({
      status: 206,
      headers: {
        get(name) {
          if (name === 'content-type') return 'application/octet-stream'
          if (name === 'content-range') return 'bytes 0-13/3200000'
          return null
        },
      },
      arrayBuffer: async() => mp3Bytes.buffer,
    }),
  })
  assert.equal(fakeFlac.quality, '128k')
  assert.equal(fakeFlac.spec, 'MP3 · 128 kbps')

  // 服务端忽略 Range 返回 200 大文件且无流式 Reader 时，绝不调用 arrayBuffer() 全量拉流
  let fullBodyBuffered = false
  let signalAborted = false
  const nonRangeRes = await streamProbe.probeRemoteAudioStream('https://cdn.example/opaque-track', {
    durationSec: 200,
    fallbackQuality: '320k',
    fetchImpl: async(_url, init) => {
      init.signal.addEventListener('abort', () => { signalAborted = true })
      return {
        status: 200,
        body: null,
        headers: {
          get(name) {
            if (name === 'content-type') return 'audio/mpeg'
            if (name === 'content-length') return '8000000'
            return null
          },
        },
        arrayBuffer: async() => {
          fullBodyBuffered = true
          return new ArrayBuffer(8000000)
        },
      }
    },
  })
  assert.equal(fullBodyBuffered, false)
  assert.equal(signalAborted, true)
  assert.equal(nonRangeRes.quality, '320k')
  assert.equal(nonRangeRes.spec, 'MP3 · 320 kbps')
})

test('网易云响应音质以实际档位或码率为准，未知信息不冒充 Hi-Res', () => {
  assert.equal(policy.neteasePlaybackQuality('standard', 128000), '128k')
  assert.equal(policy.neteasePlaybackQuality('hires', 2400000), 'flac24bit')
  assert.equal(policy.neteasePlaybackQuality(undefined, 320000), '320k')
  assert.equal(policy.neteasePlaybackQuality(undefined, undefined), null)
})

const tracks = ['tx', 'wy', 'kg', 'kw'].map(source => ({ source, id: source + '_1' }))
const routeOptions = {
  initial: tracks.slice(0, 1), firstDelayMs: 8, nextDelayMs: 8, rateLimitMessage: '429',
  quality: '128k', downgrade: false, cancelledMessage: 'cancelled',
}

test('首选快则不搜索；慢时最多两个平台并行，命中立即取消落后请求', async() => {
  let searched = 0
  const search = async() => { searched++; return tracks }
  assert.equal(await policy.resolvePlaybackRoutes({ ...routeOptions, search, request: async item => item.source }), 'tx')
  assert.equal(searched, 0)
  const calls = []
  let active = 0, peak = 0, cancelled = 0
  const result = await policy.resolvePlaybackRoutes({
    ...routeOptions, search,
    request: async(item, quality, signal) => {
      calls.push(item.source)
      peak = Math.max(peak, ++active)
      if (item.source === 'tx') return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => { cancelled++; reject(Error('cancelled')) })
      })
      await new Promise(resolve => setTimeout(resolve, 15))
      active--
      if (item.source !== 'kw') throw Error('no music')
      return item.source
    },
  })
  assert.equal(result, 'kw')
  assert.deepEqual(calls, ['tx', 'wy', 'kg', 'kw'])
  assert.equal(peak, 2)
  assert.equal(cancelled, 1)
  assert.equal(searched, 1)
})

test('两路都卡住后才使用第三个位置，快速失败时可继续补位，成功后停止所有请求', async() => {
  const calls = []
  const started = Date.now()
  let peak = 0, active = 0, cancelled = 0
  const result = await policy.resolvePlaybackRoutes({
    ...routeOptions, recoveryDelayMs: 35,
    search: async() => [...tracks, { source: 'mg', id: 'mg_1' }],
    request: async(item, quality, signal) => {
      calls.push([item.source, Date.now() - started])
      peak = Math.max(peak, ++active)
      if (item.source === 'tx' || item.source === 'wy') return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => { cancelled++; reject(Error('cancelled')) })
      })
      await new Promise(resolve => setTimeout(resolve, 12))
      active--
      if (item.source === 'kg') throw Error('missing')
      return item.source
    },
  })
  assert.equal(result, 'kw')
  assert.equal(peak, 3)
  assert.equal(cancelled, 2)
  assert.ok(calls[2][1] - calls[1][1] >= 34)
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.deepEqual(calls.map(([source]) => source), ['tx', 'wy', 'kg', 'kw'])
})

test('即使允许第三路，前两路及时成功、切歌或限流均不触发额外平台', async() => {
  for (const event of ['ready', 'cancelled', '429']) {
    const calls = []
    const controller = new AbortController()
    const pending = policy.resolvePlaybackRoutes({
      ...routeOptions, recoveryDelayMs: 40, signal: controller.signal,
      search: async() => tracks,
      request: async item => {
        calls.push(item.source)
        if (item.source === 'tx') return new Promise(() => {})
        await new Promise(resolve => setTimeout(resolve, 12))
        if (event === 'ready') return item.source
        if (event === 'cancelled') controller.abort()
        throw Error(event)
      },
    })
    if (event === 'ready') assert.equal(await pending, 'wy')
    else await assert.rejects(pending, { message: event })
    await new Promise(resolve => setTimeout(resolve, 45))
    assert.deepEqual(calls, ['tx', 'wy'])
  }
})

test('快候选成功不等慢搜索；快候选失败时能接住迟到的匹配，且不重复取址', async() => {
  for (const fast of [true, false]) {
    const calls = []
    let complete
    const full = new Promise(resolve => { complete = resolve })
    const result = await policy.resolvePlaybackRoutes({
      ...routeOptions,
      search: async emit => { emit([tracks[1]]); return full },
      request: async item => {
        calls.push(item.source)
        if (item.source === 'wy') {
          if (fast) return 'wy'
          complete(tracks)
        }
        if (item.source === 'kw') return 'kw'
        throw Error('failed')
      },
    })
    complete(tracks)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(result, fast ? 'wy' : 'kw')
    assert.deepEqual(calls, fast ? ['tx', 'wy'] : ['tx', 'wy', 'kg', 'kw'])
  }
})

test('切歌、暂停与限流不会触发后续平台或降档请求', async() => {
  for (const reason of ['cancelled', '429']) {
    const calls = []
    const controller = new AbortController()
    await assert.rejects(policy.resolvePlaybackRoutes({
      ...routeOptions, signal: controller.signal, quality: '320k', downgrade: true,
      search: async() => tracks,
      request: async item => {
        calls.push(item.source)
        if (item.source === 'tx') return new Promise(() => {})
        if (reason === 'cancelled') controller.abort()
        throw Error(reason)
      },
    }), { message: reason })
    assert.deepEqual(calls, ['tx', 'wy'])
  }
})

test('禁用降档只试原档位；取消取址后不再启动平台搜索', async() => {
  let searches = 0, requests = 0
  const controller = new AbortController()
  await assert.rejects(policy.resolvePlaybackRoutes({
    initial: [{ id: '1', source: 'tx' }], firstDelayMs: 10, rateLimitMessage: '429',
    quality: 'flac', downgrade: false, signal: controller.signal, cancelledMessage: 'cancelled',
    request: async() => { requests++; controller.abort(); throw Error('failed') },
    search: async() => { searches++; return [] },
  }), /cancelled/)
  assert.equal(searches, 0)
  assert.equal(requests, 1)
  assert.deepEqual(Array.from(policy.playbackQualitySteps('flac', false)), ['flac'])

  let backupNotified = 0
  const officialUrl = await policy.resolveWithSlowBackup({
    cancelledMessage: 'cancelled',
    onBackup: () => { backupNotified++ },
    primary: async() => { throw Error('primary down') },
    official: async() => 'https://official.test/ok.mp3',
    backup: async() => { throw Error('backup down') },
  })
  assert.equal(officialUrl, 'https://official.test/ok.mp3')
  assert.equal(backupNotified, 1)

  const backupUrl = await policy.resolveWithSlowBackup({
    cancelledMessage: 'cancelled',
    onBackup: () => { backupNotified++ },
    primary: async() => { throw Error('primary down') },
    official: async() => null,
    backup: async() => 'https://backup.test/ok.mp3',
  })
  assert.equal(backupUrl, 'https://backup.test/ok.mp3')
  assert.equal(backupNotified, 2)
})

if (mobile) test('官方返回低音质不会污染严格音质缓存；严格请求不再隐藏降档', async() => {
  const calls = []
  const api = load('src/core/music/official.ts', {
    '@/utils/playbackPolicy': policy,
    '@/utils/request': { httpFetch: (url, options) => {
      calls.push(options.form.level)
      return { promise: Promise.resolve({ body: { code: 200, data: [{ code: 200, url: 'https://audio.test/low.mp3', level: 'standard', br: 128000 }] } }) }
    } },
    '@/utils/musicSdk/wy/utils/crypto': { weapi: data => data },
    '@/core/musicAccount/cookies': { getProviderCookies: async() => ({}), isNeteaseLoginCookieValid: () => false },
    '@/core/musicAccount/qqCredentials': { isQQLoginCookieValid: () => false },
  })
  const song = { id: 'wy_1', source: 'wy', meta: { songId: 1 } }
  assert.equal((await api.getOfficialMusicUrl(song, 'flac', false, true)).quality, '128k')
  assert.equal(await api.getOfficialMusicUrl(song, 'flac', false, false), null)
  assert.deepEqual(calls, ['lossless', 'lossless'])
  assert.equal((await api.getOfficialMusicUrl(song, '128k', false, false)).quality, '128k')

  // 非会员账号返回 30 秒试听片段 (freeTrialInfo) 时拒绝采纳，交给自定义源或跨平台回退播完整版
  const trialApi = load('src/core/music/official.ts', {
    '@/utils/playbackPolicy': policy,
    '@/utils/request': { httpFetch: () => ({
      promise: Promise.resolve({ body: { code: 200, data: [{ code: 200, url: 'https://audio.test/trial-30s.mp3', level: 'standard', br: 128000, freeTrialInfo: { start: 0, end: 30 } }] } }),
    }) },
    '@/utils/musicSdk/wy/utils/crypto': { weapi: data => data },
    '@/core/musicAccount/cookies': { getProviderCookies: async() => ({}), isNeteaseLoginCookieValid: () => false },
    '@/core/musicAccount/qqCredentials': { isQQLoginCookieValid: () => false },
  })
  assert.equal(await trialApi.getOfficialMusicUrl({ id: 'wy_vip', source: 'wy', meta: { songId: 2 } }, '320k', true, true), null)
})
