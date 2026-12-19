const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const h = require('./verify-account-playlists.cjs')

const root = path.resolve(__dirname, '..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')
const background = h.load('theme/immersiveBackground.ts', { '@/config/defaultSetting': h.load('config/defaultSetting.ts', {}) })

test('#68 补译保留搜索方法接收者，部分补译可见且只缓存最终合并结果', async() => {
  const stamps = Array.from({ length: 10 }, (_, i) => '[00:0' + i + '.000]')
  const lyric = stamps.map((stamp, i) => stamp + 'foreign line ' + i).join('\n')
  const translations = stamps.map((stamp, i) => stamp + '译文' + i)
  const track = { id: 'wy_01', source: 'wy', name: 'Example', singer: 'Test', interval: '3:30' }
  const info = { lyric, tlyric: translations[0], retrySourceTranslation: true }
  const writes = []
  let alternate = false
  const sdk = {
    wy: { getLyric: () => ({ promise: Promise.resolve({ lyric, tlyric: translations.slice(0, 6).join('\n') }) }) },
    tx: {
      musicSearch: {
        getList() { return alternate ? [{ ...track, source: 'tx', id: 'tx_01' }] : [] },
        async search() { return { list: this.getList() } },
      },
      getLyric: () => ({ promise: Promise.resolve({ lyric, tlyric: translations.slice(6).join('\n') }) }),
    },
  }
  const { findMatchedTranslation } = h.load('core/music/online.ts', {
    '@/utils/musicSdk/alignLyricExtras': h.load('utils/musicSdk/alignLyricExtras.js', {}),
    '@/utils/musicSdk': { default: sdk },
    '@/utils': { toOldMusicInfo: song => song, toNewMusicInfo: song => song },
    '@/utils/data': { saveLyric: async(_, data) => { writes.push(data.tlyric) } },
    './utils': { getOtherSource: async() => { throw Error('offline') } },
    './userApiFallback': {}, '@/utils/musicRequest': {}, '@/utils/message': {},
    '@/utils/musicSdk/bi': {}, '@/core/list': {}, '@/store/setting/state': {},
  })
  const partial = translations.slice(0, 6).join('\n')
  assert.equal(await findMatchedTranslation(track, info), partial)
  alternate = true
  assert.equal(await findMatchedTranslation({ ...track, id: 'wy_02' }, info), translations.join('\n'))
  assert.deepEqual(writes, [partial, translations.join('\n')])
})

