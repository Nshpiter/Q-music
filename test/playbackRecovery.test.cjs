const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.join(__dirname, '..')
const mobile = fs.existsSync(path.join(root, 'src/core/player/player.ts'))
const base = mobile ? 'src/core/player/' : 'src/renderer/core/player/'
function load(file, dependencies = {}, globals = {}) {
  const context = { exports: {}, console: { log() {}, warn() {} }, AbortController, Error, URL, ...globals,
    require: id => { if (!(id in dependencies)) throw Error('Missing test dependency: ' + id); return dependencies[id] },
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context, { filename: file })
  return context.exports
}
const flush = async() => { for (let i = 0; i < 60; i++) await Promise.resolve() }
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

function harness() {
  const timers = new Map()
  let timerId = 0
  const setTimeout = (fn, delay = 0) => { const id = ++timerId; timers.set(id, { fn, delay }); return id }
  const clearTimeout = id => timers.delete(id)
  const recovery = load(base + 'recovery.ts')
  const tracks = ['one', 'two', 'three', 'four'].map(id => ({ id, source: 'tx', name: id, singer: 'artist', meta: {} }))
  const state = { isPlay: false, isPlayPending: false, playMusicInfo: { musicInfo: tracks[0], listId: 'test', isTempPlay: false },
    playInfo: { playerListId: 'test', playerPlayIndex: 0 }, musicInfo: { id: 'one' }, playedList: [], tempPlayList: [], progress: { nowPlayTime: 0 },
  }
  const isPlay = { get value() { return state.isPlay }, set value(value) { state.isPlay = value } }
  const isPlayPending = { get value() { return state.isPlayPending }, set value(value) { state.isPlayPending = value } }
  let status = '', resources = [], positions = [], empty = true
  let request = async() => { throw Error('source unavailable') }
  let filter = async() => ({ filteredList: playbackSession.list('test', tracks), playerIndex: state.playInfo.playerPlayIndex })
  const lx = { isPlayedStop: false, gettingUrlId: '', restorePlayInfo: null }
  const app_event = new Proxy({}, { get: (_, name) => () => { if (name === 'pause' || name === 'error') state.isPlay = false } })
  const globals = { setTimeout, clearTimeout, setImmediate: fn => setTimeout(fn),
    window: { lx, app_event, i18n: { t: key => key } }, global: { lx, app_event, i18n: { t: key => key } },
  }
  const noop = () => {}
  const setting = { 'player.togglePlayMethod': 'listLoop', 'player.autoSkipOnError': true, 'player.playQuality': '128k' }
  const info = {
    getList: id => id ? playbackSession.list(id, tracks) : [], getSourceList: () => tracks, setPlayListId: id => { state.playInfo.playerListId = id },
    setPlayMusicInfo: (listId, musicInfo, isTempPlay = false) => { state.playMusicInfo = { listId, musicInfo, isTempPlay }; state.musicInfo.id = musicInfo?.id; state.playInfo.playerPlayIndex = listId ? playbackSession.list(listId, tracks).indexOf(musicInfo) : -1; if (!musicInfo) state.playInfo.playerListId = null },
    updatePlayIndex: () => {
      if (!state.playMusicInfo.isTempPlay) state.playInfo.playerPlayIndex = playbackSession.list('test', tracks).indexOf(state.playMusicInfo.musicInfo)
    },
    setMusicInfo: data => Object.assign(state.musicInfo, data),
  }
  // PC 用 shallowReactive 对象，保持对象身份。
  const pcPlayback = state.playMusicInfo
  const pcInfo = { ...info, setPlayMusicInfo: (listId, musicInfo, isTempPlay = false) => { Object.assign(pcPlayback, { listId, musicInfo, isTempPlay }); state.musicInfo.id = musicInfo?.id; if (!isTempPlay) state.playInfo.playerPlayIndex = listId ? playbackSession.list(listId, tracks).indexOf(musicInfo) : -1; if (!musicInfo) state.playInfo.playerListId = null } }
  const plugins = { getCurrentTime: () => state.progress.nowPlayTime, isEmpty: () => empty, setPause: () => { state.isPlay = false }, setPlay: () => { state.isPlay = true }, setStop: () => { empty = true; state.isPlay = false; state.progress.nowPlayTime = 0 },
    setResource: (...args) => { resources.push(mobile ? args[1] : args[0]); positions.push(args[1]); empty = false }, isInitialized: () => true, initial: async() => {}, initTrackInfo: noop,
  }
  const music = { getMusicUrl: (...args) => request(...args), getMusicPlayUrlInfo: async(...args) => ({ url: await request(...args), quality: '128k' }),
    getPicPath: async() => '', getLyricInfo: async() => ({ lyric: '', tlyric: 'translated', rawlrcInfo: { lyric: '' } }), isCustomApiSource: () => true,
  }
  const { PlaybackSession } = load(mobile ? 'src/utils/playbackSession.ts' : 'src/common/utils/playbackSession.ts')
  const playbackSession = new PlaybackSession()
  const common = { [mobile ? '@/core/localFavorite' : '@renderer/core/localFavorite']: { getFavoriteListId: () => 'love' }, './session': { playbackSession }, './recovery': recovery, './utils': { filterList: (...args) => filter(...args) } }
  const dep = mobile ? {
    ...common, '@/store/player/action': { updatePlayIndex: (_, index) => { state.playInfo.playerPlayIndex = index } }, '@/plugins/player': plugins, '@/core/player/playStatus': { setStatusText: val => { status = val }, setIsPlayPending: val => { state.isPlayPending = val } },
    '@/store/player/state': state, '@/store/setting/state': { setting }, '@/core/player/playInfo': info,
    '@/core/player/playedList': { clearPlayedList: noop, addPlayedList: noop, removePlayedList: noop },
    '@/core/player/tempPlayList': { clearTempPlayeList: () => { state.tempPlayList.splice(0) }, removeTempPlayList: index => state.tempPlayList.splice(index, 1) },
    '@/core/music': music, '@/core/music/online': { findMatchedTranslation: async() => '' },
    '@/utils/message': { requestMsg: { tooManyRequests: 'rate limited', cancelRequest: 'cancelled' } }, '@/utils/common': { getRandom: () => 2 },
    'react-native-background-timer': { setTimeout, clearTimeout },
    '@/utils/tools': { debounceBackgroundTimer: fn => (...args) => setTimeout(() => fn(...args), 200), checkNotificationPermission: async() => {}, checkIgnoringBatteryOptimization: noop, requestStoragePermission: async() => true },
    '@/utils/nativeModules/utils': { needsSharedFileAccess: async() => false }, '@/config/constant': { LIST_IDS: { LOVE: 'love' } },
    '@/core/list': { addListMusics: noop, removeListMusics: noop }, '@/core/dislikeList': { addDislikeInfo: noop }, '@/core/common': { updateSetting: noop },
  } : {
    ...common, '@renderer/core/music/playbackReport': load('src/renderer/core/music/playbackReport.ts'), '@renderer/plugins/player': plugins,
    '@renderer/store/player/state': { ...state, isPlay, isPlayPending, playMusicInfo: pcPlayback, playbackSourceInfo: { value: null } },
    '@renderer/store/player/action': { ...pcInfo, clearPlayedList: noop, clearTempPlayeList: () => { state.tempPlayList.splice(0) }, addPlayedList: noop, setAllStatus: val => { status = val }, removeTempPlayList: index => state.tempPlayList.splice(index, 1), removePlayedList: noop },
    '@renderer/store/setting': { appSetting: setting }, '../music/index': music, '../music/translation': { findMatchedTranslation: async() => '' },
    '@common/utils/userApiFallback': load('src/common/utils/userApiFallback.ts'),
    '@renderer/utils/musicRequest': load('src/renderer/utils/musicRequest.ts', { './message': { requestMsg: { cancelRequest: 'cancelled' } } }, globals),
    '@renderer/utils/message': { requestMsg: { tooManyRequests: 'rate limited', cancelRequest: 'cancelled' } }, '@renderer/utils/index': { getRandom: () => 2 },
    '@renderer/store/list/action': { addListMusics: noop, removeListMusics: noop }, '@renderer/store/list/state': { loveList: { id: 'love' } },
    '@renderer/core/dislikeList': { addDislikeInfo: noop }, '@renderer/utils/ipc': { removeMusicUrl: noop },
  }
  const api = load(base + (mobile ? 'player.ts' : 'action.ts'), dep, globals)
  const fire = async(delay) => {
    for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.fn() }
    await flush()
  }
  return { api, state, setting, tracks, resources, positions, timers, playbackSession, recovery: recovery.playbackRecovery, fire, status: () => status,
    request: fn => { request = fn }, filter: fn => { filter = fn },
    start: async(index = 0) => { await api.playList('test', index); await fire(200); await flush() },
  }
}

