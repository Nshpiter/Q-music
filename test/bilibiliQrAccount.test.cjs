const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { EventEmitter } = require('node:events')

function compile(file) {
  const code = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  return (deps = {}, extra = {}) => {
    const context = { exports: {}, Error, URL, Buffer, AbortController, AbortSignal, require: id => deps[id], ...extra }
    vm.runInNewContext(code, context)
    return context.exports
  }
}

const loadSdk = compile('src/common/utils/bilibili.ts')
const loadAccount = compile('src/main/modules/winMain/bilibiliAccount.ts')
const flush = () => new Promise(resolve => setImmediate(resolve))
const profile = { code: 0, data: { isLogin: true, mid: 42, uname: '测试账号' } }
const confirmed = { code: 0, url: 'https://passport.biligame.com/crossDomain?DedeUserID=42&SESSDATA=fixture' }

// 只替换 Electron、网络和计时器，窗口到凭据保存走实际代码。
async function login({ poll = () => confirmed, nav = () => profile, headers = {} } = {}) {
  const calls = [], messages = [], timers = new Map()
  let window, stored
  class BrowserWindow extends EventEmitter {
    static getFocusedWindow() { return null }
    constructor() {
      super()
      window = this
      this.webContents = {
        on() {},
        setWindowOpenHandler: fn => { this.refresh = () => fn({ url: 'about:blank#refresh' }) },
        executeJavaScript: async code => { messages.push(code) },
      }
    }
    async loadURL() {}
    isDestroyed() { return this.closed }
    close() { this.closed = true; this.emit('closed') }
  }
  const partition = {
    setProxy: async () => {},
    fetch: async (url, options) => {
      const endpoint = new URL(url).pathname.split('/').pop()
      calls.push({ endpoint, options })
      if (endpoint == 'generate') return { ok: true, json: async () => ({ code: 0, data: { url: 'https://www.bilibili.com/', qrcode_key: 'fake' } }) }
      if (endpoint == 'poll') return { ok: true, headers, json: async () => ({ code: 0, data: await poll() }) }
      if (endpoint == 'nav') return { ok: true, json: nav }
      throw Error(endpoint)
    },
  }
  const account = loadAccount({
    electron: {
      BrowserWindow, session: { fromPartition: () => partition },
      safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() },
    },
    qrcode: { toDataURL: async () => 'data:image/png,fixture' },
    '@main/utils': { getProxy: () => null },
    '@main/utils/store': () => ({ get: () => stored, set: (_, value) => { stored = value } }),
    '@common/utils/bilibili': loadSdk(),
  }, {
    setTimeout: (fn, delay) => { const id = { delay }; timers.set(id, fn); return id },
    clearTimeout: id => timers.delete(id),
  })
  const result = account.openBilibiliLogin()
  await flush()
  return {
    account, calls, messages, timers, window, result,
    async next(expectedDelay) {
      assert.equal(timers.size, 1)
      const [id, fn] = timers.entries().next().value
      if (expectedDelay !== undefined) assert.equal(id.delay, expectedDelay)
      timers.delete(id)
      fn()
      await flush()
    },
  }
}

test('PC 扫码仅返回 Set-Cookie 时保留原始凭据，校验成功后再连接', async () => {
  const values = ['SESSDATA=fixture%2C42%2CX%2A; Path=/; Expires=Wed, 02 Jun 2032 12:00:00 GMT; Secure; HttpOnly', 'DedeUserID=42; Path=/']
  for (const headers of [
    { getSetCookie: () => values },
    { getSetCookie: () => [values.join(', ')] },
    { get: key => key === 'set-cookie' ? values.join(', ') : null },
  ]) {
    const h = await login({ poll: () => ({ code: 0, url: '' }), headers })
    assert.equal(h.window.closed, true)
    assert.equal(await h.result, 'connected')
    assert.deepEqual(h.calls.map(c => c.endpoint), ['generate', 'poll', 'nav'])
    for (const { options } of h.calls) {
      assert.equal(options.credentials, 'omit')
      assert.equal(options.redirect, 'error')
    }
    const saved = h.account.readBilibiliSession()
    assert.equal(saved.mid, '42')
    assert.equal(saved.cookie, h.calls[2].options.headers.Cookie)
    assert.match(saved.cookie, /SESSDATA=fixture%2C42%2CX%2A/)
    assert.match(saved.cookie, /DedeUserID=42/)
    assert.doesNotMatch(h.messages.join(''), /SESSDATA|DedeUserID/)
  }
})

