const assert = require('node:assert/strict')
const h = require('./verify-account-playlists.cjs')

const alignment = h.load('utils/musicSdk/alignLyricExtras.js', {})
const load = (file, deps) => h.load(file, { './userApiFallback': {}, '@/utils/musicRequest': {}, '@/utils/message': {}, '../alignLyricExtras': alignment, '@/utils/musicSdk/alignLyricExtras': alignment, ...deps })

const lines = (text, shift = 0) => Array.from({ length: 5 }, (_, index) => `[00:${String(index * 5 + shift).padStart(2, '0')}.00]${text}`).join('\n')
let saved
const source = { id: 'tx_mid1', source: 'tx', name: 'SAKURA (樱花)', singer: '生物股长', interval: '5:54' }
const matching = { id: 'wy_1', source: 'wy', name: 'SAKURA', singer: 'いきものがかり', interval: '5:56' }
let candidates = [matching]
let searchCandidates
let translation = lines('中文译文', 3)
let alternateLyric = lines('さくらひらひら', 3)
const online = load('core/music/online.ts', {
  '@/utils/musicSdk/bi': { bilibiliClient: {} },
  '@/utils/data': { saveLyric: async(...args) => { saved = args } },
  '@/core/list': {},
  '@/store/setting/state': { default: { setting: {} } },
  './utils': { getOtherSource: async() => candidates },
  '@/utils/musicSdk': {
    default: {
      wy: {
        musicSearch: { search: async() => ({ list: searchCandidates ?? candidates }) },
        getLyric: () => ({ promise: Promise.resolve({ lyric: alternateLyric, tlyric: translation }) }),
      },
    },
  },
  '@/utils': { toOldMusicInfo: item => item, toNewMusicInfo: item => item },
})
const lyric = { lyric: lines('さくらひらひら'), tlyric: '', rawlrcInfo: { lyric: lines('さくらひらひら') } }