if (!mobile) test('播放器将勾选备用的歌曲交给统一的限时竞速与官方兜底流程', async() => {
  const h = harness()
  h.setting['common.apiBackupSources'] = ['user_api_backup']
  const attempts = []
  h.request(async({ requestOptions }) => {
    attempts.push([requestOptions.routeStrategy, requestOptions.userApiScope])
    return 'https://example.test/resolved.mp3'
  })
  await h.start()
  assert.deepEqual(attempts, [['all', undefined]])
  assert.deepEqual(h.resources, ['https://example.test/resolved.mp3'])
})

if (!mobile) test('手选歌曲平台不强制官方线路，关闭跨平台时不回退原曲', async() => {
  for (const fallback of [true, false]) {
    const h = harness()
    const selected = { ...h.tracks[0], source: 'wy', id: 'selected', meta: {} }
    h.tracks[0].meta.toggleMusicInfo = selected
    h.setting['player.autoSourceFallback'] = fallback
    h.setting['common.apiSource'] = 'user_api_primary'
    h.setting['common.apiBackupSources'] = ['user_api_backup']
    const attempts = []
    h.request(async({ musicInfo, allowToggleSource, requestOptions }) => {
      attempts.push([musicInfo.id, allowToggleSource, requestOptions.routeStrategy, requestOptions.originalMusicInfo?.id])
      return 'https://example.test/' + requestOptions.routeStrategy
    })
    await h.start()
    assert.deepEqual(attempts, [['selected', fallback, 'all', fallback ? 'one' : undefined]])
  }
})

if (!mobile) test('关闭跨平台时，自定义与官方都失败也只走一次统一策略', async() => {
  const h = harness()
  h.setting['player.autoSourceFallback'] = false
  const attempts = []
  h.request(async({ allowToggleSource, requestOptions }) => {
    attempts.push([allowToggleSource, requestOptions.routeStrategy])
    throw Error('unavailable')
  })
  await h.start()
  assert.deepEqual(attempts, [[false, 'all']])
  assert.equal(h.status(), 'unavailable')
})

function watchApiSettings(h, t, preload) {
  const vue = require('vue')
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const setting = vue.reactive(h.setting)
  const noop = () => {}
  const dependencies = {
    '@common/utils/vueTools': { watch: vue.watch, onBeforeUnmount: noop },
    '@renderer/store/setting': { appSetting: setting },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/utils': {}, '@renderer/plugins/player': {}, '@renderer/store/player/action': {},
    '@renderer/store/player/state': h.state, '@renderer/core/player/utils': {}, '@renderer/core/player': h.api,
    '@common/hotKey': { HOTKEY_PLAYER: new Proxy({}, { get: () => ({ action: '' }) }) },
  }
  for (const name of ['MediaSessionInfo', 'PlayProgress', 'PlayEvent', 'Lyric', 'Volume', 'WatchList', 'PlaybackRate',
    'SoundEffect', 'MaxOutputChannelCount', 'PreloadNextMusic', 'OfficialPlaybackReport', 'PlayHistory', 'KeyboardSeek']) {
    dependencies['./use' + name] = () => noop
  }
  const globals = { window: { app_event: { on: noop }, key_event: { on: noop } } }
  if (preload) {
    preload.events = {}
    preload.playing = { value: true }
    dependencies['./usePreloadNextMusic'] = load('src/renderer/core/useApp/usePlayer/usePreloadNextMusic.ts', {
      ...dependencies,
      '@renderer/store/player/state': { ...h.state, isPlay: preload.playing },
      '@renderer/store/player/playProgress': { playProgress: { maxPlayTime: 100 } },
      '@renderer/plugins/player': { onTimeupdate: fn => { preload.tick = fn }, getCurrentTime: () => 95, getPlaybackRate: () => 1 },
      '@renderer/core/player': { ...h.api, getNextPlayMusicInfo: async() => ({ musicInfo: h.tracks[1] }) },
      '@renderer/core/music': { getMusicUrl: preload.request },
    }, {
      window: { lx: { isPlayedStop: false }, app_event: { on(name, fn) { preload.events[name] = fn } } },
      setTimeout(fn) { preload.timeout = fn; return fn },
      clearTimeout(fn) { if (preload.timeout === fn) preload.timeout = null },
      Audio: class {
        constructor() { preload.probes++; this.events = {} }
        addEventListener(name, fn) { this.events[name] = fn }
        removeEventListener(name) { delete this.events[name] }
        hasAttribute() { return false }
        set src(url) {
          if (preload.probe) preload.probe(this, url)
          else this.events[preload.probeResult ?? 'canplay']()
        }
      },
    }).default
  }
  scope.run(() => load('src/renderer/core/useApp/usePlayer/usePlayer.ts', dependencies, globals).default())
  return setting
}

