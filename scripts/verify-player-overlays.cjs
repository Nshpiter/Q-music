const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function harness(file, more = {}, globals = {}) {
  const slots = [], effects = [], listeners = new Map()
  let cursor = 0
  const ref = { current: null }
  const element = (type, props, key) => ({ type, props, key })
  const react = {
    memo: fn => fn,
    forwardRef: fn => fn,
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial == 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value == 'function' ? value(slots[i]) : value }] },
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial } },
    useMemo: fn => fn(), useCallback: fn => fn,
    createContext: initial => ({ Provider: 'Provider', _currentValue: initial }),
    useContext: ctx => ctx._currentValue,
    useImperativeHandle: (target, fn) => { target.current = fn() },
    useEffect(fn, deps) { const i = cursor++; if (!slots[i] || deps.some((d, j) => d !== slots[i].deps[j])) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() } }) },
  }
  react.useLayoutEffect = react.useEffect
  const deps = {
    react, 'react/jsx-runtime': { jsx: element, jsxs: element },
    'react-native': {
      Platform: { OS: 'android' }, View: 'View', ScrollView: 'ScrollView', Pressable: 'Pressable', Modal: 'NativeModal',
      StyleSheet: { create: value => value },
      AppState: { addEventListener: (_, fn) => { listeners.set('app', fn); return { remove: () => listeners.delete('app') } } },
      Animated: { View: 'AnimatedView', Value: class { stopAnimation() {} setValue() {} interpolate() {} }, spring: () => ({ start() {} }) },
    },
    'react-native-navigation': { Navigation: { events: () => ({ registerComponentDidDisappearListener: fn => { listeners.set('page', fn); return { remove: () => listeners.delete('page') } } }) } },
    '@/store/common/hook': { useStatusbarHeight: () => 24, useNavigationBarHeight: () => 0 },
    '@/utils/useMotion': { useMotion: () => true },
    '@/theme/ui': { Q_UI: { motion: { settle: {}, press: {} } } },
    './DockInset': { DockInsetContext: { Provider: 'Provider' } },
    './ModalBackHandler': 'ModalBackHandler',
    ...more,
  }
  const context = { exports: {}, ...globals, require: id => { if (!(id in deps)) throw Error(id); return deps[id] } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, context)
  return { ref, listeners, render(props = {}, component = 'default', secondArg = ref) { cursor = 0; const fn = typeof component === 'function' ? component : context.exports[component]; const result = fn(props, secondArg); while (effects.length) effects.shift()(); return result } }
}

function loadTracks(file, deps = {}) {
  const context = { exports: {}, require: id => { if (!(id in deps)) throw Error(id); return deps[id] } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
  return context.exports
}
const trackSearch = loadTracks('src/utils/filterTracks.ts')
const nodes = node => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node, ...[].concat(node.props?.children ?? []).flatMap(nodes)]

test('云端表单不接管横屏全屏键盘，输入密钥只提交一次，显示/隐藏不丢失内容', () => {
  const changes = [], listeners = []
  const h = harness('src/screens/Home/Views/Setting/components/InputItem.tsx', {
    'react-native': { View: 'View', Keyboard: { addListener: event => { listeners.push(event); return { remove() {} } } } },
    '@/components/common/Input': 'Input', '@/components/common/Text': 'Text',
    '@/store/theme/hook': { useTheme: () => ({}) }, '@/utils/tools': { createStyle: styles => styles },
  })
  const props = { value: '', label: '配置备份密钥', immediate: true, secureTextEntry: true, onChanged: value => { props.value = value; changes.push(value) } }
  const render = () => nodes(h.render(props)).find(n => n.type == 'Input').props
  const input = render()
  assert.equal(input.disableFullscreenUI, true)
  assert.equal(input.secureTextEntry, true)
  assert.equal(input.autoCorrect, false)
  input.onChangeText('示例')
  input.onBlur?.()
  input.onActionPress()
  assert.equal(render().value, '示例')
  assert.equal(render().secureTextEntry, false)
  assert.deepEqual(changes, ['示例'])
  assert.deepEqual(listeners, [])
  props.value = '生成的新内容'
  assert.equal(render().value, props.value)
  props.immediate = false
  assert.equal(typeof render().onBlur, 'function')
  assert.deepEqual(listeners, ['keyboardDidHide'])
})

test('封面和歌词栏保留同名专辑，下载歌曲可选多歌手，关闭选择面板后才跳转', async() => {
  const lang = require('../src/lang/zh-cn.json')
  const song = { name: '同名', singer: '甲、乙', source: 'tx', meta: { albumName: '同名' } }
  const info = { name: song.name, singer: song.singer, album: song.meta.albumName }
  const calls = []
  const h = harness('src/screens/PlayDetail/components/SongActions.tsx', {
    '@/components/common/Button': 'Button', '@/components/common/Text': 'Text', '@/components/common/Image': 'Image',
    '@/components/common/BottomSheet': 'Sheet', '@/components/common/Icon': { Icon: 'Icon' }, '@/components/SourceLogo': 'Logo',
    '@/store/theme/hook': { useTheme: () => ({}) }, '@/lang': { useI18n: () => key => lang[key] },
    '@/store/player/hook': { usePlayerMusicInfo: () => info },
    '@/store/player/state': { musicInfo: info, playMusicInfo: { musicInfo: { progress: 1, metadata: { musicInfo: song } } } },
    '@/core/download/selection': {}, '@/core/music/songBrowse': { songArtists: value => value.split('、') },
    '@/core/search/openSongSearch': { openSongSearch: async(...args) => { calls.push(args) } },
    '@/utils/tools': {}, '@/store/setting/state': {},
  }, { requestAnimationFrame: fn => fn() })
  for (const compact of [false, true]) {
    const metadata = nodes(h.render({ size: 14, titleSize: 20, compact }, 'SongMetadata'))
    assert.deepEqual(metadata.filter(n => n.type == 'Button').map(n => n.props.accessibilityLabel), ['歌曲名 · 同名', '歌手 · 甲、乙', '专辑 · 同名'])
  }
  const provider = () => h.render({}, 'SongActionsProvider')
  provider().props.value('artist')
  const tree = nodes(provider())
  tree.find(n => n.props?.label == '乙').props.onPress()
  assert.equal(calls.length, 0)
  tree.find(n => n.type == 'Sheet').props.onClosed()
  await new Promise(setImmediate)
  assert.deepEqual(calls[0].slice(1), ['artist', '乙'])
  assert.equal(calls[0][0].source, 'tx')
})

function qualityPanel() {
  const lang = require('../src/lang/zh-cn.json')
  const t = (key, args = {}) => (lang[key] ?? key).replace(/\{(\w+)\}/g, (_, id) => args[id])
  const first = { source: 'tx', id: 'tx_1', meta: {} }
  const selected = []
  const player = { isPlayPending: false, playMusicInfo: { musicInfo: first } }
  const info = { id: first.id, resolvedSource: 'tx', isOfficialRoute: true }
  const settings = { 'common.sourceNameType': 'real', 'common.apiSource': 'user_api_main', 'common.apiBackupSources': ['user_api_b'], 'player.playQuality': '128k' }
  const h = harness('src/screens/PlayDetail/components/SettingPopup/settings/SettingPlayQuality.tsx', {
    '@/components/common/Icon': { Icon: 'Icon' }, '@/components/SourceLogo': 'SourceLogo',
    '@/components/common/Text': 'Text', '@/components/common/Button': 'Button',
    '@/core/player/player': { setPlaybackSource: value => selected.push(value) },
    '@/core/download/store': { getDownloadTasks: () => [{ status: 'completed', filePath: '/test/song.mp3' }] },
    '@/utils/userApiFallback': loadTracks('src/utils/userApiFallback.ts'),
    '@/core/music/utils': {
      getPlayQualityCandidates: quality => [quality], TRY_QUALITYS_LIST: [],
      isCustomApiSource: id => id.startsWith('user_api'),
      getOtherSource: async() => [{ id: 'wy_1', source: 'wy', meta: {} }],
    },
    '@/lang': { useI18n: () => t },
    '@/store/player/hook': { usePlayMusicInfo: () => player.playMusicInfo, usePlayerMusicInfo: () => info },
    '@/store/player/state': player,
    '@/store/setting/hook': { useSettingValue: key => settings[key] },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/store/userApi': { useStatus: () => ({}), useUserApiList: () => [{ id: 'user_api_main', name: 'A' }, { id: 'user_api_b', name: 'B' }] },
    '../../PlaybackQualityBadge': { getQualityLabel: (_, quality) => quality },
  })
  return { h, settings, selected, first, player, info }
}

