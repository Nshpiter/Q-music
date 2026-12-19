const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const root=path.join(__dirname,'..')
const file=fs.existsSync(path.join(root,'src/utils/lyricStatus.ts'))?'src/utils/lyricStatus.ts':'src/common/utils/lyricStatus.ts'
const context={exports:{}}
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,context)
const {isInstrumental}=context.exports

const loadLyricModule = (rel, deps = {}) => {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, 'src/renderer', rel), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const ctx = { exports: {}, require: id => {
    if (!(id in deps)) throw Error('Missing lyric mock: ' + id)
    return deps[id]
  } }
  vm.runInNewContext(code, ctx)
  return ctx.exports
}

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
  const { findMatchedTranslation } = loadLyricModule('core/music/translation.ts', {
    '@renderer/utils/musicSdk/alignLyricExtras': loadLyricModule('utils/musicSdk/alignLyricExtras.js'),
    '@renderer/utils/musicSdk': { default: sdk },
    '@renderer/utils': { toOldMusicInfo: song => song, toNewMusicInfo: song => song },
    '@renderer/utils/ipc': { saveLyric: async(_, data) => { writes.push(data.tlyric) } },
    './utils': { getOtherSource: async() => { throw Error('offline') } },
    './translationMatch': loadLyricModule('core/music/translationMatch.ts'),
  })
  const partial = translations.slice(0, 6).join('\n')
  assert.equal(await findMatchedTranslation(track, info), partial)
  alternate = true
  assert.equal(await findMatchedTranslation({ ...track, id: 'wy_02' }, info), translations.join('\n'))
  assert.deepEqual(writes, [partial, translations.join('\n')])
})

test('#68 QQ 逐字缺行回退且暂停切换、重开桌面歌词都保留进度', async() => {
  const sdk = loadLyricModule('utils/musicSdk/tx/lyric.js', {
    '../alignLyricExtras': loadLyricModule('utils/musicSdk/alignLyricExtras.js'),
    '../../request': {}, './musicInfo': {},
    '@common/ipcNames': { WIN_MAIN_RENDERER_EVENT_NAME: {} },
    '@common/rendererIpc': { rendererInvoke: async(_, { lrc }) => ({ lyric: lrc }) },
  }).default
  const info = { id: 'tx_1' }
  const setting = { 'playDetail.isWordLyric': true }
  const mainLog = []
  const desktopLog = []
  const desktopLyrics = {}
  const mainPort = { postMessage: data => desktopPort.onmessage({ data }) }
  const desktopPort = { postMessage: data => mainPort.onmessage({ data }) }
  const attach = port => callback => callback({ event: { ports: [port] } })
  const main = loadLyricModule('core/lyric.ts', {
    '@common/utils/lyric-font-player': { default: class {
      setLyric(text) { mainLog.push(text) }
      play(time) { mainLog.push(time) }
      pause() { mainLog.push('paused') }
    } },
    '@renderer/plugins/player': { getCurrentTime: () => 3.5 },
    '@renderer/store/player/lyric': { lyric: { line: 1 } },
    '@renderer/store/player/state': { musicInfo: info, isPlay: { value: false } },
    '@renderer/store/player/action': {}, '@common/utils/vueTools': {},
    '@renderer/store/setting': { appSetting: setting },
    '@renderer/utils/ipc': { onNewDesktopLyricProcess: attach(mainPort) },
  })
  const desktop = loadLyricModule('../renderer-lyric/core/mainWindowChannel.ts', {
    '@lyric/utils/ipc': { onProvideMainWindowChannel: attach(desktopPort) },
    '@common/utils/vueTools': {}, '@lyric/store/lyric': { lyrics: desktopLyrics },
    '../store/action': { setMusicInfo() {}, setIsPlay(active) { assert.equal(active, false) } },
    './lyric': {
      setLyric() { desktopLog.push(desktopLyrics.lxlyric || desktopLyrics.lyric) },
      play(time) { desktopLog.push(time) }, pause() { desktopLog.push('paused') },
    },
  })
  const parse = async raw => {
    const { lyric, lxlyric } = await sdk.parseLyric(raw)
    Object.assign(info, { lrc: lyric, lxlrc: lxlyric })
  }
  await parse('[offset:12]\n[00:01.00]hello\n[00:03.00]goodbye')
  main.init()
  desktop.init()
  main.setLyric()
  assert.deepEqual(mainLog.slice(-3), [info.lrc, 3500, 'paused'])
  assert.deepEqual(desktopLog.slice(-3), mainLog.slice(-3))
  await parse('[1000,1200]hello(1000,1200)\n[3000,1500]goodbye')
  main.setLyric()
  assert.deepEqual(mainLog.slice(-3), ['[00:01.000]<0,1200>hello\n[00:03.000]goodbye', 3500, 'paused'])
  assert.deepEqual(desktopLog.slice(-3), mainLog.slice(-3))
  setting['playDetail.isWordLyric'] = false
  main.setLyric()
  assert.deepEqual(mainLog.slice(-3), [info.lrc, 3500, 'paused'])
  assert.deepEqual(desktopLog.slice(-3), mainLog.slice(-3))
  desktopLog.length = 0
  desktop.getInfo()
  assert.deepEqual(desktopLog, mainLog.slice(-3))
})

test('桌面歌词只在确实存在可展示的歌词时出现', () => {
 const available = (...lines) => context.exports.hasDisplayLyrics(lines.map(text => ({text})), 'Piano (Instrumental)')
 assert.equal(available(), false)
 assert.equal(available('  ', '暂无歌词，静静聆听~'), false)
 assert.equal(available('作曲：作者', '純音樂，請欣賞'), false)
 assert.equal(available('Instrumental', 'A real verse'), true)
})

test('明确纯音乐歌词标记兼容简繁体、平台长文案、制作信息和逐字时间戳',()=>{
 for(const lyric of [
 '[00:00.00]此歌曲为没有填词的纯音乐，请您欣赏',
 '[00:00.00]此歌曲為沒有填詞的純音樂，請您欣賞',
 '[ar:歌手]\n[00:00.00]作曲：作者\n[00:01.00]纯音乐，请欣赏',
 '[00:00.00]<0,100>纯音乐，请欣赏',
 '[00:00.00]Instrumental',
 '[00:00.00] 制作人 : July\n[00:01.00] 作曲 : July\n[00:02.00] 编曲 : July\n[00:05.00]纯音乐，请欣赏',
 ]) assert.equal(isInstrumental({lyric}),true,lyric)
})

test('明确版本标签覆盖空歌词占位；实际歌词和未知空响应不会伪装成纯音乐',()=>{
 for(const title of ['Piano (Instrumental)','【纯音乐】夜曲','Night - Instrumental','【Playlist】纯音乐｜治愈时刻']) assert.equal(isInstrumental({title,lyric:'暂无歌词'}),true,title)
 for(const lyric of ['', '暂无歌词', '加载失败', '[00:00]纯音乐，请欣赏\n[00:02]I miss you']) assert.equal(isInstrumental({title:'普通歌曲',lyric}),false)
 assert.equal(isInstrumental({title:'Night (Instrumental)',lyric:'[00:01]A real verse'}),false)
})