function onlinePreload(h, t) {
  const requests = [], writes = [], probes = []
  const provider = 'user_api_primary'
  h.setting['common.apiSource'] = provider
  h.setting['player.crossfadeSeconds'] = 0
  const preload = { probes: 0, url: 'https://example.test/first', probe(audio, url) { probes.push(url); preload.audio = audio } }
  const online = load('src/renderer/core/music/online.ts', {
    '@renderer/utils/musicSdk/alignLyricExtras': {}, '@renderer/utils/musicSdk/bi': {}, '@renderer/store/list/action': {},
    '@renderer/store/setting': { appSetting: h.setting },
    '@renderer/utils/ipc': { saveMusicUrl: (track, quality, url, id) => writes.push([track.id, quality, url, id]) },
    './utils': { handleGetOnlineMusicUrl: async({ musicInfo, quality, isRefresh, requestOptions }) => {
      requests.push([isRefresh, [...(requestOptions.excludedUrls ?? [])]])
      return { musicInfo, quality, url: preload.url, cacheProviderId: provider, transportMode: 'api' }
    } },
  })
  preload.request = online.getMusicUrl
  h.request(preload.request)
  watchApiSettings(h, t, preload)
  return { preload, requests, writes, probes }
}

if (!mobile) test('预取失败只在本轮排除这个地址，强刷同线路的新地址通过试播才缓存并交接', async t => {
  for (const same of [false, true]) {
    const h = harness(), { preload, requests, writes, probes } = onlinePreload(h, t)
    const first = preload.url
    preload.tick()
    await flush()
    assert.deepEqual(writes, [])
    preload.audio.error = { code: 4 }
    preload.audio.events.error()
    if (!same) preload.url = 'https://example.test/refreshed'
    await flush()
    assert.deepEqual(requests, [[false, []], [true, [first]]])
    assert.deepEqual(probes, same ? [first] : [first, preload.url])
    assert.deepEqual(writes, [])
    if (!same) {
      preload.audio.events.canplay()
      await flush()
      assert.deepEqual(writes, [['two', '128k', preload.url, 'user_api_primary']])
    }
    await h.start(1)
    assert.equal(requests.length, same ? 3 : 2)
    if (same) assert.deepEqual(requests[2], [false, []])
    assert.deepEqual(h.resources, [preload.url])
    assert.deepEqual(writes, [['two', '128k', preload.url, 'user_api_primary']])
  }
})

if (!mobile) test('预听超时或临时断网允许原地址强刷恢复；媒体中止不重试', async t => {
  for (const code of ['timeout', 2, 1]) {
    const h = harness(), { preload, requests, writes } = onlinePreload(h, t)
    preload.tick()
    await flush()
    if (code === 'timeout') preload.timeout()
    else {
      preload.audio.error = { code }
      preload.audio.events.error()
    }
    await flush()
    assert.deepEqual(writes, [])
    assert.deepEqual(requests, code === 1 ? [[false, []]] : [[false, []], [true, []]])
    if (code === 1) continue
    preload.audio.events.canplay()
    await flush()
    assert.deepEqual(writes, [['two', '128k', preload.url, 'user_api_primary']])
  }
})

if (!mobile) test('暂停时清理进行中的预听，恢复后允许从原地址重新试播', async t => {
  const h = harness(), { preload, requests, writes } = onlinePreload(h, t)
  preload.tick()
  await flush()
  preload.playing.value = false
  preload.events.pause()
  preload.tick()
  await flush()
  assert.equal(preload.timeout, null)
  assert.deepEqual(preload.audio.events, {})
  assert.deepEqual(requests, [[false, []]])
  assert.deepEqual(writes, [])
  preload.playing.value = true
  preload.tick()
  await flush()
  preload.audio.events.canplay()
  await flush()
  assert.deepEqual(requests, [[false, []], [false, []]])
  assert.deepEqual(writes, [['two', '128k', preload.url, 'user_api_primary']])
})

if (!mobile) test('暂停或切歌取消预听，迟到的可播回调不覆盖正式播放的新缓存', async t => {
  for (const event of ['pause', 'musicToggled']) {
    const h = harness(), { preload, requests, writes } = onlinePreload(h, t)
    preload.tick()
    await flush()
    preload.audio.events.canplay()
    preload.playing.value = false
    preload.events[event]()
    preload.tick()
    preload.url = 'https://example.test/normal'
    await h.start(1)
    assert.equal(preload.timeout, null)
    assert.deepEqual(requests, [[false, []], [false, []]])
    assert.deepEqual(h.resources, [preload.url])
    assert.deepEqual(writes, [['two', '128k', preload.url, 'user_api_primary']])
  }
})

if (!mobile) test('预加载沿用手选平台与跨平台策略；换源中止旧预加载，迟到结果不试播', async t => {
  const h = harness(), pending = deferred(), calls = []
  h.tracks[1].meta.toggleMusicInfo = { id: 'picked', source: 'kg', meta: {} }
  h.setting['player.crossfadeSeconds'] = 0
  h.setting['player.autoSourceFallback'] = false
  const preload = { probes: 0, request: async options => { calls.push(options); return calls.length === 1 ? pending.promise : '' } }
  const setting = watchApiSettings(h, t, preload)
  preload.tick()
  await flush()
  assert.equal(calls[0].musicInfo.id, 'picked')
  assert.equal(calls[0].allowToggleSource, false)
  setting['common.apiSource'] = 'user_api_new'
  await flush()
  assert.equal(calls[0].requestOptions.signal.aborted, true)
  pending.resolve('https://example.test/old')
  await flush()
  assert.equal(preload.probes, 0)
  preload.tick()
  await flush()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].requestOptions.signal.aborted, false)
})

