const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const React = require('react')
const ShallowRenderer = require('react-shallow-renderer')
const jsx = require('react/jsx-runtime')

function load(file, deps = {}, globals = {}) {
  const filename = path.resolve(__dirname, '..', file)
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  })
  const imports = { react: React, 'react/jsx-runtime': jsx, ...deps }
  const context = { exports: {}, require: name => {
    if (!(name in imports)) throw Error(name)
    return imports[name]
  }, setTimeout, clearTimeout, ...globals }
  vm.runInNewContext(outputText, context, { filename })
  return context.exports
}

test('底栏经过多个标签只改变预览，取消回原处，松手只提交一次，随后支持无触摸激活', async () => {
  const navigation = []
  const component = load('src/screens/Home/Vertical/BottomNav.tsx', {
    'react-native': {
      Keyboard: { dismiss() {} },
      PanResponder: { create: handlers => ({ panHandlers: handlers }) },
      StyleSheet: { create: styles => styles },
      Animated: { View: 'View', Value: class { setValue() {} stopAnimation() {} interpolate() {} } },
    },
    '@/core/common': { setNavActiveId: id => navigation.push(id) },
    '@/lang': {}, '@/components/common/Icon': {}, '@/components/common/Text': 'Text',
    '@/components/common/GlassSurface': 'GlassSurface',
    '@/store/common/hook': { useNavActiveId: () => 'nav_discover' },
    '@/store/theme/hook': {}, '@/utils/useMotion': { useMotion: () => false },
    '@/utils/hooks/useAdaptiveLayout': () => ({ isCar: false }),
    '@/utils/floatingNavigation': load('src/utils/floatingNavigation.ts'),
    '@/store/setting/navigation': { useStandaloneSettingReturn: () => null },
  }).default
  const renderer = new ShallowRenderer()
  renderer.render(React.createElement(component.type))
  const bar = () => renderer.getRenderOutput().props
  const tabs = () => React.Children.toArray(bar().children).filter(child => child.props.id)
  const event = x => ({ nativeEvent: { pageX: x, pageY: 0, locationX: x } })
  bar().onLayout({ nativeEvent: { layout: { width: 412 } } })
  const drag = () => {
    bar().onTouchStart(event(45))
    bar().onTouchMove(event(150))
    bar().onTouchMove(event(350))
    assert.equal(tabs().find(tab => tab.props.active).props.id, 'nav_love')
    assert.equal(tabs().find(tab => tab.props.selected).props.id, 'nav_discover')
    assert.deepEqual(navigation, [])
  }
  drag()
  bar().onPanResponderTerminate()
  bar().onTouchEnd()
  assert.equal(tabs().find(tab => tab.props.active).props.id, 'nav_discover')
  assert.deepEqual(navigation, [])
  drag()
  bar().onTouchEnd()
  bar().onPanResponderRelease()
  tabs()[0].props.onSelectTab('nav_discover')
  assert.deepEqual(navigation, ['nav_love'])
  await new Promise(resolve => setTimeout(resolve, 0))
  tabs()[1].props.onSelectTab('nav_search')
  assert.deepEqual(navigation, ['nav_love', 'nav_search'])
  bar().onTouchStart(event(45))
  bar().onTouchMove(event(150))
  bar().onTouchEnd(event(260))
  bar().onPanResponderRelease(event(260))
  assert.equal(navigation.at(-1), 'nav_songlist', '抬手位置可越过最后一条 MOVE，甩动应落在手指离开的标签')
  renderer.unmount()
})