test('音质面板展示实际来源与取址、缓冲耗时，缓存和本地播放不冒充主源', () => {
  const { h, settings, info, player } = qualityPanel()
  const text = () => nodes(h.render()).filter(n => n.type === 'Text').map(n => n.props.children).join('\n')
  Object.assign(info, { streamUrl: 'https://example.test/?secret=abc', routeLookupMs: 0, routeBufferMs: 101, resolvedSource: 'wy' })
  assert.match(text(), /官方账号/)
  assert.match(text(), /QQ音乐 → 实播 网易云音乐/)
  assert.match(text(), /取址 0 ms · 首次缓冲 101 ms/)
  assert.doesNotMatch(text(), /secret|example/)
  Object.assign(info, { isOfficialRoute: false, apiSourceId: 'user_api_main', routeBufferMs: null })
  assert.match(text(), /主源 · A/)
  assert.doesNotMatch(text(), /首次缓冲/)
  info.apiSourceId = 'user_api_b'
  assert.match(text(), /备用源 #1 · B/)
  settings['common.apiBackupSources'] = []
  assert.match(text(), /当前线路：B/)
  assert.doesNotMatch(text(), /主源|备用源/)
  info.isFromCache = true
  assert.match(text(), /缓存直链 · B/)
  Object.assign(info, { apiSourceId: 'bilibili:account', isFromCache: false, initialRequestedQuality: '128k', quality: '192k' })
  assert.match(text(), /官方账号/)
  assert.doesNotMatch(text(), /主源|音质回退/)
  Object.assign(info, { apiSourceId: '', streamUrl: '/test/song.mp3', resolvedSource: null })
  assert.match(text(), /已下载歌曲/)
  player.playMusicInfo.musicInfo = { id: info.id, source: 'local', meta: {} }
  info.streamUrl = '/test/local.mp3'
  assert.match(text(), /本地文件/)
  assert.doesNotMatch(text(), /官方|主源|mp3|重新加载在线歌曲/)
  info.streamUrl = 'https://example.test/stream'
  assert.match(text(), /在线播放/)
})

test('音质面板允许从官方或备用重试当前平台，切歌后旧候选不能被选中', async () => {
  const { h, selected, first, player, info } = qualityPanel()
  const chips = () => nodes(h.render()).filter(node => node.type === 'Button' && node.key.includes('_'))
  chips()[0].props.onPress()
  assert.deepEqual(selected, [null])
  player.isPlayPending = true
  chips()[0].props.onPress()
  player.isPlayPending = false
  info.isOfficialRoute = false
  info.apiSourceId = 'user_api_main'
  chips()[0].props.onPress()
  assert.equal(selected.length, 1)
  info.apiSourceId = 'user_api_b'
  chips()[0].props.onPress()
  assert.deepEqual(selected, [null, null])
  info.apiSourceId = 'user_api_old'
  chips()[0].props.onPress()
  assert.deepEqual(selected, [null, null, null])
  await new Promise(resolve => setImmediate(resolve))
  const previous = chips()[1]
  assert.equal(previous.key, 'wy_wy_1')
  player.playMusicInfo.musicInfo = { ...first, id: 'tx_2' }
  previous.props.onPress()
  assert.equal(selected.length, 3)
  assert.deepEqual(chips().map(item => item.key), ['tx_tx_2'])
})

test('重复进入评论页、切歌或刷新时，只接受当前请求，分页保留当前曲目', async () => {
  const pending = [], totals = []
  const h = harness('src/screens/Comment/CommentPage.tsx', {
    '@/utils/musicSdk': { tx: { comment: true } }, './components/List': 'List',
    './utils': { filterList: list => list },
  })
  const reader = (song, page, limit, active) => new Promise(resolve => {
    pending.push({ id: song.id, page, active, finish: total => resolve({ comments: [{ id: total }], maxPage: 2, total }) })
  })
  const page = h.render(reader, 'createCommentPage')
  const show = id => h.render({ musicInfo: { id, source: 'tx' }, onUpdateTotal: n => totals.push(n) }, page)
  show('first')
  const list = show('second')
  list.props.onLoadMore()
  assert.equal(pending.length, 2)
  list.props.onRefresh()
  assert.deepEqual(pending.map(r => r.active()), [false, false, true])
  pending[2].finish(22)
  pending[1].finish(21)
  pending[0].finish(11)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(totals, [22])
  list.props.onLoadMore()
  assert.equal(pending[3].id, 'second')
  assert.equal(pending[3].page, 2)
  pending[3].finish(23)
})

test('安卓歌曲菜单的所有操作都能从安装包字形表中找到图标', () => {
  const icoMoon = require('../src/resources/fonts/selection.json')
  const glyphs = {
    Feather: require('react-native-vector-icons/glyphmaps/Feather.json'),
    Ionicons: require('react-native-vector-icons/glyphmaps/Ionicons.json'),
    IcoMoon: Object.fromEntries(icoMoon.icons.map(icon => [icon.properties.name, icon.properties.code])),
  }
  const menu = loadTracks('src/utils/songMenu.ts').buildAndroidSongMenus({
    t: key => key, control: {}, includeMove: true, includeChangePosition: true,
    includeEditMetadata: true, includeToggleSource: true, includeRemove: true,
  })
  const icons = harness('src/components/common/Icon.tsx', {
    'react-native-vector-icons': { createIconSetFromIcoMoon: () => 'IcoMoon' },
    'react-native-vector-icons/Feather': 'Feather', 'react-native-vector-icons/Ionicons': 'Ionicons',
    '@/resources/fonts/selection.json': icoMoon, '@/utils/pixelRatio': { scaleSizeW: size => size },
    '@/store/theme/hook': { useTheme: () => ({}), useTextShadow: () => false },
  })
  for (const { action, icon } of menu) {
    const { type, props } = icons.render({ name: icon }, 'Icon')
    assert.ok(glyphs[type][props.name], action + ': ' + props.name)
  }
})

test('迷你播放栏左右滑切歌后，第一次点击即可打开详情；取消滑动不会切歌', () => {
  const played = []
  let opened = 0
  let gesture
  const h = harness('src/components/player/PlayerBar/components/Title.tsx', {
    'react-native': { StyleSheet: { create: value => value }, PanResponder: { create: handlers => {
      gesture = handlers
      return { panHandlers: {} }
    } }, Animated: { View: 'View', Value: class { stopAnimation() {} setValue() {} } } },
    '@/navigation': {}, '@/store/player/hook': { usePlayerMusicInfo: () => ({ id: 'a', name: 'A' }) },
    '@/store/common/state': {}, '@/store/player/state': {}, '@/config/constant': {}, '@/components/common/Button': 'Button',
    '@/components/common/Text': 'Text', '@/components/common/GlassSurface': { useGlassColors: () => ({}) },
    '@/components/player/useTrackChangeAnimation': { useTrackChangeAnimation: () => ({ transform: [] }) },
    '@/utils/hooks/useAdaptiveLayout': () => ({}), '@/utils/useMotion': { useInteractionMotion: () => false },
    '@/core/player/player': { playNext: () => played.push('next'), playPrev: () => played.push('prev') },
  })
  const button = h.render({ isHome: false, onOpenDetail: () => { opened++ } }).props.children
  for (const dx of [-60, 60]) {
    gesture.onPanResponderGrant()
    gesture.onPanResponderRelease(null, { dx, vx: 0 })
    assert.equal(opened, played.length - 1)
    button.props.onPress()
    assert.equal(opened, played.length)
  }
  gesture.onPanResponderGrant()
  gesture.onPanResponderTerminate()
  assert.deepEqual(played, ['next', 'prev'])
})

test('定时器等当前歌曲播完时保留活动按钮并朗读等待状态，取消后才恢复普通按钮', () => {
  let state = { time: 30, isPlayedStop: false }
  const h = harness('src/screens/PlayDetail/Vertical/components/TimeoutExitBtn.tsx', {
    '@/components/TimeoutExitEditModal': { __esModule: true, default: 'Modal', useTimeInfo: () => ({ active: state.time >= 0, isPlayedStop: state.isPlayedStop }) },
    '@/core/player/timeoutExit': { useTimeoutExitTimeInfo: () => state },
    '@/store/theme/hook': { useTheme: () => ({}) }, '@/components/common/Button': 'Button',
    '@/components/common/Text': 'Text', '@/components/common/Icon': { Icon: 'Icon' }, './Btn': 'Btn',
  }, { global: { i18n: { t: (key, args) => args?.time ?? key } } })
  const button = () => nodes(h.render()).find(node => node.type === 'Button' || node.type === 'Btn')
  assert.equal(button().props.accessibilityLabel, '00:30')
  state = { time: -1, isPlayedStop: true }
  assert.equal(button().type, 'Button')
  assert.equal(button().props.accessibilityLabel, 'timeout_exit_btn_wait_tip')
  assert.equal(nodes(button()).find(node => node.type === 'Text').props.children, '♪')
  state = { time: -1, isPlayedStop: false }
  assert.equal(button().type, 'Btn')
  assert.equal(button().props.accessibilityLabel, 'timeout_exit_tip_off')
})

const songInitials = loadTracks('src/utils/songInitials.ts')
test('歌单索引只查去重后的汉字，数字符号归 #，同组保持原有顺序', async () => {
  const tracks = [' 夜曲', '7', 'blue', '夜空', 'Ａir', '晴天', '?', 'Été', '遠方'].map(name => ({ name }))
  const requests = []
  const sorted = await songInitials.buildSongIndex(tracks, async chars => { requests.push(chars); return 'YQY' })
  assert.deepEqual(requests, ['夜晴遠'])
  assert.deepEqual(Array.from(sorted.groups, g => [g.letter, g.start]), [['#', 0], ['A', 2], ['B', 3], ['E', 4], ['Q', 5], ['Y', 6]])
  assert.deepEqual(Array.from(sorted.positions), [1, 6, 4, 2, 7, 5, 0, 3, 8])
  assert.equal(tracks[0].name, ' 夜曲')
  assert.ok(sorted.tracks.every((song, i) => tracks[sorted.positions[i]] === song))
  const large = Array.from({ length: 5000 }, (_, i) => ({ name: i % 2 ? 'z' : 'a' }))
  const english = await songInitials.buildSongIndex(large, () => assert.fail('no native lookup for Latin titles'))
  assert.equal(english.groups[1].start, 2500)
  assert.equal(english.positions[4999], 4999)
})

test('假名按罗马音首字母定位，半角、浊音、促音和带音符的拉丁字母可混排', async () => {
  const tracks = ['サ', 'し', 'ﾊﾞ', 'ば', 'ふ', 'チ', 'じ', 'っか', 'Á', 'ヴ', 'ー'].map(name => ({ name }))
  const result = await songInitials.buildSongIndex(tracks, () => assert.fail('不需要系统拼音'))
  assert.deepEqual(Array.from(result.groups, g => g.letter), ['#', 'A', 'B', 'C', 'F', 'J', 'K', 'S', 'V'])
  assert.deepEqual(Array.from(result.positions), [10, 8, 2, 3, 5, 4, 6, 7, 0, 1, 9])
})

test('补写封面和时长时字母浏览保留分组并更新歌曲，改名和调整顺序时丢弃旧下标', async () => {
  let lookups = 0
  const h = harness('src/screens/Home/Views/Mylist/MusicList/SongIndex.tsx', {
    'react-native': { StyleSheet: { create: s => s }, requireNativeComponent: name => name },
    '@/utils/nativeModules/utils': { getSongInitials: async () => { lookups++; return 'Y' } },
    '@/utils/songInitials': songInitials, '@/components/common/DockInset': {},
    '@/components/common/Button': 'Button', '@/components/common/Icon': {}, '@/store/theme/hook': {},
  })
  const tracks = Array.from({ length: 32 }, (_, i) => ({ id: String(i), name: i % 2 ? '夜曲' : 'Z', source: 'wy' }))
  const render = list => h.render(list, 'useSongIndex')
  assert.equal(render(tracks), undefined)
  await new Promise(resolve => setImmediate(resolve))
  const original = render(tracks)
  const updated = [...tracks]
  updated[1] = { ...tracks[1], interval: '04:20', meta: { picUrl: 'cover' } }
  const next = render(updated)
  assert.equal(next.groups, original.groups)
  assert.equal(next.positions, original.positions)
  assert.equal(next.tracks[0], updated[1])
  assert.equal(lookups, 1)
  assert.equal(render([...updated].reverse()), undefined)
  await new Promise(resolve => setImmediate(resolve))
  const renamed = [...updated].reverse()
  renamed[0] = { ...renamed[0], name: 'A' }
  assert.equal(render(renamed), undefined)
})

test('字母栏按帧合并跳转，反向快划松手立即到最后一组，关闭后不回跳', async () => {
  const frames = new Map()
  let frameId = 0
  const sorted = await songInitials.buildSongIndex(Array.from({ length: 2700 }, (_, i) => ({ name: '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'[i % 27] + i })))
  const h = harness('src/screens/Home/Views/Mylist/MusicList/SongIndex.tsx', {
    'react-native': { View: 'View', StyleSheet: { create: s => s }, requireNativeComponent: name => name },
    '@/utils/nativeModules/utils': {}, '@/utils/songInitials': songInitials, '@/components/common/DockInset': { useDockInset: () => 68 },
    '@/components/common/Button': 'Button', '@/components/common/Icon': { Icon: 'Icon' }, '@/store/theme/hook': { useTheme: () => ({}) },
  }, {
    global: { i18n: { t: key => key } },
    requestAnimationFrame: cb => { frames.set(++frameId, cb); return frameId },
    cancelAnimationFrame: id => frames.delete(id),
  })
  const jumps = []
  const render = () => h.render({ groups: sorted.groups, onJump: group => jumps.push(sorted.groups[group].start) }).props.children.props
  const rail = render()
  assert.equal(rail.letters, '#ABCDEFGHIJKLMNOPQRSTUVWXYZ')
  const change = (index, finished = false) => rail.onIndexChange({ nativeEvent: { index, finished } })
  for (let i = 0; i <= 26; i++) change(i)
  assert.equal(frames.size, 1)
  const flush = frames.get(frameId)
  frames.delete(frameId)
  flush()
  assert.deepEqual(jumps, [2600])
  for (let i = 25; i >= 6; i--) change(i)
  change(5, true)
  assert.equal(frames.size, 0)
  assert.deepEqual(jumps, [2600, 500])
  assert.equal(render().accessibilityValue.text, 'E')
  change(7)
  h.ref.current.highlight(-1)
  assert.equal(frames.size, 0)
  change(27, true)
  change(0, true)
  render().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } })
  assert.deepEqual(jumps, [2600, 500, 0, 100])
  change(13)
  h.render({ groups: sorted.groups.slice(1), onJump: () => assert.fail('old gesture survived a playlist change') })
  assert.equal(frames.size, 0)
})