if (!mobile) test('下一首复用刚试播通过的备用线路一次；换歌、改音质、改主源、失效及试播失败都不能误用', async t => {
  for (const scenario of ['ready', 'other', 'quality', 'source', 'expired', 'error']) {
    const h = harness()
    h.setting['player.crossfadeSeconds'] = 0
    h.setting['common.apiSource'] = 'user_api_main'
    h.setting['common.apiBackupSources'] = ['user_api_backup']
    const stream = 'https://example.test/ready' + (scenario == 'expired' ? '?expire=1600000000' : '')
    const preload = { probes: 0, probeResult: scenario == 'error' ? 'error' : 'canplay', request: async({ onResolved }) => {
      onResolved?.({ mode: 'api', quality: '128k', resolvedSource: 'kw', cacheProviderId: 'user_api_backup', routeKey: 'api:kw' })
      return stream
    } }
    const setting = watchApiSettings(h, t, preload)
    preload.tick()
    await flush()
    assert.equal(preload.probes, 1)
    if (scenario == 'quality') setting['player.playQuality'] = '320k'
    if (scenario == 'source') setting['common.apiSource'] = 'user_api_other'
    h.request(async() => 'https://example.test/fresh')
    await h.start(scenario == 'other' ? 2 : 1)
    assert.deepEqual(h.resources, [scenario == 'ready' ? stream : 'https://example.test/fresh'], scenario)
    await h.start(1)
    assert.equal(h.resources.at(-1), 'https://example.test/fresh')
  }
})

if (!mobile) test('等待官方地址时修改线路立即取消并重取，迟到的旧地址不能抢回', async t => {
  const h = harness(), old = deferred()
  h.setting['common.apiSource'] = 'user_api_a'
  const setting = watchApiSettings(h, t)
  const signals = []
  h.request(async({ requestOptions }) => {
    signals.push(requestOptions.signal)
    return signals.length == 1 ? old.promise : 'https://example.test/new'
  })
  await h.start()
  setting['common.apiSource'] = 'user_api_b'
  setting['common.apiBackupSources'] = ['user_api_a']
  await flush()
  assert.equal(signals[0].aborted, true)
  old.resolve('https://example.test/old')
  await flush()
  assert.equal(signals.length, 2)
  assert.deepEqual(h.resources, ['https://example.test/new'])
})

if (!mobile) test('播放中换源保留旧音频，拿到新地址才按最新进度切换', async() => {
  const h = harness(), next = deferred()
  h.request(async() => 'https://example.test/old')
  await h.start()
  h.state.isPlay = true
  h.state.isPlayPending = false
  h.state.progress.nowPlayTime = 37
  h.request(() => next.promise)
  h.api.reloadForApiChange(true)
  await flush()
  assert.equal(h.state.isPlay, true)
  assert.equal(h.state.progress.nowPlayTime, 37)
  h.state.progress.nowPlayTime = 40
  next.resolve('https://example.test/new')
  await flush()
  assert.deepEqual(h.positions, [0, 40])
})

if (!mobile) test('换源取址失败时保留原流，不跳歌；用户暂停可取消，恢复后才重试', async() => {
  const h = harness()
  h.request(async() => 'https://example.test/old')
  await h.start()
  h.state.isPlay = true
  h.state.isPlayPending = false
  h.state.progress.nowPlayTime = 22
  h.request(async() => { throw Error('no source') })
  h.api.reloadForApiChange(true)
  await flush()
  assert.equal(h.state.isPlay, true)
  assert.equal(h.state.isPlayPending, false)
  assert.equal([...h.timers.values()].some(timer => timer.delay === 5000), false)
  const pending = deferred()
  h.request(() => pending.promise)
  h.api.reloadForApiChange(true)
  h.api.pause()
  pending.resolve('https://example.test/stale')
  await flush()
  assert.deepEqual(h.resources, ['https://example.test/old'])
  h.request(async() => 'https://example.test/resume')
  h.api.play()
  await flush()
  assert.deepEqual(h.resources, ['https://example.test/old', 'https://example.test/resume'])
  assert.deepEqual(h.positions, [0, 22])
})

if (!mobile) test('旧流临时缓冲时换源失败或返回相同地址，保留缓冲期限，恢复后不误跳歌', async() => {
  for (const sameUrl of [false, true]) {
    const h = harness(), pending = deferred(), url = 'https://example.test/old'
    h.request(async() => url)
    await h.start()
    h.state.isPlay = true
    h.state.isPlayPending = false
    h.request(() => pending.promise)
    h.api.reloadForApiChange(true)
    // waiting 会依次触发 pause、playerWaiting，和用户主动暂停不同。
    h.state.isPlay = false
    h.state.isPlayPending = true
    if (sameUrl) pending.resolve(url)
    else pending.reject(Error('unavailable'))
    await flush()
    assert.deepEqual(h.resources, [url])
    assert.equal(h.state.isPlayPending, true)
    assert.equal(h.status(), 'player__buffering')
    assert.equal([...h.timers.values()].some(timer => timer.delay === 5000), false)
    h.state.isPlay = true
    h.state.isPlayPending = false
    h.recovery.resetFailures()
    await h.fire(5000)
    assert.equal(h.state.playMusicInfo.musicInfo, h.tracks[0])
  }
})

if (!mobile) test('热切时旧地址缓冲超时，正在解析的线路排除坏地址，迟到的相同链接不接管', async() => {
  for (const fallback of [false, true]) {
    const h = harness(), pending = deferred(), old = 'https://example.test/old'
    const backup = 'https://example.test/backup'
    h.request(async() => old)
    await h.start()
    h.state.isPlay = true
    h.state.isPlayPending = false
    h.state.progress.nowPlayTime = 42
    let excluded
    h.request(({ requestOptions }) => {
      excluded = requestOptions.excludedUrls
      return pending.promise
    })
    h.api.reloadForApiChange(true)
    h.state.isPlay = false
    h.api.retryMusicUrl(h.tracks[0])
    assert.ok(excluded.has(old))
    pending.resolve(fallback ? backup : old)
    await flush()
    assert.deepEqual(h.resources, fallback ? [old, backup] : [old])
    assert.deepEqual(h.positions, fallback ? [0, 42] : [0])
    assert.equal([...h.timers.values()].some(timer => timer.delay === 5000), !fallback)
  }
})