test('输入、切换平台、关闭联想后，较早返回的建议不能盖住当前结果', async () => {
  const shown = []
  const pending = []
  let effects = []
  let stateIndex = 0
  let start = null
  const tip = load('src/screens/Home/Views/Search/TipList.tsx', {
    react: {
      memo: component => component,
      useMemo: factory => factory(),
      useRef: value => ({ current: value }),
      // 第二个 useState 是远端联想结果，记录每次写入
      useState: initial => {
        const index = stateIndex++ % 2
        return [initial, index == 1 ? value => { shown.push(value.items) } : () => {}]
      },
      useEffect: setup => { effects.push(setup) },
    },
    'react-native': {
      Animated: { Value: class { setValue() {} interpolate() { return 0 } }, View: 'Animated.View', timing: () => ({ start() {}, stop() {} }) },
      FlatList: 'FlatList', Pressable: 'Pressable', View: 'View',
      StyleSheet: { create: styles => styles, hairlineWidth: 1, absoluteFill: {} },
    },
    '@/components/common/Button': 'Button', '@/components/common/Text': 'Text',
    '@/components/common/Icon': { Icon: 'Icon' }, '@/components/common/DockInset': { useDockInset: () => 0 },
    '@/core/search/search': { getSearchHistory: async () => [] },
    '@/core/search/tipSuggestions': {
      buildSuggestions: (history, remote) => remote.map(text => ({ text, title: text, subtitle: '', kind: 'remote' })),
      fetchRemoteTips: (source, keyword) => new Promise(resolve => pending.push({ source, keyword, resolve })),
      matchHistoryWords: () => [], readCachedTips: () => null, splitHighlight: text => [{ text, match: false }],
    },
    '@/lang': { useI18n: () => key => key },
    '@/store/search/state': { historyList: [] },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/utils/useMotion': { useMotion: () => false },
  }, { setTimeout: job => { start = job; return 1 }, clearTimeout: () => { start = null } }).default
  let cleanup
  // flush=false 表示防抖计时未到就继续输入
  const edit = (source, keyword, flush = true) => {
    cleanup?.()
    effects = []
    stateIndex = 0
    tip({ source, keyword, onDismiss() {}, onSearch() {}, onFill() {} })
    // 第二个 effect 负责远端联想请求
    cleanup = effects[1]()
    if (flush) start?.()
    start = null
  }
  edit('wy', '海', false)
  edit('wy', '海阔', false)
  edit('bi', '海阔')
  assert.deepEqual(pending.map(p => [p.source, p.keyword]), [['bi', '海阔']], '防抖期间的旧请求不应发出')
  edit('bi', '海阔天空')
  pending[1].resolve(['当前结果'])
  await new Promise(resolve => setImmediate(resolve))
  pending[0].resolve(['旧结果'])
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(shown.at(-1))), ['当前结果'])
  edit('wy', '新词')
  edit('wy', '')
  pending[2].resolve(['关闭后的结果'])
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(shown.at(-1))), [])
})

test('导入新歌单保存平台和歌单 ID，追加到已有歌单保留原来的归属', async () => {
  const created = [], added = []
  const song = { id: 'track' }
  let fetchPage = async () => ({ id: '1234', list: [song], total: 1, limit: 30 })
  const importer = load('src/screens/Home/Views/Mylist/importPlaylist.ts', {
    '@/core/musicAccount/kuwo': {},
    '@/config/constant': { LIST_IDS: { LOVE: 'love' } },
    '@/core/list': { createList: async info => created.push(info), addListMusics: async id => added.push(id) },
    '@/core/songlist': { getListDetail: (...args) => fetchPage(...args) },
    '@/store/setting/state': { setting: {} },
    '@/utils': { filterMusicList: items => items, toNewMusicInfo: item => item },
    '@/utils/musicSdk/bi': { bilibiliClient: { importCollection: async () => ({ name: '合集', list: [song], total: 1 }) } },
  }).importExternalPlaylist
  for (const source of ['tx', 'wy', 'kg', 'bi']) {
    await importer({ source, target: 'new', text: ' https://example.test/collection ', neteaseToken: 'fixture-token' })
  }
  assert.deepEqual(created.map(list => [list.source, list.sourceListId]), [
    ['tx', '1234'], ['wy', '1234'], ['kg', '1234'], ['bi', 'https://example.test/collection'],
  ])
  await importer({ source: 'wy', target: 'love', text: '1234' })
  await importer({ source: 'kg', target: 'current', currentListId: 'local-list', text: '5678' })
  fetchPage = async (_id, _source, page) => {
    if (page == 2) throw Error('network failure')
    return { id: '1234', list: [song], total: 2, limit: 1 }
  }
  for (const target of ['new', 'current', 'love']) {
    await assert.rejects(importer({ source: 'wy', target, currentListId: 'local-list', text: '1234' }), /network failure/)
  }
  assert.deepEqual(added, ['love', 'local-list'])
  assert.equal(created.length, 4)
})