async function playlistHarness(tracks) {
  const sorted = await songInitials.buildSongIndex(tracks)
  const plays = [], offsets = [], saves = [], dismissals = []
  const handlers = {}
  const events = { on(name, fn) { handlers[name] = fn }, off() {} }
  const h = harness('src/screens/Home/Views/Mylist/MusicList/List.tsx', {
    'react-native': { FlatList: 'FlatList', View: 'View', Keyboard: { dismiss: () => dismissals.push(true) } },
    './ListMusicSearch': { SearchSummary: 'SearchSummary' }, '@/utils/filterTracks': trackSearch,
    './EmptyList': 'EmptyList', '@/components/common/ListSkeleton': 'Skeleton', './ListItem': 'ListItem',
    './SongIndex': { __esModule: true, default: 'SongIndex', IndexHeading: 'IndexHeading', useSongIndex: list => list.length ? sorted : null },
    '@/core/player/selection': { playFromList: (id, index) => plays.push([id, index]) },
    '@/store/list/state': { activeListId: 'love' }, '@/store/player/state': {},
    '@/utils/data': { getListPosition: async () => 36, saveListPosition: (_, y) => saves.push(y) },
    '@/core/list': { getListMusics: async () => tracks },
    '@/utils/hooks/useAdaptiveLayout': () => ({ songRowHeight: 60 }),
    '@/utils/tools': { createStyle: s => s, getRowInfo: () => ({ rowNum: 1 }) },
    '@/store/player/hook': { usePlayInfo: () => ({ playIndex: 0 }), usePlayMusicInfo: () => ({ listId: 'love' }) },
    '@/store/list/hook': { useActiveListId: () => 'love' }, '@/store/setting/hook': { useSettingValue: () => true },
    '@/components/common/DockInset': { useDockInset: () => 70 },
  }, { global: { lx: { homePagerIdle: true }, state_event: events, app_event: events }, requestAnimationFrame: cb => cb() })
  const onExitSearch = () => h.ref.current.search(null)
  const render = () => nodes(h.render({ onSelectAll() {}, onMuiltSelectMode() {}, onExitSearch }))
  render().find(n => n.type === 'FlatList').props.ref.current = { scrollToOffset: e => offsets.push(e.offset) }
  await new Promise(resolve => setImmediate(resolve))
  return { render, h, offsets, plays, saves, dismissals, handlers }
}