if (!mobile) test('热切途中连续暂停和恢复，两次过期解析均不能抢回旧流', async() => {
  const h = harness(), first = deferred(), second = deferred(), calls = []
  h.request(async() => 'https://example.test/old')
  await h.start()
  h.state.isPlay = true
  h.state.isPlayPending = false
  h.state.progress.nowPlayTime = 39
  h.request(async({ isRefresh, requestOptions }) => {
    calls.push({ isRefresh, signal: requestOptions.signal })
    return calls.length === 1 ? first.promise : calls.length === 2 ? second.promise : 'https://example.test/new'
  })
  h.api.reloadForApiChange(true)
  h.api.pause()
  h.api.play()
  h.api.pause()
  h.api.play()
  second.resolve('https://example.test/late2')
  first.resolve('https://example.test/late1')
  await flush()
  assert.deepEqual(calls.map(call => [call.isRefresh, call.signal.aborted]), [[true, true], [true, true], [true, false]])
  assert.deepEqual(h.resources, ['https://example.test/old', 'https://example.test/new'])
  assert.deepEqual(h.positions, [0, 39])
  h.state.isPlay = true
  h.state.isPlayPending = false
  h.api.pause()
  h.api.play()
  await flush()
  assert.equal(calls.length, 3)
  assert.equal(h.state.isPlay, true)
})

if (!mobile) test('连续手选平台后取址失败只保留上次能播的版本，过期结果不抢回', async() => {
  const h = harness(), late = deferred()
  const track = h.tracks[0]
  track.meta.toggleMusicInfo = { source: 'kw', id: 'playing', meta: {} }
  h.request(async() => 'https://example.test/playing')
  await h.start()
  h.state.isPlay = true
  h.state.isPlayPending = false
  track.meta.toggleMusicInfo = { source: 'kg', id: 'slow', meta: {} }
  h.request(() => late.promise)
  h.api.reloadCurrentMusic('128k', 'source')
  track.meta.toggleMusicInfo = null
  h.request(async() => { throw Error('unavailable') })
  h.api.reloadCurrentMusic('128k', 'source')
  await flush()
  late.resolve('https://example.test/late')
  await flush()
  assert.equal(h.status(), 'player__keeping_source')
  assert.equal(track.meta.toggleMusicInfo?.source, 'kw')
  assert.deepEqual(h.resources, ['https://example.test/playing'])
  assert.equal(h.state.isPlayPending, false)
})

if (!mobile) test('切音质直接找自动命中的平台，换主源仍先找原曲，不能污染歌单', async() => {
  const h = harness()
  const match = { id: 'kw_one', source: 'kw', meta: {} }
  const requests = []
  h.request(async({ musicInfo, onResolved }) => {
    requests.push(musicInfo.source)
    onResolved({ mode: 'api', resolvedSource: 'kw', resolvedMusicInfo: match, quality: '128k' })
    return 'https://example.test/' + requests.length
  })
  await h.start()
  h.state.isPlay = true
  h.state.isPlayPending = false
  h.api.reloadCurrentMusic('320k')
  await flush()
  h.api.reloadForApiChange(true)
  await flush()
  assert.deepEqual(requests, ['tx', 'kw', 'tx'])
  assert.equal(h.tracks[0].meta.toggleMusicInfo, undefined)
})

if (!mobile) test('备用变化不打断稳定主源，换主源续播，暂停时换源等待下一次播放', async t => {
  const h = harness()
  h.setting['common.apiSource'] = 'user_api_a'
  const setting = watchApiSettings(h, t)
  h.request(async({ onResolved }) => {
    const id = setting['common.apiSource']
    onResolved({ mode: 'api', resolvedSource: 'tx', cacheProviderId: id, routeKey: 'api:' + id, quality: '128k' })
    return 'https://example.test/' + id
  })
  await h.start()
  h.state.isPlay = true
  h.state.isPlayPending = false
  h.state.progress.nowPlayTime = 37
  setting['common.apiBackupSources'] = ['user_api_b']
  await flush()
  assert.equal(h.resources.length, 1)
  setting['common.apiSource'] = 'user_api_b'
  await flush()
  assert.deepEqual(h.positions, [0, 37])
  h.state.progress.nowPlayTime = 64
  h.api.pause()
  setting['common.apiSource'] = 'user_api_c'
  await flush()
  assert.equal(h.resources.length, 2)
  assert.equal(h.state.isPlayPending, false)
  h.api.play()
  await flush()
  assert.equal(h.resources.at(-1), 'https://example.test/user_api_c')
  assert.equal(h.positions.at(-1), 64)
})

if (!mobile) test('换源中旧音频也断流，保留最后进度且不再把旧流当成可用', async() => {
  for (const success of [true, false]) {
    const h = harness(), pending = deferred()
    h.request(async() => 'https://example.test/old')
    await h.start()
    h.state.isPlay = true
    h.state.isPlayPending = false
    h.request(() => pending.promise)
    h.api.reloadForApiChange(true)
    h.state.progress.nowPlayTime = 57
    h.api.retryMusicUrl(h.tracks[0])
    if (success) pending.resolve('https://example.test/new')
    else pending.reject(Error('unavailable'))
    await flush()
    if (success) assert.deepEqual(h.positions, [0, 57])
    else {
      assert.equal(h.state.isPlay, false)
      assert.equal(h.status(), 'unavailable')
      assert.ok([...h.timers.values()].some(timer => timer.delay === 5000))
    }
  }
})

if (!mobile) test('添加可用备用源时重新尝试官方兜底歌曲，不打断本地、下载或 B 站', async t => {
  for (const mode of ['official', 'local', 'download', 'bi']) {
    const h = harness()
    h.setting['common.apiSource'] = 'user_api_a'
    if (mode == 'bi') h.tracks[0].source = 'bi'
    const setting = watchApiSettings(h, t)
    let requests = 0
    h.request(async({ onResolved }) => {
      requests++
      onResolved({ mode, resolvedSource: h.tracks[0].source, cacheProviderId: 'user_api_a', quality: '128k' })
      return 'https://example.test/' + mode
    })
    await h.start()
    h.state.isPlay = true
    h.state.isPlayPending = false
    setting['common.apiBackupSources'] = ['user_api_b']
    await flush()
    assert.equal(requests, mode == 'official' ? 2 : 1)
    assert.equal(h.resources.length, 1, '新旧地址一致时不重新加载媒体')
  }
})

if (!mobile) test('设置更换音源取消当前解析时，当前歌曲按新配置重新取址；连续取消后退出并报错', async() => {
  const h = harness(), pending = deferred()
  const providers = []
  h.setting['common.apiSource'] = 'A'
  h.request(async() => {
    providers.push(h.setting['common.apiSource'])
    return providers.length == 1 ? pending.promise : 'https://example.test/from-B'
  })
  await h.start()
  h.setting['common.apiSource'] = 'B'
  pending.reject(Error('cancelled'))
  await flush()
  assert.deepEqual(providers, ['A', 'B'])
  assert.deepEqual(h.resources, ['https://example.test/from-B'])
  const failed = harness()
  let attempts = 0
  failed.setting['player.autoSkipOnError'] = false
  failed.request(async() => { attempts++; throw Error('cancelled') })
  await failed.start()
  assert.equal(attempts, 2)
  assert.equal(failed.state.isPlayPending, false)
  assert.equal(failed.status(), 'play_queue__play_error')
})