const loadTsx = (rel, deps) => {
  const code = ts.transpileModule(read(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const mod = { exports: {} }
  vm.runInNewContext(code, {
    exports: mod.exports,
    module: mod,
    require: id => {
      if (!(id in deps)) throw new Error('Missing mock: ' + id)
      return deps[id]
    },
  })
  return mod.exports
}

test('#69 沉浸模式背景模糊可调、构图不放大裁切，且前后台切换不重建原生变换节点', () => {
  const source = read('src/screens/PlayDetail/Vertical/ImmersivePlayBg.tsx')
  assert.doesNotMatch(source, /MIN_BLUR_RADIUS\s*=\s*48/, '不得强制把沉浸背景模糊锁死在 >= 48')
  assert.doesNotMatch(source, /outputRange:\s*\[\s*1\.72\s*,\s*1\.82\s*\]/, '不得把前台封面过度放大到 1.72–1.82 倍')
  assert.match(source, /useSettingValue\('playDetail\.immersiveBgBlur'\)/)

  // 检验 1.06–1.11 倍缩放配合 0..8 / 0..-8 位移在极细长竖屏 (320x780) 与横屏 (780x320) 下都完整覆盖四角
  for (const [w, hPx] of [[320, 780], [390, 844], [780, 320], [1024, 768]]) {
    const needX = 1 + (2 * 8) / w
    const needY = 1 + (2 * 8) / hPx
    assert.ok(1.11 >= Math.max(needX, needY), `${w}x${hPx} 视口四角必须被 1.11 倍背景完整覆盖`)
  }

  // 渲染测试：验证 blurRadius 跟随配置、以及前后台切换时 motionStyle 引用保持稳定（避免 restoreDefaultValues 跳变）
  const memos = []
  let memoIndex = 0
  const refs = []
  let refIndex = 0
  let blurSetting = 35
  const driftObj = {
    interpolate: cfg => ({ __interp: cfg }),
  }
  const fakeReact = {
    memo: fn => fn,
    useEffect: () => {},
    useRef: init => {
      if (refIndex >= refs.length) refs.push({ current: init })
      return refs[refIndex++]
    },
    useMemo: (factory, deps) => {
      const idx = memoIndex++
      const prev = memos[idx]
      if (prev && prev.deps.length === deps.length && prev.deps.every((d, i) => Object.is(d, deps[i]))) {
        return prev.value
      }
      const value = factory()
      memos[idx] = { deps, value }
      return value
    },
  }
  const createElement = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() })
  const mod = loadTsx('src/screens/PlayDetail/Vertical/ImmersivePlayBg.tsx', {
    '@/theme/immersiveBackground': background,
    react: { ...fakeReact, createElement },
    'react/jsx-runtime': { jsx: (t, p) => createElement(t, p), jsxs: (t, p) => createElement(t, p), Fragment: 'Fragment' },
    'react-native': {
      Animated: {
        Value: class { constructor(v) { this.v = v } setValue() {} interpolate(cfg) { return { __interp: cfg } } },
        timing: () => ({ start() {}, stop() {} }),
        View: 'AnimatedView',
      },
      StyleSheet: { create: s => s, absoluteFillObject: {} },
      View: 'View',
    },
    '@/components/common/ImageBackground': { __esModule: true, default: 'ImageBackground' },
    '@/components/common/Image': { defaultHeaders: {} },
    '@/store/player/hook': { usePlayerMusicInfo: () => ({ pic: 'https://example.com/cover.jpg' }) },
    '@/store/setting/hook': {
      useSettingValue: key => {
        if (key === 'theme.performanceMode') return false
        if (key === 'playDetail.lyricDimming') return 0
        if (key === 'playDetail.immersiveBgBlur') return blurSetting
        return undefined
      },
    },
    '@/store/theme/hook': { useTheme: () => ({ 'q-playdetail-bg': '#111' }) },
    '../useArtworkMotion': { default: () => ({ drift: driftObj, moving: true }) },
    '@/utils/useMotion': { useMotion: () => true },
    '@/utils/nativeModules/utils': { refreshGestureBarColor: () => {} },
  })

  assert.equal(background.getImmersiveBlurRadius(0), 0)
  assert.equal(background.getImmersiveBlurRadius(35), 18)
  assert.equal(background.getImmersiveBlurRadius(100), 50)
  assert.equal(background.getImmersiveBlurRadius(-10), 0)
  assert.equal(background.getImmersiveBlurRadius(200), 50)
  assert.equal(background.getImmersiveBlurRadius(NaN), 18)

  const renderTree = () => {
    memoIndex = 0
    refIndex = 0
    return mod.default({ lyricActive: true })
  }
  const findAll = (node, pred, acc = []) => {
    if (!node || typeof node !== 'object') return acc
    if (pred(node)) acc.push(node)
    const ch = Array.isArray(node.props?.children) ? node.props.children : (node.props?.children ? [node.props.children] : [])
    for (const c of [...ch, ...(node.children ?? [])]) findAll(c, pred, acc)
    return acc
  }

  const first = renderTree()
  const firstImg = findAll(first, n => n.type === 'ImageBackground')[0]
  assert.equal(firstImg.props.blurRadius, 18)
  const firstMotion = findAll(first, n => n.type === 'AnimatedView')[1]
  assert.deepEqual(Array.from(firstMotion.props.style[1].transform, t => Object.keys(t)[0]), ['translateX', 'translateY', 'scale'])
  assert.equal(firstMotion.props.style[1].transform[0].translateX.__interp.outputRange[0], 0, '静止/起始相位保持正中')
  assert.equal(firstMotion.props.style[1].transform[1].translateY.__interp.outputRange[0], 0, '静止/起始相位保持正中')

  // 模拟切后台触发重新渲染：motionStyle 引用必须不变，防止原生端 detach 并重置为 scale=1
  const second = renderTree()
  const secondMotion = findAll(second, n => n.type === 'AnimatedView')[1]
  assert.equal(secondMotion.props.style, firstMotion.props.style, '重渲染后原生 transform 样式引用应保持稳定')

  // 用户调整模糊度为 0% 与 100% 时立即反映到 blurRadius
  blurSetting = 0
  assert.equal(findAll(renderTree(), n => n.type === 'ImageBackground')[0].props.blurRadius, 0)
  blurSetting = 100
  assert.equal(findAll(renderTree(), n => n.type === 'ImageBackground')[0].props.blurRadius, 50)
})

