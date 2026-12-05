const test = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const api = {}
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/screens/PlayDetail/components/lyricCopyText.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: api })
test('复制保留原文与当前译文的对应顺序，空行不产生空白副本', () => {
  assert.equal(api.lyricCopyText([{ text: ' Hello ', extendedLyrics: [' 你好 ', ''] }, { text: '', extendedLyrics: [] }, { text: 'Goodbye', extendedLyrics: ['再见'] }]), 'Hello\n你好\n\nGoodbye\n再见')
  assert.equal(api.lyricCopyText([{ text: 'Hello', extendedLyrics: [] }]), 'Hello')
  assert.equal(api.lyricCopyText([]), '')
})

test('歌词浏览定位支持不等高歌词，未测量的虚拟列表行不会选错时间', () => {
  const seek = {}
  const source = fs.readFileSync(path.join(__dirname, '../src/screens/PlayDetail/components/lyricSeek.ts'), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: seek })
  assert.equal(seek.lyricIndexAtOffset([38, 82, 40], 3, 75), 1)
  assert.equal(seek.lyricIndexAtOffset([38, 82, 40], 3, 180), 2)
  assert.equal(seek.lyricIndexAtOffset([38], 3, 100), null)
  assert.equal(seek.lyricIndexAtOffset([], 0, 0), null)
})

test('搜索原文和译文时按原始时间逐句返回，保留重复副歌和零秒开头', () => {
  const lines = [
    { time: 0, text: 'Hello again', extendedLyrics: ['再次问好'] },
    { time: 13000, text: 'World', extendedLyrics: ['世界'] },
    { time: 34000, text: 'Hello again', extendedLyrics: ['再次问好'] },
  ]
  assert.deepEqual(Array.from(api.findLyricLines(lines, '  AGAIN   问好  '), line => line.time), [0, 34000])
  assert.deepEqual(Array.from(api.findLyricLines(lines, '世界')), [lines[1]])
  assert.equal(api.findLyricLines(lines, '   ').length, 0)
  assert.equal(api.findLyricLines(lines, 'world hello').length, 0)
})

test('快滑到未连续测量的区段，按可见歌词的真实边界选句', () => {
  const { measuredLyricAt } = require('./load-pure-module.cjs')('src/screens/PlayDetail/components/lyricSeek.ts')
  const frames = new Map([[40, { y: 3300, height: 32 }], [42, { y: 3470, height: 98 }], [43, { y: 3568, height: 43 }]])
  assert.equal(measuredLyricAt(frames, 3339), null)
  assert.equal(measuredLyricAt(frames, 3567), 42)
  assert.equal(measuredLyricAt(frames, 3568), 43)
})

test('逐字歌词按真实时间区分起唱、停顿、重叠和结束，保留英文空格', () => {
  const { parseLyricWords, sungWordCount } = require('./load-pure-module.cjs')('src/utils/wordLyric.ts')
  const words = parseLyricWords('<100,250>Hold <500,300>on<650,150>!')
  assert.equal(Array.from(words, w => w.text).join(''), 'Hold on!')
  for (const [time, count] of [
    [50, 0], [100, 1], [350, 1], [610, 2],
    [650, 3], [2000, 3], [210, 1],
  ]) {
    assert.equal(sungWordCount(words, time), count)
  }
  assert.equal(parseLyricWords('普通歌词').length, 0)
  assert.equal(parseLyricWords('<300,20>后<100,20>前').length, 0)
})
