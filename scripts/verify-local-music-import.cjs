const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const crypto = require('node:crypto')

function load(file, dependencies, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8')
  const context = { exports: {}, ...globals, require(name) {
    if (!(name in dependencies)) throw Error(name)
    return dependencies[name]
  } }
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, context)
  return context.exports
}

function fixture(root) {
  const file = (name, id, dir = false) => ({ path: id, name, isDirectory: dir, isFile: !dir, mimeType: '' })
  const child = root + '/cd1'
  const tree = new Map([
    [root, [file('cd1', child, true), file('blocked', root + '/blocked', true), file('two.FLAC', root + '/two'), file('cover.jpg', root + '/cover'), { ...file('link', root + '/link', true), isSymbolicLink: true }]],
    [child, [file('cycle', root, true), file('one.OGG', child + '/one'), file('one.OGG', child + '/one'), file('bad.mp3', child + '/bad'), file('untagged.wav', child + '/untagged')]],
  ])
  const read = []
  const api = load('utils/localMediaMetadata.ts', {
    '@/utils/fs': { temporaryDirectoryPath: 'tmp', extname: name => name.split('.').pop(), readDir: async dir => {
      read.push(dir)
      if (!tree.has(dir)) throw Error('permission')
      return tree.get(dir)
    } },
    'react-native-local-media-metadata': {},
  })
  const lists = [{ id: 'my', name: 'Mine' }]
  const music = new Map([['my', [{ id: 'keep' }]]])
  const messages = [], busy = []
  const actions = load('screens/Home/Views/Mylist/MyList/listAction.ts', {
    '@/core/list': {
      createList: async ({ id, name, list }) => { lists.push({ id, name }); music.set(id, [...list]) },
      getListMusics: async id => music.get(id),
      addListMusics: async (id, songs) => music.get(id).push(...songs),
      setFetchingListStatus: (id, status) => busy.push(status),
    },
    '@/utils/tools': { toast: text => messages.push(text), toMD5: name => crypto.createHash('md5').update(name).digest('hex') },
    '@/utils': { formatPlayTime2: () => '00:10' },
    '@/utils/log': { log: { warn() {} } },
    '@/core/syncSourceList': {}, '@/core/musicAccount/syncState': {}, '@/screens/Home/Views/Setting/settings/Backup/actions': {},
    '@/store/list/state': { default: { allList: lists } },
    '@/store/setting/state': { default: { setting: { 'list.addMusicLocationType': 'bottom' } } },
    '@/utils/localMediaMetadata': { scanAudioFiles: api.scanAudioFiles, readMetadata: async id => {
      if (id.endsWith('/bad')) throw Error('invalid')
      return { name: id, singer: '', ext: 'flac', interval: 10, albumName: id.endsWith('/untagged') ? '' : ' Album ' }
    } },
  }, { global: { i18n: { t: (key, args) => [key, JSON.stringify(args)].join(' ') } } })
  return { read, lists, music, busy, messages, scan: (dir, album) => actions.handleImportMediaFile(lists[0], dir, album) }
}

for (const root of ['/storage/Music', 'content://provider/tree/root']) {
  test('多碟目录、无标签、坏文件、不可读子目录和重复扫描 ' + root, async () => {
    const f = fixture(root)
    await f.scan(root, true)
    assert.deepEqual(f.read.sort(), [root, root + '/blocked', root + '/cd1'].sort())
    assert.equal(f.lists.length, 2)
    assert.equal(f.lists[1].name, 'Album')
    assert.equal(f.music.get(f.lists[1].id).length, 2)
    assert.deepEqual(f.music.get('my').map(s => s.id), ['keep', root + '/cd1/untagged'])
    assert.match(f.messages.at(-1), /"added":3,"duplicates":0,"skipped":1.*"count":1/)
    await f.scan(root, true)
    assert.match(f.messages.at(-1), /"added":0,"duplicates":3,"skipped":1/)
    assert.equal(f.lists.length, 2)
    assert.deepEqual(f.busy, [true, false, true, false])
  })
}

test('根目录无权限后可重试，普通导入保留当前歌单中的原有歌曲', async () => {
  const root = '/music'
  const f = fixture(root)
  await f.scan('/revoked', false)
  assert.match(f.messages.at(-1), /list_local_import_failed/)
  await f.scan(root, false)
  assert.equal(f.lists.length, 1)
  assert.equal(f.music.get('my').length, 4)
  assert.deepEqual(f.busy, [true, false, true, false])
})