test('#69 流畅模式隐藏背景与无效滑块，恢复后沿用原有模糊值和本地封面', () => {
  const settings = { 'playDetail.style.layout': 'immersive', 'playDetail.immersiveBgBlur': 60, 'theme.performanceMode': false }
  const jsx = (type, props) => typeof type === 'function' ? type(props) : { type, props }
  const render = loadTsx('src/components/player/PlayerStyleSelector.tsx', {
    react: { useState: value => [value, () => {}] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', Image: 'Image', StyleSheet: { create: s => s } },
    '@/components/common/Button': { default: 'Button' },
    '@/components/common/Text': { default: 'Text' },
    '@/components/common/Image': { default: 'Artwork', defaultHeaders: {} },
    '@/components/common/Slider': { default: 'Slider' },
    '@/components/common/Icon': { Icon: 'Icon' },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/store/setting/hook': { useSettingValue: key => settings[key] },
    '@/store/player/hook': { usePlayerMusicInfo: () => ({ pic: '/music/album.jpg' }) },
    '@/core/common': { updateSetting: patch => Object.assign(settings, patch) },
    '@/lang': { useI18n: () => key => key },
    '@/theme/immersiveBackground': background,
  }).default
  function nodes(node) {
    if (Array.isArray(node)) return node.flatMap(nodes)
    if (!node?.props) return []
    return [node, ...nodes(node.props.children)]
  }
  const control = type => nodes(render()).find(n => n.type === type)?.props
  assert.equal(control('Image').source.uri, 'file:///music/album.jpg')
  assert.equal(control('Image').blurRadius, 30)
  control('Slider').onSlidingComplete(80)
  settings['theme.performanceMode'] = true
  assert.equal(control('Image'), undefined)
  assert.equal(control('Slider'), undefined)
  settings['theme.performanceMode'] = false
  assert.equal(control('Slider').value, 80)
  assert.equal(control('Image').blurRadius, 40)
})

test('#68 逐字高亮/按句高亮开关默认开启且在竖屏/横屏歌词页与云配置中生效', () => {
  const defaults = h.load('config/defaultSetting.ts', {}).default
  assert.equal(defaults['playDetail.isWordLyric'], true)
  assert.equal(defaults['playDetail.immersiveBgBlur'], 35)

  const snapshot = require('./load-pure-module.cjs')('src/utils/cloudSnapshot.ts')
  const restored = snapshot.portableSettings({
    'playDetail.isWordLyric': false,
    'playDetail.immersiveBgBlur': 25,
  }, defaults)
  assert.equal(restored['playDetail.isWordLyric'], false)
  assert.equal(restored['playDetail.immersiveBgBlur'], 25)
  assert.equal(snapshot.portableSettings({ 'playDetail.immersiveBgBlur': 150 }, defaults)['playDetail.immersiveBgBlur'], undefined)

  const verticalLyric = read('src/screens/PlayDetail/Vertical/Lyric.tsx')
  const horizontalLyric = read('src/screens/PlayDetail/Horizontal/Lyric.tsx')
  assert.match(verticalLyric, /useSettingValue\('playDetail\.isWordLyric'\)/)
  assert.match(verticalLyric, /isWordLyric && lyricVisible && index === line \? matchingWords/)
  assert.match(horizontalLyric, /useSettingValue\('playDetail\.isWordLyric'\)/)
  assert.match(horizontalLyric, /isWordLyric && index === line \? matchingWords/)
})

test('#68 外文歌逐字歌词解析：处理 (0,0) 标点/空格、前导文本、尾随标点、NFKC 重音与重时间戳', async() => {
  const { parseLyricWords, indexTimedLines, matchingWords } = require('./load-pure-module.cjs')('src/utils/wordLyric.ts')

  // 外文歌常见 (0,0) 标点/空格：不再抢亮于 t=0，也不导致整句退化为按句亮
  const spanish = parseLyricWords('<0,500>bésame<0,0>, <500,500>bésame<0,0> <1000,700>mucho<0,0>,')
  assert.equal(spanish.map(w => w.text).join(''), 'bésame, bésame mucho,')
  assert.equal(spanish[1].text, ', ')
  assert.equal(spanish[1].start, 500)
  assert.equal(spanish[1].end, 500)
  assert.equal(spanish[3].text, ' ')
  assert.equal(spanish[3].start, 1000)
  assert.equal(spanish[5].text, ',')
  assert.equal(spanish[5].start, 1700)

  // 外侧多余空白裁剪与 NFKC（NFC/NFD 重音等价）
  const nfdLine = parseLyricWords('<0,0> <100,400>be\u0301same <500,500>mucho ')
  assert.equal(nfdLine.map(w => w.text).join(''), 'be\u0301same mucho')
  const indexed = indexTimedLines([
    { time: 41000, text: '<100,400>be\u0301same <500,500>mucho' },
    { time: 41000, text: '<0,300>second <300,400>voice' },
  ])
  assert.ok(matchingWords(indexed, { time: 41000, text: 'bésame mucho' }), 'NFC 与 NFD 重音字母应能正常匹配')
  assert.ok(matchingWords(indexed, { time: 41020, text: 'bésame mucho' }), '50ms 内的时间戳舍入差异应能匹配')
  assert.ok(matchingWords(indexed, { time: 41000, text: 'second voice' }), '相同时间戳的多行逐字歌词不互相覆盖')

  // 容忍外文歌音节间 ≤80ms 的轻微打轴抖动，避免整句退化为按句亮
  const jitter = parseLyricWords('<0,500>bésame<500,100>, <480,600>mucho')
  assert.equal(jitter.length, 3)
  assert.equal(jitter[2].start, 500)
  assert.equal(jitter[2].end, 1080)

  // 真正乱序的歌词词时间仍应被拒绝，回退按句显示
  assert.equal(parseLyricWords('<300,20>后<100,20>前').length, 0)

  // 同时间戳被 lrc-file-parser 折叠进 extendedLyrics 的第二轨逐字歌词也能被索引
  const dupIndexed = indexTimedLines([
    { time: 41000, text: '<0,400>lead', extendedLyrics: ['<0,400>backing'] },
  ])
  assert.ok(matchingWords(dupIndexed, { time: 41000, text: 'backing' }))

  // 网易云 YRC 解析：保留前导非计时文本 + (0,0,0) 标点归并 + 句首超前起唱裁齐时长
  const alignment = h.load('utils/musicSdk/alignLyricExtras.js', {})
  const wy = h.load('utils/musicSdk/wy/lyric.js', {
    '../alignLyricExtras': alignment,
    './utils/crypto': { eapi: () => ({}) },
    '../../request': {
      httpFetch: () => ({
        promise: Promise.resolve({
          body: {
            code: 200,
            yrc: { lyric: '[41000,3000](Chorus) (40800,500,0)bésame(0,0,0), (41500,600,0)mucho' },
            tlyric: { lyric: '[00:41.00]吻我' },
          },
        }),
      }),
    },
  })
  const wyInfo = await wy.default('wy_foreign').promise
  assert.equal(wyInfo.lyric.trim(), '[00:41.000](Chorus) bésame, mucho')
  assert.equal(wyInfo.lxlyric, '[00:41.000]<0,0>(Chorus) <0,300>bésame<300,0>, <500,600>mucho')

  // QQ QRC 解析：保留 [offset:]、(0,0) 标点归并、尾随标点独立标记
  const tx = h.load('utils/musicSdk/tx/lyric.js', {
    '../alignLyricExtras': alignment,
    '@/utils/nativeModules/crypto': {},
    '../../index': { b64DecodeUnicode: v => Buffer.from(v, 'base64').toString(), decodeName: v => v },
    '../../request': {
      httpFetch: () => ({
        promise: Promise.resolve({
          body: {
            req: {
              code: 0,
              data: {
                lyric: Buffer.from('[offset:200]\n[41000,3000]bésame(41000,500),(0,0) (0,0)mucho(41500,600)!').toString('base64'),
                trans: Buffer.from('[41000,3000]//').toString('base64'),
              },
            },
          },
        }),
      }),
    },
  })
  const txInfo = await tx.default.getLyric('tx_foreign').promise
  assert.match(txInfo.lxlyric, /^\[offset:200\]/)
  assert.match(txInfo.lxlyric, /\[0:41\.000\]<0,500>bésame<500,0>,<500,0> <500,600>mucho<1100,0>!/)
  assert.equal(txInfo.tlyric, '', 'QQ 的 // 占位符不应被当作有效译文')
})

test('#68 TimedLyricManager 原生绘制保护折行选区边界、零宽 NaN 防护与测量失败降级', () => {
  const java = read('android/app/src/main/java/cn/toside/music/mobile/lyric/TimedLyricManager.java')
  assert.match(java, /getLineVisibleEnd\(line\)/, '应跳过折行处末尾不可见空格')
  assert.match(java, /visibleEnd == lineEnd && line < lineCount - 1/, '应避免在非末行折行边界调用跨行 getSelectionPath')
  assert.match(java, /if \(width <= 0f\) continue;/, '零宽度片段不得参与除法产生 NaN')
  assert.match(java, /piece\.end > piece\.start/, '渲染插值前必须校验 duration > 0')
  assert.match(java, /if \(measurementFailed\)/, '测量失败应降级为整句高亮，避免激活行保持未唱暗色')
  assert.match(java, /clock != null && clock\.size\(\) >= 2/, '应校验原生 clock 数组长度')
})

test('#68 歌词时钟在音频缓冲与漂移 >180ms 时自动校准，轻微抖动不打断逐字渲染', async() => {
  let now = 1000
  const lrcParserCode = fs.readFileSync(path.join(root, 'node_modules/lrc-file-parser/dist/lrc-file-parser.js'), 'utf8')
  const parserMod = { exports: {} }
  vm.runInNewContext(lrcParserCode, {
    module: parserMod,
    exports: parserMod.exports,
    performance: { now: () => now },
    setTimeout: () => 1,
    clearTimeout: () => {},
    window: { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, clearTimeout: () => {} },
    Date,
    Math,
    Number,
    RegExp,
    Object,
  })
  const lrcPlugin = (() => {
    const code = ts.transpileModule(read('src/plugins/lyric.ts'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const mod = { exports: {} }
    vm.runInNewContext(code, {
      exports: mod.exports,
      module: mod,
      performance: { now: () => now },
      Math,
      Number,
      Set,
      require: id => {
        if (id === 'react') return { useEffect: () => {}, useState: v => [v, () => {}] }
        if (id === 'lrc-file-parser') return { __esModule: true, default: parserMod.exports }
        throw new Error('Unexpected dep: ' + id)
      },
    })
    return mod.exports
  })()
  await lrcPlugin.init()
  lrcPlugin.setLyric('[00:05.000]Bésame mucho\n[00:10.000]La última vez')
  let notifications = 0
  const off = lrcPlugin.observeLyricClock(() => { notifications++ })
  lrcPlugin.play(5000)
  assert.equal(notifications, 1)

  now = 5500 // mediaTime = 5000 + 4500 = 9500
  // 80ms 轻微抖动不重锚
  assert.equal(lrcPlugin.syncClock(9580), false)
  assert.equal(notifications, 1)
  // 缓冲导致音频滞后 600ms -> 立即重锚并通知 QTimedLyric
  assert.equal(lrcPlugin.syncClock(8900), true)
  assert.equal(notifications, 2)
  assert.equal(lrcPlugin.lyricClock().time, 8900)
  off()

  const initLyric = read('src/core/init/player/lyric.ts')
  assert.match(initLyric, /on\('playerWaiting',\s*pause\)/)
  assert.match(initLyric, /on\('playerPlaying',\s*play\)/)
})

test('#68 QQ 音乐小众外文歌缺译、// 占位与翻译不完全时跨平台补全并保留已有有效译文', async() => {
  const alignment = h.load('utils/musicSdk/alignLyricExtras.js', {})

  const foreignLyric = [
    '[00:05.00]Bésame, bésame mucho',
    '[00:10.00]Como si fuera esta noche',
    '[00:15.00]La última vez',
    '[00:20.00]Hey',
    '[00:25.00]Que tengo miedo a perderte',
    '[00:30.00]Perderte después',
  ].join('\n')

  // QQ 只返回 // 占位 -> 过滤后覆盖率为 0，需要补全
  const slashOnly = '[00:05.00]//\n[00:10.00]//\n[00:15.00]//'
  assert.equal(alignment.alignTranslation(foreignLyric, slashOnly), '')
  assert.equal(alignment.needsTranslationSupplement(foreignLyric, slashOnly), true)

  // QQ 只翻译了前 2 句（33% < 72%）-> 判定为不完全，需要跨平台补全
  const partialQQ = '[00:05.00]吻我，深深吻我（QQ保留）\n[00:10.00]就好像今晚是最后一次'
  assert.equal(alignment.needsTranslationSupplement(foreignLyric, partialQQ), true)

  // 网易云标题不带重音且无版本后缀，且含完整译文（包含短句 "Hey" 与轻微 60ms 译文偏移）
  const wyLyric = [
    '[00:07.00]Bésame, bésame mucho',
    '[00:12.00]Como si fuera esta noche',
    '[00:17.00]La última vez',
    '[00:22.00]Hey',
    '[00:27.00]Que tengo miedo a perderte',
    '[00:32.00]Perderte después',
  ].join('\n')
  const wyTrans = [
    '[00:07.00]吻我，深深地吻我吧',
    '[00:12.06]仿佛今夜是最后一次',
    '[00:17.00]最后一次',
    '[00:22.00]嘿',
    '[00:27.00]因为我害怕失去你',
    '[00:32.00]之后再也见不到你',
  ].join('\n')

  let saved
  const online = h.load('core/music/online.ts', {
    './userApiFallback': {},
    '@/utils/musicRequest': {},
    '@/utils/message': {},
    '@/utils/musicSdk/alignLyricExtras': alignment,
    '@/utils/musicSdk/bi': { bilibiliClient: {} },
    '@/utils/data': { saveLyric: async(...args) => { saved = args } },
    '@/core/list': {},
    '@/store/setting/state': { default: { setting: {} } },
    './utils': { getOtherSource: async() => [] },
    '@/utils/musicSdk': {
      default: {
        wy: {
          musicSearch: {
            search: async(keyword) => ({
              // 模拟仅按歌名搜不到小众曲目，带歌手名才命中
              list: keyword.includes('Andrea')
                ? [{ id: 'wy_bm', source: 'wy', name: 'Besame Mucho', singer: 'Andrea Bocelli', interval: '04:01' }]
                : [],
            }),
          },
          getLyric: () => ({ promise: Promise.resolve({ lyric: wyLyric, tlyric: wyTrans }) }),
        },
      },
    },
    '@/utils': { toOldMusicInfo: item => item, toNewMusicInfo: item => item },
  })

  const qqTrack = {
    id: 'tx_besame',
    source: 'tx',
    name: 'Bésame Mucho - Remastered 2020 (《测试》插曲)',
    singer: 'Andrea Bocelli',
    interval: '04:00',
  }
  const merged = await online.findMatchedTranslation(qqTrack, {
    lyric: foreignLyric,
    tlyric: partialQQ,
    rawlrcInfo: { lyric: foreignLyric, tlyric: partialQQ },
  })

  assert.match(merged, /\[00:05\.00\]吻我，深深吻我（QQ保留）/, '补全不完整译文时应保留 QQ 原有有效译文')
  assert.match(merged, /\[00:15\.00\]最后一次/, '缺失行应由网易云译文补全')
  assert.match(merged, /\[00:20\.00\]嘿/, '短句外文歌词应按中位时间偏移补全')
  assert.match(merged, /\[00:25\.00\]因为我害怕失去你/)
  assert.match(merged, /\[00:30\.00\]之后再也见不到你/)
  assert.equal(merged.split('\n').length, 6)
  assert.equal(saved[1].tlyric, merged)
})
