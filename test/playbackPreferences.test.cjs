const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const mobile = false
const file = {
  schedule: mobile ? 'src/theme/schedule.ts' : 'src/common/theme/schedule.ts',
  match: mobile ? 'src/utils/localTrackMatch.ts' : 'src/common/utils/localTrackMatch.ts',
  selection: mobile ? 'src/core/player/selection.ts' : 'src/renderer/core/player/selection.ts',
  local: mobile ? 'src/core/music/preferLocal.ts' : 'src/renderer/core/music/preferLocal.ts',
  remove: mobile ? 'src/utils/removeLocalMusic.ts' : 'src/main/utils/trashLocalMusic.ts',
}
function load(file, dependencies = {}, globals = {}) {
  const context = { AbortController, ...globals, exports: {}, require: id => {
    if (!(id in dependencies)) throw Error(id)
    return dependencies[id]
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context)
  return context.exports
}
test('播放模式支持五个有效值，旧配置中的空值回到列表循环，空操作不会覆盖已选模式', () => {
  const vue = require('vue')
  const key = 'player.togglePlayMethod'
  const writes = []
  const store = load('src/renderer/store/setting.ts', {
    '@common/utils/vueTools': vue,
    '@common/defaultSetting': { [key]: 'listLoop' },
    '@renderer/utils/ipc': { updateSetting: patch => { writes.push(patch[key]); store.mergeSetting(patch) } },
  }, { window: { lxData: {} } })
  for (const mode of ['random', 'list', 'singleLoop', 'none', 'listLoop']) {
    store.setTogglePlayMode(mode)
    assert.equal(store.appSetting[key], mode)
  }
  store.setTogglePlayMode('random')
  store.setTogglePlayMode(undefined)
  assert.deepEqual(writes, ['random', 'list', 'singleLoop', 'none', 'listLoop', 'random'])
  assert.equal(store.appSetting[key], 'random')
  store.initSetting({ [key]: null })
  assert.equal(store.appSetting[key], 'listLoop')
})
const track = (id, extra = {}) => ({ id, source: 'tx', name: 'Same Song', singer: 'Artist', interval: '03:20', meta: { songId: id }, ...extra })
const matching = load(file.match)

test('日夜主题按本地时间在 07:00 和 19:00 切换，跨午夜仍为夜间', () => {
  const { isNightTime } = load(file.schedule)
  for (const [hour, minute, expected] of [[6, 59, true], [7, 0, false], [18, 59, false], [19, 0, true], [23, 59, true], [0, 0, true]]) {
    assert.equal(isNightTime(new Date(2026, 9, 23, hour, minute)), expected)
  }
})
test('本地匹配拒绝同名异曲、现场版和缺失元数据，平台 ID 必须同源', () => {
  const online = track('1')
  assert.equal(matching.isSamePlatformTrack(online, track('alias', { meta: { songId: '1' } })), true)
  assert.equal(matching.isSamePlatformTrack(online, track('1', { source: 'wy' })), false)
  assert.equal(matching.isSameLocalRecording(online, track('local', { source: 'local', interval: '03:21' })), true)
  for (const extra of [{ name: 'Same Song (Live)' }, { singer: 'Cover Artist' }, { interval: '04:20' }, { interval: null }, { singer: '' }]) {
    assert.equal(matching.isSameLocalRecording(online, track('local', extra)), false)
  }
})

function selectionFixture(mode, hasCurrent = true, setTempList = async() => {}) {
  const events = []
  const setting = { 'list.singlePlayMode': mode }
  const playback = { musicInfo: hasCurrent ? track('original') : null }
  const addTempPlayList = items => {
    events.push(['add', items[0].musicInfo.id, items[0].isTop])
    if (!mobile && !playback.musicInfo) { playback.musicInfo = items[0].musicInfo; events.push(['next']) }
  }
  const lists = { getListMusics: async() => [track('one'), track('two')], setTempList: async(key, list) => { events.push(['replace', key, list.length]); await setTempList(key, list) } }
  const player = { playList: (id, index) => events.push(['play', id, index]), playNext: async() => events.push(['next']) }
  const deps = mobile ? {
    '@/config/constant': { LIST_IDS: { PLAY_LATER: null, TEMP: 'temp' } },
    '@/store/setting/state': { setting }, '@/core/list': lists,
    '@/store/player/action': { addTempPlayList }, './player': player,
  } : {
    '@common/constants': { LIST_IDS: { PLAY_LATER: null, TEMP: 'temp' } },
    '@renderer/store/setting': { appSetting: setting }, '@renderer/store/list/action': lists,
    '@renderer/store/player/action': { addTempPlayList }, '@renderer/store/player/state': { playMusicInfo: playback }, './action': player,
  }
  deps[mobile ? '@/utils/musicSdk/bi' : '@renderer/utils/musicSdk/bi'] = { bilibiliClient: { videoContents: async() => { throw Error('unexpected Bilibili lookup') } } }
  deps[mobile ? '@/utils' : '@renderer/utils'] = { toNewMusicInfo: item => item }
  return { api: load(file.selection, deps), events, client: deps[mobile ? '@/utils/musicSdk/bi' : '@renderer/utils/musicSdk/bi'].bilibiliClient }
}
test('B 站分 P 元数据失败仍播放所选单曲；切到其他歌曲时取消旧查询', async() => {
  const { api, events, client } = selectionFixture('replace')
  const video = track('v', { source: 'bi' })
  client.videoContents = async() => { throw Error('offline') }
  await api.playFromPage('play-history', [video], 0)
  assert.deepEqual(events, [['replace', 'play-history', 1], ['play', 'temp', 0]])
  events.length = 0
  let aborted = false
  client.videoContents = (_, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(Error('cancelled')) })
  })
  const first = api.playFromPage('search', [video], 0)
  await new Promise(setImmediate)
  await api.playFromPage('new', [track('new')], 0)
  await first
  assert.ok(aborted)
  assert.deepEqual(events, [['replace', 'new', 1], ['play', 'temp', 0]])
})
test('B 站成功展开分 P 时以点选的分 P 为起点，保留完整队列', async() => {
  const { api, events, client } = selectionFixture('add')
  const parts = ['p1', 'p2', 'p3'].map(id => track(id, { source: 'bi', meta: { songId: id } }))
  client.videoContents = async() => ({ parts })
  await api.playFromPage('play-history', [parts[1]], 0)
  assert.deepEqual(events, [['replace', 'play-history', 3], ['play', 'temp', 1]])
})
test('插入单曲保留当前队列，只播放选中歌曲', async() => {
  const { api, events } = selectionFixture('add')
  await api.playFromPage('search', [track('one'), track('two')], 1)
  assert.deepEqual(events, [['add', 'two', true], ['next']])
})
test('空队列首次插入不会重复跳下一首', async() => {
  const { api, events } = selectionFixture('add', false)
  await api.playFromList('library', 0)
  assert.deepEqual(events, [['add', 'one', true], ['next']])
})
test('替换模式写入完整当前页，保留所选位置；无效位置不清空队列', async() => {
  const { api, events } = selectionFixture('replace')
  await api.playFromPage('search', [track('one'), track('two')], 1)
  assert.deepEqual(events, [['replace', 'search', 2], ['play', 'temp', 1]])
  await api.playFromPage('empty', [], 0)
  assert.equal(events.length, 2)
})
test('连续选择时旧请求不开始播放，最后选择决定最终队列', async() => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const { api, events } = selectionFixture('replace', true, key => key == 'first' ? gate : Promise.resolve())
  const first = api.playFromPage('first', [track('first')], 0)
  await new Promise(setImmediate)
  const second = api.playFromPage('second', [track('second')], 0)
  release()
  await Promise.all([first, second])
  assert.deepEqual(events, [['replace', 'first', 1], ['replace', 'second', 1], ['play', 'temp', 0]])
})

