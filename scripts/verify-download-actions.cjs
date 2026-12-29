const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function fixture() {
  const task = { id: 'download', status: 'completed', filePath: '/Music/QMusic/song.flac', fileName: 'song.flac', musicInfo: { name: 'song', singer: 'artist', interval: '03:00', meta: { albumName: 'album', picUrl: 'cover', toggleMusicInfo: { source: 'tx' } } } }
  const state = { playMusicInfo: { musicInfo: null }, isPlay: false }
  const calls = []
  const controls = { exists: true, needsAccess: false, granted: true, removed: false, onExists: () => {} }
  const deps = {
    '@/utils/bilibili': require('./load-pure-module.cjs')('src/utils/bilibili.ts'),
    'react-native-fs': { default: { exists: async() => { controls.onExists(); return controls.exists } } },
    '@/config/constant': { LIST_IDS: { PLAY_LATER: 'playLater' } },
    '@/core/player/selection': { playAllFromLoader: async(key, load) => { calls.push({ key, tracks: await load() }) } },
    '@/core/player/player': { playNext: async() => { calls.push('next') }, togglePlay: () => { calls.push('toggle') } },
    '@/store/player/action': { default: { addTempPlayList: list => { calls.push(list) } } },
    '@/store/player/state': { default: state },
    '@/utils/nativeModules/utils': { needsSharedFileAccess: async() => controls.needsAccess },
    '@/utils/tools': { requestStoragePermission: async() => controls.granted },
    './store': { getDownloadTask: () => controls.removed ? undefined : task, getDownloadTasks: () => [task] },
  }
  const context = { exports: {}, require: id => { if (id in deps) return deps[id]; throw Error(id) } }
  const source = fs.readFileSync(path.join(__dirname, '../src/core/download/play.ts'), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
  return { ...context.exports, task, state, calls, controls }
}

test('下载完成后播放本地文件，不复制在线换源信息或替换用户歌单', async() => {
  const f = fixture()
  await f.playDownloadTask('download')
  assert.equal(f.calls.length, 2)
  const selected = f.calls[0][0]
  assert.equal(selected.musicInfo.source, 'local')
  assert.equal(selected.musicInfo.meta.filePath, f.task.filePath)
  assert.equal(selected.musicInfo.meta.ext, 'flac')
  assert.equal(selected.musicInfo.meta.toggleMusicInfo, undefined)
  assert.equal(selected.isTop, true)
  assert.equal(f.calls[1], 'next')
})

test('下载播放全部只加入仍存在的已完成本地文件，取消权限或移除任务不误入队', async() => {
  const f = fixture()
  await f.playAllDownloads()
  assert.equal(f.calls[0].tracks[0].source, 'local')
  assert.equal(f.calls[0].tracks[0].meta.toggleMusicInfo, undefined)
  for (const scenario of ['missing', 'unfinished', 'denied', 'removed']) {
    const f = fixture()
    if (scenario == 'missing') f.controls.exists = false
    if (scenario == 'unfinished') f.task.status = 'run'
    if (scenario == 'denied') { f.controls.needsAccess = true; f.controls.granted = false }
    if (scenario == 'removed') f.controls.onExists = () => { f.controls.removed = true }
    await assert.rejects(f.playAllDownloads(), scenario == 'denied' ? /storage_all_files_unconfirmed/ : /download_play_missing/)
    assert.equal(f.calls.length, 0)
  }
})

test('文件丢失、尚未完成或存储权限被拒绝时保持原播放队列', async() => {
  for (const scenario of ['missing', 'unfinished', 'denied']) {
    const f = fixture()
    if (scenario == 'missing') f.controls.exists = false
    if (scenario == 'unfinished') f.task.status = 'run'
    if (scenario == 'denied') { f.controls.needsAccess = true; f.controls.granted = false }
    await assert.rejects(f.playDownloadTask('download'), scenario == 'denied' ? /storage_all_files_unconfirmed/ : /download_play_missing/)
    assert.deepEqual(f.calls, [])
  }
})

test('检查文件期间下载记录被移除时不再入队', async() => {
  const f = fixture()
  f.controls.onExists = () => { f.controls.removed = true }
  await assert.rejects(f.playDownloadTask('download'), /download_play_missing/)
  assert.deepEqual(f.calls, [])
})

test('再次点击当前本地歌曲只切换播放状态，不重复入队', async() => {
  for (const isPlay of [true, false]) {
    const f = fixture()
    f.state.playMusicInfo.musicInfo = { source: 'local', meta: { filePath: f.task.filePath } }
    f.state.isPlay = isPlay
    await f.playDownloadTask('download')
    assert.deepEqual(f.calls, ['toggle'])
  }
})

test('已有本地版本时下载另一音质仍使用在线地址，不把本地路径交给网络下载器', async() => {
  const tasks = new Map()
  const requests = []
  const downloads = []
  let finished
  const complete = new Promise(resolve => { finished = resolve })
  const deps = {
    '@/utils/bilibili': require('./load-pure-module.cjs')('src/utils/bilibili.ts'),
    'react-native-fs': {
      ExternalStorageDirectoryPath: '/storage',
      CachesDirectoryPath: '/cache',
      exists: async path => path === '/storage/Music/QMusic/Song.flac',
      mkdir: async() => {},
      moveFile: async() => {},
      downloadFile: options => { downloads.push(options); return { promise: Promise.resolve({ statusCode: 200, bytesWritten: 123 }) } },
    },
    'react-native': { NativeModules: { UtilsModule: { scanMediaFile: async() => {} } } },
    '@/utils/tools': { requestStoragePermission: async() => true },
    '@/store/setting/state': { setting: { 'download.fileName': '歌名' } },
    '@/core/music': { getMusicPlayUrlInfo: async() => ({ url: '/existing/song.mp3', quality: '128k' }) },
    '@/core/music/online': { getMusicPlayUrlInfo: async options => { requests.push(options); return { url: 'https://audio.example/song.flac', quality: 'flac' } } },
    './location': { getDownloadDirectory: () => '/storage/Music/QMusic' },
    './store': {
      restoreDownloadTasks: async() => {},
      getDownloadTask: id => tasks.get(id),
      removeDownloadTask: id => tasks.delete(id),
      upsertDownloadTask: task => { tasks.set(task.id, task); if (['completed', 'error'].includes(task.status)) finished(task) },
    },
  }
  const context = { exports: {}, console, AbortController, require: id => { assert.ok(id in deps, id); return deps[id] } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/core/download/worker.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, context)
  assert.equal(await context.exports.downloadMusics([{ id: 'song', source: 'tx', name: 'Song', singer: 'Artist' }], 'flac'), true)
  const task = await complete
  assert.equal(task.status, 'completed')
  assert.equal(task.filePath, '/storage/Music/QMusic/Song (2).flac')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].quality, 'flac')
  assert.equal(downloads.length, 1)
  assert.equal(downloads[0].fromUrl, 'https://audio.example/song.flac')
})