test('搜索歌单保留原始下标，名称和译名优先，支持歌手、专辑、多关键词与模糊查找', () => {
  const tracks = [
    { name: 'test', singer: 'ABC', meta: { albumName: 'First' } },
    { name: 'test', singer: 'B', meta: { albumName: 'ABC' } },
    { name: 'test', singer: 'C', meta: { alias: 'abc' } },
    { name: 'Abc', singer: 'B', meta: {} },
  ]
  const find = text => Array.from(trackSearch.searchListMusic(tracks, text).positions)
  assert.deepEqual(find(' ABC '), [2, 3, 0, 1])
  assert.deepEqual(find('First tst'), [0])
  assert.deepEqual(find('a'.repeat(500) + '*'), [])
  assert.equal(trackSearch.searchListMusic(tracks, ' '), undefined)
})

test('歌单筛选可连续点歌，更新封面保留搜索位置，退出恢复原偏移，定位与多选使用原下标', async () => {
  const tracks = ['A', 'B', 'C', 'D'].map((name, i) => ({ id: name, name, singer: i === 2 || i === 0 ? 'Singer' : 'Other', meta: {} }))
  const { render, h, plays, saves, offsets, handlers, dismissals } = await playlistHarness(tracks)
  const list = () => render().find(n => n.type === 'FlatList').props
  const row = index => {
    const props = list()
    return props.renderItem({ item: props.data[index], index }).props
  }
  const first = row(0)
  h.ref.current.search('singer')
  assert.equal(render().some(n => n.type === 'SongIndex'), false)
  assert.equal(list().data.length, 2)
  first.onPress(first.item, first.index)
  const second = row(1)
  second.onPress(second.item, second.index)
  assert.deepEqual(plays, [['love', 0], ['love', 2]])
  assert.equal(dismissals.length, 2)
  list().onScroll({ nativeEvent: { contentOffset: { y: 60 } } })
  const calls = offsets.length
  tracks[2] = { ...tracks[2], meta: { picUrl: 'cover' } }
  handlers.myListMusicUpdate(['love'])
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(row(1).item.meta.picUrl, 'cover')
  assert.equal(offsets.length, calls)
  assert.deepEqual(saves, [])
  h.ref.current.search('missing')
  assert.equal(list().data.length, 0)
  assert.equal(render().find(n => n.type === 'SearchSummary').props.count, 0)
  h.ref.current.search('')
  assert.equal(list().data.length, 4)
  assert.equal(offsets.at(-1), 36)
  h.ref.current.search('singer')
  const selected = row(1)
  selected.onLongPress(selected.item, selected.index)
  assert.equal(list().data.length, 4)
  assert.equal(offsets.at(-1), 120)
  assert.equal(h.ref.current.getSelectedList()[0], tracks[2])
  h.ref.current.search('singer')
  render().find(n => n.type === 'SearchSummary').props.onLocate()
  assert.equal(list().data.length, 4)
  assert.equal(offsets.at(-1), 0)
})

test('字母浏览只改变显示顺序，点播与长按使用原下标，不覆盖原歌单位置', async () => {
  const tracks = ['Z', 'A', 'B'].map(name => ({ id: name, name }))
  const { render, h, offsets, plays, saves } = await playlistHarness(tracks)
  const rail = render().find(n => n.type === 'SongIndex').props
  let highlighted = -1
  rail.ref.current = { highlight: group => { highlighted = group } }
  const jump = () => rail.onJump(2)
  const list = () => render().find(n => n.type === 'FlatList').props
  jump()
  assert.equal(offsets.at(-1), 120)
  const grouped = list()
  assert.equal(grouped.data[2], tracks[0])
  const row = grouped.renderItem({ item: grouped.data[2], index: 2 }).props
  assert.equal(row.index, 0)
  assert.equal(row.displayIndex, 2)
  row.onPress(row.item, row.index)
  assert.deepEqual(plays, [['love', 0]])
  grouped.onScroll({ nativeEvent: { contentOffset: { y: 120 } } })
  grouped.onScrollBeginDrag()
  grouped.onScroll({ nativeEvent: { contentOffset: { y: 60 } } })
  assert.equal(highlighted, 1)
  assert.deepEqual(saves, [])
  assert.equal(h.ref.current.closeIndex(), true)
  assert.equal(highlighted, -1)
  assert.equal(offsets.at(-1), 36)
  assert.equal(list().data[0], tracks[0])
  assert.equal(h.ref.current.closeIndex(), false)
  jump()
  row.onLongPress(row.item, row.index)
  assert.equal(offsets.at(-1), 0)
  assert.equal(list().data[0], tracks[0])
})

function songRowHarness() {
  return harness('src/components/SongListRow.tsx', {
    '@/components/common/Button': 'Button', '@/components/common/Text': 'Text', '@/components/common/Icon': { Icon: 'Icon' },
    '@/components/TrackArtwork': 'Art', '@/components/SourceLogo': 'Logo', '@/components/SongDownloadButton': 'Download',
    '@/components/player/PlayingWave': { ActivePlayingWave: 'Wave' }, '@/store/theme/hook': { useTheme: () => ({}) },
    '@/utils/tools': { createStyle: value => value }, '@/utils/hooks/useAdaptiveLayout': () => ({ songRowHeight: 54 }),
    '@/theme/ui': { Q_UI: { radius: { item: 12 } } },
  }, { global: { i18n: { t: key => key } } })
}

test('歌单共用歌曲行保留多选、宽屏下载按钮和菜单定位', () => {
  const songRow = songRowHarness()
  const playlist = harness('src/screens/Home/Views/Mylist/MusicList/ListItem.tsx', { '@/components/SongListRow': 'SongListRow' })
  const item = { id: 'x', name: '夜曲', source: 'tx', singer: 'ARTIST', meta: {} }
  const opened = []
  const render = isMultiSelectMode => songRow.render(playlist.render({
    item, index: 3, activeIndex: 3, isMultiSelectMode, selectedList: [item], rowInfo: { rowWidth: '100%' },
    onShowMenu: (track, index, pos) => opened.push([track.id, index, pos.x, pos.y, pos.w, pos.h]),
  }).props)
  render(false).props.onLayout({ nativeEvent: { layout: { width: 520 } } })
  const normal = nodes(render(false))
  assert.ok(normal.some(node => node.type === 'Download'))
  const more = normal.find(node => node.props?.accessibilityLabel === '夜曲 · more_actions')
  more.props.ref.current = { measure: fn => fn(0, 0, 40, 40, 466.5, 12.1) }
  more.props.onPress()
  assert.deepEqual(opened, [['x', 3, 467, 13, 40, 40]])
  const multi = nodes(render(true))
  assert.ok(!multi.some(node => node.type === 'Download'))
  assert.ok(multi.some(node => node.props?.accessibilityState?.checked))
  assert.ok(multi.some(node => node.type === 'Wave'))
})