if (!mobile) test('缓冲中手选音质继续播放，暂停中换源等到下次点播放', async() => {
  const h = harness(), old = deferred()
  h.request(() => old.promise)
  await h.start()
  h.request(async({ isRefresh }) => isRefresh ? 'https://example.test/new' : 'https://example.test/stale')
  h.api.reloadCurrentMusic('flac')
  await flush()
  old.resolve('https://example.test/old')
  await flush()
  assert.deepEqual(h.resources, ['https://example.test/new'])
  h.api.pause()
  h.request(async({ isRefresh }) => isRefresh ? 'https://example.test/resumed' : 'https://example.test/stale')
  h.api.reloadCurrentMusic('320k')
  await flush()
  assert.equal(h.resources.length, 1)
  h.api.play()
  await flush()
  assert.deepEqual(h.resources, ['https://example.test/new', 'https://example.test/resumed'])
})

if (!mobile) test('逐个淘汰已失败的媒体地址，第三个坏地址后仍找到可用备用源', async() => {
  const h = harness()
  const keys = ['a', 'b', 'c', 'd']
  h.request(async({ onResolved, requestOptions }) => {
    const key = keys.find(key => !requestOptions.excludedUrls.has('https://example.test/' + key))
    if (!key) throw Error('all media failed')
    onResolved({ routeKey: 'api:' + key, quality: '128k', resolvedSource: 'tx' })
    return 'https://example.test/' + key
  })
  await h.start()
  for (const position of [42, 0, 98]) {
    h.state.progress.nowPlayTime = position
    h.api.retryMusicUrl(h.tracks[0])
    await flush()
  }
  assert.deepEqual(h.resources, keys.map(key => 'https://example.test/' + key))
  assert.deepEqual(h.positions, [0, 42, 42, 98], '换源取最新断流位置，坏地址在 0 秒失败时保留续播位置')
  h.api.retryMusicUrl(h.tracks[0])
  await flush()
  assert.equal(h.status(), 'all media failed')
  assert.equal([...h.timers.values()].some(timer => timer.delay == 5000), true)
})

test('取址时按播放键实际取消；迟到的成功结果不会再次播放', async() => {
  const h = harness(), result = deferred()
  h.request(() => result.promise)
  await h.start()
  assert.equal(h.state.isPlayPending, true)
  h.api.togglePlay()
  assert.equal(h.state.isPlayPending, false)
  result.resolve('https://example.test/music.mp3')
  await flush()
  assert.equal(h.resources.length, 0)
  await h.fire(5000)
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'one')
})

test('暂停后重播同一首，旧请求失败不能污染新请求或安排跳歌', async() => {
  const h = harness(), old = deferred(), fresh = deferred()
  let count = 0
  h.request(() => ++count === 1 ? old.promise : fresh.promise)
  await h.start()
  await h.api.pause()
  h.api.play()
  old.reject(Error('old request failed'))
  fresh.resolve('https://example.test/new.mp3')
  await flush()
  assert.deepEqual(h.resources, ['https://example.test/new.mp3'])
  assert.equal([...h.timers.values()].some(t => t.delay === 5000), false)
})

test('等待换歌时取消会清除计时器，失败状态不会继续滚动歌单', async() => {
  const h = harness()
  await h.start()
  assert.equal([...h.timers.values()].some(t => t.delay === 5000), true)
  h.api.togglePlay()
  await h.fire(5000)
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'one')
  assert.equal(h.state.isPlayPending, false)
})

test('连续三首失败自动停止，保留当前歌曲供用户修复音源后重试', async() => {
  const h = harness()
  await h.start()
  for (let i = 0; i < 2; i++) { await h.fire(5000); await h.fire(200) }
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'three')
  assert.equal(h.status(), 'player__errors_stopped')
  assert.equal(h.state.isPlayPending, false)
  await h.fire(5000)
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'three')
  h.request(async() => 'https://example.test/recovered.mp3')
  h.api.play()
  await flush()
  assert.equal(h.resources.at(-1), 'https://example.test/recovered.mp3')
})

if (!mobile) test('自动跳歌时队列筛选报错或无响应，停止等待并允许手动重试', async() => {
  for (const failure of ['reject', 'timeout']) {
    const h = harness(), pending = deferred()
    h.filter(() => pending.promise)
    await h.start()
    await h.fire(5000)
    if (failure === 'reject') pending.reject(Error('DataCloneError'))
    else await h.fire(5000)
    await flush()
    assert.equal(h.state.isPlayPending, false)
    assert.equal(h.status(), 'play_queue__play_error')
    assert.equal(h.timers.size, 0)
    h.request(async() => 'https://example.test/retry')
    h.api.play()
    pending.resolve({ filteredList: h.tracks, playerIndex: 0 })
    await flush()
    assert.deepEqual(h.resources, ['https://example.test/retry'])
    assert.equal(h.state.playMusicInfo.musicInfo.id, 'one')
  }
})

if (!mobile) test('上一首筛选失败允许重试，后台预加载与旧队列失败不打断当前播放', async() => {
  const h = harness(), pending = deferred()
  h.filter(async() => { throw Error('DataCloneError') })
  await h.api.playPrev()
  assert.equal(h.state.isPlayPending, false)
  assert.equal(h.status(), 'play_queue__play_error')
  h.request(async() => 'https://example.test/next')
  h.filter(() => pending.promise)
  const old = h.api.playNext()
  await h.start(2)
  pending.reject(Error('stale'))
  await old
  assert.equal(await h.api.getNextPlayMusicInfo(), null)
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'three')
  assert.equal(h.state.isPlayPending, true)
  assert.notEqual(h.status(), 'play_queue__play_error')
})

test('下一首异步筛选过程中暂停，不会在筛选返回后重新启动', async() => {
  const h = harness(), list = deferred()
  h.filter(() => list.promise)
  const next = h.api.playNext()
  await h.api.pause()
  list.resolve({ filteredList: h.tracks, playerIndex: 0 })
  await next
  await h.fire(200)
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'one')
  assert.equal(h.resources.length, 0)
})