const flush = async() => new Promise(resolve => setImmediate(resolve))
const track = (id, source = 'tx') => ({
  id, source, name: id, singer: 'artist', interval: '03:00',
  meta: { songId: id, albumName: 'album', strMediaMid: 'media', _qualitys: {}, qualitys: [],
    picUrl: 'https://cover.test/pic?token=secret', token: 'secret', playback: 'https://audio.test/secret' },
})

function downloads(db = new Map(), hooks = {}) {
  const files = new Set(), jobs = [], writes = [], requests = [], messages = []
  const native = {
    CachesDirectoryPath: '/cache',
    exists: async file => files.has(file),
    unlink: async file => { files.delete(file) },
    moveFile: async(from, to) => { await hooks.move?.(); assert.ok(files.delete(from)); files.add(to) },
    mkdir: async() => {},
    stopDownload(id) { jobs[id].reject(Error('cancel')) },
    downloadFile(options) {
      files.add(options.toFile)
      const jobId = jobs.length
      options.begin({ contentLength: 50 })
      const promise = new Promise((resolve, reject) => jobs.push({
        ...options, reject, done: (bytesWritten = 50, statusCode = 200) => { resolve({ statusCode, bytesWritten }) },
      }))
      return { promise, jobId }
    },
  }
  const deps = {
    '@/plugins/storage': {
      getAllKeys: async() => { await hooks.read?.(); return [...db.keys()] },
      getDataMultiple: async keys => keys.map(key => [key, db.get(key)]),
      writeAtomicData: async pairs => {
        writes.push(pairs)
        await hooks.write?.()
        for (const [key, value] of pairs) db.set(key, JSON.parse(JSON.stringify(value)))
      },
      removeDataMultiple: async ids => { for (const id of ids) db.delete(id) },
    },
    '@/utils/tools': { toast: value => messages.push(value), requestStoragePermission: async() => true },
    'react-native-fs': native,
    'react-native': { NativeModules: { UtilsModule: { scanMediaFile: async() => {} } } },
    '@/utils/bilibili': require('./load-pure-module.cjs')('src/utils/bilibili.ts'),
    '@/store/setting/state': { setting: { 'download.fileName': '歌名' } },
    '@/core/music/online': { getMusicPlayUrlInfo: async options => {
      requests.push(options)
      if (hooks.resolve) return hooks.resolve(options)
      return { url: 'https://audio.test/secret', quality: '128k' }
    } },
    './location': { getDownloadDirectory: () => '/Music' },
  }
  function load(file) {
    const context = { exports: {}, AbortController, console, global: { i18n: { t: key => key } }, require: id => {
      assert.ok(id in deps, id)
      return deps[id]
    } }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/core/download/' + file + '.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, context)
    return context.exports
  }
  const store = deps['./store'] = load('store')
  return { ...store, ...load('worker'), files, jobs, writes, requests, messages, db }
}