async function main() {
  assert.equal(await online.findMatchedTranslation(source, lyric), lines('中文译文'))
  assert.equal(saved[0], source)
  assert.equal(saved[1].tlyric, lines('中文译文'))
  candidates = [{ ...matching, name: 'Different Song' }]
  assert.equal(await online.findMatchedTranslation({ ...source, id: 'tx_mid2' }, lyric), '')
  candidates = [matching]
  alternateLyric = lines('另一首歌', 3)
  assert.equal(await online.findMatchedTranslation({ ...source, id: 'tx_mid3' }, lyric), '')
  alternateLyric = lines('さくらひらひら', 3)
  assert.equal(await online.findMatchedTranslation({ ...source, id: 'tx_mid4' }, { ...lyric, tlyric: lines('已有译文') }), '')

  const splitLyric = {
    ...lyric,
    lyric: '[00:01.70]さくら ひらひら\n[00:05.00]舞い降りて落ちて\n[00:08.12]揺れる 想いのたけを 抱きしめた\n[00:14.42]君と 春に 願いし あの夢は\n[00:21.15]今も見えているよ',
  }
  alternateLyric = '[00:01.70]さくら ひらひら 舞い降りて落ちて\n[00:08.12]揺れる 想いのたけを 抱きしめた\n[00:14.42]君と 春に 願いし あの夢は\n[00:21.15]今も見えているよ'
  translation = '[00:01.70]樱花，一片一片飞舞落下\n[00:08.12]摇动拥抱我的思绪\n[00:14.42]和你在春天相遇的那个梦\n[00:21.15]现在仍清晰可见'
  const aligned = await online.findMatchedTranslation({ ...source, id: 'tx_sakura' }, splitLyric)
  assert.match(aligned, /^\[00:01.70\]樱花，一片一片飞舞落下/)
  assert.equal(aligned.split('\n').length, 4, '拆行不重复显示同一译文')
  assert.doesNotMatch(aligned, /\[00:05.00\]/)

  searchCandidates = []
  alternateLyric = lines('さくらひらひら', 3)
  translation = lines('中文译文', 3)
  assert.equal(await online.findMatchedTranslation({ ...source, id: 'tx_fallback' }, { ...lyric, lyric: lines('さくらひらひろ') }), lines('中文译文'))

  const original = '[00:00.075]First\n[00:01.500]Second\n[00:01.650]Third'
  const chinese = '[00:01.000]一起回家！\n[00:03.000]Come with me'
  const repeated = '[00:01.000]一起 回家\n[00:03.000]跟我走'
  assert.equal(alignment.alignTranslation(chinese, repeated), '[00:03.000]跟我走')
  assert.equal(alignment.alignTranslation(chinese, repeated, '[00:01.000]Go home together'), '[00:01.000]Go home together\n[00:03.000]跟我走')
  assert.equal(alignment.needsTranslation('[ar:Example]\n[00:00.000]作曲：Composer\n[00:01.000]风起了'), false)
  const precise = '[00:00.08]甲\n[00:01.57]不能猜\n[00:01.65]丙'
  const regular = '[00:00.075]重复\n[00:01.50]乙'
  assert.equal(alignment.alignLyricExtras(original, precise, regular), '[00:00.075]甲\n[00:01.500]乙\n[00:01.650]丙')
  assert.equal(alignment.alignLyricExtras(original, '[00:01.50]  \n[by:author]'), '')
  assert.equal(alignment.alignLyricExtras(original, '[00:00.075][00:01.500]合唱'), '[00:00.075]合唱\n[00:01.500]合唱')

  const wy = load('utils/musicSdk/wy/lyric.js', {
    '../../request': {
      httpFetch: () => ({
        promise: Promise.resolve({
          body: {
            code: 200,
            lrc: { lyric: '[00:01.00]Hello world' },
            yrc: { lyric: '[1000,2000](1000,2000,0)Hello world' },
            tlyric: { lyric: '[00:01.00]你好世界' },
          },
        }),
      }),
    },
    './utils/crypto': { eapi: () => ({}) },
  })
  assert.match((await wy.default('123').promise).tlyric, /你好世界/, '逐字歌词缺少逐字翻译时使用普通译文')

  const qq = load('utils/musicSdk/tx/lyric.js', {
    '@/utils/nativeModules/crypto': {},
    '../../request': { httpFetch: () => ({ promise: Promise.resolve({ body: { code: 0, lyric: Buffer.from(lines('Hello world')).toString('base64') } }) }) },
    '../../index': { b64DecodeUnicode: value => Buffer.from(value, 'base64').toString(), decodeName: value => value },
  })
  assert.equal((await qq.default.getLyric('mid').promise).tlyric, '')
  const qrc = '[12500,700]你(12600,200)好(12900,300)'
  const timedQQ = load('utils/musicSdk/tx/lyric.js', {
    '@/utils/nativeModules/crypto': {},
    '../../request': { httpFetch: () => ({ promise: Promise.resolve({ body: { req: { code: 0, data: { lyric: Buffer.from(qrc).toString('base64'), trans: Buffer.from('[12500,700]Hello').toString('base64') } } } }) }) },
    '../../index': { b64DecodeUnicode: value => Buffer.from(value, 'base64').toString(), decodeName: value => value },
  })
  const qqInfo = await timedQQ.default.getLyric('mid').promise
  assert.equal(qqInfo.lyric, '[0:12.500]你好')
  assert.equal(qqInfo.lxlyric, '[0:12.500]<100,200>你<400,300>好')
  assert.equal(qqInfo.tlyric, '[0:12.500]Hello', 'QQ 的译文也可能是没有 XML 外壳的 QRC')
  const plain = { lyric: '[0:12.500]你好', tlyric: '[0:12.500]已有译文', qqPlayLyric: true, qqWordTimingChecked: true }
  let cached = plain
  let fetches = 0
  let result = { ...qqInfo, tlyric: '' }
  const getLyric = () => { fetches++; return { promise: Promise.resolve(result) } }
  const playback = load('core/music/online.ts', {
    '@/utils/musicSdk/bi': {}, '@/core/list': {}, '@/utils': { toOldMusicInfo: value => value },
    '@/utils/data': { saveLyric: async(_, value) => { cached = value } },
    '@/store/setting/state': { default: { setting: { 'playDetail.wordHighlight': false } } },
    './utils': { getCachedLyricInfo: async() => cached, buildLyricInfo: async value => value },
    '@/utils/musicSdk': { default: { tx: { getLyric }, wy: { getLyric }, kg: { getLyric } } },
  })
  for (const source of ['tx', 'wy', 'kg']) {
    cached = plain
    const request = { musicInfo: { id: source + '_old', source }, isRefresh: false }
    const upgrade = await playback.getLyricInfo(request)
    assert.equal(upgrade.lxlyric, qqInfo.lxlyric)
    assert.equal(upgrade.tlyric, plain.tlyric)
    await playback.getLyricInfo(request)
  }
  assert.equal(fetches, 3)
  result = { lyric: '[0:12.500]你好', qqPlayLyric: true }
  cached = plain
  const request = { musicInfo: { id: 'tx_recover', source: 'tx' }, isRefresh: false }
  await playback.getLyricInfo(request)
  assert.ok(cached.wordTimingRetryAfter > Date.now())
  assert.ok(cached.wordTimingRetryAfter <= Date.now() + 30 * 60_000)
  await playback.getLyricInfo(request)
  assert.equal(fetches, 4)
  assert.equal(cached.tlyric, plain.tlyric)
  let calls = 0
  const fallback = load('utils/musicSdk/tx/lyric.js', {
    '@/utils/nativeModules/crypto': { decodeQrcLyric: async() => { throw new Error('bad QRC') } },
    '../../request': { httpFetch: () => ({ promise: Promise.resolve({ body: { req: { code: 0, data: {
      lyric: ++calls === 1 ? 'abababababababab' : Buffer.from(result.lyric).toString('base64'), qrc: 0,
    } } } }) }) },
    '../../index': { b64DecodeUnicode: value => Buffer.from(value, 'base64').toString(), decodeName: value => value },
  })
  const ordinary = await fallback.default.getLyric('mid').promise
  assert.equal(calls, 2)
  assert.equal(ordinary.lyric, result.lyric)
  assert.equal(ordinary.wordTimingRetryAfter, undefined)
  console.log('PASS: matched translation, fallback search, fuzzy lyrics, NetEase translation fallback, QQ lyric without trans')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
