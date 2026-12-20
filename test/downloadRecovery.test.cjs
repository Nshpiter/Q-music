const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const statuses = { RUN: 'run', WAITING: 'waiting', PAUSE: 'pause', ERROR: 'error', COMPLETED: 'completed' }
const flush = () => new Promise(resolve => setImmediate(resolve))
const load = (name, dependencies = {}, globals = {}) => {
  const context = {
    exports: {}, process: { platform: 'win32' }, AbortController, setTimeout, clearTimeout, ...globals,
    require(id) {
      if (id in dependencies) return dependencies[id]
      throw Error('Unexpected module: ' + id)
    },
  }
  const source = fs.readFileSync(path.join(__dirname, '../src/', name + '.ts'), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context)
  return context.exports
}
const format = load('common/utils/download/format')
const task = (id = '1') => ({
  id, status: 'pause', isComplate: false, downloaded: 0, progress: 0,
  metadata: { musicInfo: { source: 'tx', id, meta: {} }, fileName: 'title.v2.flac', filePath: '', ext: 'flac', quality: 'flac', url: null },
})
const fixture = (list, resolver) => {
  const started = [], updated = [], calls = []
  const worker = {
    startTask: async(info, dir, skip, send) => { started.push({ info, dir, send }) },
    updateUrl: async(id, url) => updated.push([id, url]),
    pauseTask: async() => {}, removeTask: async() => {}, writeMeta: async() => {},
  }
  const actions = load('renderer/store/download/action', {
    '@renderer/utils/ipc': { downloadTasksUpdate: async() => {} },
    './state': { downloadList: list }, '@common/utils/vueTools': { toRaw: x => x },
    '@renderer/core/music/online': { getMusicUrl: async options => {
      calls.push(options)
      const quality = await resolver(options, calls.length)
      options.onResolved({ resolvedSource: options.musicInfo.source, quality })
      return 'https://example.test/' + calls.length
    } },
    '../setting': { appSetting: { 'download.maxDownloadNum': 1 } },
    '..': {}, '@renderer/worker/utils': { proxyCallback: fn => fn },
    '@renderer/utils': { joinPath: path.win32.join }, '@common/constants': { DOWNLOAD_STATUS: statuses },
    '../index': { proxy: {} }, './utils': { buildSavePath: () => 'D:/new' },
    '@common/utils/download/format': format, 'node:path': path.win32,
  }, { window: { i18n: { t: key => key }, lx: { worker: { download: worker } } } })
  return { actions, started, updated, calls, worker }
}

test('降档按实际档位更新下载后缀和路径；B 站保留 m4a', async() => {
  for (const [source, quality, ext] of [['tx', '128k', 'mp3'], ['wy', '320k', 'mp3'], ['kg', 'flac24bit', 'flac'], ['bi', '192k', 'm4a']]) {
    const item = task()
    item.metadata.musicInfo.source = source
    const f = fixture([item], () => quality)
    await f.actions.startDownloadTasks([item])
    await flush()
    assert.equal(f.started.length, 1)
    const { metadata } = f.started[0].info
    assert.equal(metadata.quality, quality)
    assert.equal(metadata.ext, ext)
    assert.equal(metadata.fileName, 'title.v2.' + ext)
    assert.equal(metadata.filePath, path.win32.join('D:/new', metadata.fileName))
  }
})

test('强刷同后缀异码率也不能混写；重试走新地址并保留原下载目录', async() => {
  const item = task()
  const f = fixture([item], (_, n) => n == 2 ? '128k' : '320k')
  await f.actions.startDownloadTasks([item])
  await flush()
  f.started[0].send({ action: 'progress', data: { downloaded: 9000, total: 30000, progress: 30 } })
  f.started[0].send({ action: 'refreshUrl' })
  await flush()
  assert.equal(item.status, 'error')
  assert.equal(item.statusText, 'download_status_error_quality_changed')
  assert.equal(item.metadata.quality, '320k')
  assert.deepEqual(f.updated, [])
  item.metadata.filePath = 'D:/previous/title.v2.mp3'
  await f.actions.startDownloadTasks([item])
  await flush()
  assert.equal(f.started[1].dir, 'D:/previous')
  assert.ok(f.calls[2].isRefresh)
  f.started[1].send({ action: 'refreshUrl' })
  await flush()
  assert.deepEqual(f.updated, [['1', 'https://example.test/4']])
})

test('刷新失败不发送空 URL，释放并发名额；暂停所有任务保留失败分类', async() => {
  const list = [task(), task('2')]
  const f = fixture(list, (_, n) => { if (n == 2) throw Error('offline'); return '128k' })
  await f.actions.startDownloadTasks(list)
  await flush()
  f.started[0].send({ action: 'refreshUrl' })
  await flush()
  assert.deepEqual(f.updated, [])
  assert.deepEqual(list.map(t => t.status), ['error', 'run'])
  await f.actions.pauseDownloadTasks(list)
  assert.deepEqual(list.map(t => t.status), ['error', 'pause'])
})

test('暂停后重新开始，旧取址结果不能启动第二个写入器', async() => {
  const item = task()
  let release
  const f = fixture([item], (_, n) => n == 1 ? new Promise(resolve => { release = resolve }) : '320k')
  await f.actions.startDownloadTasks([item])
  await f.actions.pauseDownloadTasks([item])
  await f.actions.startDownloadTasks([item])
  release('flac')
  await flush()
  assert.equal(f.calls[0].requestOptions.signal.aborted, true)
  assert.equal(f.started.length, 1)
  assert.equal(item.metadata.quality, '320k')
})