function localFixture() {
  const online = track('song')
  const lists = [track('/music/song.mp3', { source: 'local', meta: { filePath: '/music/song.mp3' } })]
  const downloaded = { id: 'download', musicInfo: online, status: 'completed', quality: 'flac', filePath: '/download/song.flac', isComplate: true, metadata: { musicInfo: online, quality: 'flac' } }
  const missing = new Set()
  const getLocalFilePath = async item => missing.has(item.meta.filePath) ? '' : item.meta.filePath
  const deps = mobile ? {
    'react-native-fs': { exists: async file => !missing.has(file) },
    '@/core/download/store': { getDownloadTasks: () => [downloaded] },
    '@/core/list': { getListMusics: async() => lists },
    '@/store/list/state': { defaultList: { id: 'default' }, loveList: { id: 'love' }, userList: [] },
    '@/utils/music': { getLocalFilePath }, '@/utils/localTrackMatch': matching,
  } : {
    '@renderer/store/download/action': { getDownloadList: async() => [downloaded] },
    '@renderer/store/list/action': { getListMusics: async() => lists },
    '@renderer/store/list/state': { defaultList: { id: 'default' }, loveList: { id: 'love' }, userLists: [] },
    '@renderer/utils/music': { getLocalFilePath, getDownloadFilePath: async() => missing.has(downloaded.filePath) ? '' : downloaded.filePath },
    '@renderer/store/download/utils': { buildSavePath: () => '/download' }, '@common/utils/localTrackMatch': matching,
  }
  return { api: load(file.local, deps), missing, online }
}
test('优先精确下载记录，丢失后匹配本地曲目，全部失效时返回在线回退信号', async() => {
  const { api, missing, online } = localFixture()
  assert.equal((await api.findLocalPlayback(online, 'flac')).url, '/download/song.flac')
  missing.add('/download/song.flac')
  assert.equal((await api.findLocalPlayback(online, 'flac')).url, '/music/song.mp3')
  missing.add('/music/song.mp3')
  assert.equal(await api.findLocalPlayback(online, 'flac'), null)
})

