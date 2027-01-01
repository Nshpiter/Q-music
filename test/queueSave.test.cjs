const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const vue = require('vue')
const compiler = require('@vue/compiler-sfc')
const trackSearch = require('../src/common/utils/trackSearch.ts')

const i18n = { useI18n: () => key => key }
const listState = { defaultList: { id: 'default' }, loveList: { id: 'love' }, userLists: [{ id: 'mine', name: '已有' }] }

function setup(component, deps, props = {}, emit = () => {}) {
  const file = path.join(__dirname, '../src/renderer/components', component + '.vue')
  const { descriptor } = compiler.parse(fs.readFileSync(file, 'utf8'))
  const script = compiler.compileScript(descriptor, { id: 'queue-test' })
  const template = compiler.compileTemplate({ id: 'queue-test', filename: file, source: descriptor.template.content, compilerOptions: { bindingMetadata: script.bindings } })
  assert.deepEqual(template.errors, [])
  const modules = {
    '@common/utils/vueTools': { ...vue, onMounted() {}, onBeforeUnmount() {} },
    '@root/lang': i18n, '@renderer/plugins/i18n': i18n,
    '@renderer/store/list/state': listState,
    '@renderer/plugins/Dialog': { dialog: { confirm: async() => false } },
    ...deps,
  }
  const context = { exports: {}, setTimeout() {}, clearTimeout() {}, require: id => {
    if (id.endsWith('.vue')) return {}
    if (!(id in modules)) throw Error(id)
    return modules[id]
  } }
  vm.runInNewContext(ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText, context)
  return context.exports.default.setup(props, { emit, expose() {} })
}

const a = { id: 'a', name: 'First', singer: 'Alice', meta: {} }
const b = { id: 'b', name: 'Second', singer: 'Bob', meta: {} }
const c = { id: 'c', name: 'Third', singer: 'Alice', meta: {} }

test('播放队列按当前顺序存歌单，搜索、稍后播放、下载及离线曲目取各自快照', async() => {
  const source = vue.reactive([a, b, c, a])
  const switched = { ...b, meta: { toggleMusicInfo: c } }
  const tempPlayList = vue.reactive([{ musicInfo: switched }, { musicInfo: { id: 'local', offlineOrigin: c } }])
  const playInfo = vue.reactive({ playerListId: 'mine' })
  const isShowPlayQueue = vue.ref(true)
  const queue = setup('layout/PlayQueue/index', {
    '@common/constants': { LIST_IDS: { DOWNLOAD: 'download' } },
    '@common/utils/trackSearch': trackSearch,
    '@renderer/store/player/state': { tempPlayList, playInfo, playMusicInfo: {}, isShowPlayQueue },
    '@renderer/store/player/action': { setShowPlayQueue: show => { isShowPlayQueue.value = show } },
    '@renderer/store/setting': {},
    '@renderer/store/download/state': { downloadList: vue.reactive([{ progress: 100, metadata: { musicInfo: a } }]) },
    '@renderer/store/list/action': { getListMusics: async() => source },
    '@renderer/core/player': {},
    '@renderer/core/player/session': { playbackSession: { subscribe() {}, list: (id, list) => id === 'mine' ? [list[2], list[1], list[0], list[3]] : list } },
  })
  assert.equal(queue.canSave.value, false)
  await new Promise(setImmediate)
  queue.openSave()
  assert.deepEqual(structuredClone(queue.selection.value), { tracks: [c, b, a], exclude: ['mine'], scope: 'play_queue__playlist' })
  queue.query.value = 'ALICE'
  queue.openSave()
  assert.equal(queue.selection.value.tracks.length, 3)
  queue.saveOpen.value = false
  queue.openSave()
  assert.deepEqual(structuredClone(queue.selection.value), { tracks: [c, a], exclude: ['mine'], scope: 'queue_save_matches' })
  assert.deepEqual(vue.toRaw(source), [a, b, c, a])
  queue.saveOpen.value = false
  queue.query.value = 'absent'
  queue.openSave()
  assert.equal(queue.saveOpen.value, false)
  queue.query.value = ''
  queue.activeTab.value = 'later'
  queue.openSave()
  tempPlayList.shift()
  assert.equal(switched.meta.toggleMusicInfo, c)
  assert.deepEqual(structuredClone(queue.selection.value), { tracks: [b, c], exclude: [], scope: 'list__play_later' })
  queue.saveOpen.value = false
  queue.activeTab.value = 'playlist'
  playInfo.playerListId = 'download'
  await vue.nextTick()
  queue.openSave()
  assert.deepEqual(structuredClone(queue.selection.value.tracks), [a])
  queue.handleDocumentClick({ target: {} })
  queue.saveOpen.value = false
  queue.handleDocumentClick({ target: { closest: selector => selector === '[data-modal-container]' } })
  assert.equal(isShowPlayQueue.value, true)
  queue.handleDocumentClick({ target: {} })
  assert.equal(isShowPlayQueue.value, false)
  await vue.nextTick()
  assert.equal(queue.selection.value.tracks.length, 0)
})

test('新建歌单直接带入队列，重名取消或失败保留输入，普通入口仍只建空歌单', async() => {
  const calls = []
  const props = { newListTracks: [b, a] }
  const events = []
  const picker = setup('common/ListTargetPicker', {
    '@renderer/store/list/action': { createUserList: async data => {
      if (data.name === '失败') throw Error('write failed')
      calls.push(structuredClone(data))
    } },
  }, props, event => events.push(event))
  picker.startEditing()
  picker.name.value = '已有'
  await picker.saveList()
  assert.equal(calls.length, 0)
  picker.name.value = '失败'
  await picker.saveList()
  assert.equal(picker.error.value, 'list_add__create_failed')
  assert.equal(picker.name.value, '失败')
  assert.equal(picker.editing.value, true)
  picker.name.value = '  新建  '
  await Promise.all([picker.saveList(), picker.saveList()])
  assert.equal(picker.editing.value, false)
  props.newListTracks = undefined
  picker.startEditing()
  picker.name.value = '普通'
  await picker.saveList()
  assert.deepEqual(calls, [{ name: '新建', list: [b, a] }, { name: '普通' }])
  assert.equal(events.filter(event => event === 'saved').length, 1)
})

test('选择已有歌单不写回原歌单，写入成功后才关闭弹窗', async() => {
  const calls = []
  const events = []
  const modal = setup('common/ListAddMultipleModal', {
    '@renderer/utils/compositions/useKeyDown': () => vue.ref(false),
    '@renderer/store/list/action': { addListMusics: async(id, tracks) => calls.push([id, structuredClone(tracks)]) },
  }, { show: true, musicList: [a, b], excludeListId: ['mine'] }, (...args) => events.push(args))
  await modal.handleSelect('mine')
  assert.equal(calls.length, 0)
  assert.equal(events.length, 0)
  await Promise.all([modal.handleSelect('love'), modal.handleSelect('love')])
  assert.deepEqual(calls, [['love', [a, b]]])
  assert.deepEqual(events, [['update:show', false], ['confirm']])
})
