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
  const context = { exports: {}, console: { log() {}, warn() {} }, AbortController, URL, ...globals,
    require: id => { if (!(id in dependencies)) throw Error('Missing test dependency: ' + id); return dependencies[id] },
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context, { filename: file })
  return context.exports
}
const flush = async() => { for (let i = 0; i < 60; i++) await Promise.resolve() }
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

function harness({ nativeEvents = false, configEvents = false, now = Date.now, needsSharedFileAccess = async() => false, requestStoragePermission = async() => true } = {}) {
  const savedPlayInfo = []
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
  const positions = []
  const listUpdates = []
  let status = '', resources = [], empty = true
  let request = async() => { throw Error('source unavailable') }
  let filter = async() => ({ filteredList: playbackSession.list('test', tracks), playerIndex: state.playInfo.playerPlayIndex })
  const lx = { isPlayedStop: false, gettingUrlId: '', restorePlayInfo: null }
  const listeners = new Map()
  const evictions = []
  const app_event = new Proxy({}, { get: (_, name) => {
    if (name === 'on') return (event, fn) => listeners.set(event, fn)
    return (...args) => {
      if (name === 'pause' || name === 'error') state.isPlay = false
      listeners.get(name)?.(...args)
    }
  } })
  const globals = { Date: class extends Date { static now() { return now() } }, setTimeout, clearTimeout, setImmediate: fn => setTimeout(fn),
    window: { lx, app_event, i18n: { t: key => key } }, global: { lx, app_event, i18n: { t: key => key } },
  }
  const noop = () => {}
  const setting = { 'player.togglePlayMethod': 'listLoop', 'player.autoSkipOnError': true, 'player.playQuality': '128k' }
  const info = {
    getList: id => id ? playbackSession.list(id, tracks) : [], getSourceList: () => tracks, setPlayListId: id => { state.playInfo.playerListId = id },
    setPlayMusicInfo: (listId, musicInfo, isTempPlay = false) => { state.playMusicInfo = { listId, musicInfo, isTempPlay }; state.musicInfo.id = musicInfo?.id; if (!isTempPlay) state.playInfo.playerPlayIndex = listId ? playbackSession.list(listId, tracks).indexOf(musicInfo) : -1; if (!musicInfo) state.playInfo.playerListId = null },
    updatePlayIndex: () => {
      if (!state.playMusicInfo.isTempPlay) state.playInfo.playerPlayIndex = playbackSession.list('test', tracks).indexOf(state.playMusicInfo.musicInfo)
    },
    setMusicInfo: data => Object.assign(state.musicInfo, data),
  }
  // PC 用 shallowReactive 对象，保持对象身份。
  const pcPlayback = state.playMusicInfo
  const pcInfo = { ...info, setPlayMusicInfo: (listId, musicInfo, isTempPlay = false) => { Object.assign(pcPlayback, { listId, musicInfo, isTempPlay }); state.musicInfo.id = musicInfo?.id; state.playInfo.playerPlayIndex = listId ? playbackSession.list(listId, tracks).indexOf(musicInfo) : -1; if (!musicInfo) state.playInfo.playerListId = null } }
  const plugins = { isEmpty: () => empty, setPause: async() => { state.isPlay = false }, setPlay: async() => { state.isPlay = true }, setStop: async() => { empty = true; state.isPlay = false },
    getPosition: async() => 37,
    setResource: (...args) => { positions.push(args[2]); resources.push(mobile ? args[1] : args[0]); empty = false; if (nativeEvents) app_event.playerLoadstart(args[3]) }, isInitialized: () => true, initialForSettings: async() => {}, initTrackInfo: noop,
  }
  const music = { getRememberedSource: () => undefined, getMusicUrl: (...args) => request(...args), getMusicPlayUrlInfo: async(...args) => ({ url: await request(...args), quality: '128k' }),
    getPicPath: async() => '', getLyricInfo: async() => ({ lyric: '', tlyric: 'translated', rawlrcInfo: { lyric: '' } }), isCustomApiSource: () => true,
  }
  const { PlaybackSession } = load(mobile ? 'src/utils/playbackSession.ts' : 'src/common/utils/playbackSession.ts')
  const playbackSession = new PlaybackSession()
  const common = { [mobile ? '@/core/localFavorite' : '@renderer/core/localFavorite']: { getFavoriteListId: () => 'love' }, './session': { playbackSession }, './recovery': recovery, './utils': { filterList: (...args) => filter(...args) } }
  const dep = mobile ? {
    '@/utils/userApiFallback': load('src/utils/userApiFallback.ts'),
    '@/utils/musicRequest': load('src/utils/musicRequest.ts', { 'react-native-background-timer': { setTimeout, clearTimeout }, './message': { requestMsg: { cancelRequest: 'cancelled' } } }),
    '@/utils/data': { savePlayInfo: async info => { savedPlayInfo.push(info) } },
    ...common, '@/store/player/action': { updatePlayIndex: (_, index) => { state.playInfo.playerPlayIndex = index } }, '@/plugins/player': plugins, '@/core/player/playStatus': { setStatusText: val => { status = val }, setIsPlayPending: val => { state.isPlayPending = val }, setIsPlay: val => { state.isPlay = val } },
    '@/store/player/state': state, '@/store/setting/state': { setting }, '@/core/player/playInfo': info,
    '@/core/player/playedList': { clearPlayedList: noop, addPlayedList: noop, removePlayedList: noop },
    '@/core/player/tempPlayList': { clearTempPlayeList: () => { state.tempPlayList.splice(0) }, removeTempPlayList: index => state.tempPlayList.splice(index, 1) },
    '@/core/music': music, '@/core/music/online': { findMatchedTranslation: async() => '' },
    '@/utils/message': { requestMsg: { tooManyRequests: 'rate limited', cancelRequest: 'cancelled' } }, '@/utils/common': { getRandom: () => 2 },
    'react-native-background-timer': { setTimeout, clearTimeout },
    '@/utils/tools': { debounceBackgroundTimer: fn => (...args) => setTimeout(() => fn(...args), 200), checkNotificationPermission: async() => {}, checkIgnoringBatteryOptimization: async() => {}, requestStoragePermission },
    '@/utils/nativeModules/utils': { needsSharedFileAccess }, '@/config/constant': { LIST_IDS: { LOVE: 'love' } },
    '@/core/list': { addListMusics: noop, removeListMusics: noop, updateListMusics: async infos => { listUpdates.push(...infos) } }, '@/core/dislikeList': { addDislikeInfo: noop }, '@/core/common': { updateSetting: noop },
  } : {
    ...common, '@renderer/core/music/playbackReport': load('src/renderer/core/music/playbackReport.ts'), '@renderer/plugins/player': plugins,
    '@renderer/store/player/state': { ...state, isPlay, isPlayPending, playMusicInfo: pcPlayback, playbackSourceInfo: { value: null } },
    '@renderer/store/player/action': { ...pcInfo, clearPlayedList: noop, clearTempPlayeList: () => { state.tempPlayList.splice(0) }, addPlayedList: noop, setAllStatus: val => { status = val }, removeTempPlayList: index => state.tempPlayList.splice(index, 1), removePlayedList: noop },
    '@renderer/store/setting': { appSetting: setting }, '../music/index': music, '../music/translation': { findMatchedTranslation: async() => '' },
    '@renderer/utils/message': { requestMsg: { tooManyRequests: 'rate limited', cancelRequest: 'cancelled' } }, '@renderer/utils/index': { getRandom: () => 2 },
    '@renderer/store/list/action': { addListMusics: noop, removeListMusics: noop }, '@renderer/store/list/state': { loveList: { id: 'love' } },
    '@renderer/core/dislikeList': { addDislikeInfo: noop }, '@renderer/utils/ipc': { removeMusicUrl: noop },
  }
  const api = load(base + (mobile ? 'player.ts' : 'action.ts'), dep, globals)
  let notifySettings
  if (configEvents) {
    globals.global.state_event = { on: (event, fn) => { if (event === 'configUpdated') notifySettings = fn } }
    load('src/core/init/player/player.ts', {
      ...dep, '@/core/player/player': api, '@/core/player/recovery': recovery, '@/plugins/player/playList': {},
    }, globals).default(setting)
  }
  if (nativeEvents) load('src/core/init/player/playerEvent.ts', {
    '@/utils/musicRequest': dep['@/utils/musicRequest'],
    '@/core/player/player': api, '@/core/player/playStatus': dep['@/core/player/playStatus'], '@/core/player/recovery': recovery,
    '@/plugins/player': plugins, 'react-native-background-timer': { setTimeout, clearTimeout }, '@/store/player/state': state,
    '@/core/player/playInfo': info, '@/core/music/userApiFallback': { excludeFailedUserApiUrl: url => evictions.push(url) },
    '@/utils/data': { removeMusicUrl: async() => {} }, '@/utils/audioStreamProbe': { parseIntervalSeconds: () => 0, probeRemoteAudioStream: async() => null }, '@/utils/nativeModules/utils': {},
  }, globals).default()
  const fire = async(delay) => {
    for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.fn() }
    await flush()
  }
  return { api, app_event, lx, evictions, music, plugins, state, tracks, resources, positions, listUpdates, timers, setting, playbackSession, savedPlayInfo, recovery: recovery.playbackRecovery, fire, status: () => status,
    request: fn => { request = fn }, filter: fn => { filter = fn },
    update: patch => { Object.assign(setting, patch); notifySettings(Object.keys(patch), patch) },
    start: async(index = 0) => { await api.playList('test', index); await fire(200); await flush() },
  }
}