test('目录检查时取消、同名跳过、并发重名以及旧回调都不影响后来启动的任务', async() => {
  let release, replaced = 0
  const writes = [], events = []
  let exists = true
  const worker = load('renderer/worker/download/download', {
    '@common/utils/download': { createDownload(options) { writes.push(options); return { stop: async() => {} } } },
    './utils': {}, '@common/constants': { DOWNLOAD_STATUS: statuses },
    '@common/utils/nodejs': {
      checkAndCreateDir: async() => release ? true : new Promise(resolve => { release = resolve }),
      checkPath: async() => exists, removeFile: async() => { replaced++ },
    },
  })
  const start = id => {
    const item = task(id)
    item.metadata.filePath = 'D:/new/' + item.metadata.fileName
    return worker.startTask(item, 'D:/new', true, e => events.push(e.data?.error ?? e.action))
  }
  const pending = start('1')
  await flush()
  await worker.pauseTask('1')
  await start('1')
  release(true)
  await pending
  assert.deepEqual(events, ['download_status_error_check_path_exist'])
  assert.equal(writes.length, 0)
  exists = false
  await start('1')
  await start('2')
  assert.equal(writes.length, 1)
  assert.equal(replaced, 0)
  await worker.pauseTask('1')
  await start('1')
  writes[0].onCompleted()
  writes[1].onCompleted()
  assert.deepEqual(events, ['download_status_error_check_path_exist', 'download_status_error_check_path_exist', 'complete'])
})

test('暂停保留最后一次上报以后的写入，迟到的暂停回调不能修改已恢复任务', async() => {
  const item = task()
  const f = fixture([item], () => 'flac')
  await f.actions.startDownloadTasks([item])
  await flush()
  f.worker.pauseTask = async() => ({ downloaded: 17, total: 100 })
  await f.actions.pauseDownloadTasks([item])
  assert.equal(item.status, 'pause')
  assert.equal(item.progress, 17)
  assert.equal(item.downloaded, 17)
  assert.equal(item.total, 100)
  await f.actions.startDownloadTasks([item])
  await flush()
  let done
  f.worker.pauseTask = () => new Promise(resolve => { done = resolve })
  const pausing = f.actions.pauseDownloadTasks([item])
  await f.actions.startDownloadTasks([item])
  done({ downloaded: 30, total: 100 })
  await pausing
  assert.equal(item.status, 'run')
  assert.equal(item.downloaded, 17)
})

test('续传传递已写入和总大小；不支持续传、同名冲突和写入错误都不自动重试', async() => {
  const writes = [], events = [], timers = []
  const worker = load('renderer/worker/download/download', {
    '@common/utils/download': { createDownload(options) {
      writes.push(options)
      return { stop: async() => {}, progress: { downloaded: 61, total: 100 } }
    } },
    './utils': {}, '@common/constants': { DOWNLOAD_STATUS: statuses },
    '@common/utils/nodejs': { checkAndCreateDir: async() => true, checkPath: async() => false },
  }, { setTimeout: fn => timers.push(fn) })
  const row = task()
  row.metadata.filePath = 'D:/new/' + row.metadata.fileName
  for (const code of ['EEXIST', 'ERESUME', 'EWRITE']) {
    await worker.startTask(row, 'D:/new', true, e => events.push(e.data.error))
    const request = writes.at(-1)
    if (row.downloaded) assert.deepEqual({ ...request.resume }, { downloaded: 61, total: 100 })
    else assert.equal(request.resume, undefined)
    request.onError(Object.assign(Error(code), { code }))
    Object.assign(row, await worker.pauseTask(row.id))
  }
  assert.deepEqual(events, ['download_status_error_check_path_exist', 'download_status_error_resume', 'download_status_error_write'])
  assert.equal(timers.length, 0)
})

test('首块落盘期间立即恢复必须等待旧句柄关闭，且不覆盖原文件', async() => {
  const writes = []
  let release
  const worker = load('renderer/worker/download/download', {
    '@common/utils/download': { createDownload(options) {
      writes.push(options)
      return { stop: () => new Promise(resolve => { release = resolve }), progress: { downloaded: 12, total: 100 } }
    } },
    './utils': {}, '@common/constants': { DOWNLOAD_STATUS: statuses },
    '@common/utils/nodejs': { checkAndCreateDir: async() => true, checkPath: async() => writes.length > 0, removeFile: async() => assert.fail('不应删除文件') },
  })
  const start = () => {
    const row = task()
    row.metadata.filePath = 'D:/new/' + row.metadata.fileName
    return worker.startTask(row, 'D:/new', false, () => assert.fail('不应报错'))
  }
  await start()
  const paused = worker.pauseTask('1')
  const resumed = start()
  await flush()
  assert.equal(writes.length, 1)
  release()
  await Promise.all([paused, resumed])
  assert.equal(writes.length, 2)
  assert.deepEqual({ ...writes[1].resume }, { downloaded: 12, total: 100 })
})

test('重启后部分下载保留进度，数据库更新包含真实档位与文件名', () => {
  const rows = [{ isComplate: 0, progress_downloaded: 49, progress_total: 100, musicInfo: '{}' }]
  const db = load('main/worker/dbService/modules/download/index', {
    '@common/utils/common': {}, './dbHelper': { queryDownloadList: () => rows },
  })
  assert.equal(db.getDownloadList()[0].progress, 49)
  const stmts = load('main/worker/dbService/modules/download/statements', { '../../db': { getDB: () => ({ prepare: sql => sql }) } })
  const sql = stmts.createUpdateStatement()
  for (const key of ['quality', 'ext', 'fileName', 'filePath']) assert.ok(sql.includes('"' + key + '"=@' + key))
})