test('下载按真实音质保存；重启并发恢复和新增不丢任务，不保存临时地址或脚本参数', async() => {
  const first = downloads()
  await first.downloadMusics([track('song'), track('song', 'wy'), track('third'), track('queued')], 'flac')
  await flush()
  assert.equal(first.jobs.length, 2)
  assert.equal(first.writes.length, 1)
  first.jobs[0].progress({ bytesWritten: 20, contentLength: 50 })
  await flush()
  assert.equal(first.writes.length, 1)
  first.jobs[0].done()
  first.jobs[1].done(4)
  await flush()
  assert.equal(first.jobs.length, 4)
  assert.equal(first.db.size, 4)
  assert.equal(JSON.stringify([...first.db]).includes('secret'), false)
  const restored = downloads(first.db)
  await Promise.all([restored.restoreDownloadTasks(), restored.downloadMusics([track('new')], '320k')])
  assert.equal(restored.getDownloadTasks().length, 5)
  assert.equal(restored.requests.length, 1, '重启不自动消耗流量')
  const done = restored.getDownloadTasks().find(row => row.status === 'completed')
  assert.equal(done.quality, '128k')
  assert.equal(done.requestedQuality, 'flac')
  assert.equal(done.fileName, 'song.mp3')
  assert.equal(done.downloaded, 50)
  assert.equal(restored.getDownloadTasks().filter(row => row.reason === 'download_interrupted').length, 2)
  assert.equal(restored.getDownloadTasks().filter(row => row.reason === 'download_incomplete').length, 1)
  await restored.retryDownload()
  await flush()
  assert.equal(restored.requests.length, 2)
  assert.equal(restored.requests[1].quality, 'flac')
  assert.equal(restored.requests[1].isRefresh, true)
})

test('下载和失败重试都重新取址，保留原平台和指定音质，不把签名或错误信息写入记录', async() => {
  let attempt = 0
  const h = downloads(new Map(), { resolve: options => {
    if (++attempt == 1) throw Error('requested quality unavailable ?token=secret')
    return { url: 'https://audio.test/new?token=secret', quality: options.quality }
  } })
  const song = track('song', 'wy')
  await h.downloadMusics([song], 'flac24bit')
  await flush()
  const [task] = h.getDownloadTasks()
  assert.equal(task.reason, 'download_quality_unavailable')
  assert.equal(h.jobs.length, 0)
  await h.retryDownload(task.id)
  await flush()
  h.jobs[0].done(0, 403)
  await flush()
  assert.equal(h.getDownloadTask(task.id).reason, 'download_access_denied')
  assert.equal(h.files.size, 0)
  assert.equal(JSON.stringify([...h.db]).includes('secret'), false)
  await h.downloadMusics([song], 'flac24bit')
  await flush()
  assert.equal(h.requests.length, 3)
  for (const request of h.requests) {
    assert.equal(request.isRefresh, true)
    assert.equal(request.allowToggleSource, false)
    assert.equal(request.quality, 'flac24bit')
  }
  h.jobs[1].begin({ contentLength: 50, headers: { 'Content-Range': 'bytes 0-49/50' } })
  h.jobs[1].done(50, 206)
  await flush()
  assert.equal(h.getDownloadTask(task.id).filePath, '/Music/song.flac')
  assert.equal(h.getDownloadTask(task.id).reason, undefined)
})