function removalFixture(directory = '', permitted = true) {
  const removed = []
  const exists = target => ['/music/song.mp3', '/music/song.lrc', directory].filter(Boolean).includes(target)
  const info = target => ({ isFile: () => target != directory, isSymbolicLink: () => false })
  const deps = mobile ? {
    'react-native-fs': { exists: async target => exists(target), stat: async target => info(target), unlink: async target => removed.push(target) },
    '@/utils/nativeModules/utils': { needsSharedFileAccess: async() => true },
    '@/utils/tools': { requestStoragePermission: async() => permitted },
  } : {
    electron: { shell: { trashItem: async target => removed.push(target) } },
    'node:fs/promises': { lstat: async target => { if (!exists(target)) throw Object.assign(Error(), { code: 'ENOENT' }); return info(target) } },
    'node:path': path.posix,
    '@common/utils/localMusicFiles': { localAudioExtensions: ['mp3'] },
  }
  const api = load(file.remove, deps)
  return { remove: mobile ? api.deleteLocalMusicFiles : musicInfo => api.trashLocalMusicFile(musicInfo.meta.filePath), removed }
}
test('删除仅处理所选音频和同名歌词，拒绝目录并在预检失败时不删任何文件', async() => {
  const local = track('local', { source: 'local', meta: { filePath: '/music/song.mp3' } })
  const ok = removalFixture()
  await ok.remove(local)
  assert.deepEqual(ok.removed, ['/music/song.lrc', '/music/song.mp3'])
  const bad = removalFixture('/music/song.tlrc')
  await assert.rejects(bad.remove(local))
  assert.deepEqual(bad.removed, [])
  const invalid = removalFixture()
  await assert.rejects(invalid.remove(track('invalid', { meta: { filePath: '/music/' } })))
  assert.deepEqual(invalid.removed, [])
})

test('播放栏短等待不闪，找备用不重新计时，暂停、切歌和换源失败后能还原', async() => {
  const vue = require('vue')
  const compiler = require('@vue/compiler-sfc')
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/components/layout/PlayerFooter.vue'), 'utf8')
  const script = compiler.compileScript(compiler.parse(source).descriptor, { id: 'footer-test' }).content
  const timers = new Map()
  const status = vue.ref('')
  const isPlayPending = vue.ref(false)
  const musicInfo = vue.reactive(track('one'))
  const context = {
    exports: {},
    setTimeout(fn, delay) { timers.set(fn, delay); return fn },
    clearTimeout(fn) { timers.delete(fn) },
    require: id => ({
      '@common/utils/vueTools': { ...vue, onBeforeUnmount: vue.onScopeDispose },
      '@renderer/plugins/i18n': { useI18n: () => key => key },
      '@renderer/store/setting': { appSetting: {} },
      '@renderer/store/player/state': { status, musicInfo, isPlayPending },
      '@renderer/utils/compositions/usePlayProgress': () => ({}),
    })[id] ?? {},
  }
  const fire = delay => {
    assert.deepEqual([...timers.values()], [delay])
    const fn = timers.keys().next().value
    timers.delete(fn)
    fn()
  }
  vm.runInNewContext(ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, context)
  const scope = vue.effectScope()
  try {
    const { notice, artist } = scope.run(() => context.exports.default.setup({}, { expose() {} }))
    isPlayPending.value = true
    status.value = 'player__getting_url'
    await vue.nextTick()
    assert.equal(notice.value, '')
    assert.equal(artist.value, 'Artist')
    status.value = ''
    await vue.nextTick()
    assert.equal(timers.size, 0)
    status.value = 'player__loading'
    await vue.nextTick()
    const firstTimer = timers.keys().next().value
    status.value = 'player__trying_backup_source'
    await vue.nextTick()
    assert.equal(timers.keys().next().value, firstTimer)
    fire(450)
    assert.equal(notice.value, 'player__trying_backup_source')
    musicInfo.id = 'two'
    status.value = 'player__getting_url'
    await vue.nextTick()
    assert.equal(notice.value, '')
    isPlayPending.value = false
    status.value = 'player__keeping_source'
    await vue.nextTick()
    assert.equal(notice.value, 'player__keeping_source')
    fire(3500)
    assert.equal(notice.value, '')
    isPlayPending.value = true
    status.value = 'player__buffering'
    await vue.nextTick()
    fire(450)
    status.value = ''
    isPlayPending.value = false
    await vue.nextTick()
    assert.equal(notice.value, '')
    assert.equal(timers.size, 0)
  } finally { scope.stop() }
})