test('安卓播放历史筛选后按最近或全局排名播放、移除指定条目，空结果不能清空历史', async () => {
  const entry = (id, name, albumName, playCount, playedAt) => ({
    track: { id, name, singer: 'ARTIST', source: 'tx', meta: { albumName } }, playCount, playedAt,
  })
  let entries = [entry('r', '夜曲 A', 'November', 1, 30), entry('x', 'other', 'Other', 100, 20), entry('p', '夜曲 B', 'November', 2, 10)]
  let notify
  const offline = new Map([['p', '/p'], ['x', '/x'], ['lost', '/lost'], ['dup', '/p']])
  const queues = []
  const calls = []
  const songRow = songRowHarness()
  let back, appear, disappear
  const h = harness('src/screens/PlayHistory/index.tsx', {
    '@/components/common/DockInset': { useDockInset: () => 0 },
    '@/utils/hooks/useBackHandler': { useBackHandler: fn => { back = fn } },
    '@/components/PageContent': 'Page', '@/components/common/StatusBar': 'Status', '@/components/common/Text': 'Text',
    '@/components/common/Button': 'Button', '@/components/common/IconButton': 'IconButton', '@/components/common/Input': 'Input',
    '@/components/common/Icon': { Icon: 'Icon' }, '@/components/SongListRow': 'SongListRow',
    '@/components/player/FloatingPlayerDock': { default: ({ children }) => children, DockSpacer: 'DockSpacer' }, '@/components/common/ConfirmAlert': 'Confirm', '@/components/MusicAddModal': 'Add',
    '@/components/SongMenuSheet': 'SongMenuSheet', '@/store/setting/hook': { useSettingValue: () => true },
    '@/core/player/tempPlayList': { addTempPlayList: () => {} },
    '@/components/OnlineList/listAction': { handleDislikeMusic: () => {}, handleShare: () => {}, handleShowMusicSourceDetail: () => {} },
    '@/utils/playHistory': loadTracks('src/utils/playHistory.ts'),
    '@/core/music/offlinePlayback': {
      subscribeOfflineDownloads: () => () => {},
      resolveOfflinePlayback: async tracks => new Map(tracks.filter(t => offline.has(t.id)).map(t => [t, { url: offline.get(t.id), isFromCache: t.id === 'p' }])),
    },
    '@/utils/songMenu': loadTracks('src/utils/songMenu.ts'),
    '@/core/playHistory': { playHistory: { snapshot: () => ({ entries }), subscribe: fn => { notify = fn }, load: async() => {},
      remove: async track => { calls.push(['remove', track.id]); entries = entries.filter(entry => entry.track !== track); notify() } } },
    '@/core/player/selection': {
      playFromPage: async (_, tracks, index, continuous) => { if (continuous) queues.push(tracks); calls.push(['play', ...tracks.map(track => track.id), index]) },
      playAllFromPage: async (_, tracks, continuous) => { if (continuous) queues.push(tracks); calls.push(['all', ...tracks.map(track => track.id)]) },
    },
    '@/store/player/hook': { usePlayMusicInfo: () => ({}) }, '@/store/theme/hook': { useTheme: () => ({}) },
    '@/lang': { useI18n: () => key => key }, '@/navigation': {
      useNavigationComponentDidAppear: (_, fn) => { appear = fn },
      useNavigationComponentDidDisappear: (_, fn) => { disappear = fn },
    }, '@/utils/tools': {}, '@/utils/filterTracks': trackSearch,
    '@/theme/ui': { Q_UI: { motion: { settle: {} }, radius: { control: 12 } } },
    'react-native': { View: 'View', FlatList: 'List', useWindowDimensions: () => ({ width: 360, fontScale: 1 }), Keyboard: { dismiss() {} }, StyleSheet: { create: value => value, hairlineWidth: 0.5 },
      AppState: { addEventListener: () => ({ remove() {} }) },
      Animated: { Value: class { stopAnimation() {} }, spring: () => ({ start() {} }) } },
  }, { AbortController })
  const tree = () => nodes(h.render({ componentId: 'history' }))
  const list = () => tree().find(node => node.type === 'List').props
  const button = key => tree().find(node => node.type === 'Button' && (node.props.accessibilityLabel === key || nodes(node).some(child => child.props?.children === key)))
  tree().find(node => node.props?.accessibilityLabel === 'track_search_hint').props.onPress()
  const search = text => tree().find(node => node.type === 'Input').props.onChangeText(text)
  search('  NoV   夜曲 artist  ')
  assert.deepEqual(Array.from(list().data, row => row.track.id), ['r', 'p'])
  button('play_history_rank').props.onPress()
  const view = list()
  assert.deepEqual(Array.from(view.data, row => [row.track.id, row.rank]), [['p', 2], ['r', 3]])
  const element = view.renderItem({ item: view.data[1], index: 1 })
  assert.equal(element.type, 'SongListRow')
  const row = songRow.render(element.props)
  assert.equal(row.props.style[1].height, 54)
  assert.ok(nodes(row).some(node => node.props?.children === 3))
  assert.ok(nodes(row).some(node => node.props?.children === 'ARTIST · November'))
  assert.ok(!nodes(row).some(node => node.props?.name === 'close'))
  const menu = () => tree().find(node => node.type === 'SongMenuSheet').props
  nodes(row).find(node => node.type === 'Button').props.onLongPress()
  assert.equal(menu().visible, true)
  menu().onClose()
  assert.equal(menu().visible, false)
  assert.equal(menu().musicInfo.id, 'r')
  menu().onClosed()
  assert.equal(menu().musicInfo, null)
  nodes(row).find(node => node.type === 'Button').props.onPress()
  button('play_history_play_results').props.onPress()
  nodes(row).find(node => node.props?.accessibilityLabel === '夜曲 A · more_actions').props.onPress()
  assert.equal(menu().visible, true)
  entries = entries.map(entry => entry.track.id === 'r' ? { ...entry, playCount: 5 } : entry)
  notify()
  menu().onSelect(menu().menus.find(item => item.action === 'play'))
  const remove = menu().menus.find(item => item.action === 'remove')
  assert.equal(remove.label, 'play_history_remove')
  menu().onSelect(remove)
  assert.deepEqual(calls, [['play', 'p', 'r', 1], ['all', 'p', 'r'], ['play', 'r', 'p', 0], ['remove', 'r']])
  search('unmatched')
  assert.equal(list().data.length, 0)
  assert.equal(button('play_history_play_results').props.disabled, true)
  assert.equal(button('play_history_clear'), undefined)
  assert.ok(nodes(list().ListEmptyComponent).some(node => node.props?.children === 'play_history_search_empty'))
  menu().onClose()
  tree()
  disappear()
  assert.equal(back(), false)
  assert.ok(tree().some(node => node.type === 'Input'))
  appear()
  assert.equal(back(), true)
  assert.deepEqual(Array.from(list().data, row => row.track.id), ['x', 'p'])
  assert.equal(back(), false)
  assert.equal(button('play_history_clear'), undefined)
  entries = [{ ...entry('lost', '未播出歌曲', 'Album', 0, 0), failedAt: 50 }, ...entries]
  notify()
  assert.deepEqual(Array.from(list().data, row => row.track.id), ['x', 'p'])
  button('play_history_unplayed').props.onPress()
  const failed = list()
  assert.ok(button('play_history_clear_unplayed'))
  assert.equal(button('play_history_clear'), undefined)
  button('play_history_clear_unplayed').props.onPress()
  assert.equal(tree().find(node => node.type === 'Confirm').props.text, 'play_history_clear_unplayed_confirm')
  assert.deepEqual(Array.from(failed.data, row => row.track.id), ['lost'])
  failed.renderItem({ item: failed.data[0], index: 0 }).props.onPress()
  assert.deepEqual(calls.at(-1), ['play', 'lost', 0])
  entries.push({ ...entry('dup', 'old', 'November', 1, 3), failedAt: 999 })
  button('play_history_offline').props.onPress()
  assert.equal(list().data.length, 0)
  await new Promise(setImmediate)
  const downloaded = list()
  assert.deepEqual(Array.from(downloaded.data, row => row.fileKind), ['play_history_downloaded', 'play_history_cached'])
  assert.deepEqual(Array.from(downloaded.data, row => row.track.id), ['x', 'p'])
  assert.equal(button('play_history_clear'), undefined)
  const selected = downloaded.renderItem({ item: downloaded.data[1], index: 1 })
  selected.props.onPress()
  button('play_all').props.onPress()
  assert.deepEqual(calls.slice(-2), [['play', 'x', 'p', 1], ['all', 'x', 'p']])
  assert.equal(queues.length, 2)
  assert.ok(queues.every(list => list.every(track => track.offlinePlayback)))
  assert.ok(entries.every(({ track }) => !track.offlinePlayback))
  selected.props.onMore()
  menu().onSelect(remove)
  assert.deepEqual(calls.at(-1), ['remove', 'p'])
  offline.clear()
  list().onRefresh()
  list()
  await new Promise(setImmediate)
  assert.ok(nodes(list().ListEmptyComponent).some(node => node.props?.children === 'play_history_offline_empty'))
})