test('重复失败的单曲不无限循环；成功播放或主动选歌可重置失败计数', () => {
  const recovery = load(base + 'recovery.ts').createPlaybackRecovery()
  assert.equal(recovery.canSkip('one'), true)
  assert.equal(recovery.canSkip('one'), false)
  recovery.resetFailures()
  assert.equal(recovery.canSkip('one'), true)
  const token = recovery.begin()
  recovery.cancel()
  recovery.begin()
  assert.equal(recovery.isCurrent(token), false)
})

if (mobile) test('安卓限流只延迟重试一次，不无限重试同一首', async() => {
  const h = harness()
  let requests = 0
  h.request(async() => { requests++; throw Error('rate limited') })
  await h.start()
  await h.fire(2000)
  assert.equal(requests, 2)
  assert.equal([...h.timers.values()].some(t => t.delay === 2000), false)
  assert.equal([...h.timers.values()].some(t => t.delay === 5000), true)
})

test('插播消费后仍可上一首/下一首回听，历史选择不吞掉待播项', async() => {
  const h = harness()
  h.request(async() => 'https://example.test/audio.mp3')
  await h.start()
  const inserted = { musicInfo: { ...h.tracks[1], id: 'inserted' }, listId: null, isTempPlay: true }
  h.state.tempPlayList.push(inserted)
  await h.api.playNext()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'inserted')
  assert.equal(h.state.tempPlayList.length, 0)
  await h.api.playPrev()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'one')
  await h.api.playNext()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'inserted')
  h.state.tempPlayList.push({ ...inserted, musicInfo: { ...h.tracks[2], id: 'waiting' } })
  await h.api.playHistoryIndex(0)
  assert.equal(h.state.tempPlayList.length, 1)
  await h.api.playNext()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'inserted')
  await h.api.playNext()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'waiting')
})

test('无效的列表播放请求不清空播放会话或修改当前列表', async() => {
  const h = harness()
  await h.start()
  const before = h.playbackSession.history.length
  await h.api.playList('missing', 999)
  await h.api.playListById('missing', 'not-found')
  assert.equal(h.playbackSession.history.length, before)
  assert.equal(h.state.playInfo.playerListId, 'test')
})

test('回听时指定下一首，预加载与播放依次选择插队项、前进历史、稍后播放', async() => {
  const h = harness()
  h.request(async() => 'https://example.test/audio.mp3')
  await h.start()
  await h.api.playNext()
  await h.api.playPrev()
  assert.equal(h.state.musicInfo.id, 'one')

  const later = { listId: null, musicInfo: { ...h.tracks[0], id: 'later' }, isTempPlay: true }
  h.state.tempPlayList.push(later)
  assert.equal((await h.api.getNextPlayMusicInfo()).musicInfo.id, 'two')
  h.state.tempPlayList.unshift(...h.tracks.slice(2).map(musicInfo => ({ listId: null, musicInfo, isTop: true, isTempPlay: true })))
  for (const id of ['three', 'four', 'two', 'later']) {
    assert.equal((await h.api.getNextPlayMusicInfo()).musicInfo.id, id)
    await h.api.playNext()
    assert.equal(h.state.musicInfo.id, id)
  }
  assert.deepEqual(Array.from(h.playbackSession.history, item => item.musicInfo.id), ['one', 'three', 'four', 'two', 'later'])
})

test('搜索、歌单、下载菜单批量插队保持选择顺序并保留原有队尾', () => {
  const state = { musicInfo: {}, tempPlayList: [], playMusicInfo: { musicInfo: { id: 'playing' } } }
  const deps = {
    '@common/utils/common': load('src/common/utils/common.ts'),
    '@common/constants': { LIST_IDS: { PLAY_LATER: 'later', DOWNLOAD: 'download' } },
    '@common/utils/vueTools': {}, '@renderer/core/player': {}, '@renderer/core/player/session': {},
    '@renderer/core/player/selection': {}, '@renderer/plugins/Dialog': {}, '@renderer/store/download/state': {},
    '@renderer/store/list/action': {}, '@renderer/store/list/state': {}, '@renderer/store/player/state': state,
    './playProgress': {}, './state': state,
  }
  const store = load('src/renderer/store/player/action.ts', deps)
  deps['@renderer/store/player/action'] = store
  for (const entry of ['components/material/OnlineList/usePlay.ts', 'views/List/MusicList/usePlay.js', 'views/Download/usePlay.js']) {
    store.clearTempPlayeList()
    store.addTempPlayList([{ listId: null, musicInfo: { id: 'D' } }])
    const tracks = ['A', 'B', 'C'].map(id => ({ id }))
    const selectedList = { value: tracks.slice() }
    const handlers = load('src/renderer/' + entry, deps).default({
      selectedList, props: { listId: 'list', list: tracks }, list: { value: tracks },
      removeAllSelect: () => { selectedList.value = [] },
    })
    handlers.handlePlayMusicNext(0, false)
    assert.deepEqual(state.tempPlayList.map(item => item.musicInfo.id), ['A', 'B', 'C', 'D'], entry)
    assert.deepEqual(state.tempPlayList.map(item => !!item.isTop), [true, true, true, false], entry)
    assert.deepEqual(selectedList.value, [], entry)
  }
})

test('连续选集忽略随机历史，并按顺序下一集、上一集且不改用户模式', async() => {
  const h = harness()
  h.request(async() => 'https://example.test/audio.mp3')
  h.setting['player.togglePlayMethod'] = 'random'
  h.state.playedList.push({ listId: 'test', musicInfo: h.tracks[0], isTempPlay: false }, { listId: 'test', musicInfo: h.tracks[3], isTempPlay: false })
  h.filter(async ({ playedList }) => { assert.equal(playedList.length, 0); return {filteredList:h.tracks, playerIndex:h.state.playInfo.playerPlayIndex} })
  await h.api.playList('test', 0, true)
  await h.api.playNext()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'two')
  await h.api.playNext()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'three')
  await h.api.playPrev()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'two')
  await h.api.playNext()
  assert.equal(h.state.playMusicInfo.musicInfo.id, 'three')
  assert.equal(h.setting['player.togglePlayMethod'], 'random')
})

test('队列移除普通曲目不动源歌单，正在播放的前一项删除后位置校正', async() => {
  const h = harness()
  h.request(async() => 'https://example.test/audio.mp3')
  await h.start(1)
  await h.api.removeQueueIndex(0)
  assert.equal(h.tracks.length, 4)
  assert.deepEqual(Array.from(h.playbackSession.list('test', h.tracks), item => item.id), ['two', 'three', 'four'])
  assert.equal(h.state.playInfo.playerPlayIndex, 0)
  await h.api.playNext()
  await h.fire(200)
  assert.equal(h.state.musicInfo.id, 'three')
})

