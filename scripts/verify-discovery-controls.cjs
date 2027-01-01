const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, dependencies = {}) {
  const context = { exports: {}, setTimeout, clearTimeout, AbortController, require: id => {
    if (!(id in dependencies)) throw new Error(`Unexpected dependency: ${id}`)
    return dependencies[id]
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, context)
  return context.exports
}

const { getDailyRefreshAction } = load('core/musicAccount/dailyPolicy.ts')
const turn = () => new Promise(resolve => setImmediate(resolve))
const loadDaily = (storage, getDailyRecommend) => load('core/musicAccount/daily.ts', {
  '@react-native-async-storage/async-storage': { default: storage },
  'react-native': { NativeModules: {} }, './cookies': {}, './kugou': {},
  './requests': { fail: msg => { throw Error(msg) } },
  '@/utils/musicSdk/tx/songList': {}, '@/utils/musicSdk/wy/songList': {}, '@/utils/musicSdk/kg/songList': {},
  '@/utils': {}, '@/core/dailyRecommend': { getDailyRecommend },
})

test('切换推荐平台按顺序保存，酷我冷启动只取本地精选，不要求登录，允许换一批', async () => {
  let saved = 'tx', complete
  const storage = {
    getItem: async () => saved,
    async setItem(_, value) {
      if (value === 'wy') await new Promise(resolve => { complete = resolve })
      saved = value
    },
  }
  const daily = loadDaily(storage)
  const pending = [daily.setDailyProvider('wy'), daily.setDailyProvider('kw')]
  const restored = daily.getDailyProvider()
  await turn()
  assert.equal(saved, 'tx')
  complete()
  await Promise.all(pending)
  assert.equal(await restored, 'kw')
  const calls = []
  const restarted = loadDaily(storage, async (provider, force) => { calls.push([provider, force]); return [{ id: 'kw_1' }] })
  assert.equal(await restarted.getDailyProvider(), 'kw')
  const result = await restarted.getAccountDaily('kw', true)
  assert.equal(result.kind, 'local')
  assert.equal(result.reason, '')
  assert.equal(getDailyRefreshAction(result), 'shuffle')
  const cancel = new AbortController()
  cancel.abort()
  await assert.rejects(restarted.getAccountDaily('kw', false, cancel.signal), /cancelled/)
  assert.deepEqual(calls, [['kw', true]])
})

test('酷我本地精选在结果不足时不混入其他来源，切走期间不再发起搜索', async () => {
  const calls = []
  const sdk = Object.fromEntries(['kw', 'tx', 'kg', 'wy', 'mg'].map(source => [source, {
    musicSearch: { search: async () => { calls.push(source); return { list: [{ id: source + '_1', source, name: '测试', singer: '歌手' }] } } },
  }]))
  const controller = new AbortController()
  let cancel = false
  const { getDailyRecommend } = load('core/dailyRecommend.ts', {
    '@/config/constant': { LIST_IDS: { LOVE: 'love' } },
    '@/core/hotSearch': { getList: async () => { if (cancel) controller.abort(); return [] } },
    '@/core/list': { getListMusics: async () => [{ id: 'tx_2', source: 'tx', singer: '歌手' }] },
    '@/utils': { toNewMusicInfo: v => v }, '@/utils/musicSdk': { default: sdk },
  })
  assert.deepEqual(Array.from(await getDailyRecommend('kw'), row => row.id), ['kw_1'])
  assert.ok(calls.length && calls.every(source => source === 'kw'))
  calls.length = 0
  cancel = true
  await assert.rejects(getDailyRecommend('kw', true, controller.signal), /cancelled/)
  assert.equal(calls.length, 0)
})

test('酷我歌单分区按最热/最新切换，低播放量数字可作为角标文本', async () => {
  const { createDiscoveryLoader } = load('utils/discoveryPlaylists.ts')
  const fetch = createDiscoveryLoader(async (source, sort) => ({
    list: [{ id: source + sort, name: '精选', play_count: 123 }], total: 1, limit: 36,
  }))
  for (const choice of ['hot', 'new']) {
    const { list } = await fetch('kw', choice, 1)
    assert.equal(list[0].id, 'kw' + choice)
    assert.equal(list[0].play_count, '123')
  }
})

const ui = {
  'react/jsx-runtime': require('react/jsx-runtime'),
  'react-native': { StyleSheet: { create: v => v, hairlineWidth: 1 }, View: 'View' },
  '@/components/common/Button': { default: 'Button' }, '@/components/SourceLogo': { default: 'Logo' },
  '@/lang': { useI18n: () => key => key }, '@/store/theme/hook': { useTheme: () => ({}) },
}

test('窄屏首页只列四个推荐源，账号入口按相同顺序另列 B 站', () => {
  const logos = load('screens/Home/Views/AccountLogos.tsx', ui).default()
  assert.deepEqual(Array.from(logos.props.children, el => el.props.source), ['tx', 'wy', 'kg', 'kw', 'bi'])
  const switcher = load('screens/Home/Views/Search/BlankView/DailyProviderSwitch.tsx', {
    ...ui, '@/core/musicAccount/daily': loadDaily({}),
  }).default
  let picked
  const { props } = switcher({ provider: 'tx', onChange: id => { picked = id } })
  const tabs = Array.from(props.children, tab => tab.props)
  assert.deepEqual(tabs.map(tab => tab.children.props.source), ['tx', 'wy', 'kg', 'kw'])
  const used = tabs.reduce((sum, tab) => sum + tab.style[0].width, 0) + props.style.gap * (tabs.length - 1)
  assert.ok(used <= 320 - 32 - 32 - 104 - 15, '320dp 的标题栏不裁切末尾图标')
  tabs[3].onPress()
  assert.equal(picked, 'kw')
})

test('冷启动和页面恢复的迟到偏好，以及旧日推结果，都不能覆盖手动切换的酷我', async t => {
  const React = require('react')
  const Renderer = require('react-shallow-renderer')
  const renderer = new Renderer()
  const restores = [], requests = [], verifications = []
  let mount, resume
  const Daily = load('screens/Home/Views/Search/BlankView/DailyRecommend.tsx', {
    ...ui,
    react: { ...React, useEffect: effect => { mount = effect } },
    'react-native': { ...ui['react-native'], FlatList: 'FlatList', Modal: 'Modal', SafeAreaView: 'SafeAreaView',
      AppState: { addEventListener: () => ({ remove() {} }) } },
    '@/components/common/Text': { default: 'Text' }, '@/components/common/Icon': { Icon: 'Icon' },
    '@/components/common/ModalBackHandler': { default: 'Back' }, '@/components/common/Skeleton': { default: 'Skeleton' },
    '@/components/player/FloatingPlayerDock': { default: 'Dock' }, '@/theme/ui': { Q_UI: { radius: { cover: 8 } } },
    '@/utils/tools': { createStyle: value => value }, '@/utils/hooks/useAdaptiveLayout': { default: () => ({ wide: false }) },
    '@/core/musicAccount': { verifyMusicAccountConnection: async id => { verifications.push(id); return true } },
    '@/core/musicAccount/dailyPolicy': { getDailyRefreshAction },
    '@/core/musicAccount/daily': {
      getDailyProvider: () => new Promise(resolve => { restores.push(resolve) }),
      setDailyProvider: async () => {},
      getAccountDaily: (provider, force, signal) => new Promise(resolve => { requests.push({ provider, signal, resolve }) }),
    },
    '@/navigation': { useNavigationComponentDidAppear: (_, handler) => { resume = handler } },
    '@/navigation/navigation': {}, '@/store/common/state': { default: { componentIds: {}, navActiveId: 'nav_discover' } },
    '@/core/player/player': {}, '@/core/player/selection': {},
    '@/store/player/hook': { useIsPlay: () => false, usePlayMusicInfo: () => ({}) },
    './DailySettings': { default: 'Settings' }, './DailyArtwork': { default: 'Cover' },
    './DailyProviderSwitch': { default: 'Switcher' }, './DiscoveryPlaylists': { default: 'Playlists' },
  }).default
  renderer.render(React.createElement(Daily))
  const cleanup = mount()
  t.after(() => { cleanup(); renderer.unmount() })
  function find(type, node = renderer.getRenderOutput()) {
    if (node?.type === type) return node.props
    for (const child of React.Children.toArray(node?.props?.children)) {
      const item = find(type, child)
      if (item) return item
    }
  }
  assert.equal(find('Playlists'), undefined)
  find('Switcher').onChange('wy')
  resume()
  find('Switcher').onChange('kw')
  for (const resolve of restores) resolve('tx')
  await turn()
  assert.deepEqual(requests.map(row => row.provider), ['wy', 'kw'])
  assert.deepEqual(verifications, ['wy'])
  assert.ok(requests[0].signal.aborted)
  for (const req of requests.reverse()) {
    req.resolve({ provider: req.provider, list: [{ id: req.provider }], kind: 'local', reason: '' })
    await turn()
  }
  assert.equal(find('Playlists').provider, 'kw')
  assert.equal(find('Cover').item.id, 'kw')
  assert.equal(find('Settings'), undefined)
})

test('三个平台返回的个人推荐均不显示换一批，QQ 雷达兜底也不伪装可随机刷新', () => {
  for (const kind of ['official_daily', 'radar', 'netease_daily', 'kugou_daily']) {
    for (const reason of ['', 'official_unavailable']) {
      assert.equal(getDailyRefreshAction({ kind, reason }), undefined)
    }
  }
  assert.equal(getDailyRefreshAction(), undefined, '加载完成前不显示错误的操作')
})

test('本地推荐可换一批，平台请求失败保留可恢复的重试操作', () => {
  assert.equal(getDailyRefreshAction({ kind: 'local', reason: 'login_required' }), 'shuffle')
  assert.equal(getDailyRefreshAction({ kind: 'local', reason: '' }), 'shuffle')
  for (const reason of ['unavailable', 'official_unavailable']) assert.equal(getDailyRefreshAction({ kind: 'local', reason }), 'retry')
})

test('新安装和旧设置合并均默认关闭液态玻璃，主动开启的偏好能保存', () => {
  const defaults = load('config/defaultSetting.ts')
  const settings = load('config/setting.ts', {
    '@/config/constant': {}, '@/config/defaultSetting': defaults, '@/plugins/storage': {},
    './migrateSetting': {}, '@/store/setting/state': { default: { setting: defaults.default } }, './migrate': {}, '@/utils/tools': {},
  })
  assert.equal(settings.updateSetting(null, true).setting['theme.liquidGlass'], false)
  const previous = { ...defaults.default, 'theme.performanceMode': false }
  delete previous['theme.liquidGlass']
  const upgraded = settings.updateSetting(previous, true).setting
  assert.equal(upgraded['theme.liquidGlass'], false)
  assert.equal(upgraded['theme.performanceMode'], false, '不顺带禁用封面和交互动效')
  assert.equal(settings.updateSetting({ ...upgraded, 'theme.liquidGlass': true }, true).setting['theme.liquidGlass'], true)
})
