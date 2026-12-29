const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
function load(file, dependencies, extra = {}) {
  const context = { exports: {}, console, ...extra, require: id => {
    assert.ok(id in dependencies, `Unexpected dependency ${id}`)
    return dependencies[id]
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText, context)
  return context.exports
}
function directoryFixture() {
  const state = { setting: { 'download.directory': '' } }, files = new Set(), updates = [], writes = []
  const controls = { granted: true, writable: true, directory: true }
  const native = {
    ExternalStorageDirectoryPath: '/storage/emulated/0', CachesDirectoryPath: '/cache',
    mkdir: async() => {}, stat: async() => ({ isDirectory: () => controls.directory }),
    exists: async file => files.has(file), unlink: async file => { files.delete(file) },
    writeFile: async file => { if (!controls.writable) throw Error('EACCES'); files.add(file); writes.push(file) },
  }
  const deps = {
    '@/utils/bilibili': require('./load-pure-module.cjs')('src/utils/bilibili.ts'),
    'react-native-fs': native,
    '@/store/setting/state': state,
    '@/core/common': { updateSetting: update => { updates.push(update); Object.assign(state.setting, update) } },
    '@/utils/tools': { requestStoragePermission: async() => controls.granted },
  }
  return { ...load('src/core/download/location.ts', deps), state, files, writes, controls, updates, native, deps }
}

test('保存目录经过可写检查并清理探针；恢复默认，旧文件不被移动或删除', async() => {
  const f = directoryFixture()
  f.files.add('/storage/Music/old.mp3')
  assert.equal(f.getDownloadDirectory(), '/storage/emulated/0/Music/QMusic')
  await f.saveDownloadDirectory(' /storage/Music/我的歌曲/// ')
  assert.equal(f.getDownloadDirectory(), '/storage/Music/我的歌曲')
  assert.equal(f.writes.length, 1)
  assert.deepEqual([...f.files], ['/storage/Music/old.mp3'])
  await f.saveDownloadDirectory(f.DEFAULT_DOWNLOAD_DIRECTORY)
  assert.equal(f.state.setting['download.directory'], '')
})

test('拒绝权限、只读目录、文件路径、无效路径均不覆盖原设置', async() => {
  for (const scenario of ['denied', 'read-only', 'file', 'uri', 'relative', 'traversal', 'empty']) {
    const f = directoryFixture()
    f.state.setting['download.directory'] = '/storage/old'
    if (scenario == 'denied') f.controls.granted = false
    if (scenario == 'read-only') f.controls.writable = false
    if (scenario == 'file') f.controls.directory = false
    const selected = { uri: 'content://media/folder', relative: 'Music', traversal: '/storage/Music/../private', empty: '/' }[scenario] || '/storage/new'
    await assert.rejects(f.saveDownloadDirectory(selected))
    assert.equal(f.getDownloadDirectory(), '/storage/old')
    assert.equal(f.updates.length, 0)
    assert.equal(f.files.size, 0)
  }
})

test('下载开始后切换目录不改变该任务；后续任务使用新目录，删除记录仍用原路径', async() => {
  const f = directoryFixture(), tasks = new Map(), moved = [], completed = []
  let release
  const gate = new Promise(resolve => { release = resolve })
  let requests = 0
  f.state.setting['download.fileName'] = '歌手 - 歌名'
  const deps = {
    ...f.deps,
    'react-native-fs': { ...f.native, downloadFile: () => ({ promise: Promise.resolve({ statusCode: 200, bytesWritten: 123 }) }), moveFile: async(from, to) => { moved.push(to); f.files.add(to) } },
    'react-native': { NativeModules: { UtilsModule: { scanMediaFile: async() => {} } } },
    '@/core/music/online': { getMusicPlayUrlInfo: async({ quality }) => { if (++requests == 1) await gate; return { url: 'https://example.test/song', quality } } },
    './location': f,
    './store': {
      restoreDownloadTasks: async() => {},
      getDownloadTask: id => tasks.get(id), removeDownloadTask: id => tasks.delete(id),
      upsertDownloadTask: task => { tasks.set(task.id, task); if (['completed', 'error'].includes(task.status)) completed.push(task) },
    },
  }
  const worker = load('src/core/download/worker.ts', deps, { AbortController })
  await worker.downloadMusics([{ id: 'first', name: 'track/one', singer: 'artist', source: 'tx' }], 'flac')
  await f.saveDownloadDirectory('/storage/new')
  release()
  await new Promise(setImmediate)
  await worker.downloadMusics([{ id: 'second', name: 'track', singer: 'artist', source: 'wy' }], '128k')
  await new Promise(setImmediate)
  assert.equal(completed.length, 2)
  assert.ok(completed.every(task => task.status == 'completed'))
  assert.equal(moved[0], `${f.DEFAULT_DOWNLOAD_DIRECTORY}/artist - track_one.flac`)
  assert.equal(moved[1], '/storage/new/artist - track.mp3')
  await worker.deleteDownloadTask(completed[0].id, true)
  assert.equal(f.files.has(moved[0]), false)
  assert.equal(f.files.has(moved[1]), true)
})

test('设置搜索命中实际控件：目录、双语、后台、音源及多词匹配；三种语言标签齐全', () => {
  const file = 'src/screens/Home/Views/Setting/searchItems.ts'
  const imports = [...fs.readFileSync(path.join(root, file), 'utf8').matchAll(/^import \w+ from '([^']+)'/gm)]
  const deps = Object.fromEntries(imports.map(match => [match[1], () => null]))
  const { SETTINGS_SEARCH_ITEMS: items } = load(file, deps)
  const { matchSettings } = load('src/screens/Home/Views/Setting/searchMatch.ts', {})
  for (const language of ['zh-cn', 'zh-tw', 'en-us']) {
    const labels = JSON.parse(fs.readFileSync(path.join(root, 'src/lang', language + '.json'), 'utf8'))
    for (const item of items) {
      assert.ok(labels[item.title], `${language}: ${item.title}`)
      assert.ok(labels['setting_' + item.section], `${language}: ${item.section}`)
      assert.equal(typeof item.component, 'function')
    }
    const t = key => labels[key]
    for (const [query, id] of [
      ['备用源', 'Basic/Source'], ['备用音源', 'Basic/Source'], ['自定义音源', 'Basic/Source'],
      ['自动换源', 'Player/PlaybackFallback'], ['切源', 'Player/PlaybackFallback'], ['音质优先', 'Player/PlaybackFallback'],
      ['逐字歌词', 'Player/IsWordLyric'], ['音乐缓存', 'Player/MaxCache'], ['风格预设', 'Theme/StylePresets'],
      ['混音', 'Player/IsHandleAudioFocus'], ['同时播放', 'Player/IsHandleAudioFocus'], ['不自动暂停', 'Player/IsHandleAudioFocus'],
    ]) assert.equal(matchSettings(query, items, t)[0]?.id, id, language + ': ' + query)
    for (const query of ['系统托盘', '全局快捷键', '窗口置顶']) assert.equal(matchSettings(query, items, t).length, 0)
    for (const [query, expected] of [['预测性返回', 'Basic/PredictiveBack'], ['gesture', 'Basic/PredictiveBack'], ['保存位置', 'Download'], ['下载位置', 'Download'], ['雙語', 'Player/IsShowLyricTranslation'], ['后台', 'Player/BackgroundPlayback'], ['备用 音源', 'Basic/Source'], ['  ＦＬＡＣ  ', 'Player/PlayHighQuality']]) {
      assert.ok(matchSettings(query, items, t).some(item => item.id == expected), `${language}: ${query}`)
    }
    assert.equal(matchSettings('   ', items, t).length, 0)
    assert.equal(matchSettings('does-not-exist', items, t).length, 0)
    assert.equal(items.some(item => /LyricDesktop/.test(item.id)), true)
  }
})

test('搜索打开具体设置后返回保留关键词，再选分类不会遗留原搜索控件', () => {
  const state = { lx: { settingActiveId: 'overview' } }
  const nav = load('src/store/setting/navigation.ts', { react: { useSyncExternalStore: (_, snapshot) => snapshot() } }, { global: state })
  nav.setSettingSearchQuery('翻译')
  nav.selectSettingSection('lyrics', 'Player/IsShowLyricTranslation')
  assert.equal(nav.useSettingTarget(), 'Player/IsShowLyricTranslation')
  assert.equal(nav.backToSettingOverview(), true)
  assert.equal(nav.getSettingSearchQuery(), '翻译')
  assert.equal(nav.useSettingTarget(), '')
  nav.selectSettingSection('download', 'Download')
  nav.selectSettingSection('download')
  assert.equal(nav.useSettingSection(), 'download')
  assert.equal(nav.useSettingTarget(), '')
})

test('本地备份按勾选分组导出、预览后部分恢复，重复导入保留歌单和历史次数', async() => {
  const defaults = { 'player.playQuality': '128k', 'theme.id': 'green', 'download.directory': '' }
  const setting = { ...defaults, 'player.playQuality': 'flac', 'theme.id': 'black', 'download.directory': '/private' }
  const snapshot = require('./load-pure-module.cjs')('src/utils/cloudSnapshot.ts')
  const codec = load('src/utils/localBackup.ts', { './cloudSnapshot': snapshot })
  const { PlayHistory } = require('./load-pure-module.cjs')('src/utils/playHistory.ts')
  const history = new PlayHistory(async() => null, async() => {})
  const song = { id: 'abc', source: 'wy', name: 'song', singer: 'artist', meta: {} }
  await history.record(song, 100)
  const lists = [{ id: 'one', name: 'list', list: [song] }]
  const stored = new Map([['one', [{ ...song, id: 'local-existing' }]]])
  let file, saves = 0
  const api = load('src/screens/Home/Views/Setting/settings/Backup/localSettingsFile.ts', {
    '@/config/defaultSetting': defaults, '@/store/setting/state': { setting },
    '@/core/common': { updateSetting: patch => Object.assign(setting, patch), persistSetting: async() => { saves++ } },
    '@/core/list': {
      getListMusics: async id => stored.get(id),
      addListMusics: async(id, tracks) => stored.get(id).push(...tracks),
      createList: async({ id, list }) => stored.set(id, list),
    },
    '@/store/list/state': { allList: lists }, '@/core/playHistory': { playHistory: history },
    '@/utils/cloudSnapshot': snapshot, '@/utils/localBackup': codec, './actions': { getAllLists: async() => lists },
    '@/utils/fs': { writeFile: async(_, content) => { file = content }, readFile: async() => file },
  })
  await api.exportLocalBackup('/backup', ['theme'])
  assert.deepEqual(JSON.parse(file).settings, { 'theme.id': 'black' })
  await api.exportLocalBackup('/backup', codec.backupParts)
  const original = file, data = await api.readLocalBackup('backup.json')
  assert.deepEqual({ ...codec.backupCounts(data) }, { settings: 1, theme: 1, lists: 1, history: 1 })
  assert.equal(file.includes('/private'), false)
  setting['player.playQuality'] = '320k'
  setting['theme.id'] = 'green'
  await history.record(song, 200)
  for (let i = 0; i < 2; i++) await api.restoreLocalBackup(data, ['theme', 'lists', 'history'])
  assert.equal(setting['player.playQuality'], '320k')
  assert.equal(setting['theme.id'], 'black')
  assert.deepEqual(stored.get('one').map(t => t.id), ['local-existing', 'abc'])
  assert.equal(history.snapshot().entries[0].playCount, 2)
  assert.equal(history.snapshot().entries[0].playedAt, 200)
  assert.equal(saves, 2)
  file = JSON.stringify({ format: 'qmusic-config', version: 1, platform: 'android', createdAt: 1, settings: defaults })
  assert.equal(codec.backupCounts(await api.readLocalBackup('old.json')).theme, 1)
  for (file of ['{', JSON.stringify({ ...JSON.parse(original), version: 2 }), JSON.stringify({ ...JSON.parse(original), lists: [{ id: 'x', name: 'bad', list: [null] }] })]) {
    await assert.rejects(api.readLocalBackup('broken.json'))
  }
  assert.equal(saves, 2)
})

test('显示顺序重启后保留，音源主备优先级独立且旧版设置可读取', () => {
  const defaults = { version: '2', 'common.apiSource': 'user_api_a', 'common.apiBackupSources': ['user_api_b'], 'common.apiDisplayOrder': [] }
  const deps = {
    '@/config/constant': {}, '@/config/defaultSetting': defaults, '@/plugins/storage': {}, './migrateSetting': {},
    '@/store/setting/state': { setting: defaults }, './migrate': {}, '@/utils/tools': {},
  }
  const api = load('src/config/setting.ts', deps)
  const order = ['user_api_b', 'user_api_c', 'user_api_a']
  const saved = api.updateSetting({ 'common.apiDisplayOrder': order }).setting
  const restored = api.updateSetting(JSON.parse(JSON.stringify(saved)), true).setting
  assert.deepEqual(Array.from(restored['common.apiDisplayOrder']), order)
  assert.equal(restored['common.apiSource'], 'user_api_a')
  assert.deepEqual(Array.from(restored['common.apiBackupSources']), ['user_api_b'])
  assert.equal(api.updateSetting({ 'common.apiDisplayOrder': 'bad' }, true).setting['common.apiDisplayOrder'].length, 0)
})
