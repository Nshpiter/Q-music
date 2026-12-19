import assert from 'node:assert/strict'
import test from 'node:test'
import { closeDuration, matchTranslation, sameTitle } from '../../src/renderer/core/music/translationMatch.ts'

import { alignTranslation, needsTranslation, needsTranslationSupplement, translationCoverage } from '../../src/renderer/utils/musicSdk/alignLyricExtras.js'

test('中文歌词过滤重复译文，保留混合语言歌曲中的真翻译', () => {
  const lyric = '[00:01.000]一起回家！\n[00:03.000]Come with me'
  assert.equal(alignTranslation(lyric, '[00:01.00]一起 回家\n[00:03.00]跟我走'), '[00:03.000]跟我走')
  assert.equal(needsTranslation('[ar:Artist]\n[00:00.00]作曲：Composer\n[00:01.00]风起了'), false)
})

const lines = (text: string, shift = 0) => Array.from({ length: 5 }, (_, index) =>
  `[00:${String(index * 5 + shift).padStart(2, '0')}.00]${text}`,
).join('\n')

test('副歌紧邻时缺译的重复句留空，后面的译文仍对应本句', () => {
  const original = ['[00:01.10]Sing along', '[00:02.20]Sing along', '[00:03.40]Turn around', '[00:05.00]Come home', '[00:07.30]See you again'].join('\n')
  const translated = ['[00:01.10]一起唱', '[00:03.40]转过身', '[00:05.00]回家吧', '[00:07.30]再见'].join('\n')
  assert.equal(matchTranslation(original, original, translated), translated)
})

test('跨平台译文只接受标题、时长和原文吻合的同一首歌', () => {
  assert.equal(sameTitle('SAKURA (樱花)', 'SAKURA'), true)
  assert.equal(sameTitle('Bésame Mucho (Remastered 2020)', 'Besame Mucho'), true)
  assert.equal(sameTitle('Bésame Mucho - Remastered 2020', 'Besame Mucho'), true)
  assert.equal(sameTitle('Pergo pugnare (《魔法少女小圆》插曲)', 'Pergo pugnare'), true)
  assert.equal(sameTitle('SAKURA', 'Different Song'), false)
  assert.equal(closeDuration('5:54', '5:56'), true)
  assert.equal(closeDuration('5:54', '6:20'), false)
  assert.equal(matchTranslation(lines('さくらひらひら'), lines('さくらひらひら', 3), lines('中文译文', 3)), lines('中文译文'))
  assert.equal(matchTranslation(lines('さくらひらひら'), lines('另一首歌', 3), lines('错误译文', 3)), '')
  assert.equal(matchTranslation(lines('さくらひらひら'), lines('さくらひらひらと全く別の長い歌詞', 3), lines('错误译文', 3)), '')
})

test('支持压缩多时间戳 LRC 行的跨平台译文配对', () => {
  const original = [
    '[00:05.00][00:35.00]Bésame, bésame mucho',
    '[00:10.00]Como si fuera esta noche',
    '[00:15.00]La última vez',
    '[00:25.00]Que tengo miedo a perderte',
  ].join('\n')
  const other = [
    '[00:05.00]Bésame, bésame mucho',
    '[00:10.00]Como si fuera esta noche',
    '[00:15.00]La última vez',
    '[00:25.00]Que tengo miedo a perderte',
    '[00:35.00]Bésame, bésame mucho',
  ].join('\n')
  const translated = [
    '[00:05.00][00:35.00]吻我，深深地吻我吧',
    '[00:10.00]就好像今晚',
    '[00:15.00]是最后一次',
    '[00:25.00]因为我害怕失去你',
  ].join('\n')
  const matched = matchTranslation(original, other, translated)
  assert.match(matched, /\[00:05\.00\]吻我，深深地吻我吧/)
  assert.match(matched, /\[00:35\.00\]吻我，深深地吻我吧/)
  assert.equal(matched.split('\n').length, 5)
})

test('合并歌词行时不会重复展示同一条译文', () => {
  const original = '[00:01.70]さくら ひらひら\n[00:05.00]舞い降りて落ちて\n[00:08.12]揺れる 想いのたけを 抱きしめた\n[00:14.42]君と 春に 願いし あの夢は\n[00:21.15]今も見えているよ'
  const other = '[00:01.70]さくら ひらひら 舞い降りて落ちて\n[00:08.12]揺れる 想いのたけを 抱きしめた\n[00:14.42]君と 春に 願いし あの夢は\n[00:21.15]今も見えているよ'
  const translated = '[00:01.70]樱花，一片一片飞舞落下\n[00:08.12]摇动拥抱我的思绪\n[00:14.42]和你在春天相遇的那个梦\n[00:21.15]现在仍清晰可见'
  const result = matchTranslation(original, other, translated)
  assert.equal(result.split('\n').length, 4)
  assert.doesNotMatch(result, /\[00:05\.00\]/)
})

test('过滤 // 占位译文、识别不完全翻译并支持短句与近时间戳补全', () => {
  const lyric = [
    '[00:05.00]Bésame, bésame mucho',
    '[00:10.00]Como si fuera esta noche',
    '[00:15.00]La última vez',
    '[00:20.00]Hey',
    '[00:25.00]Que tengo miedo a perderte',
    '[00:30.00]Perderte después',
  ].join('\n')
  const slashOnly = '[00:05.00]//\n[00:10.00]//\n[00:15.00]//'
  assert.equal(alignTranslation(lyric, slashOnly), '')
  assert.equal(needsTranslationSupplement(lyric, slashOnly), true)

  const partial = '[00:05.00]吻我，深深吻我\n[00:10.00]仿佛今夜是最后一次'
  assert.equal(translationCoverage(lyric, partial).translated, 2)
  assert.equal(needsTranslationSupplement(lyric, partial), true)

  const otherLyric = [
    '[00:08.00]Bésame, bésame mucho',
    '[00:13.00]Como si fuera esta noche',
    '[00:18.00]La última vez',
    '[00:23.00]Hey',
    '[00:28.00]Que tengo miedo a perderte',
    '[00:33.00]Perderte después',
  ].join('\n')
  const otherTrans = [
    '[00:08.00]吻我吧',
    '[00:13.05]就好像今晚',
    '[00:18.00]最后一次',
    '[00:23.00]嘿',
    '[00:28.00]害怕失去你',
    '[00:33.00]之后失去你',
  ].join('\n')
  const matched = matchTranslation(lyric, otherLyric, otherTrans)
  const merged = alignTranslation(lyric, partial, matched)
  assert.match(merged, /\[00:05\.00\]吻我，深深吻我/)
  assert.match(merged, /\[00:15\.00\]最后一次/)
  assert.match(merged, /\[00:20\.00\]嘿/)
  assert.equal(merged.split('\n').length, 6)
  assert.equal(needsTranslationSupplement(lyric, merged), false)
})
