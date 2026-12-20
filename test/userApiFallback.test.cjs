const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.join(__dirname, '..')
const mobile = fs.existsSync(path.join(root, 'src/utils/userApiFallback.ts'))
const source = mobile ? 'src/utils/userApiFallback.ts' : 'src/common/utils/userApiFallback.ts'
const sandbox = { exports: {}, setTimeout, clearTimeout, AbortController, Date, Promise }
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, source), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, sandbox)
const { getUserApiProviderIds, resolveUserApiFallback, USER_API_CANCELLED } = sandbox.exports
const primary = 'user_api_primary', backup = 'user_api_backup', unused = 'user_api_unused'
const info = (id, qualitys = ['128k']) => ({ id, name: id, sources: { tx: { type: 'music', actions: ['musicUrl'], qualitys } } })
const flush = async() => { for (let i = 0; i < 30; i++) await Promise.resolve() }
const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }
const harness = (overrides = {}) => {
  const calls = []
  const options = {
    providers: [primary, backup], source: 'tx', quality: '128k', timeoutMs: 20, budgetMs: 400,
    getInfo: async id => { calls.push(`init:${id}`); return info(id) },
    request: (id, quality) => {
      calls.push(`request:${id}:${quality}`)
      return { promise: id === primary ? Promise.reject(Error('unavailable')) : Promise.resolve('https://music.example/backup.mp3') }
    },
    ...overrides,
  }
  return { calls, run: () => resolveUserApiFallback(options), options }
}

test('an unsupported platform cannot reappear from a lower quality cache', async() => {
  const h = harness({
    quality: 'flac', preferQuality: true,
    getInfo: async id => id === primary ? { id, name: id, sources: {} } : info(id, ['320k']),
    readCache: async(id, quality) => id === primary && quality === '320k' ? 'https://music.example/stale.mp3' : null,
  })
  assert.equal((await h.run()).providerId, backup)
})

test('script rejection without an Error is reported without interrupting fallback', async() => {
  for (const failure of [null, 'Cancel request', { message: 'Cancel request' }]) {
    const failures = []
    const h = harness({
      request: id => ({ promise: id === primary ? Promise.reject(failure) : Promise.resolve('https://audio.test/ok') }),
      onFailure: (id, quality, error) => { failures.push(error.message) },
    })
    assert.equal((await h.run()).providerId, backup)
    assert.equal(typeof failures[0], 'string')
    assert.notEqual(failures[0], USER_API_CANCELLED)
  }
})

test('排队时只读缓存：跳过失效、已失败、被封锁的地址，未命中不初始化脚本', async() => {
  const url = 'https://audio.test/kw.mp3'
  for (const mode of ['success', 'excluded', 'blocked', 'expired', 'empty']) {
    const h = harness({
      cacheOnly: true, allowQualityFallback: false,
      excludedUrls: new Set(mode === 'excluded' ? [url] : []),
      isProviderBlocked: id => mode === 'blocked' && id === backup,
      readCache: async id => id === primary || mode === 'empty' ? null : mode === 'expired' ? url + '?expires=1600000000' : url,
    })
    if (mode === 'success') {
      const result = await h.run()
      assert.equal(result.isFromCache, true)
      assert.equal(result.providerId, backup)
    } else await assert.rejects(h.run())
    assert.deepEqual(h.calls, [], mode)
  }
})

test('strict quality ignores lower-quality cache and never requests a lower tier', async() => {
  const cacheReads = []
  const h = harness({ quality: 'flac', allowQualityFallback: false,
    getInfo: async id => info(id, ['128k']),
    readCache: async(id, quality) => { cacheReads.push(quality); return quality === '128k' ? 'https://audio.test/low.mp3' : null },
  })
  await assert.rejects(h.run())
  assert.deepEqual(cacheReads, ['flac', 'flac'])
  assert.deepEqual(h.calls, [])
})

