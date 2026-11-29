const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, dependencies, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  const context = { exports: {}, require: id => {
    if (!(id in dependencies)) throw new Error(id)
    return dependencies[id]
  }, ...globals }
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } })
  vm.runInNewContext(compiled.outputText, context)
  return context.exports
}

const transport = load('src/utils/catalogTransport.ts', {})
const fixtures = [
  ['http://interface.music.163.com/eapi/batch', 'https://interface.music.163.com/eapi/batch'],
  ['http://search.kuwo.cn/r.s?q=%E6%AD%8C%20%2B', 'https://search.kuwo.cn/r.s?q=%E6%AD%8C%20%2B'],
  ['http://mobilecdnbj.kugou.com/api/v5/rank/list', 'https://mobiles.kugou.com/api/v5/rank/list'],
  ['http://www2.kugou.kugou.com/yueku/v9/special/getSpecial', 'https://www2.kugou.com/yueku/v9/special/getSpecial'],
  ['http://m.comment.service.kugou.com/r/v1/rank/topliked', 'https://gateway.kugou.com/r/v1/rank/topliked', 'm.comment.service.kugou.com'],
  ['http://jadeite.migu.cn:7090/music_search/v3/search/hotword', 'https://jadeite.migu.cn/music_search/v3/search/hotword'],
  ['http://p2.music.126.net/cover.jpg', 'https://p2.music.126.net/cover.jpg'],
]

test('库请求经过共用入口，iOS 用平台 HTTPS，安卓原请求和签名查询串得到保留', async() => {
  for (const os of ['android', 'ios']) {
    let lastRequest
    const request = load('src/utils/request.js', {
      'react-native-background-timer': { setTimeout, clearTimeout },
      'react-native': { Platform: { OS: os } }, './catalogTransport': transport,
      './message': { requestMsg: {} }, './musicSdk/options': { bHh: 'test-only' }, pako: {},
    }, {
      console: { log() {} }, global: { AbortController, fetch: async(url, options) => {
        lastRequest = { url, headers: options.headers }
        return { headers: { map: {} }, status: 200, ok: true, url, text: async() => '{"songs":[]}' }
      } },
    })
    for (const [input, secure, router] of fixtures) {
      const response = await request.httpFetch(input, { headers: { Accept: 'application/json' } }).promise
      assert.equal(response.statusCode, 200)
      assert.equal(lastRequest.url, os == 'ios' ? secure : input)
      assert.equal(lastRequest.headers['x-router'], os == 'ios' ? router : undefined)
      assert.equal(lastRequest.headers.Accept, 'application/json')
    }
  }
})

test('用户提供的地址、自定义端口和已加密的 URL 原样保留', () => {
  for (const url of ['http://localhost:9000/music', 'http://library.example/music', 'http://kuwo.cn.evil.invalid/music',
    'http://music.163.com@other.example/', 'http://music.163.com:8084/a', 'https://www.kugou.com/x', 'file:///x', 'content://x']) {
    assert.equal(transport.secureCatalogRequest(url).url, url)
  }
})
