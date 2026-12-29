const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { parse } = require('@vue/compiler-sfc')

function load(name) {
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/components/base', name + '.vue'), 'utf8')
  const { descriptor } = parse(source)
  const context = { exports: {} }
  vm.runInNewContext(ts.transpileModule(descriptor.script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context)
  return context.exports.default
}

test('禁用复选框拒绝键盘切换，单选重复确认不产生变更', () => {
  const component = load('Checkbox')
  const events = []
  const state = { disabled: true, need: false, $refs: { dom_input: { checked: false } }, handleInput: value => events.push(value) }
  component.methods.handleToggle.call(state, {})
  assert.equal(state.$refs.dom_input.checked, false)
  assert.equal(events.length, 0)
  state.disabled = false
  component.methods.handleToggle.call(state, {})
  assert.equal(state.$refs.dom_input.checked, true)
  assert.deepEqual(events, [true])
  state.need = true
  component.methods.handleToggle.call(state, {})
  assert.deepEqual(events, [true])
})

test('下拉名称兼容纯文本、数字及带键值的对象，重复选择不触发变更', () => {
  const component = load('Selection')
  for (const modelValue of ['默认', 0]) {
    assert.equal(component.computed.label.call({ modelValue, itemName: '' }), modelValue)
  }
  assert.equal(component.computed.label.call({ modelValue: 'green', itemName: 'label', list: [{ id: 'green', label: '绿色' }], activeIndex: 0 }), '绿色')
  const events = []
  let hidden = 0
  const state = { itemKey: 'id', modelValue: 'green', $emit: (...args) => events.push(args), handleHide: () => hidden++ }
  component.methods.handleClick.call(state, { id: 'green' })
  assert.equal(events.length, 0)
  assert.equal(hidden, 1)
  component.methods.handleClick.call(state, { id: 'blue' })
  assert.equal(events.length, 2)
})

test('歌单搜索按原列表 ID 连续播放，定位时才退出，切换歌单清理关键字', async () => {
  const vue = require('vue')
  const component = fs.readFileSync(path.join(__dirname, '../src/renderer/views/List/MusicList/useSearch.js'), 'utf8')
  const hooks = {}
  const document = { querySelector: () => null }
  const window = { lx: {}, key_event: { on: (key, fn) => { hooks[key] = fn }, off: key => { delete hooks[key] } } }
  const player = { isShowPlayerDetail: vue.ref(false) }
  let dispose
  const context = { window, document, setTimeout, clearTimeout, exports: {}, require: id => id == '@common/utils/vueTools'
    ? { ...vue, onBeforeUnmount: fn => { dispose = fn } } : player }
  vm.runInNewContext(ts.transpileModule(component, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context)
  const props = vue.reactive({ listId: 'a' })
  const tracks = [{ source: 'wy', id: 1 }, { source: 'kg', id: 1 }, { source: 'wy', id: 2 }]
  const list = vue.ref(tracks)
  const plays = [], locations = [], selections = []
  const search = context.exports.default({ props, list, setSelectedIndex: i => selections.push(i), handlePlayMusic: i => plays.push(i),
    listRef: vue.ref({ scrollToIndex: i => locations.push(i) }) })
  const open = hooks['key_mod+f_down']
  player.isShowPlayerDetail.value = true
  open()
  assert.equal(search.isShowSearchBar.value, false)
  player.isShowPlayerDetail.value = false
  open()
  search.searchText.value = '歌手'
  search.handleMusicSearchAction('play', { ...tracks[2] })
  search.handleMusicSearchAction('play', { ...tracks[1] })
  search.handleMusicSearchAction('play', { source: 'wy', id: 100 })
  assert.deepEqual(plays, [2, 1])
  assert.deepEqual(locations, [])
  assert.equal(search.searchText.value, '歌手')
  assert.equal(search.isShowSearchBar.value, true)
  list.value = [tracks[2], tracks[0], tracks[1]]
  await vue.nextTick()
  search.handleMusicSearchAction('locate', tracks[1])
  assert.deepEqual(locations, [2])
  assert.equal(selections.at(-1), 2)
  assert.equal(search.isShowSearchBar.value, false)
  open()
  assert.equal(search.searchText.value, '歌手')
  props.listId = 'b'
  await vue.nextTick()
  assert.equal(search.isShowSearchBar.value, false)
  assert.equal(search.searchText.value, '')
  dispose()
  assert.equal(hooks['key_mod+f_down'], undefined)
})