test('初始化失败或超时只记当前尝试，不跳过整队；恢复封面和取消不计失败', async() => {
  for (const mode of ['reject', 'timeout', 'restore', 'cancel']) {
    const h = harness(), init = deferred(), failures = []
    h.plugins.isInitialized = () => false
    h.state.isPlay = true
    h.plugins.initialForSettings = () => init.promise
    h.app_event.on('playbackFailed', () => failures.push(h.state.musicInfo.id))
    if (mode === 'restore') h.lx.restorePlayInfo = { time: 12 }
    const started = h.start()
    await flush()
    if (mode === 'cancel') await h.api.pause()
    if (mode === 'timeout') await h.fire(14000)
    else init.reject(Error('setup failed'))
    await started
    await h.fire(5000)
    assert.equal(h.state.isPlay, false)
    assert.equal(h.state.isPlayPending, false)
    assert.equal(h.state.musicInfo.id, 'one')
    assert.deepEqual(failures, mode === 'reject' || mode === 'timeout' ? ['one'] : [])
    if (mode !== 'cancel') assert.equal(h.status(), 'player__initialization_failed')
    assert.equal(h.lx.restorePlayInfo, null)
    h.request(async() => 'https://example.test/retry.mp3')
    h.plugins.initialForSettings = async() => {}
    h.api.play()
    await flush()
    await h.fire(200)
    assert.deepEqual(h.resources, ['https://example.test/retry.mp3'])
  }
})

