const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, deps) {
  const context = { exports: {}, require(id) { assert.ok(id in deps, id); return deps[id] } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/components', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, context)
  return context.exports
}

test('队列保存顺序包含当前插播和稍后播放，按首次出现的歌曲去重，不保留下载任务和临时播放状态', () => {
  const rows = load('player/PlayQueue/rows.ts', { '@/utils/filterTracks': {} })
  const song = id => ({ id, name: id, meta: { picUrl: id } })
  const first = { ...song('a'), offlinePlayback: true, meta: { picUrl: 'a', toggleMusicInfo: song('other') } }
  const download = { id: 'task', progress: 100, metadata: { musicInfo: song('c') } }
  const list = [first, song('b'), song('c')]
  const queue = rows.buildQueueRows(list, [{ musicInfo: download, tempId: 1 }, { musicInfo: song('a'), tempId: 2 }], 0, song('playing'))
  const snapshot = rows.queuePlaylistTracks(queue)
  assert.deepEqual(Array.from(snapshot, item => item.id), ['a', 'playing', 'c', 'b'])
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot[0])), song('a'))
  assert.equal(first.offlinePlayback, true)
  assert.equal(first.meta.toggleMusicInfo.id, 'other')
  assert.equal(queue.length, 6)
  assert.equal(rows.queuePlaylistTracks([]).length, 0)
})

const jsx = (type, props) => ({ type, props })
const nodes = n => !n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(nodes) : [n, ...nodes(n.props?.children)]
const find = (el, type) => nodes(el).find(n => n.type === type)?.props
const flush = () => new Promise(resolve => setImmediate(resolve))

function picker(core, fromQueue = true) {
  const slots = [], ref = {}, messages = [], visible = []
  let cursor
  const lists = [{ id: 'source' }, { id: 'target', name: '夜跑' }]
  const deps = {
    react: {
      forwardRef: fn => fn, useImperativeHandle: (target, get) => { target.current = get() }, useEffect() {},
      useRef(initial) { return slots[cursor++] ??= { current: initial } },
      useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = value }] },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', ScrollView: 'Scroll', StyleSheet: {}, Keyboard: { dismiss() {} } },
    '@/lang': { useI18n: () => (key, data) => [key, data?.name ?? data?.count].filter(Boolean).join(':') },
    '@/store/theme/hook': { useTheme: () => ({}) }, '@/theme/ui': { Q_UI: { radius: {} } },
    '@/store/list/hook': { useVisibleMyList: () => lists }, '@/store/list/state': { userList: lists },
    '@/store/setting/state': { setting: { 'list.addMusicLocationType': 'bottom' } }, '@/core/list': core,
    '@/utils/tools': { toast: msg => messages.push(msg), createStyle: x => x, confirmDialog: async() => false },
    '@/components/common/Dialog': 'Dialog', '@/components/common/Input': 'Input', '@/components/common/Button': 'Button',
    '@/components/common/Text': 'Text', '@/components/common/Icon': { Icon: 'Icon' },
    './List': 'List', './Title': 'Title', './ListItem': 'Item', '../MusicAddModal/List': { styles: {} }, '../MusicAddModal/CreateUserList': 'Create',
  }
  const modal = load('MusicMultiAddModal/MusicMultiAddModal.tsx', deps).default
  const list = load('MusicMultiAddModal/List.tsx', deps).default
  const create = load('MusicAddModal/CreateUserList.tsx', deps).default
  const dialog = () => { cursor = 0; return modal({}, ref) }
  dialog().props.ref.current = { setVisible: value => visible.push(value) }
  ref.current.show({ listId: 'source', selectedList: [{ id: 'a' }], isMove: false, fromQueue })
  const targets = () => list(find(dialog(), 'List'))
  const editor = () => create(find(targets(), 'Create'))
  return { dialog, targets, editor, visible, messages }
}

test('队列新建后自动保存一次，重名取消或创建失败不会写入歌曲', async() => {
  const added = [], created = []
  const ui = picker({
    async createUserList(_, [list]) { if (list.name == '失败') throw Error('failed'); created.push(list) },
    async addListMusics(id, songs, position) { added.push([id, songs[0].id, position]) },
  })
  assert.equal(ui.dialog().props.title, 'queue_save_title:1')
  assert.equal(find(ui.targets(), 'View').children[0].type, 'Create')
  find(ui.editor(), 'Button').onPress()
  for (const name of ['夜跑', '失败', ' 新歌单 ']) {
    find(ui.editor(), 'Input').onChangeText(name)
    const submit = find(ui.editor(), 'Input').onSubmitEditing
    submit()
    submit()
    assert.equal(ui.dialog().props.keyHide, false)
    await flush()
    if (name !== ' 新歌单 ') assert.equal(added.length, 0)
  }
  assert.equal(created.length, 1)
  assert.deepEqual(added, [[created[0].id, 'a', 'bottom']])
  assert.deepEqual(ui.messages, ['queue_saved:新歌单'])
  assert.deepEqual(ui.visible, [true, false])
})

test('保存到其他歌单失败可重试，原歌单不可选，普通多选仍保持独立新建流程', async() => {
  const writes = []
  const ui = picker({ async addListMusics(id) { writes.push(id); if (writes.length === 1) throw Error('failed') } })
  const items = nodes(ui.targets()).filter(n => n.type === 'Item')
  assert.deepEqual(items.map(n => n.props.listInfo.id), ['target'])
  const { onPress, listInfo } = items[0].props
  onPress({ id: 'source' })
  onPress(listInfo)
  onPress(listInfo)
  await flush()
  assert.deepEqual(ui.visible, [true])
  onPress(listInfo)
  await flush()
  assert.deepEqual(writes, ['target', 'target'])
  assert.deepEqual(ui.messages, ['list_edit_action_tip_add_failed', 'queue_saved:夜跑'])
  const normal = picker({}, false)
  assert.ok(find(normal.dialog(), 'Title'))
  assert.equal(find(normal.targets(), 'Create').onCreated, undefined)
  assert.equal(find(normal.editor(), 'Button').accessibilityLabel, 'list_create')
})