test('安卓队列搜索保留原序号，普通、重复插播和下载歌曲会播放所点条目', async () => {
  const rows = loadTracks('src/components/player/PlayQueue/rows.ts', { '@/utils/filterTracks': trackSearch })
  const song = (id, name) => ({ id, name, singer: 'ARTIST', source: 'tx', meta: { albumName: 'November' } })
  const later = song('same', '夜曲')
  const downloaded = { id: 'task', progress: 100, metadata: { musicInfo: song('music', '夜曲') } }
  const tracks = [song('1', '今日'), downloaded]
  const playback = { playerListId: 'queue', playerPlayIndex: 0 }
  const current = { isTempPlay: true, musicInfo: later }
  const player = { playInfo: playback, playMusicInfo: current, tempPlayList: [10, 11].map(tempId => ({ tempId, musicInfo: later })) }
  const played = []
  let finish
  const events = { on() {}, off() {} }
  const h = harness('src/components/player/PlayQueue/index.tsx', {
    '@/components/MusicMultiAddModal': 'QueueSaveModal',
    './rows': rows, './DragRow': 'DragRow', '../PlayingWave': 'PlayingWave', '@/components/common/Input': 'Input', '@/components/SourceLogo': 'SourceLogo',
    '@/components/common/Button': 'Button', '@/components/common/BottomSheet': 'Sheet', '@/components/common/Text': 'Text',
    '@/components/common/Icon': { Icon: 'Icon' }, '@/lang': { useI18n: () => key => key }, '@/store/theme/hook': { useTheme: () => ({}) },
    'react-native': { View: 'View', FlatList: 'List', Keyboard: { dismiss() {} } },
    '@/store/player/hook': { useIsPlay: () => false, usePlayInfo: () => playback, usePlayMusicInfo: () => current },
    '@/store/player/state': player, '@/store/player/action': {}, '@/core/player/playInfo': { getList: () => tracks },
    '@/core/player/player': { playQueueIndex: at => { played.push(['list', at]) },
      playTempListByIndex: at => { played.push(['later', at]); return new Promise(resolve => { finish = resolve }) } },
    '@/core/player/session': { playbackSession: { subscribe() {} } }, '@/utils/tools': { createStyle: value => value },
  }, { global: { app_event: events, state_event: events } })
  h.render(); h.ref.current.show()
  nodes(h.render()).find(node => node.props?.accessibilityLabel === 'list_search').props.onPress()
  const search = query => nodes(h.render()).find(node => node.type === 'Input').props.onChangeText(query)
  const list = () => nodes(h.render()).find(node => node.type === 'List').props
  const row = (view, i) => view.renderItem({ item: view.data[i], index: i }).props.children[0].props
  search('artist 夜曲 novembER')
  let view = list()
  assert.deepEqual(Array.from(view.data, item => [item.kind, item.index, item.position]), [
    ['current', 0, 1], ['later', 0, 2], ['later', 1, 3], ['list', 1, 4],
  ])
  assert.equal(row(view, 0).isActive, true)
  row(view, 2).onPress()
  view = list()
  assert.equal(row(view, 2).busy, true)
  assert.equal(row(view, 1).busy, false)
  finish(); await new Promise(resolve => setImmediate(resolve))
  row(list(), 3).onPress()
  assert.deepEqual(played, [['later', 1], ['list', 1]])
  search('unmatched')
  assert.ok(nodes(list().ListEmptyComponent).some(node => node.type === 'Text' && node.props?.children === 'queue_search_empty'))
  h.render().props.onBack()
  assert.equal(list().data.length, 5)
  assert.equal(h.render().props.visible, true)
})

test('Android 隐藏弹窗卸载原生 Dialog，反复开关不保留可恢复的宿主', () => {
  const h = harness('src/components/common/Modal.tsx')
  let hides = 0
  const props = { onHide: () => hides++ }
  assert.equal(h.render(props), null)
  for (let i = 0; i < 5; i++) {
    h.ref.current.setVisible(true)
    assert.equal(h.render(props).type, 'NativeModal')
    h.ref.current.setVisible(false)
    assert.equal(h.render(props), null)
    h.ref.current.setVisible(false)
  }
  assert.equal(hides, 5)
})

test('临时面板进入后台或离开页面后关闭，回前台不重开；一般弹窗不强制清空', () => {
  const h = harness('src/components/common/Modal.tsx')
  const props = { transient: true }
  h.render(props); h.ref.current.setVisible(true); h.render(props)
  h.listeners.get('app')('background')
  assert.equal(h.render(props), null)
  h.listeners.get('app')('active')
  assert.equal(h.render(props), null)
  h.ref.current.setVisible(true); h.render(props)
  h.listeners.get('page')({ componentId: 'detail' })
  assert.equal(h.render(props), null)
  h.render({ transient: false })
  assert.equal(h.listeners.size, 0)
})

test('系统新返回与旧返回共用关闭回调，受控面板由父组件关闭，普通弹窗可再次打开', () => {
  const h = harness('src/components/common/Modal.tsx')
  h.render(); h.ref.current.setVisible(true)
  const native = h.render()
  const bridge = native.props.children.props.children.find(node => node?.type === 'ModalBackHandler')
  bridge.props.onBack()
  assert.equal(h.render(), null)
  h.ref.current.setVisible(true)
  assert.equal(h.render().type, 'NativeModal')
  let requests = 0
  const controlled = h.render({ keyHide: false, onRequestClose: () => requests++ })
  const controlledBridge = controlled.props.children.props.children.find(node => node?.type === 'ModalBackHandler')
  controlledBridge.props.onBack()
  assert.equal(requests, 1)
  assert.equal(h.render({ keyHide: false }).type, 'NativeModal')
})

test('播放设置关闭后清理子面板，不留下下一帧回调重开；再次打开仍正常', () => {
  const noop = () => null
  const h = harness('src/screens/PlayDetail/components/SettingPopup/index.tsx', {
    '@/components/common/Popup': 'Popup', '@/lang': { useI18n: () => key => key },
    './settings/SettingLyricProgress': noop, './settings/SettingWordLyric': noop, './settings/SettingVolume': noop, './settings/SettingPlaybackRate': noop,
    './settings/SettingLrcFontSize': noop, './settings/SettingLrcAlign': noop, './settings/SettingPlayQuality': noop,
    '@/components/player/PlayerStyleSelector': noop, '@/components/player/LyricFontSelector': noop,
  })
  assert.equal(h.render({}), null)
  h.ref.current.show()
  const open = h.render({})
  assert.equal(open.type, 'Popup')
  assert.equal(open.props.transient, true)
  open.props.onHide()
  assert.equal(h.render({}), null)
  h.ref.current.show()
  assert.equal(h.render({}).type, 'Popup')
})