test('切歌等待原生 stop 时暂停，旧状态事件被过滤后仍可再次点击播放新曲', async() => {
  const h = harness({ nativeEvents: true, configEvents: true }), stopping = deferred()
  h.request(async({ musicInfo }) => musicInfo.id)
  await h.start()
  h.app_event.playerPlaying()
  h.app_event.play()
  assert.equal(h.state.isPlay, true)
  h.plugins.setStop = () => stopping.promise
  h.plugins.isEmpty = () => true
  h.plugins.setPause = async() => {}
  const switching = h.api.playList('test', 1)
  await flush()
  h.api.togglePlay()
  stopping.resolve()
  await switching
  await h.fire(200)
  assert.equal(h.state.isPlay, false)
  assert.equal(h.state.isPlayPending, false)
  assert.deepEqual(h.resources, ['one'])
  h.api.togglePlay()
  await flush()
  assert.deepEqual(h.resources, ['one', 'two'])
})

test('切换本地歌曲拒绝权限会停住旧歌，再次播放复查权限并装载正确曲目', async() => {
  let paused = 0, requests = 0
  const h = harness({
    nativeEvents: true, configEvents: true, needsSharedFileAccess: async() => true,
    requestStoragePermission: async() => ++requests > 1,
  })
  h.request(async({ musicInfo }) => musicInfo.id)
  await h.start()
  h.app_event.playerPlaying()
  h.app_event.play()
  h.plugins.setPause = async() => { paused++ }
  h.plugins.isEmpty = () => true
  Object.assign(h.tracks[1], { source: 'local', meta: { filePath: '/mock/song.mp3' } })
  await h.start(1)
  assert.equal(paused, 1)
  assert.equal(h.state.isPlay, false)
  assert.equal(h.state.isPlayPending, false)
  assert.equal(h.status(), 'storage_all_files_unconfirmed')
  assert.deepEqual(h.resources, ['one'])
  h.api.togglePlay()
  await flush()
  await h.fire(200)
  assert.equal(requests, 2)
  assert.deepEqual(h.resources, ['one', 'two'])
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
  assert.equal(h.savedPlayInfo.at(-1).listId, '')
  assert.equal(h.savedPlayInfo.at(-1).index, -1)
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

if (mobile) {
  test('队列耗尽后立刻点新歌，旧 stop 和清空回调都不能跳过或清空新歌', async() => {
    const h = harness(), gate = deferred()
    h.request(async({ musicInfo }) => 'https://test/' + musicInfo.id)
    await h.start()
    h.filter(async() => ({ filteredList: [], playerIndex: 0 }))
    let skips = 0
    h.plugins.setStop = async(isCurrent = () => true) => {
      await gate.promise
      if (isCurrent()) skips++
    }
    const ending = h.api.playNext()
    await flush()
    const selected = h.api.playList('test', 2)
    gate.resolve()
    await Promise.all([ending, selected])
    await h.fire(0)
    await h.fire(200)
    assert.equal(h.state.playMusicInfo.musicInfo?.id, 'three')
    assert.equal(skips, 1)
    assert.deepEqual(h.resources, ['https://test/one', 'https://test/three'])
    await h.api.playNext()
    await h.fire(0)
    assert.equal(h.state.playMusicInfo.musicInfo, null)
  })

  test('安卓取址和首次缓冲分开计时，热切排除进度查询，保留资源不报告新缓冲', async() => {
    let clock = 0
    const h = harness({ nativeEvents: true, configEvents: true, now: () => clock })
    const timing = () => [h.state.musicInfo.routeLookupMs, h.state.musicInfo.routeBufferMs]
    h.request(async() => { clock += 125; return 'first' })
    await h.start()
    assert.deepEqual(timing(), [125, null])
    clock += 13
    h.app_event.playerLoadstart()
    h.app_event.playerPause(false)
    clock += 47
    h.app_event.playerPlaying()
    h.app_event.play()
    assert.deepEqual(timing(), [125, 60])
    clock += 100
    h.app_event.playerWaiting()
    h.app_event.playerPlaying()
    assert.deepEqual(timing(), [125, 60])
    h.request(async() => { clock += 22; throw Error('unavailable') })
    h.api.setPlayQuality('320k')
    await flush()
    assert.deepEqual(timing(), [125, 60])
    h.request(async() => { clock += 34; return 'second' })
    h.plugins.getPosition = async() => { clock += 55; return 30 }
    h.api.setPlayQuality('320k')
    await flush()
    clock += 69
    h.app_event.playerPlaying()
    assert.deepEqual(timing(), [34, 69])
    h.api.setPlayQuality('flac')
    await flush()
    h.app_event.playerPlaying()
    assert.deepEqual(h.resources, ['first', 'second'])
    assert.deepEqual(timing(), [34, null])
  })

  test('安卓首次播放前被暂停或打断，恢复后不把暂停时间误算为缓冲', async() => {
    for (const interrupted of [false, true]) {
      let clock = 0
      const h = harness({ nativeEvents: true, configEvents: true, now: () => clock })
      h.request(async() => 'same')
      await h.start()
      if (!interrupted) await h.api.pause()
      h.app_event.playerPause(interrupted)
      clock += 30000
      if (!interrupted) h.api.play()
      await flush()
      h.app_event.playerPlaying()
      assert.equal(h.state.musicInfo.routeLookupMs, 0)
      assert.equal(h.state.musicInfo.routeBufferMs, null)
    }
  })

  test('稳定播放时切音质、切平台得到同一地址，只更新来源和音质，不重载也不丢失断流恢复', async() => {
    const h = harness({ nativeEvents: true, configEvents: true })
    const url = 'https://test/same'
    h.request(async() => url)
    await h.start()
    h.app_event.playerPlaying()
    h.app_event.play()
    h.state.musicInfo.streamSpec = '320 kbps'
    const track = h.state.playMusicInfo.musicInfo
    const match = { ...track, source: 'kw', id: 'other', meta: {} }
    h.music.getMusicPlayUrlInfo = async({ musicInfo }) => ({ url, quality: '320k', providerId: 'backup', resolvedSource: musicInfo.source })
    h.api.setPlayQuality('flac')
    await flush()
    assert.deepEqual(h.resources, [url])
    assert.equal(h.state.musicInfo.quality, '320k')
    assert.equal(h.state.musicInfo.initialRequestedQuality, 'flac')
    assert.equal(h.state.musicInfo.requestedQuality, null)
    assert.equal(h.state.musicInfo.streamSpec, '320 kbps')
    assert.equal(h.state.musicInfo.apiSourceId, 'backup')
    h.api.setPlaybackSource(match)
    await flush()
    assert.deepEqual(h.resources, [url])
    assert.equal(h.state.musicInfo.resolvedSource, 'kw')
    assert.equal(track.meta.toggleMusicInfo, match)
    assert.equal(h.listUpdates[0].musicInfo.meta.toggleMusicInfo, match)
    assert.equal(h.state.isPlayPending, false)
    assert.equal(h.state.isPlay, true)
    assert.equal(h.status(), '')
    h.music.getMusicPlayUrlInfo = async() => ({ url: 'https://test/fresh', quality: '320k' })
    h.app_event.playerError()
    await flush()
    assert.deepEqual(h.resources, [url, 'https://test/fresh'])
  })

  test('缓冲中或暂停后换音质，地址相同也要实际发起播放', async() => {
    const h = harness({ nativeEvents: true, configEvents: true })
    h.request(async() => 'same')
    await h.start()
    h.api.setPlayQuality('320k')
    await flush()
    assert.deepEqual(h.resources, ['same', 'same'])
    await h.api.pause()
    h.api.setPlayQuality('flac')
    h.api.play()
    await flush()
    assert.deepEqual(h.resources, ['same', 'same', 'same'])
  })

  test('暂停切平台后继续播放从原进度换源，下一次切换失败时保留已成功的平台', async() => {
    const h = harness()
    h.request(async() => 'original')
    await h.start()
    await h.api.pause()
    const track = h.state.playMusicInfo.musicInfo
    const match = { ...track, source: 'wy', id: 'matched', meta: {} }
    const calls = []
    h.request(async({ musicInfo }) => { calls.push(musicInfo.id); return 'matched-url' })
    h.api.setPlaybackSource(match)
    assert.deepEqual(calls, [])
    h.api.play()
    await flush()
    assert.deepEqual(calls, ['matched'])
    assert.equal(h.positions.at(-1), 37)
    assert.equal(track.meta.toggleMusicInfo, match)
    // 播放页手动换平台与歌单内换源一致：写回歌单，重启后仍沿用
    assert.equal(h.listUpdates.length, 1)
    assert.equal(h.listUpdates[0].musicInfo.id, track.id)
    assert.equal(h.listUpdates[0].musicInfo.meta.toggleMusicInfo, match)
    h.state.isPlay = true
    h.request(async() => { throw Error('unavailable') })
    h.api.setPlaybackSource(null)
    await flush()
    assert.equal(track.meta.toggleMusicInfo, match)
    assert.deepEqual(h.resources, ['original', 'matched-url'])
    assert.equal(h.listUpdates.length, 1, '切换失败不改动歌单')

    // 选回原平台成功后清除保存的换源
    h.request(async() => 'original-again')
    h.api.setPlaybackSource(null)
    await flush()
    assert.equal(track.meta.toggleMusicInfo, null)
    assert.equal(h.listUpdates.length, 2)
    assert.equal(h.listUpdates[1].musicInfo.meta.toggleMusicInfo, null)
  })

  test('单曲热切使用最新位置和实际返回的音质，暂停和过期请求不会重新开播', async() => {
    const h = harness()
    h.request(async() => 'old')
    await h.start()
    h.state.isPlay = true
    h.state.isPlayPending = false
    const first = deferred(), second = deferred()
    h.request(({ quality }) => quality == 'flac' ? first.promise : second.promise)
    h.api.setPlayQuality('flac')
    h.api.setPlayQuality('320k')
    assert.deepEqual(h.resources, ['old'])
    second.resolve('new')
    await flush()
    first.resolve('stale')
    await flush()
    assert.deepEqual(h.resources, ['old', 'new'])
    assert.equal(h.positions.at(-1), 37)
    assert.equal(h.state.musicInfo.quality, '128k')
    assert.equal(h.setting['player.playQuality'], '128k')
    const cancelled = deferred()
    h.request(() => cancelled.promise)
    h.api.setPlayQuality('flac')
    await h.api.pause()
    cancelled.resolve('cancelled')
    await flush()
    assert.deepEqual(h.resources, ['old', 'new'])
    let calls = 0
    h.request(async({ quality }) => { calls++; assert.equal(quality, '320k'); return 'resumed' })
    h.api.setPlayQuality('320k')
    assert.equal(calls, 0)
    h.api.play()
    await flush()
    assert.deepEqual(h.resources, ['old', 'new', 'resumed'])
  })

  test('切换音质取址失败后保留当前音频和下一首位置', async() => {
    const h = harness()
    h.request(async() => 'original')
    await h.start()
    h.state.isPlay = true
    h.request(async() => { throw Error('unavailable') })
    h.api.setPlayQuality('flac')
    await flush()
    await h.fire(5000)
    assert.equal(h.status(), 'quality_switch_failed')
    assert.equal(h.state.isPlay, true)
    assert.equal(h.state.playMusicInfo.musicInfo.id, 'one')
    assert.deepEqual(h.resources, ['original'])
  })
}

if (mobile) {
  test('旧媒体仍报告播放时，当前请求的备用地址仍能装载', async() => {
    const h = harness(), pending = deferred()
    h.request(() => pending.promise)
    await h.start()
    h.state.isPlay = true
    pending.resolve('backup')
    await flush()
    assert.deepEqual(h.resources, ['backup'])
  })

  test('当前音源因配置更新而取消时重新取址，重复取消后提示失败并跳歌', async() => {
    for (const canRecover of [true, false]) {
      const h = harness()
      let attempts = 0
      h.request(async() => {
        if (++attempts === 1 || !canRecover) throw Error('cancelled')
        return 'replacement'
      })
      await h.start()
      assert.equal(attempts, 2)
      if (canRecover) assert.deepEqual(h.resources, ['replacement'])
      else {
        assert.equal(h.status(), 'toggle_source_failed')
        await h.fire(5000)
        assert.equal(h.state.musicInfo.id, 'two')
      }
    }
  })

  test('所有线路明确失败后不再重复整轮，提示后跳到下一首，暂停可阻止跳歌', async() => {
    for (const pause of [false, true]) {
      const h = harness(), calls = []
      h.request(async({ musicInfo }) => {
        calls.push(musicInfo.id)
        if (musicInfo.id === 'one') throw Error('toggle_source_failed')
        return 'https://test/next'
      })
      await h.start()
      assert.deepEqual(calls, ['one'])
      assert.equal(h.status(), 'toggle_source_failed')
      if (pause) await h.api.pause()
      await h.fire(5000)
      await h.fire(200)
      assert.deepEqual(calls, pause ? ['one'] : ['one', 'two'])
      assert.deepEqual(h.resources, pause ? [] : ['https://test/next'])
    }
  })

  test('临时网络失败仅强刷一次，仍失败则给出提示并允许跳歌', async() => {
    for (const recovers of [true, false]) {
      const h = harness(), refreshes = []
      h.request(async({ isRefresh }) => {
        refreshes.push(isRefresh)
        if (!recovers || refreshes.length === 1) throw Error('请求超时')
        return 'https://test/recovered'
      })
      await h.start()
      assert.deepEqual(refreshes, [false, true])
      assert.deepEqual(h.resources, recovers ? ['https://test/recovered'] : [])
      if (!recovers) {
        assert.equal(h.status(), '请求超时')
        await h.fire(5000)
        assert.equal(h.state.musicInfo.id, 'two')
      }
    }
  })

  test('原生装载缓存流失败时仅淘汰原地址，强刷后可继续原曲且不受旧缓冲计时器干扰', async() => {
    const h = harness({ nativeEvents: true }), refreshes = []
    h.request(async({ isRefresh }) => {
      refreshes.push(isRefresh)
      return isRefresh ? 'https://test/fresh' : 'https://test/cached'
    })
    await h.start()
    const timer = [...h.timers.values()].find(timer => timer.delay === 14000)
    h.state.progress.nowPlayTime = 18
    h.app_event.playerError()
    await flush()
    h.app_event.playerPlaying()
    timer.fn()
    await flush()
    assert.deepEqual(h.evictions, ['https://test/cached'])
    assert.deepEqual(refreshes, [false, true])
    assert.deepEqual(h.resources, ['https://test/cached', 'https://test/fresh'])
    assert.equal(h.positions.at(-1), 18)
    assert.equal(h.state.musicInfo.id, 'one')
  })

  test('离线文件在原生装载时失效，不尝试换源或淘汰在线地址，继续下一首离线歌曲', async() => {
    const h = harness({ nativeEvents: true, configEvents: true })
    for (const track of h.tracks) track.offlinePlayback = true
    h.tracks[0].meta.toggleMusicInfo = { source: 'wy', id: 'remembered' }
    h.request(async({ musicInfo }) => 'qmusic-cache:/' + musicInfo.id)
    await h.start()
    h.update({ 'common.apiSource': 'other' })
    h.api.setPlaybackSource({ source: 'kg', id: 'other' })
    h.api.setPlayQuality('flac')
    h.app_event.playerError()
    await flush()
    assert.equal(h.status(), 'play_history_offline_missing')
    assert.deepEqual(h.evictions, [])
    await h.fire(5000)
    await h.fire(200)
    assert.deepEqual(h.resources, ['qmusic-cache:/one', 'qmusic-cache:/two'])
  })

  test('手机切平台读取原生进度卡住时使用现有进度，迟到结果不重复替换', async() => {
    const h = harness(), position = deferred()
    h.request(async() => 'initial')
    await h.start()
    h.state.isPlay = true
    h.state.progress.nowPlayTime = 48
    h.plugins.getPosition = () => position.promise
    h.request(async() => 'replacement')
    h.api.setPlaybackSource(null)
    await flush()
    assert.deepEqual(h.resources, ['initial'])
    await h.fire(1000)
    assert.deepEqual(h.resources, ['initial', 'replacement'])
    assert.equal(h.positions.at(-1), 48)
    position.resolve(70)
    await flush()
    assert.equal(h.resources.length, 2)
  })

  test('安卓没有首个原生回调或反复缓冲时，截止时间固定，重试用完进入失败跳歌', async() => {
    const h = harness({ nativeEvents: true })
    let attempts = 0
    h.request(async() => 'https://example.test/broken-' + Math.min(++attempts, 2))
    await h.start()
    const ids = () => [...h.timers].filter(([, timer]) => timer.delay === 14000).map(([id]) => id)
    const deadline = ids()
    assert.equal(deadline.length, 1)
    h.app_event.playerLoadstart()
    h.app_event.playerWaiting()
    h.app_event.playerPause()
    h.app_event.playerWaiting()
    assert.deepEqual(ids(), deadline)
    await h.fire(14000)
    assert.equal(h.resources.length, 2)
    await h.fire(14000)
    assert.equal(h.resources.length, 3)
    await h.fire(14000)
    assert.equal(h.evictions.length, 3)
    assert.equal(h.status(), 'player__error')
    await h.fire(5000)
    assert.equal(h.state.musicInfo.id, 'two')
  })

  test('安卓已播放、主动暂停、失去音频焦点或已换曲时，旧超时不再切源', async() => {
    for (const finish of ['playing', 'pause', 'focus', 'next']) {
      const h = harness({ nativeEvents: true })
      h.request(async() => 'resource')
      await h.start()
      const oldTimer = [...h.timers.values()].find(timer => timer.delay === 14000)
      assert.ok(oldTimer)
      if (finish === 'playing') h.app_event.playerPlaying()
      if (finish === 'pause') await h.api.pause()
      if (finish === 'focus') h.app_event.playerPause(true)
      if (finish === 'next') {
        await h.api.playNext()
        await h.fire(200)
      }
      const count = h.resources.length
      oldTimer.fn()
      await flush()
      assert.equal(h.resources.length, count, finish)
      assert.equal(h.evictions.length, 0, finish)
    }
  })
}

if (mobile) {
  test('前三条流都装载失败时仍会使用第四个地址；恢复后静默回调不再跳歌', async() => {
    const h = harness({ nativeEvents: true })
    let candidate = 0
    h.request(async() => 'https://example.test/stream-' + ++candidate)
    await h.start()
    for (let i = 0; i < 3; i++) {
      h.app_event.playerError()
      await flush()
    }
    assert.equal(candidate, 4)
    assert.deepEqual(h.evictions, [1, 2, 3].map(i => 'https://example.test/stream-' + i))
    h.app_event.playerPlaying()
    await h.fire(14000)
    await h.fire(5000)
    assert.equal(h.state.musicInfo.id, 'one')
    assert.equal(h.status(), '')
  })

  test('手动切源卡在取址时保留原曲，旧曲之后卡住仍可自动换源', async() => {
    const h = harness({ nativeEvents: true })
    h.request(async() => 'initial')
    await h.start()
    h.app_event.playerPlaying()
    h.state.isPlay = true
    const stuck = deferred()
    h.request(() => stuck.promise)
    h.api.setPlaybackSource(null)
    await flush()
    await h.fire(100000)
    assert.equal(h.state.isPlayPending, false)
    assert.equal(h.state.isPlay, true)
    assert.equal(h.status(), 'toggle_source_failed')
    stuck.resolve('too late')
    await flush()
    assert.deepEqual(h.resources, ['initial'])
    h.request(async() => 'backup')
    h.app_event.playerWaiting()
    await h.fire(14000)
    assert.equal(h.resources.at(-1), 'backup')
  })

  test('准备切歌时原生 stop 挂起仍会提示和跳歌，旧 stop 返回不会重播', async() => {
    const h = harness(), stop = deferred()
    let stops = 0
    h.plugins.setStop = async() => ++stops === 1 ? stop.promise : undefined
    h.request(async() => 'next')
    const first = h.api.playList('test', 0)
    await flush()
    await h.fire(14000)
    assert.equal(h.status(), 'player__error')
    await h.fire(5000)
    await h.fire(200)
    assert.equal(h.state.musicInfo.id, 'two')
    stop.resolve()
    await first
    await h.fire(200)
    assert.deepEqual(h.resources, ['next'])
  })

  test('顺序播放到队尾失败后显示可重试状态，不再预告下一首', async() => {
    const h = harness()
    h.setting['player.togglePlayMethod'] = 'list'
    await h.start(3)
    await h.fire(5000)
    assert.equal(h.state.musicInfo.id, 'four')
    assert.equal(h.state.isPlayPending, false)
    assert.equal(h.status(), 'queue_play_failed')
  })
}

if (mobile) {
  test('手选平台只交给路由一次，禁止跨平台时不附原曲，允许时由同一次查询完成回退', async() => {
    for (const allow of [false, true]) {
      const h = harness(), calls = []
      const track = h.tracks[0]
      const selected = { ...track, source: 'wy', id: 'selected', meta: {} }
      track.meta.toggleMusicInfo = selected
      h.setting['player.autoSourceFallback'] = allow
      h.request(async options => {
        calls.push(options)
        throw Error('toggle_source_failed')
      })
      await h.start()
      assert.deepEqual(calls.map(c => c.musicInfo.id), ['selected'])
      assert.equal(calls[0].allowToggleSource, allow)
      assert.equal(calls[0].originalMusicInfo, allow ? track : undefined)
      assert.equal(typeof calls[0].onSwitchBackup, 'function')
      assert.equal(track.meta.toggleMusicInfo, selected)
      assert.equal(h.status(), 'toggle_source_failed')
    }
  })

  test('热切音源遵守手选平台和回退开关，成功保留原生进度，不被旧命中平台覆盖', async() => {
    for (const allow of [false, true]) {
      const h = harness({ configEvents: true }), calls = []
      const track = h.tracks[0]
      const selected = { ...track, source: 'wy', id: 'selected', meta: {} }
      track.meta.toggleMusicInfo = selected
      h.setting['player.autoSourceFallback'] = allow
      h.request(async() => 'https://test/old')
      await h.start()
      h.state.isPlay = true
      h.state.isPlayPending = false
      h.state.musicInfo.resolvedSource = 'kg'
      h.music.getRememberedSource = () => ({ ...track, id: 'stale', source: 'kg' })
      h.request(async options => { calls.push(options); return 'https://test/new' })
      h.update({ 'common.apiSource': 'user_api_new' })
      await flush()
      assert.deepEqual(calls.map(c => c.musicInfo.id), ['selected'])
      assert.equal(calls[0].allowToggleSource, allow)
      assert.equal(calls[0].originalMusicInfo, allow ? track : undefined)
      assert.equal(calls[0].isRefresh, true)
      assert.equal(h.positions.at(-1), 37)
      assert.equal(track.meta.toggleMusicInfo, selected)
      assert.deepEqual(h.resources, ['https://test/old', 'https://test/new'])
    }
  })

  test('切主源立即取消卡住的官方查询；迟到的旧地址不抢回播放', async() => {
    const h = harness({ configEvents: true }), old = deferred(), calls = []
    h.request(options => { calls.push(options); return calls.length === 1 ? old.promise : 'https://test/custom' })
    await h.start()
    h.update({ 'common.apiSource': 'user_api_new' })
    await flush()
    assert.equal(calls[0].signal.aborted, true)
    assert.equal(calls.length, 2)
    assert.equal(calls[1].isRefresh, true)
    old.resolve('https://test/official')
    await flush()
    assert.deepEqual(h.resources, ['https://test/custom'])
  })

  test('缓冲时开启备用源，不等旧超时；成功后修改备用源不打断正常主源', async() => {
    const h = harness({ nativeEvents: true, configEvents: true })
    h.setting['common.apiSource'] = 'user_api_primary'
    h.request(async() => 'https://test/official')
    await h.start()
    h.state.progress.nowPlayTime = 42
    h.app_event.playerWaiting()
    const timer = [...h.timers.values()].find(timer => timer.delay === 14000)
    h.request(async() => 'https://test/new')
    h.update({ 'common.apiBackupSources': ['user_api_second'] })
    await flush()
    assert.deepEqual(h.resources, ['https://test/official', 'https://test/new'])
    assert.equal(h.positions.at(-1), 42)
    timer.fn()
    h.state.musicInfo.apiSourceId = 'user_api_primary'
    h.app_event.playerPlaying()
    h.app_event.play()
    h.update({ 'common.apiBackupSources': ['user_api_third'] })
    await flush()
    assert.equal(h.resources.length, 2)
    assert.deepEqual(h.evictions, [])
  })

  test('暂停换源不会自行开播，恢复时按最新配置和进度重取；切歌不追播前一首', async() => {
    const h = harness({ configEvents: true })
    h.request(async() => 'https://test/old')
    await h.start()
    await h.api.pause()
    h.request(async() => 'https://test/new')
    h.update({ 'common.apiSource': 'user_api_next' })
    await flush()
    assert.equal(h.resources.length, 1)
    h.api.play()
    await flush()
    assert.deepEqual(h.resources, ['https://test/old', 'https://test/new'])
    assert.equal(h.positions.at(-1), 37)
    const filter = deferred()
    h.filter(() => filter.promise)
    const pending = h.api.playNext()
    h.update({ 'common.apiSource': 'user_api_another' })
    await flush()
    assert.equal(h.resources.length, 2)
    filter.resolve({ filteredList: h.tracks, playerIndex: 0 })
    await pending
    await h.fire(200)
    assert.equal(h.resources.length, 3)
    assert.equal(h.state.musicInfo.id, 'two')
  })

  test('播放时连切自定义源只接受最后一次结果，保留进度和原请求音质，不被旧平台记忆覆盖', async() => {
    const h = harness({ configEvents: true }), late = deferred(), calls = []
    h.request(async() => 'https://test/old')
    await h.start()
    h.state.isPlay = true
    h.state.isPlayPending = false
    h.state.musicInfo.initialRequestedQuality = 'flac'
    h.state.musicInfo.resolvedSource = 'wy'
    h.music.getRememberedSource = () => ({ ...h.tracks[0], id: 'previous-platform', source: 'wy' })
    h.request(options => { calls.push(options); return calls.length === 1 ? late.promise : 'https://test/fresh' })
    h.update({ 'common.apiSource': 'user_api_a' })
    await flush()
    h.update({ 'common.apiSource': 'user_api_b' })
    h.update({ 'common.apiSource': 'user_api_b' })
    await flush()
    late.resolve('https://test/stale')
    await flush()
    assert.equal(calls[0].signal.aborted, true)
    assert.deepEqual(calls.map(c => [c.musicInfo.id, c.quality, c.isRefresh]), [['one', 'flac', true], ['one', 'flac', true]])
    assert.deepEqual(h.resources, ['https://test/old', 'https://test/fresh'])
    assert.equal(h.positions.at(-1), 37)
  })

  test('换源失败时不打断正常播放的旧流，后续断流仍可按新源恢复', async() => {
    const h = harness({ nativeEvents: true, configEvents: true })
    h.request(async() => 'https://test/old')
    await h.start()
    h.app_event.playerPlaying()
    h.app_event.play()
    h.request(async() => { throw Error('not ready') })
    h.update({ 'common.apiSource': 'user_api_new' })
    await flush()
    assert.equal(h.state.isPlay, true)
    assert.equal(h.state.isPlayPending, false)
    assert.equal(h.status(), 'toggle_source_failed')
    assert.equal(h.resources.length, 1)
    h.request(async() => 'https://test/recovery')
    h.app_event.playerError()
    await flush()
    assert.equal(h.resources.at(-1), 'https://test/recovery')
  })

  test('正在切平台时改主源仍保留平台选择，成功后仅写回一次；用户暂停取消新请求', async() => {
    const h = harness({ configEvents: true }), old = deferred(), calls = []
    h.request(async() => 'https://test/initial')
    await h.start()
    h.state.isPlay = true
    h.state.isPlayPending = false
    const matched = { ...h.tracks[0], source: 'wy', id: 'matched', meta: {} }
    h.request(options => { calls.push(options); return calls.length === 1 ? old.promise : 'https://test/matched' })
    h.api.setPlaybackSource(matched)
    h.update({ 'common.apiSource': 'user_api_latest' })
    await flush()
    old.resolve('https://test/stale')
    await flush()
    assert.deepEqual(calls.map(c => c.musicInfo.id), ['matched', 'matched'])
    assert.equal(h.listUpdates.length, 1)
    assert.deepEqual(h.resources, ['https://test/initial', 'https://test/matched'])
    const late = deferred()
    h.request(() => late.promise)
    h.update({ 'common.apiSource': 'user_api_again' })
    await h.api.pause()
    late.resolve('https://test/late')
    await flush()
    assert.equal(h.resources.length, 2)
  })

  test('切换自定义源不重载 B 站、下载列表、本地歌曲和已命中的本地文件', async() => {
    for (const source of ['bi', 'download', 'local', 'tx']) {
      const h = harness({ configEvents: true })
      if (source === 'download') h.tracks[0] = { id: 'one', progress: 1, metadata: { musicInfo: h.tracks[0] } }
      else h.tracks[0].source = source
      h.request(async() => source === 'tx' ? 'file:///music/local.mp3' : 'https://test/' + source)
      await h.start()
      h.state.isPlay = true
      h.state.isPlayPending = false
      h.update({ 'common.apiSource': 'user_api_new' })
      await flush()
      assert.equal(h.resources.length, 1, source)
    }
  })
}

if (mobile) test('同一首中稳定播放后再次断流获得新时限；瞬时 Playing 和停滞进度不能重置旧时限', async() => {
  for (const mode of ['foreground', 'screen-off', 'stalled', 'immediate']) {
    let clock = 1000
    const h = harness({ nativeEvents: true, now: () => clock })
    let candidate = 0
    h.request(async() => 'https://example.test/music-' + ++candidate)
    await h.start()
    h.app_event.playerError()
    await flush()
    h.app_event.playerPlaying()
    if (mode === 'foreground') h.state.progress.nowPlayTime = 5
    h.plugins.getPosition = async() => mode === 'screen-off' ? 5 : 0
    if (mode !== 'immediate') await h.fire(5000)
    clock += 110000
    h.app_event.playerError()
    await flush()
    if (mode === 'foreground' || mode === 'screen-off') {
      assert.equal(candidate, 3, mode)
      assert.equal(h.state.musicInfo.id, 'one')
    } else {
      assert.equal(candidate, 2, mode)
      assert.equal(h.status(), 'player__error')
    }
  }
})

if (mobile) test('原生已报 Playing 但进度持续不走时会换源，暂停和已恢复的进度不会误触', async() => {
  for (const mode of ['frozen', 'unavailable', 'blocked', 'pause', 'interrupted', 'recovered']) {
    const h = harness({ nativeEvents: true })
    const position = deferred()
    let attempts = 0
    h.plugins.getPosition = async() => {
      if (mode === 'frozen') return 0
      if (mode === 'unavailable') throw Error('no position')
      return position.promise
    }
    h.request(async() => 'https://example.test/test-' + ++attempts)
    await h.start()
    h.app_event.playerPlaying()
    for (let i = 0; i < 3; i++) {
      await h.fire(5000)
      if (!i) {
        if (mode === 'pause') await h.api.pause()
        if (mode === 'interrupted') h.app_event.playerPause(true)
        if (mode === 'recovered') h.state.progress.nowPlayTime = 5
      }
      await h.fire(2000)
    }
    position.resolve(30)
    await flush()
    const expected = ['frozen', 'unavailable', 'blocked'].includes(mode) ? 2 : 1
    assert.equal(attempts, expected, mode)
    assert.equal(h.evictions.length, expected - 1, mode)
  }
})
