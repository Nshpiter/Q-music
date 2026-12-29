const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const mobile = true
const file = {
  schedule: mobile ? 'src/theme/schedule.ts' : 'src/common/theme/schedule.ts',
  match: mobile ? 'src/utils/localTrackMatch.ts' : 'src/common/utils/localTrackMatch.ts',
  selection: mobile ? 'src/core/player/selection.ts' : 'src/renderer/core/player/selection.ts',
  local: mobile ? 'src/core/music/preferLocal.ts' : 'src/renderer/core/music/preferLocal.ts',
  remove: mobile ? 'src/utils/removeLocalMusic.ts' : 'src/renderer/utils/removeLocalMusic.ts',
}
function load(file, dependencies = {}) {
  const context = { AbortController, global: { i18n: { t: key => key } }, exports: {}, require: id => {
    if (!(id in dependencies)) throw Error(id)
    return dependencies[id]
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context)
  return context.exports
}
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
    '@/core/download/store': { getDownloadTasks: () => [downloaded], restoreDownloadTasks: async() => {} },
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
  return { remove: mobile ? api.deleteLocalMusicFiles : api.trashLocalMusic, removed }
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

test('存储权限被拒绝时不删除音频或歌词文件', async() => {
  const f = removalFixture('', false)
  await assert.rejects(f.remove(track('local', { source: 'local', meta: { filePath: '/music/song.mp3' } })))
  assert.deepEqual(f.removed, [])
})

function playbackFixture(cachedUrl, offline = {}) {
  const timers = new Map()
  const calls = []
  const requestMsg = { timeout: 'timeout', cancelRequest: 'cancelled' }
  const musicRequest = load('src/utils/musicRequest.ts', {
    './message': { requestMsg },
    'react-native-background-timer': {
      setTimeout: (callback, ms) => { const id = Symbol(); timers.set(id, { ms, callback }); return id },
      clearTimeout: id => timers.delete(id),
    },
  })
  const never = () => new Promise(() => {})
  const common = {
    '@/utils/message': { requestMsg }, '@/utils/musicRequest': musicRequest,
    '@/store/setting/state': { setting: { 'player.playQuality': 'flac', 'player.preferLocal': true, 'player.autoSourceFallback': true } },
  }
  const online = load('src/core/music/online.ts', {
    ...common, '@/utils/musicSdk/alignLyricExtras': {}, '@/utils/musicSdk/bi': {}, '@/utils/musicSdk': {}, '@/utils': {}, '@/core/list': {},
    './userApiFallback': { isFailedPlaybackUrl: url => url === 'broken-stream' },
    '@/utils/data': { getMusicUrl: () => { calls.push('cache'); return cachedUrl ? Promise.resolve(cachedUrl) : never() } },
    './utils': {
      isCustomApiSource: () => false,
      handleGetOnlineMusicUrl: async({ musicInfo, signal }) => {
        calls.push(['resolve', signal])
        return { url: 'online-audio', musicInfo, quality: 'flac', providerId: 'backup' }
      },
    },
  })
  const download = load('src/core/music/download.ts', { './online': online })
  const local = load('src/core/music/local.ts', {
    ...common, '@/utils/data': {}, '@/core/list': {}, '@/utils/localMediaMetadata': {},
    '@/utils/fs': { stat: never }, '@/utils/music': { getLocalFilePath: () => { calls.push('local'); return never() } },
    './utils': {
      getOnlineOtherSourceMusicUrlByLocal: async(music, refresh, signal) => {
        calls.push(['resolve-local', signal]); return { url: 'local-fallback', providerId: 'backup' }
      },
    },
  })
  const music = load('src/core/music/index.ts', {
    ...common, './online': online, './download': download, './local': local, './utils': {}, './offlinePlayback': offline,
    './preferLocal': { findLocalPlayback: (info, quality, signal) => {
      calls.push(['scan', signal]); return never()
    } },
  })
  const expire = async ms => {
    const timer = Array.from(timers.values()).find(item => item.ms === ms)
    assert.ok(timer, '应已进入带时限的等待 ' + ms)
    timer.callback()
    await new Promise(setImmediate)
  }
  return { music, expire, calls, timers }
}

test('冷启动查看缓存只准备播放器，不触发播放或权限弹窗；未开启缓存或旧版原生模块安全跳过', async() => {
  const calls = []
  const setting = { 'player.cacheSize': '0' }
  const player = {}
  const cache = load('src/core/music/offlineCache.ts', {
    'react-native': { NativeModules: { TrackPlayerModule: player } },
    '@/plugins/player': {
      isInitialized: () => calls.includes('init'),
      initialForSettings: async options => { assert.equal(options, setting); calls.push('init') },
    },
    '@/store/setting/state': { setting },
    '@/utils/musicRequest': { withMusicRequestTimeout: promise => promise },
    '@/utils/message': { requestMsg: { timeout: 'timeout' } },
  })
  assert.equal((await cache.getCachedMusicIds()).size, 0)
  player.getCachedMusicIds = async() => { calls.push('list'); return ['a/b#c', 'a/b#c'] }
  assert.equal((await cache.getCachedMusicIds()).size, 0)
  setting['player.cacheSize'] = '1024'
  assert.deepEqual([...await cache.getCachedMusicIds()], ['a/b#c'])
  assert.equal(cache.getOfflineCacheUrl('a/b#c'), 'qmusic-cache://track/a%2Fb%23c')
  await cache.getCachedMusicIds()
  assert.deepEqual(calls, ['init', 'list', 'list'])
})

test('离线播放只解析可读的完整本地文件、同平台已完成的下载和完整缓存；失效不会改走网络', async() => {
  const files = new Map([['/local', 102], ['content://audio/1', 11], ['/good', 100], ['/cut', 23], ['/empty', 0], ['/denied', 456]])
  const checks = []
  const cached = new Set(['cache', 'download'])
  const tasks = ['good', 'cut', 'waiting'].map((name, index) => ({
    musicInfo: track(index ? name : 'download'), downloaded: 100, status: index === 2 ? 'waiting' : 'completed', filePath: '/' + name, quality: 'flac',
  }))
  let listener, changes = 0, cacheQueries = 0
  const offline = load('src/core/music/offlinePlayback.ts', {
    '@/core/download/store': {
      getDownloadTasks: () => tasks, restoreDownloadTasks: async() => {},
      subscribeDownloadTasks: fn => { listener = fn; listener(tasks); return () => {} },
    },
    './offlineCache': { getCachedMusicIds: async() => { cacheQueries++; return cached }, getOfflineCacheUrl: id => 'qmusic-cache:' + id },
    '@/utils/fs': { stat: async path => {
      checks.push(path)
      if (!files.has(path)) throw Error('missing')
      return { isFile: true, canRead: path !== '/denied', size: files.get(path) }
    } },
  })
  offline.subscribeOfflineDownloads(() => { changes++ })
  listener([...tasks.slice(0, 2), { ...tasks[2], progress: 95 }])
  assert.equal(changes, 0)
  listener(tasks.slice(1))
  assert.equal(changes, 1)
  const local = path => track(path, { source: 'local', meta: { filePath: path } })
  const tracks = [
    track('download'), track('cache'), track('cut'), track('waiting'), track('alias', { meta: { songId: 'download' } }),
    track('other', { source: 'wy', meta: { songId: 'download' } }), local('/good'), local('/local'), local('content://audio/1'),
    local('/empty'), local('/denied'), local('/gone'), local('https://example.invalid/bad'),
  ]
  const results = await offline.resolveOfflinePlayback(tracks)
  assert.deepEqual(tracks.map(t => results.get(t)?.url), ['/good', 'qmusic-cache:cache', undefined, undefined, '/good', undefined, '/good', '/local', 'content://audio/1', undefined, undefined, undefined, undefined])
  assert.equal(checks.filter(path => path === '/good').length, 1)
  assert.equal(results.get(tracks[0]).quality, 'flac')
  assert.equal(results.get(tracks[1]).isFromCache, true)
  const { music, calls } = playbackFixture('online-url', offline)
  const play = async track => music.getMusicUrl({ musicInfo: { ...track, offlinePlayback: true }, isRefresh: true })
  assert.equal(await play(tracks[0]), '/good')
  assert.equal(cacheQueries, 1)
  assert.equal(await play(tracks[1]), 'qmusic-cache:cache')
  assert.equal(cacheQueries, 2)
  cached.clear()
  files.clear()
  for (const i of [0, 1, 7]) await assert.rejects(play(tracks[i]), /play_history_offline_missing/)
  assert.deepEqual(calls, [])
})
test('安卓本地匹配与地址缓存无响应后仍能播放备用地址，预加载走同一个入口', async() => {
  const { music, expire, calls, timers } = playbackFixture()
  const result = music.getMusicUrl({ musicInfo: track('song', { source: 'kg' }) })
  await expire(3500)
  assert.ok(calls[0][1].aborted)
  await expire(1500)
  assert.equal(await result, 'online-audio')
  assert.deepEqual(calls.slice(1), ['cache', ['resolve', undefined]])
  assert.equal(timers.size, 0)
})
test('安卓取消下载记录取址或扫描本地文件后不会启动旧歌曲的联网解析', async() => {
  const online = track('song', { source: 'kg' })
  for (const [info, first] of [[online, 'scan'], [{ progress: 1, metadata: { musicInfo: online } }, 'cache'],
    [track('file', { source: 'local', meta: { filePath: '/music/file' } }), 'local']]) {
    const { music, calls, timers } = playbackFixture()
    const controller = new AbortController()
    const request = music.getMusicPlayUrlInfo({ musicInfo: info, signal: controller.signal })
    controller.abort()
    await assert.rejects(request, /cancelled/)
    assert.equal(calls.length, 1)
    assert.equal(Array.isArray(calls[0]) ? calls[0][0] : calls[0], first)
    assert.equal(timers.size, 0)
  }
})
test('安卓本地文件检测超时后尝试配置的音源并传递本次切歌信号', async() => {
  const { music, calls, expire } = playbackFixture()
  const controller = new AbortController()
  const result = music.getMusicPlayUrlInfo({
    musicInfo: track('file', { source: 'local', meta: { filePath: '/music/file' } }), signal: controller.signal,
  })
  await expire(3500)
  assert.equal((await result).url, 'local-fallback')
  assert.deepEqual(calls, ['local', ['resolve-local', controller.signal]])
})

test('安卓下载条目重新取址时跳过刚刚播放失败的缓存，正常缓存仍可命中', async() => {
  const musicInfo = { progress: 100, metadata: { musicInfo: track('song', { source: 'kg' }) } }
  for (const [cached, expected] of [['broken-stream', 'online-audio'], ['good-stream', 'good-stream']]) {
    const { music } = playbackFixture(cached)
    assert.equal(await music.getMusicUrl({ musicInfo }), expected)
  }
})