test('单首可明确改用标准音质重试，不影响其他任务或已有下载', async() => {
  const h = downloads(new Map(), { resolve: async options => {
    if (options.quality !== '128k') throw Error('requested quality unavailable')
    return { url: 'https://audio.test/song', quality: options.quality }
  } })
  const one = track('one', 'wy')
  await h.downloadMusics([one, track('two', 'wy')], 'flac24bit')
  await flush()
  const [first, second] = h.getDownloadTasks().sort((a, b) => a.createdAt - b.createdAt)
  assert.equal(await h.retryDownload(first.id, '128k'), true)
  await flush()
  h.jobs[0].done()
  await flush()
  assert.equal(h.getDownloadTask(first.id), undefined)
  assert.equal(h.getDownloadTask(second.id), second)
  assert.equal(h.getDownloadTasks().find(row => row.status === 'completed').filePath, '/Music/one.mp3')
  await h.downloadMusics([one], 'flac24bit')
  await flush()
  assert.equal(await h.retryDownload(first.id, '128k'), 'duplicate')
  assert.equal(h.getDownloadTask(first.id).status, 'error')
  assert.equal(h.jobs.length, 1)
})

test('拦截错误页、分片和限流响应，区分网络与保存失败，重启后仍可查看原因', async() => {
  for (const [status, headers, reason, hooks = {}] of [
    [200, { 'Content-Type': 'text/html; charset=utf-8' }, 'download_invalid_response'],
    [200, { 'content-type': 'application/problem+json' }, 'download_invalid_response'],
    [206, { 'CONTENT-RANGE': 'bytes 0-49/100' }, 'download_incomplete'],
    [429, {}, 'download_busy'],
    [410, {}, 'download_no_url'],
    [503, {}, 'download_network_error'],
    [200, {}, 'download_save_error', { move() { throw Error('EACCES') } }],
    [200, {}, 'download_no_space', { move() { throw Error('ENOSPC') } }],
  ]) {
    const h = downloads(new Map(), hooks)
    await h.downloadMusics([track('song', 'wy')], 'flac24bit')
    await flush()
    h.jobs[0].begin({ contentLength: 50, headers })
    h.jobs[0].done(50, status)
    await flush()
    const restored = downloads(h.db)
    await restored.restoreDownloadTasks()
    const [task] = restored.getDownloadTasks()
    assert.equal(task.reason, reason)
    assert.equal(task.filePath, null)
    assert.equal(h.files.size, 0)
  }
})

test('清理缓存与下载互斥；主动取消释放名额，迟到的进度事件不能覆盖重试状态', async() => {
  const h = downloads()
  let release
  const cleaning = h.withIdleDownloadCache(() => new Promise(resolve => { release = resolve }))
  await h.downloadMusics([track('one'), track('two'), track('three')], 'flac')
  assert.equal(h.jobs.length, 0)
  release()
  assert.equal(await cleaning, true)
  await flush()
  assert.equal(h.jobs.length, 2)
  assert.equal(await h.withIdleDownloadCache(async() => { assert.fail('下载中不得清理缓存') }), false)
  const task = h.getDownloadTasks().find(row => row.musicInfo.id === 'one')
  h.cancelDownload(task.id)
  await flush()
  assert.equal(h.jobs.length, 3)
  assert.equal(h.getDownloadTask(task.id).reason, 'download_cancelled')
  assert.equal(h.files.has(h.jobs[0].toFile), false)
  await h.retryDownload(task.id)
  h.jobs[1].done()
  await flush()
  assert.equal(h.jobs.length, 4)
  h.jobs[0].progress({ bytesWritten: 49, contentLength: 50 })
  assert.equal(h.getDownloadTask(task.id).progress, 0)
  h.jobs[3].done()
  await flush()
  assert.equal(await h.downloadMusics([track('one')], 'flac'), 'duplicate')
  await h.deleteDownloadTask(task.id)
  await flush()
  const restored = downloads(h.db)
  await restored.restoreDownloadTasks()
  assert.equal(restored.getDownloadTask(task.id), undefined)
  assert.ok(h.files.has('/Music/one.mp3'))
})

test('旧写入挂起时后续完成和删除按次序写入，不会复活已移除记录', async() => {
  let release
  const pending = new Promise(resolve => { release = resolve })
  const h = downloads(new Map(), { write: () => pending })
  await h.downloadMusics([track('first'), track('second')], 'flac')
  await flush()
  h.jobs[0].done()
  h.jobs[1].done()
  await flush()
  await h.deleteDownloadTask(h.getDownloadTasks()[0].id)
  assert.equal(h.writes.length, 1)
  release()
  await flush()
  assert.equal(h.db.size, 1)
  assert.equal([...h.db.values()][0].status, 'completed')
})