test('插播时删除前驱，预取和实际下一首一致，移除首项也不跳过新队首', async() => {
  for (const [anchor, removed, expected] of [[0, 0, 'two'], [2, 2, 'four'], [2, 0, 'four'], [3, 3, 'one']]) {
    const h = harness()
    h.request(async() => 'https://example.test/audio.mp3')
    await h.start(anchor)
    h.state.tempPlayList.push({ listId: 'later', musicInfo: { ...h.tracks[0], id: 'inserted' }, isTempPlay: true })
    await h.api.playNext()
    assert.equal(h.state.playInfo.playerPlayIndex, anchor)
    await h.api.removeQueueIndex(removed)
    assert.equal(h.state.musicInfo.id, 'inserted')
    assert.equal((await h.api.getNextPlayMusicInfo()).musicInfo.id, expected)
    await h.api.playNext()
    assert.equal(h.state.musicInfo.id, expected)
  }
})

test('移除当前曲续播下一项；暂停时移除不会自动开始；最后一首移除停止', async() => {
  const h = harness()
  h.request(async() => 'https://example.test/audio.mp3')
  await h.start(1)
  await h.api.removeQueueIndex(1); await h.fire(200)
  assert.equal(h.state.musicInfo.id, 'three')
  await h.api.pause()
  await h.api.removeQueueIndex(1); await h.fire(200)
  assert.equal(h.state.musicInfo.id, 'four'); assert.equal(h.state.isPlay, false)
  h.playbackSession.replace('test', [h.tracks[3]])
  h.state.playInfo.playerPlayIndex = 0
  await h.api.removeQueueIndex(0); await h.fire(0)
  assert.equal(h.state.musicInfo.id, undefined)
  assert.equal(h.state.isPlayPending, false)
  assert.equal(h.tracks.length, 4)
})

test('清空队列取消解析与插播，迟到结果不复活，下一首不恢复旧历史', async() => {
  const h = harness(), pending = deferred()
  h.request(() => pending.promise)
  await h.start()
  h.state.tempPlayList.push({ listId: 'test', musicInfo: h.tracks[1], isTempPlay: true })
  await h.api.clearPlayQueue()
  pending.resolve('https://example.test/late.mp3'); await flush()
  await h.fire(0); await h.fire(200)
  assert.equal(h.resources.length, 0)
  assert.equal(h.state.tempPlayList.length, 0)
  assert.equal(h.playbackSession.history.length, 0)
  assert.equal(h.state.playInfo.playerListId, null)
  await h.api.playNext(); await h.fire(0)
  assert.equal(h.state.musicInfo.id, undefined)
  assert.equal(h.tracks.length, 4)
})

test('移除当前曲时保留插播优先级；插播后不会跳过原队列下一项', async() => {
  const h = harness()
  h.request(async() => 'https://example.test/audio.mp3')
  await h.start(1)
  const later = { listId: 'other', musicInfo: { id: 'insert', source: 'tx', meta: {} }, isTempPlay: true }
  h.state.tempPlayList.push(later)
  await h.api.removeQueueIndex(1); await h.fire(200)
  assert.equal(h.state.musicInfo.id, 'insert')
  await h.api.playNext(); await h.fire(200)
  assert.equal(h.state.musicInfo.id, 'three')
})

if (!mobile) test('清空覆盖尚未落盘的旧进度，重新选歌仍能保存新的恢复信息', () => {
  const watches = [], events = {}, saved = [], timers = []
  const globals = { setTimeout: fn => { timers.push(fn); return timers.length }, clearTimeout() {},
    window: { app_event: { on: (name, fn) => { events[name] = fn }, off() {} } },
  }
  const common = load('src/common/utils/common.ts', {}, globals)
  const playMusicInfo = { musicInfo: { id: 'old' }, listId: 'test', isTempPlay: false }
  const progress = { nowPlayTime: 12, maxPlayTime: 100 }
  load('src/renderer/core/useApp/usePlayer/usePlayProgress.ts', {
    '@common/utils/vueTools': { watch: (source, callback) => { watches.push({ source, callback }) }, onBeforeUnmount() {} },
    '@common/utils/common': common, '@common/utils': common,
    '@renderer/utils/ipc': { savePlayInfo: info => { saved.push(info) } },
    '@renderer/plugins/player': { onTimeupdate: () => () => {}, onVisibilityChange: () => () => {}, setCurrentTime() {} },
    '@renderer/store/player/playProgress': { playProgress: progress },
    '@renderer/store/player/state': { playMusicInfo, playInfo: { playIndex: 0 }, musicInfo: { id: 'old' } },
    '@renderer/store/setting': { appSetting: {} }, '@renderer/store/list/action': {},
  }, globals).default()
  events.musicToggled()
  playMusicInfo.musicInfo = null
  playMusicInfo.listId = null
  watches[0].callback(watches[0].source())
  while (timers.length) timers.shift()()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].listId, '')
  assert.equal(saved[0].index, -1)
  playMusicInfo.musicInfo = { id: 'fresh' }
  playMusicInfo.listId = 'fresh-list'
  watches[0].callback(watches[0].source())
  events.musicToggled()
  while (timers.length) timers.shift()()
  assert.equal(saved.at(-1).listId, 'fresh-list')
})


test('整页追加保留当前曲与暂停状态，插播优先级及源歌单不被改写', async() => {
  const h = harness()
  const original = h.tracks.slice()
  const current = h.state.playMusicInfo.musicInfo
  const later = { listId: 'other', musicInfo: { id: 'later', source: 'tx', meta: {} } }
  h.state.tempPlayList.push(later)
  const added = { id: 'append', source: 'wy', name: 'new', meta: {} }
  assert.equal(h.api.appendQueueItems([added]), true)
  assert.equal(h.state.playMusicInfo.musicInfo, current)
  assert.equal(h.state.isPlay, false)
  assert.equal(h.state.tempPlayList[0], later)
  assert.deepEqual(h.tracks, original)
  assert.deepEqual(Array.from(h.playbackSession.list('test', h.tracks), item => item.id), ['one', 'two', 'three', 'four', 'append'])
  h.state.isPlay = true
  assert.equal(h.api.appendQueueItems([added]), true)
  assert.equal(h.state.isPlay, true)
  assert.equal(h.resources.length, 0)
  assert.equal(h.api.appendQueueItems([]), false)
  h.state.playMusicInfo.musicInfo = null
  assert.equal(h.api.appendQueueItems([added]), false)
})
