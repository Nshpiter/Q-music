import { alignTranslation } from '../alignLyricExtras'
import { httpFetch } from '../../request'
import { b64DecodeUnicode, decodeName } from '../../index'
import { decodeQrcLyric } from '@/utils/nativeModules/crypto'

const headers = { Referer: 'https://y.qq.com/portal/player.html' }
const decode = value => value ? decodeName(b64DecodeUnicode(value)) : ''
const decodePlayLyric = async value => {
  if (!value) return ''
  if (/^[0-9a-f]+$/i.test(value) && value.length % 16 === 0) return decodeName(await decodeQrcLyric(value))
  const first = value.trimStart()[0]
  return first === '<' || first === '[' ? decodeName(value) : decode(value)
}

// QQ 的 QRC 把绝对毫秒时间放在每个词后面，播放器使用行内相对时间。
const parseQrc = text => {
  const content = /LyricContent="([\s\S]*?)"\s*\/?>/.exec(text)?.[1] ?? text
  const plain = []
  const timed = []
  for (const row of content.split(/\r?\n/)) {
    const header = /^\[(\d+),\d+\](.*)$/.exec(row)
    if (!header) {
      if (/^\[(?:\d+:\d+|offset:)/i.test(row)) {
        plain.push(row)
        if (/^\[offset:/i.test(row)) timed.push(row)
      }
      continue
    }
    const start = Number(header[1])
    const stamp = '[' + Math.floor(start / 60000) + ':' + String(Math.floor(start / 1000) % 60).padStart(2, '0') + '.' + String(start % 1000).padStart(3, '0') + ']'
    const body = header[2]
    plain.push(stamp + body.replace(/\(-?\d+,-?\d+\)/g, ''))
    let at = 0
    let line = ''
    let lastEnd = 0
    for (const tag of body.matchAll(/\((-?\d+),(-?\d+)\)/g)) {
      const word = body.slice(at, tag.index)
      const rawStart = Number(tag[1])
      const rawDur = Number(tag[2])
      const relStart = rawStart === 0 && rawDur === 0 && line ? lastEnd : Math.max(0, rawStart - start)
      const dur = rawStart > 0 && rawStart < start && rawStart + rawDur > start
        ? rawStart + rawDur - start
        : Math.max(0, rawDur)
      line += `<${relStart},${dur}>${word}`
      lastEnd = Math.max(lastEnd, relStart + dur)
      at = tag.index + tag[0].length
    }
    if (line) {
      const tail = body.slice(at)
      timed.push(stamp + line + (tail ? `<${lastEnd},0>${tail}` : ''))
    }
  }
  return { lyric: plain.join('\n'), lxlyric: timed.join('\n') }
}

export default {
  getLyric(songmid) {
    const load = qrc => {
      const data = {
        comm: { ct: 24, cv: 0 },
        req: {
          module: 'music.musichallSong.PlayLyricInfo',
          method: 'GetPlayLyricInfo',
          param: { songMid: songmid, trans: 1, qrc, crypt: 0, ct: 19, cv: 2005 },
        },
      }
      return httpFetch(`https://u.y.qq.com/cgi-bin/musicu.fcg?data=${encodeURIComponent(JSON.stringify(data))}`, { headers, timeout: 5000 })
    }
    let request = load(1)
    let cancelled = false
    const read = async({ body }, requestedWords) => {
      const result = body?.req
      if (result?.code !== 0) throw new Error('Get lyric failed')
      const text = await decodePlayLyric(result.data?.lyric)
      const parsed = /(?:^|[\n"])\[\d+,\d+\]/m.test(text) || text.includes('LyricContent=') ? parseQrc(text) : { lyric: text }
      if (!/\[\d+:\d+/.test(parsed.lyric)) throw new Error('Get lyric failed')
      const translation = await decodePlayLyric(result.data.trans).catch(() => '')
      return {
        ...parsed,
        tlyric: alignTranslation(parsed.lyric, parseQrc(translation).lyric),
        qqPlayLyric: true,
        wordTimingRetryAfter: requestedWords && result.data.qrc === 0 ? Date.now() + 7 * 86400_000 : undefined,
      }
    }
    const promise = request.promise.then(response => read(response, true)).catch(error => {
      if (cancelled) throw error
      request = load(0)
      return request.promise.then(response => read(response, false))
    }).catch(async error => {
      if (cancelled) throw error
      request = httpFetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&g_tk=5381&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq`, { headers })
      const { body } = await request.promise
      if (body?.code != 0 || !body.lyric) throw new Error('Get lyric failed')
      const lyric = decode(body.lyric)
      return { lyric, tlyric: alignTranslation(lyric, decode(body.trans)) }
    })
    return {
      promise,
      cancelHttp() {
        cancelled = true
        request.cancelHttp()
      },
    }
  },
}