test('音质面板勾选跟随实际回退来源和音质，仍允许重新请求原平台', async() => {
  const vue = require('vue')
  const compiler = require('@vue/compiler-sfc')
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/components/layout/PlayDetail/components/PlayerQualityMenu.vue'), 'utf8')
  const script = compiler.compileScript(compiler.parse(source).descriptor, { id: 'quality-test' }).content
  const route = vue.ref({ musicKey: 'tx:one', requestedSource: 'tx', resolvedSource: 'wy', quality: '320k', mode: 'api', isFallback: true })
  const appSetting = vue.reactive({ 'player.playQuality': 'flac', 'common.apiSource': '' })
  const isPlayPending = vue.ref(false)
  const queries = []
  const deps = {
    '@common/utils/vueTools': { ...vue, onMounted() {}, onBeforeUnmount() {} },
    '@renderer/plugins/i18n': { useI18n: () => key => key },
    '@renderer/store/setting': { appSetting },
    '@renderer/store': { apiSource: vue.ref(''), qualityList: vue.ref({}), userApi: { list: [] } },
    '@renderer/store/player/state': { playbackSourceInfo: route, isPlayPending },
    '@renderer/components/common/SourceIcon.vue': {},
    '@renderer/utils/compositions/useMenuOutsideClick': () => {},
    '@renderer/core/music/utils': {
      getOtherSource: (_, refresh, signal, emit) => new Promise(resolve => { queries.push({ signal, emit, resolve }) }),
      isCustomApiSource: (id = appSetting['common.apiSource']) => id.startsWith('user_api_'),
    },
  }
  const context = { exports: {}, AbortController, require: id => { if (!(id in deps)) throw Error(id); return deps[id] } }
  vm.runInNewContext(ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, context)
  const scope = vue.effectScope()
  const events = []
  try {
    const props = vue.reactive({ modelValue: true, musicInfo: track('one') })
    const state = scope.run(() => context.exports.default.setup(props, { expose() {}, emit: (...args) => events.push(args) }))
    const platforms = () => Array.from(state.sourceOptions.value, item => item.source)
    const kw = track('first', { source: 'kw' })
    const wy = track('later', { source: 'wy' })
    queries[0].emit([kw])
    assert.deepEqual(platforms(), ['tx', 'kw'])
    queries[0].resolve([wy, kw])
    await new Promise(setImmediate)
    assert.deepEqual(platforms(), ['tx', 'kw', 'wy'])
    props.modelValue = false
    await vue.nextTick()
    assert.equal(queries[0].signal.aborted, true)
    props.modelValue = true
    await vue.nextTick()
    queries[0].emit([kw])
    queries[1].resolve([wy])
    await new Promise(setImmediate)
    assert.deepEqual(platforms(), ['tx', 'wy'])
    assert.equal(state.effectiveSource.value, 'wy')
    assert.equal(state.activeQuality.value, '320k')
    state.selectSource(track('one'))
    assert.deepEqual(events[0], ['select-source', null])
    route.value = { ...route.value, resolvedSource: 'tx', quality: 'flac' }
    assert.equal(state.effectiveSource.value, 'tx')
    assert.equal(state.activeQuality.value, 'flac')
    route.value = { ...route.value, mode: 'local', quality: null }
    assert.equal(state.activeQuality.value, null)
    const retry = (mode, cacheProviderId = 'user_api_primary') => {
      events.length = 0
      route.value = { ...route.value, mode, cacheProviderId, isFallback: false }
      state.selectSource(track('one'))
      return events.some(([name]) => name == 'select-source')
    }
    assert.equal(retry('official'), false)
    appSetting['common.apiSource'] = 'user_api_primary'
    assert.equal(retry('official'), true)
    assert.equal(state.playbackModeText.value, 'player__quality_route_official')
    assert.equal(retry('api', 'user_api_backup'), true)
    assert.equal(retry('cache', 'user_api_backup'), true)
    assert.equal(retry('api'), false)
    assert.equal(retry('cache'), false)
    assert.equal(retry('local'), false)
    isPlayPending.value = true
    assert.equal(retry('official'), false)
    assert.equal(retry('api', 'user_api_backup'), false)
  } finally { scope.stop() }
})