test('PC 授权后临时无法校验时只重试资料查询，不重复使用二维码', async () => {
  let available = false
  const h = await login({ nav: () => available ? profile : { code: -412 } })
  assert.equal(h.account.readBilibiliSession(), null)
  assert.match(h.messages.at(-1), /重试账号校验/)
  available = true
  await h.next()
  assert.deepEqual(h.calls.map(c => c.endpoint), ['generate', 'poll', 'nav', 'nav'])
  assert.equal(await h.result, 'connected')
  available = false
  assert.equal((await h.account.inspectBilibiliAccount()).state, 'unavailable')
})

test('PC 扫码状态短暂不可用时保留二维码，正常响应后重置失败次数', async () => {
  const sequence = [999, 999, 86101, 999, 999, 86090]
  const h = await login({ poll: () => sequence.length ? { code: sequence.shift() } : confirmed })
  for (const status of [/重新确认/, /重新确认/, /等待扫码/, /重新确认/, /重新确认/, /已扫码/]) {
    assert.match(h.messages.at(-1), status)
    assert.doesNotMatch(h.messages.at(-1), /removeAttribute/)
    await h.next(2000)
  }
  assert.equal(await h.result, 'connected')
  assert.equal(h.calls.filter(c => c.endpoint === 'generate').length, 1)
  assert.equal(h.timers.size, 0)
})

test('PC 连续三次取不到扫码状态才停止轮询，刷新后可以重新登录', async () => {
  let count = 0
  const h = await login({ poll: () => ++count <= 3 ? { code: 999 } : confirmed })
  await h.next(2000)
  await h.next(2000)
  assert.match(h.messages.at(-1), /无法确认扫码状态，请刷新二维码/)
  assert.match(h.messages.at(-1), /removeAttribute/)
  assert.equal(h.timers.size, 0)
  assert.equal(h.account.readBilibiliSession(), null)
  h.window.refresh()
  await flush()
  assert.equal(await h.result, 'connected')
  assert.equal(count, 4)
})

test('PC 仅在服务端明确过期时提示过期；失败不覆盖登录状态、不再轮询', async () => {
  for (const [config, expected] of [
    [{ poll: () => ({ code: 86038 }) }, /二维码已过期/],
    [{ poll: () => ({ code: 0, url: '' }) }, /未收到登录凭据/],
    [{ nav: () => ({ code: -101 }) }, /未接受本次登录凭据/],
    [{ nav: () => ({ code: 0, data: { isLogin: true, mid: 43 } }) }, /未接受本次登录凭据/],
    [{ nav: () => ({ code: -412 }) }, /暂时无法校验账号/],
  ]) {
    const h = await login(config)
    if (h.messages.at(-1).includes('重试账号校验')) await h.next()
    assert.match(h.messages.at(-1), expected)
    assert.equal(h.account.readBilibiliSession(), null)
    assert.equal(h.calls.filter(c => c.endpoint === 'poll').length, 1)
    assert.equal(h.timers.size, 0)
    h.window.close()
    assert.equal(await h.result, 'cancelled')
  }
})

test('PC 扫码轮询断网后自动恢复，刷新或关闭时旧校验结果不能写入', async () => {
  for (const action of ['refresh', 'close']) {
    let complete, count = 0
    const h = await login({
      poll() {
        if (++count === 1) throw Error('offline')
        return count === 2 ? confirmed : { code: 86101 }
      },
      nav: () => new Promise(resolve => { complete = resolve }),
    })
    assert.match(h.messages.at(-1), /连接暂时失败/)
    await h.next()
    h.window[action]()
    complete(profile)
    await flush()
    assert.equal(h.account.readBilibiliSession(), null)
    if (action === 'refresh') {
      assert.match(h.messages.at(-1), /等待扫码/)
      h.window.close()
    }
    assert.equal(await h.result, 'cancelled')
    assert.equal(h.timers.size, 0)
  }
})
