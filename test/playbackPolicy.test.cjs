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

test('禁用降档只试原档位；取消取址后不再启动平台搜索', async() => {
  let searches = 0, requests = 0
  const controller = new AbortController()
  await assert.rejects(policy.resolveQualityFirst({
    quality: 'flac', downgrade: false, signal: controller.signal, cancelledMessage: 'cancelled',
    original: async() => { requests++; controller.abort(); throw Error('failed') },
    alternatives: async() => { searches++; return [] },
    fallback: async() => { throw Error('should not reach') },
  }), /cancelled/)
  assert.equal(searches, 0)
  assert.equal(requests, 1)
  assert.deepEqual(Array.from(policy.playbackQualitySteps('flac', false)), ['flac'])

  let backupNotified = 0
  await policy.resolveWithSlowBackup({
    cancelledMessage: 'cancelled',
    onBackup: () => { backupNotified++ },
    primary: async() => { throw Error('primary down') },
    official: async() => 'https://official.test/ok.mp3',
    backup: async() => 'https://backup.test/ok.mp3',
  })
  assert.equal(backupNotified, 0)

  const backupUrl = await policy.resolveWithSlowBackup({
    cancelledMessage: 'cancelled',
    onBackup: () => { backupNotified++ },
    primary: async() => { throw Error('primary down') },
    official: async() => null,
    backup: async() => 'https://backup.test/ok.mp3',
  })
  assert.equal(backupUrl, 'https://backup.test/ok.mp3')
  assert.equal(backupNotified, 1)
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