test('only explicitly selected existing providers are used, primary first and deduplicated', () => {
  assert.deepEqual(Array.from(getUserApiProviderIds(primary, [backup, primary, backup, 'deleted'], [{ id: primary }, { id: backup }, { id: unused }])), [primary, backup])
  assert.deepEqual(Array.from(getUserApiProviderIds('temp', [backup], [{ id: backup }])), [])
})
test('primary success never initializes a backup', async() => {
  const h = harness({ request: () => ({ promise: Promise.resolve('https://music.example/primary.mp3') }) })
  const result = await h.run()
  assert.equal(result.providerId, primary)
  assert.equal(result.isFromCache, false)
  assert.deepEqual(h.calls, [`init:${primary}`])
})

test('primary-only and backup-only phases never promote or duplicate the primary source', () => {
  const imported = [{ id: primary }, { id: backup }]
  assert.deepEqual(Array.from(getUserApiProviderIds(primary, [backup, primary], imported, 'primary')), [primary])
  assert.deepEqual(Array.from(getUserApiProviderIds(primary, [backup, primary], imported, 'backup')), [backup])
  assert.deepEqual(Array.from(getUserApiProviderIds('user_api_deleted', [backup], imported, 'primary')), [])
})

test('an expired cached URL is skipped and refreshed on the primary before any backup', async() => {
  const h = harness({
    excludedUrls: new Set(['https://music.example/expired.mp3']),
    readCache: async() => 'https://music.example/expired.mp3',
    request: () => ({ promise: Promise.resolve('https://music.example/fresh.mp3') }),
  })
  const result = await h.run()
  assert.equal(result.url, 'https://music.example/fresh.mp3')
  assert.equal(result.providerId, primary)
  assert.deepEqual(h.calls, [`init:${primary}`])
})
test('failed primary falls back in order and reports the actual provider', async() => {
  const h = harness()
  const result = await h.run()
  assert.equal(result.providerId, backup)
  assert.equal(result.providerName, backup)
  assert.deepEqual(h.calls, [`init:${primary}`, `request:${primary}:128k`, `init:${backup}`, `request:${backup}:128k`])
})
test('QQ, NetEase and Kugou each fall back without changing the song platform', async() => {
  for (const source of ['tx', 'wy', 'kg']) {
    const requests = []
    const h = harness({ source, getInfo: async id => ({ id, name: id, sources: { [source]: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } } }),
      request: id => { requests.push(id); return { promise: id === primary ? Promise.reject(Error('network error')) : Promise.resolve('https://music.example/backup.mp3') } },
    })
    assert.equal((await h.run()).providerId, backup)
    assert.deepEqual(requests, [primary, backup])
  }
})

test('a primary init failure does not block a healthy backup', async() => {
  const h = harness({ getInfo: async id => { if (id === primary) throw Error('source init failed'); return info(id) } })
  assert.equal((await h.run()).providerId, backup)
})
test('unsupported platform and quality are skipped without sending a request', async() => {
  const h = harness({ quality: '320k', getInfo: async id => id === primary ? { id, sources: {} } : info(id, ['128k']) })
  const result = await h.run()
  assert.equal(result.quality, '128k')
  assert.deepEqual(h.calls, [`request:${backup}:128k`])
})
test('try a lower declared quality on the primary before changing scripts', async() => {
  const calls = []
  const h = harness({ quality: 'flac', getInfo: async id => info(id, ['flac', '128k']), request: (id, quality) => {
    calls.push([id, quality])
    return { promise: quality === 'flac' ? Promise.reject(Error('quality unavailable')) : Promise.resolve('https://music.example/standard.mp3') }
  } })
  assert.equal((await h.run()).providerId, primary)
  assert.deepEqual(calls, [[primary, 'flac'], [primary, '128k']])
})
test('timeout cancels the stalled request and proceeds to backup', async() => {
  let cancelled = 0
  const h = harness({ request: id => id === primary
    ? { promise: new Promise(() => {}), cancel: () => { cancelled++ } }
    : { promise: Promise.resolve('https://music.example/backup.mp3') } })
  assert.equal((await h.run()).providerId, backup)
  assert.equal(cancelled, 1)
})
test('timeout still falls back when cancelling rejects the pending operation', async() => {
  const pending = deferred()
  let cancelled = 0
  const h = harness({ request: id => id === primary
    ? { promise: pending.promise, cancel: () => { cancelled++; pending.reject(Error(USER_API_CANCELLED)) } }
    : { promise: Promise.resolve('https://music.example/backup.mp3') } })
  assert.equal((await h.run()).providerId, backup)
  assert.equal(cancelled, 1)
})