test('播放按钮仅纵向扩张热区，默认保持原有对齐；沉浸页 opticalAlign 只校正播放三角的视觉重心', () => {
  const h = harness('src/components/player/TransportButton.tsx', {
    '@/components/common/Button': 'Button', '@/components/common/Icon': { Icon: 'Icon' },
    '@/store/theme/hook': { useTheme: () => ({ 'q-text-primary': '#fff', 'c-content-background': '#000' }) },
  })
  let presses = 0
  for (const size of [40, 44, 48, 56]) {
    for (const icon of ['prevMusic', 'play', 'pause', 'nextMusic']) {
      const classicBtn = h.render({ size, icon, label: icon, onPress: () => presses++ })
      assert.equal(classicBtn.props.hitSlop.left, 0)
      assert.equal(classicBtn.props.hitSlop.right, 0)
      assert.equal(classicBtn.props.pressRetentionOffset.left, 0)
      assert.equal(classicBtn.props.pressRetentionOffset.right, 0)
      const classicInner = nodes(classicBtn).filter(node => node.type === 'AnimatedView')[1]
      assert.equal(classicInner.props.style.transform.length, 1)
      const classicIcon = nodes(classicBtn).find(node => node.type === 'Icon')
      assert.equal(classicIcon.props.style?.marginLeft, icon === 'play' ? 2 : undefined)
      classicBtn.props.onPress()

      const immersiveBtn = h.render({ size, icon, label: icon, opticalAlign: true, onPress: () => presses++ })
      const immersiveInner = nodes(immersiveBtn).filter(node => node.type === 'AnimatedView')[1]
      const transform = immersiveInner.props.style.transform
      // 像素实测：仅播放三角需右移，其余字形本身居中，偏移会破坏整排对称
      if (icon === 'play') assert.ok(transform[0].translateX > 0 && transform.length === 2, 'play optical offset')
      else assert.equal(transform.length, 1, `${icon} 不应偏移`)
      const immersiveIcon = nodes(immersiveBtn).find(node => node.type === 'Icon')
      assert.equal(immersiveIcon.props.style, undefined)
      immersiveBtn.props.onPress()
    }
  }
  assert.equal(presses, 32)
})

test('Apple 沉浸主题提供高对比纯白已唱与半透明待唱色，且横滑半程与退回期间保持逐字激活', () => {
  const appearance = loadTracks('src/theme/playerAppearance.ts', {
    './themes': { buildActiveThemeColors: () => ({ id: 'black', isDark: true, 'bg-image': 'landingMoon.png', 'c-badge-primary': '#38bdf8' }) },
    './themes/themes': { default: [{ id: 'black' }] },
  })
  const base = { id: 'green', 'q-lyric-sung': '#1f6b52', 'q-lyric-pending': '#666666' }
  assert.equal(appearance.getPlayerTheme(base, 'classic'), base)
  const immersive = appearance.getPlayerTheme(base, 'immersive')
  assert.equal(immersive['q-lyric-sung'], '#ffffff')
  assert.equal(immersive['q-lyric-pending'], 'rgba(255,255,255,0.62)')
  assert.equal(immersive['bg-image'], undefined)
  assert.equal(immersive['c-badge-primary'], 'rgba(255,255,255,0.92)')

  const pager = harness('src/screens/PlayDetail/useLyricPager.ts')
  let state = pager.render(0)
  assert.equal(state.lyricVisible, false)
  state.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'dragging' } })
  state = pager.render(0)
  assert.equal(state.lyricVisible, true)
  state.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'settling' } })
  state = pager.render(0)
  assert.equal(state.lyricVisible, true)
  state.onPageScrollStateChanged({ nativeEvent: { pageScrollState: 'idle' } })
  assert.equal(pager.render(0).lyricVisible, false)
  assert.equal(pager.render(1).lyricVisible, true)
})

function lyricHarness({ current = () => 2, isVisible = () => true, motion = false, lineSubscription = () => {} } = {}) {
  const lines = [0, 1, 2, 3, 4].map(i => ({ time: i * 1000, text: `Line ${i}`, extendedLyrics: [`译文 ${i}`] }))
  const h = harness('src/screens/PlayDetail/Vertical/Lyric.tsx', {
    'react-native': {
      Animated: {
        View: 'AnimatedView', FlatList: 'FlatList',
        Value: class { setValue() {} },
        subtract: () => ({ interpolate: ({ outputRange }) => outputRange }),
        event: () => () => {},
      },
      View: 'View', Pressable: 'Pressable', PixelRatio: { getPixelSizeForLayoutSize: v => v },
      StyleSheet: { hairlineWidth: 0.5, absoluteFillObject: {} },
    },
    '../components/lyricSeek': { measuredLyricAt: () => 2 },
    '@/utils/lyricStatus': { isInstrumental: () => false },
    '../detailVisibility': { useDetailVisible: isVisible },
    '@/plugins/lyric': { getCurrentLyricLine: current, useLrcPlay: subscribe => { lineSubscription(subscribe); return { line: current() } }, useLrcSet: () => lines },
    '@/utils/tools': { createStyle: s => s },
    '@/store/theme/hook': { useTheme: () => ({ 'q-lyric-sung': '#ffffff', 'q-text-primary': '#ffffff', 'q-text-secondary': 'rgba(255,255,255,0.74)' }) },
    '@/store/setting/hook': { useSettingValue: key => ({ 'playDetail.vertical.style.lrcFontSize': 180, 'playDetail.style.align': 'left', 'playDetail.lyricEdgeFade': 15, 'playDetail.lyricDepth': 40 }[key] ?? true) },
    '@/store/player/hook': { usePlayerMusicInfo: () => ({ name: 'Song', lrc: '[00:00.00]Line 0', tlrc: '[00:00.00]译文 0', lxlrc: '' }) },
    '@/components/common/Text': 'Text', '@/components/common/Image': 'Image', '@/components/common/Button': 'Button',
    '@/components/common/Icon': { Icon: 'Icon' },
    '@/utils/pixelRatio': { setSpText: v => v },
    '@/utils/useMotion': { useInteractionMotion: () => motion },
    '@/lang': { useI18n: () => k => k },
    '@/core/common': { updateSetting: () => {} },
    '@/core/lyric': { toggleTranslation: () => {} },
    '../components/PlayLine': 'PlayLine',
    '@/utils/hooks/useAdaptiveLayout': () => ({ isCar: false }),
    '@/core/lyricFont': { getLyricFontFamily: () => undefined },
    '../components/LyricCopy': { default: () => null, copyLyricLine: () => {} },
    '../components/SongActions': { SongMetadata: () => null },
    '../components/TimedLyricText': { default: 'TimedLyricText', matchingWords: () => undefined, useTimedLines: () => new Map() },
  }, { global: { i18n: { t: k => k }, app_event: { on() {}, off() {}, setProgress() {} } }, clearTimeout, setTimeout })
  return { h, lines }
}

test('Apple 沉浸歌词分层提亮紧邻上下句原文与译文，同时保持更远行渐隐', () => {
  const { h, lines } = lyricHarness()
  const tree = h.render({ active: true, immersive: true })
  const flatList = nodes(tree).find(n => n.type === 'FlatList')
  const renderRow = index => {
    const el = flatList.props.renderItem({ item: lines[index], index })
    return el.type(el.props)
  }
  const distantPrev = renderRow(0)
  const adjacentPrev = renderRow(1)
  const currentRow = renderRow(2)
  const adjacentNext = renderRow(3)
  const distantNext = renderRow(4)

  const opacityOf = row => row.props.children.props.style.opacity
  const transColorOf = row => row.props.children.props.children[1][0].props.color

  assert.equal(opacityOf(currentRow), 1)
  assert.equal(opacityOf(adjacentPrev), 0.52)
  assert.equal(opacityOf(adjacentNext), 0.52)
  assert.equal(opacityOf(distantPrev), 0.18)
  assert.equal(opacityOf(distantNext), 0.18)
  assert.equal(transColorOf(currentRow), 'rgba(255,255,255,0.86)')
  assert.equal(transColorOf(adjacentNext), 'rgba(255,255,255,0.88)')
  assert.equal(transColorOf(distantNext), 'rgba(255,255,255,0.74)')
})