test('本地、收藏、平台与旧来源歌单分开显示，空试听列表隐藏，过滤后菜单仍指向原歌单', () => {
  let hasAuditionMusic = false
  const lists = [
    { id: 'default' }, { id: 'love' }, { id: 'custom' },
    { id: 'qq', source: 'tx' }, { id: 'netease', source: 'wy' }, { id: 'legacy', source: 'mg' },
  ]
  const component = load('src/screens/Home/Views/Mylist/MyList/List.tsx', {
    'react-native': { FlatList: 'FlatList', View: 'View', StyleSheet: {} },
    '@/components/common/Icon': { Icon: 'Icon' }, '@/components/common/Text': 'Text', '@/components/common/Button': 'Button',
    '@/components/common/Loading': 'Loading', './PlaylistSummary': 'Summary',
    '@/components/PlaylistIdentity': { getPlaylistSource: item => item.source },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/store/list/hook': {
      useMyList: () => lists,
      useActiveListId: () => 'custom',
      useHasAuditionMusic: () => hasAuditionMusic,
      filterAuditionList: (items, hasMusic) => hasMusic ? [...items] : items.filter(list => list.id != 'default'),
    },
    '@/utils/tools': { createStyle: styles => styles },
    '@/config/constant': { LIST_IDS: { LOVE: 'love' } },
    '@/utils/data': {}, '@/core/list': {}, '@/store/list/state': {}, '@/utils/listManage': {},
    '@/lang': { useI18n: () => key => key }, '@/utils/pixelRatio': { scaleSizeH: n => n },
    '@/components/common/DockInset': { useDockInset: () => 0 },
  }).default
  const renderer = new ShallowRenderer()
  const importActions = React.createElement('ImportActions')
  const containsActions = node => node === importActions ||
    (React.isValidElement(node) && React.Children.toArray(node.props.children).some(child =>
      React.isValidElement(child) && (child.type === importActions.type || containsActions(child))))
  let menuTarget
  const render = category => {
    renderer.render(React.createElement(component, { catalog: true, category, actions: importActions, onShowMenu: info => { menuTarget = info } }))
    return renderer.getRenderOutput().props
  }
  assert.deepEqual(render('local').data.map(list => list.id), ['custom'])
  hasAuditionMusic = true
  assert.deepEqual(render('local').data.map(list => list.id), ['default', 'custom'])
  hasAuditionMusic = false
  assert.deepEqual(render('love').data.map(list => list.id), ['love'])
  assert.deepEqual(render('mg').data.map(list => list.id), ['legacy'])
  const empty = render('bi')
  assert.deepEqual(empty.data, [])
  assert.equal(containsActions(empty.ListHeaderComponent), false)
  assert.equal(containsActions(empty.ListEmptyComponent), true)
  const qqList = render('tx')
  assert.equal(containsActions(qqList.ListHeaderComponent), true)
  const row = qqList.renderItem({ item: qqList.data[0], index: 0 }).props
  row.onShowMenu(row.item, row.index, {})
  assert.equal(menuTarget.index, 3)
  assert.equal(menuTarget.listInfo, lists[3])
  renderer.unmount()
})