test('invalid and previously failed URLs fall through to the next script', async() => {
  for (const failedUrl of ['', 'javascript:alert(1)', 'https://music.example/bad.mp3']) {
    const h = harness({ excludedUrls: new Set(['https://music.example/bad.mp3']), request: id => ({ promise: Promise.resolve(id === primary ? failedUrl : 'https://music.example/good.mp3') }) })
    assert.equal((await h.run()).providerId, backup)
  }
})
test('already cancelled requests execute no scripts', async() => {
  const controller = new AbortController()
  controller.abort()
  const h = harness({ signal: controller.signal })
  await assert.rejects(h.run(), { message: USER_API_CANCELLED })
  assert.deepEqual(h.calls, [])
})
test('cancelling one concurrent request does not affect the other or start its backup', async() => {
  const controller = new AbortController()
  const pending = deferred()
  let cancelled = 0
  const first = harness({ signal: controller.signal, request: () => ({ promise: pending.promise, cancel: () => { cancelled++ } }) })
  const result = first.run()
  await flush()
  controller.abort()
  await assert.rejects(result, { message: USER_API_CANCELLED })
  pending.resolve('https://music.example/stale.mp3')
  const second = harness()
  assert.equal((await second.run()).providerId, backup)
  assert.ok(cancelled >= 1)
  assert.deepEqual(first.calls, [`init:${primary}`])
})
test('switching settings or deleting a source stops the old fallback chain', async() => {
  const pending = deferred()
  let current = true
  const h = harness({ isCurrent: () => current, request: () => ({ promise: pending.promise }) })
  const result = h.run()
  await flush()
  current = false
  pending.reject(Error('source removed'))
  await assert.rejects(result, { message: USER_API_CANCELLED })
  assert.deepEqual(h.calls, [`init:${primary}`])
})
test('cache lookup is scoped to its provider and cannot revive a disabled source', async() => {
  const reads = []
  const h = harness({ readCache: async(id, quality) => { reads.push([id, quality]); return id === backup ? 'https://music.example/cached.mp3' : '' } })
  const result = await h.run()
  assert.equal(result.providerId, backup)
  assert.equal(result.isFromCache, true)
  assert.deepEqual(reads, [[primary, '128k'], [backup, '128k']])
  assert.ok(!h.calls.includes(`init:${backup}`))
})
test('excluded routes and blocked providers are not retried', async() => {
  const h = harness({ isProviderBlocked: id => id === primary })
  assert.equal((await h.run()).providerId, backup)
  assert.ok(!h.calls.includes(`init:${primary}`))
  const other = harness({ isExcluded: (id, quality, cached) => !cached && id === primary })
  assert.equal((await other.run()).providerId, backup)
  assert.ok(!other.calls.includes(`request:${primary}:128k`))
})
test('total request budget bounds a long chain of unavailable scripts', async() => {
  const calls = []
  const h = harness({ providers: Array.from({ length: 20 }, (_, i) => `user_api_${i}`), budgetMs: 35,
    getInfo: async id => info(id), request: id => { calls.push(id); return { promise: new Promise(() => {}) } },
  })
  await assert.rejects(h.run(), /timeout/)
  assert.ok(calls.length <= 3)
})
test('backup selection survives setting updates and reloads, invalid data is rejected', () => {
  const file = mobile ? 'src/config/setting.ts' : 'src/main/utils/index.ts'
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  const start = text.indexOf('const primitiveType =')
  const mergeStart = text.indexOf('export const mergeSetting =', start) >= 0 ? text.indexOf('export const mergeSetting =', start) : text.indexOf('const mergeSetting =', start)
  const end = text.indexOf('export const updateSetting', mergeStart)
  const excerpt = text.slice(start, end).replace(/export /g, '') + '\nexports.mergeSetting = mergeSetting'
  const ctx = { exports: {} }
  vm.runInNewContext(ts.transpileModule(excerpt, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, ctx)
  const defaults = { version: '1', 'common.apiSource': primary, 'common.apiBackupSources': [] }
  const saved = ctx.exports.mergeSetting(defaults, { 'common.apiBackupSources': [backup] }).setting
  assert.deepEqual(Array.from(saved['common.apiBackupSources']), [backup])
  const loaded = ctx.exports.mergeSetting(defaults, JSON.parse(JSON.stringify(saved))).setting
  assert.deepEqual(Array.from(loaded['common.apiBackupSources']), [backup])
  for (const bad of [null, 1, {}, ['not_a_script'], [42]]) {
    assert.deepEqual(Array.from(ctx.exports.mergeSetting(defaults, { 'common.apiBackupSources': bad }).setting['common.apiBackupSources']), [])
  }
})

test('quality first checks higher-tier backups before using a cached primary downgrade', async() => {
  const h = harness({ quality: 'flac', preferQuality: true,
    getInfo: async id => info(id, id === primary ? ['128k'] : ['flac']),
    readCache: async(id, quality) => id === primary && quality === '128k' ? 'https://audio.test/low' : null,
  })
  const result = await h.run()
  assert.equal(result.quality, 'flac')
  assert.equal(result.providerId, backup)
  assert.equal(result.isFromCache, false)
})

test('populated track metadata caps custom API quality requests and rejects nonexistent 24-bit when strict', async() => {
  const metadataQualitys = { '128k': { size: '3MB' }, '320k': { size: '8MB' }, flac: { size: '25MB' } }
  const strict = harness({
    quality: 'flac24bit',
    allowQualityFallback: false,
    metadataQualitys,
    getInfo: async id => info(id, ['128k', '320k', 'flac', 'flac24bit']),
  })
  await assert.rejects(strict.run(), /requested quality unavailable/)
  assert.deepEqual(strict.calls, [])

  const adaptive = harness({
    quality: 'flac24bit',
    preferQuality: true,
    metadataQualitys,
    getInfo: async id => info(id, ['128k', '320k', 'flac', 'flac24bit']),
    request: (id, quality) => {
      adaptive.calls.push(`request:${id}:${quality}`)
      return { promise: id === primary ? Promise.reject(Error('unavailable')) : Promise.resolve('https://music.example/sq.flac') }
    },
  })
  const result = await adaptive.run()
  assert.equal(result.quality, 'flac')
  assert.equal(result.providerId, backup)
  assert.deepEqual(adaptive.calls, [`request:${primary}:flac`, `request:${backup}:flac`])
})

test('primary supporting only HQ skips stale SQ cache and picks SQ backup under preferQuality', async() => {
  const h = harness({
    quality: 'flac',
    preferQuality: true,
    getInfo: async id => info(id, id === primary ? ['128k', '320k'] : ['128k', '320k', 'flac']),
    readCache: async(id, quality) => id === primary && quality === 'flac' ? 'https://stale.example/primary-sq.flac' : null,
    request: (id, quality) => {
      h.calls.push(`request:${id}:${quality}`)
      return { promise: Promise.resolve(`https://music.example/${id}-${quality}.flac`) }
    },
  })
  const result = await h.run()
  assert.equal(result.providerId, backup)
  assert.equal(result.quality, 'flac')
  assert.deepEqual(h.calls, [`request:${backup}:flac`])
})

test('QQ quality parser ignores missing, null or "0" size_hires while preserving real 24-bit playback', async() => {
  const txDir = path.join(root, 'src/renderer/utils/musicSdk/tx')
  const loadTx = (file) => {
    const deps = {
      '../../request': {},
      '../../index': { formatPlayTime: () => '03:30', sizeFormate: s => `${s}B`, decodeName: s => s, dateFormat: s => s, formatPlayCount: s => s },
      '../utils': { formatSingerName: () => 'Artist' },
      './utils': { signRequest: () => ({ promise: Promise.resolve({}) }) },
    }
    const ctx = { exports: {}, require: id => deps[id] }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(txDir, file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, ctx)
    return ctx.exports.default
  }
  const search = loadTx('musicSearch.js')
  const leaderboard = loadTx('leaderboard.js')
  const songList = loadTx('songList.js')
  const makeRow = sizeHires => ({
    title: 'Track', mid: 'mid1', id: 1, interval: 210, singer: [{ name: 'Artist' }], album: { name: 'Alb', mid: 'amid1' },
    file: { media_mid: 'm1', size_128mp3: 100, size_320mp3: 200, size_flac: 300, ...(sizeHires === undefined ? {} : { size_hires: sizeHires }) },
  })
  for (const invalid of [undefined, null, 0, '0']) {
    for (const parsed of [search.handleResult([makeRow(invalid)])[0], leaderboard.filterData([makeRow(invalid)])[0], songList.filterListDetail([makeRow(invalid)])[0]]) {
      assert.ok(!('flac24bit' in parsed._types))
      assert.ok(parsed.types.every(t => t.type !== 'flac24bit'))
    }
  }
  const real = search.handleResult([makeRow(400)])[0]
  assert.equal(real._types.flac24bit.size, '400B')
  const strictReal = harness({
    quality: 'flac24bit',
    allowQualityFallback: false,
    preferQuality: true,
    metadataQualitys: real._types,
    getInfo: async id => info(id, ['128k', '320k', 'flac', 'flac24bit']),
    request: (id, quality) => {
      strictReal.calls.push(`request:${id}:${quality}`)
      return { promise: Promise.resolve(`https://music.example/${id}-${quality}`) }
    },
  })
  const res = await strictReal.run()
  assert.equal(res.quality, 'flac24bit')
  assert.equal(res.providerId, primary)
})


test('inferUrlAudioQuality detects real CDN bitrate/prefix and defeats silent fake-FLAC downgrades', async() => {
  const { inferUrlAudioQuality } = sandbox.exports
  assert.equal(inferUrlAudioQuality('https://dl.stream.qqmusic.qq.com/RS01001abc.flac?vkey=1', 'flac'), 'flac24bit')
  assert.equal(inferUrlAudioQuality('https://dl.stream.qqmusic.qq.com/F000001abc.flac?vkey=1', 'flac24bit'), 'flac')
  assert.equal(inferUrlAudioQuality('https://dl.stream.qqmusic.qq.com/M800001abc.mp3?vkey=1', 'flac'), '320k')
  assert.equal(inferUrlAudioQuality('https://dl.stream.qqmusic.qq.com/M500001abc.mp3?vkey=1', 'flac'), '128k')
  assert.equal(inferUrlAudioQuality('https://api.example/audio?br=128000', 'flac'), '128k')
  assert.equal(inferUrlAudioQuality('https://api.example/audio?level=lossless', '320k'), 'flac')
  assert.equal(inferUrlAudioQuality('https://m801.music.126.net/hash/track.mp3', 'flac', true), '320k')
  assert.equal(inferUrlAudioQuality('https://cdn.test/track.mp3?level=lossless&br=128000', 'flac', true), '128k')
  assert.equal(inferUrlAudioQuality('https://cdn.test/track.mp3?level=lossless', 'flac', true), '320k')
  assert.equal(inferUrlAudioQuality('https://cdn.test/track.flac?br=960000', 'flac24bit', true), 'flac')
  assert.equal(inferUrlAudioQuality('https://cdn.test/track-24bit.flac', 'flac24bit', true), 'flac24bit')

  // Under preferQuality, primary silently returning 128k MP3 yields to a backup with real FLAC
  const upgraded = harness({
    quality: 'flac',
    preferQuality: true,
    verifyActualQuality: true,
    getInfo: async id => info(id, ['128k', '320k', 'flac']),
    request: (id, quality) => {
      upgraded.calls.push(`${id}:${quality}`)
      return {
        promise: Promise.resolve(id === primary
          ? 'https://dl.stream.qqmusic.qq.com/M500001silent.mp3'
          : 'https://dl.stream.qqmusic.qq.com/F000001true.flac'),
      }
    },
  })
  const win = await upgraded.run()
  assert.equal(win.providerId, backup)
  assert.equal(win.quality, 'flac')

  // When backup also lacks FLAC, falls back to primary's already-fetched 128k URL with honest quality and no duplicate 128k request
  const honestFallback = harness({
    quality: 'flac',
    preferQuality: true,
    verifyActualQuality: true,
    getInfo: async id => info(id, ['128k', 'flac']),
    request: (id, quality) => {
      honestFallback.calls.push(`${id}:${quality}`)
      return {
        promise: id === primary
          ? Promise.resolve('https://dl.stream.qqmusic.qq.com/M500001silent.mp3')
          : Promise.reject(Error('unavailable')),
      }
    },
  })
  const kept = await honestFallback.run()
  assert.equal(kept.providerId, primary)
  assert.equal(kept.quality, '128k')
  assert.equal(kept.requestedQuality, 'flac')
  assert.deepEqual(honestFallback.calls, [`${primary}:flac`, `${backup}:flac`])
})

test('isMusicUrlExpired skips expired CDN URLs in cache and refreshes automatically', async() => {
  const { isMusicUrlExpired } = sandbox.exports
  const now = 1_800_000_000_000
  const pastSec = Math.floor((now - 60_000) / 1000)
  const futureSec = Math.floor((now + 600_000) / 1000)
  assert.equal(isMusicUrlExpired(`https://cdn.example/a.mp3?expire=${pastSec}`, now), true)
  assert.equal(isMusicUrlExpired(`https://cdn.example/a.mp3?expire=${futureSec}`, now), false)
  assert.equal(isMusicUrlExpired(`https://cdn.example/a.mp3?wsTime=${pastSec.toString(16)}`, now), true)
  assert.equal(isMusicUrlExpired('https://s3.example/a.flac?X-Amz-Date=20250101T000000Z&X-Amz-Expires=300', now), true)

  const expiredEpoch = Math.floor((Date.now() - 120_000) / 1000)
  const h = harness({
    readCache: async id => id === primary ? `https://cdn.example/stale.mp3?expire=${expiredEpoch}` : null,
    request: () => ({ promise: Promise.resolve('https://cdn.example/live.mp3') }),
  })
  const res = await h.run()
  assert.equal(res.url, 'https://cdn.example/live.mp3')
  assert.equal(res.isFromCache, false)
})

test('三条备用中前一条挂起、第二条不可用，第三条不必等待第一条超时', async() => {
  const calls = [], errors = []
  let stopped = false
  const h = harness({
    providers: [primary, backup, unused], hedgeDelayMs: 10, timeoutMs: 250,
    request: id => {
      calls.push(id)
      if (id === primary) return { promise: new Promise(() => {}), cancel: () => { stopped = true } }
      if (id === backup) return { promise: Promise.reject(Error('not supported')) }
      return { promise: Promise.resolve('https://audio.test/last') }
    },
    onFailure: id => { errors.push(id) },
  })
  assert.equal((await h.run()).providerId, unused)
  assert.deepEqual(calls, [primary, backup, unused])
  assert.deepEqual(errors, [backup], '已取消的慢请求不能被记成超时')
  assert.equal(stopped, true)
})

test('原曲前两条线路均挂起时错峰放行第三条，成功即取消等待，不再触发第四条', async() => {
  const calls = [], cancelled = []
  const h = harness({
    providers: [primary, backup, unused, 'user_api_fourth'], fastStart: true, hedgeDelayMs: 10, timeoutMs: 500,
    request: id => {
      calls.push(id)
      return id === unused
        ? { promise: Promise.resolve('https://audio.test/third') }
        : { promise: new Promise(() => {}), cancel: () => { cancelled.push(id) } }
    },
  })
  const result = await h.run()
  assert.equal(result.providerId, unused)
  assert.deepEqual(calls, [primary, backup, unused])
  assert.deepEqual(cancelled, [primary, backup])
})

test('hedged primary-to-backup racing wakes backup when primary stalls and cancels the loser', async() => {
  let primaryCancelled = 0
  const h = harness({
    timeoutMs: 250,
    hedgeDelayMs: 12,
    request: id => id === primary
      ? { promise: new Promise(() => {}), cancel: () => { primaryCancelled++ } }
      : { promise: Promise.resolve('https://music.example/fast-backup.mp3') },
  })
  const res = await h.run()
  assert.equal(res.providerId, backup)
  assert.equal(res.url, 'https://music.example/fast-backup.mp3')
  assert.equal(primaryCancelled, 1)
})

test('获胜后，仍在初始化或读缓存的另一源不会再取址或更改健康记录', async() => {
  for (const phase of ['init', 'cache']) {
    const pending = deferred(), started = deferred(), winner = deferred()
    const requests = [], reports = []
    const h = harness({
      hedgeDelayMs: 5, timeoutMs: 2000, budgetMs: 4000,
      getInfo: async id => {
        if (id === backup && phase === 'init') { started.resolve(); await pending.promise }
        return info(id)
      },
      readCache: async id => {
        if (id === backup && phase === 'cache') { started.resolve(); await pending.promise }
        return null
      },
      request: id => { requests.push(id); return { promise: winner.promise } },
      onFailure: id => reports.push(id),
    })
    const result = h.run()
    await started.promise
    winner.resolve('https://music.example/main.mp3')
    assert.equal((await result).providerId, primary)
    pending.resolve()
    await flush()
    assert.deepEqual(requests, [primary])
    assert.deepEqual(reports, [])
  }
})

test('同一脚本各平台独立冷却，其他平台成功不清除原平台冷却', () => {
  const tracker = sandbox.exports.createUserApiHealthTracker()
  const candidates = [primary, backup]
  const blocked = source => tracker.isCoolingDown(primary, candidates, Date.now(), source)
  for (const source of ['tx', 'wy', 'tx']) tracker.recordFailure(primary, Error('timeout'), 0, false, source)
  assert.equal(blocked('tx'), true)
  assert.equal(blocked('wy'), false)
  assert.equal(blocked('kg'), false)
  tracker.recordSuccess(primary, 50, 'wy')
  assert.equal(blocked('tx'), true)
  tracker.reset(primary)
  assert.equal(blocked('tx'), false)
})

test('缓存读取卡住后不逐档重复等待，仍向当前脚本取址', async() => {
  let reads = 0
  const h = harness({
    quality: 'flac',
    readCache: async() => { reads++; return new Promise(() => {}) },
    request: () => ({ promise: Promise.resolve('https://music.example/fresh.mp3') }),
  })
  assert.equal((await h.run()).providerId, primary)
  assert.equal(reads, 1)
})

test('health tracker trips cooldown on consecutive transport errors but keeps half-open safety valve when all cool down', () => {
  const { createUserApiHealthTracker } = sandbox.exports
  const tracker = createUserApiHealthTracker({ failureThreshold: 2, cooldownMs: 60_000 })
  tracker.recordSuccess(primary, 240)
  assert.equal(tracker.getSnapshot(primary).successRate, 100)
  assert.equal(tracker.getSnapshot(primary).avgLatencyMs, 240)

  // Non-transport business error (song unavailable) does NOT trip circuit breaker
  tracker.recordFailure(primary, new Error('song unavailable'), 180)
  tracker.recordFailure(primary, new Error('quality unavailable'), 190)
  assert.equal(tracker.isCoolingDown(primary, [primary, backup]), false)

  // Two consecutive transport timeouts DO trip cooldown
  tracker.recordFailure(primary, new Error('music API request timeout'), 8500)
  assert.equal(tracker.isCoolingDown(primary, [primary, backup]), false)
  tracker.recordFailure(primary, new Error('ETIMEDOUT'), 8500)
  assert.equal(tracker.isCoolingDown(primary, [primary, backup]), true)

  // Safety valve: if backup ALSO trips cooldown, earliest recovering provider is unblocked so playback never deadlocks
  tracker.recordFailure(backup, new Error('network error'), 1000)
  tracker.recordFailure(backup, new Error('network error'), 1000)
  const blockedCount = [primary, backup].filter(id => tracker.isCoolingDown(id, [primary, backup])).length
  assert.equal(blockedCount, 1)

  tracker.reset(primary)
  assert.equal(tracker.isCoolingDown(primary, [primary, backup]), false)
})