test('重新打开详情时在封面页预定位当前句，评论返回恢复定位，后续可见的逐句切换继续动画', () => {
  let line = 1, visible = true
  const subscriptions = [], scrolls = []
  const { h } = lyricHarness({ current: () => line, isVisible: () => visible, motion: true, lineSubscription: value => subscriptions.push(value) })
  const render = active => nodes(h.render({ active, immersive: true }))
  const tree = render(false)
  tree.find(n => n.type === 'FlatList').props.ref.current = { scrollToIndex: event => scrolls.push([event.index, event.animated]) }
  const layout = tree.find(n => n.props?.onLayout).props.onLayout
  layout({ nativeEvent: { layout: { height: 400 } } })
  render(false)
  assert.deepEqual(scrolls.at(-1), [1, false])
  line = 2
  render(false)
  assert.deepEqual(scrolls.at(-1), [2, false])
  render(true)
  assert.deepEqual(scrolls.at(-1), [2, false])
  visible = false
  layout({ nativeEvent: { layout: { height: 0 } } })
  const before = scrolls.length
  line = 3
  render(true)
  assert.equal(scrolls.length, before)
  visible = true
  render(true)
  assert.deepEqual(scrolls.at(-1), [3, false])
  line = 4
  render(true)
  assert.deepEqual(scrolls.at(-1), [4, true])
  assert.deepEqual(subscriptions, [true, true, true, true, false, true, true])
})

test('背景暂停后从原生相位按原方向续动，旧动画回调不会在评论界面重启', () => {
  let visible = true, position = 0
  const legs = []
  const h = harness('src/screens/PlayDetail/useArtworkMotion.ts', {
    'react-native': {
      Animated: {
        Value: class { stopAnimation(read) { read?.(position) } },
        timing: (_, config) => ({ start: done => legs.push({ ...config, done }) }),
      },
      Easing: { inOut: fn => fn, sin: x => x },
    },
    './detailVisibility': { useDetailVisible: () => visible },
    '@/store/player/hook': { useIsPlay: () => true },
    '@/utils/useMotion': { useMotion: () => true },
  })
  const render = () => h.render(true, 'default', 1000)
  render()
  assert.equal(legs[0].toValue, 1)
  legs[0].done({ finished: true })
  assert.equal(legs[1].toValue, 0)
  position = 0.4
  visible = false
  render()
  legs[1].done({ finished: true })
  assert.equal(legs.length, 2)
  visible = true
  render()
  assert.equal(legs[2].toValue, 0)
  assert.equal(legs[2].duration, 400)
})

test('播放详情实际进出评论和应用前后台共同决定可见性', () => {
  let pageEvents, updateApp
  const h = harness('src/screens/PlayDetail/detailVisibility.ts', {
    'react-native-navigation': { Navigation: { events: () => ({
      registerComponentListener(events, id) {
        assert.equal(id, 'player-instance')
        pageEvents = events
        return { remove() {} }
      },
    }) } },
    'react-native': { AppState: {
      currentState: 'active',
      addEventListener(_, update) { updateApp = update; return { remove() {} } },
    } },
  })
  const render = () => h.render('player-instance', 'useDetailScreenVisibility')
  assert.equal(render(), true)
  pageEvents.componentDidDisappear()
  assert.equal(render(), false)
  updateApp('background')
  pageEvents.componentWillAppear()
  assert.equal(render(), false)
  pageEvents.componentDidAppear()
  assert.equal(render(), false)
  updateApp('active')
  assert.equal(render(), true)
})

test('下载页搜索与状态筛选联动，进度刷新保留输入，播放和重试均限当前结果', async() => {
  const lang = require('../src/lang/zh-cn.json')
  const tasks = ['completed', 'error', 'run', 'waiting', 'completed', 'error'].map((status, id) => ({
    id: String(id), status, musicInfo: { name: 'Morning', singer: '甲', meta: { albumName: id < 4 ? '夏日' : '冬日' } },
  }))
  const calls = [], nav = []
  let update, back
  const ids = items => Array.from(items, task => task.id)
  const h = harness('src/screens/Home/Views/Download/index.tsx', {
    'react-native': { View: 'View', ScrollView: 'ScrollView', FlatList: 'List', Keyboard: { dismiss() {} }, StyleSheet: {} },
    '@/components/DownloadLocationEntry': 'Folder', '@/components/common/IconButton': 'IconButton',
    '@/components/common/Text': 'Text', '@/components/common/Input': 'Input', '@/components/common/Button': 'Button',
    '@/components/common/Icon': { Icon: 'Icon' }, '@/components/common/Badge': 'Badge', '@/components/TrackArtwork': 'Art',
    '@/components/player/PlayingWave': {}, '@/components/SourceLogo': 'Logo', '@/config/constant': {}, '@/utils': {},
    '@/store/player/hook': { useIsPlay: () => false, usePlayMusicInfo: () => ({}) },
    '@/store/theme/hook': { useTheme: () => ({}) }, '@/lang': { useI18n: () => key => lang[key] },
    '@/store/common/state': { navActiveId: 'download', componentIds: { home: 1 } },
    '@/core/common': { setNavActiveId: id => nav.push(id) }, '@/components/common/DockInset': { useDockInset: () => 0 },
    '@/utils/hooks/useBackHandler': { useBackHandler: fn => { back = fn } },
    '@/utils/tools': { createStyle: style => style }, '@/utils/filterTracks': trackSearch,
    '@/core/download/store': { getDownloadTasks: () => tasks, subscribeDownloadTasks: fn => { update = fn } },
    '@/core/download/play': { playAllDownloads: async rows => { calls.push(['play', ...ids(rows)]) } },
    '@/core/download/worker': { retryDownload: async rows => { calls.push(['retry', ...ids(rows)]) } },
  })
  const render = () => nodes(h.render())
  const list = () => render().find(n => n.type == 'List').props
  const input = () => render().find(n => n.type == 'Input')?.props
  const tabs = () => render().filter(n => n.props?.accessibilityRole == 'tab')
  const action = icon => render().find(n => n.type == 'Button' && nodes(n).some(item => item.props?.name == icon))
  render().find(n => n.type == 'IconButton' && n.props.name == 'search-2').props.onPress()
  input().onChangeText('MORN  甲 夏日')
  update(tasks.map(task => task.id == '2' ? { ...task, progress: 33 } : task))
  assert.equal(input().value, 'MORN  甲 夏日')
  assert.deepEqual(ids(list().data), ['0', '1', '2', '3'])
  assert.equal(list().data[2].progress, 33)
  assert.deepEqual(tabs().map(tab => tab.props.children.props.children.at(-1)), [4, 2, 1, 1])
  action('play-outline').props.onPress()
  action('available_updates').props.onPress()
  await new Promise(setImmediate)
  assert.deepEqual(calls, [['play', '0'], ['retry', '1']])
  tabs()[3].props.onPress()
  assert.deepEqual(ids(list().data), ['1'])
  assert.equal(action('play-outline'), undefined)
  input().onChangeText('未命中')
  assert.equal(list().data.length, 0)
  assert.equal(action('available_updates'), undefined)
  nodes(list().ListEmptyComponent).find(n => n.type == 'Button').props.onPress()
  assert.equal(input().value, '')
  assert.deepEqual(ids(list().data), ['1', '5'])
  assert.equal(back(), true)
  assert.equal(input(), undefined)
  assert.deepEqual(nav, [])
  assert.equal(back(), true)
  assert.deepEqual(nav, ['nav_love'])
})
