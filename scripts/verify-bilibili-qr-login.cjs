// 用真实登录组件驱动前后台切换、请求完成和取消，不访问线上账号。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const vm = require('node:vm')
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/screens/MusicAccount/BilibiliLogin.tsx'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
}).outputText
const flush = () => new Promise(resolve => setImmediate(resolve))
const connected = { status: 'connected', cookie: 'SESSDATA=fixture' }
const profile = { mid: '123', connected: true }
const fail = reason => { throw Error('Bilibili: ' + reason) }

function mount({ poll = () => connected, verify = () => profile, save } = {}) {
  const effects = [], timers = new Set(), listeners = new Set(), state = [], stored = []
  let time = 0, polls = 0, checks = 0, completed = 0
  const AppState = {
    currentState: 'active',
    addEventListener: (_, fn) => { listeners.add(fn); return { remove: () => listeners.delete(fn) } },
  }
  const jsx = (type, props) => ({ type, props })
  const noop = () => {}
  const dependencies = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: {
      useEffect: fn => effects.push(fn),
      useRef: current => ({ current }),
      useState: value => {
        const index = state.push(value) - 1
        return [value, next => { state[index] = typeof next === 'function' ? next(state[index]) : next }]
      },
    },
    'react-native': { AppState, StyleSheet: { create: x => x }, useWindowDimensions: () => ({ width: 360 }) },
    '@react-native-clipboard/clipboard': {},
    '@/components/common/Button': { default: 'button' },
    '@/components/common/Text': { default: 'text' },
    '@/components/common/Input': {},
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/utils/tools': {},
    '@/utils/nativeModules/utils': { generateQrCodeDataUrl: async () => 'image-data' },
    '@/core/musicAccount': { invalidateMusicAccountProfile: noop, invalidateMusicAccountVerification: noop, notifyMusicAccountChange: noop },
    '@/core/musicAccount/bilibili': {
      getBilibiliSessionRevision: () => 5,
      saveBilibiliSession: async (session, revision) => {
        if (save) await save(session)
        stored.push([session.mid, revision])
      },
    },
    '@/utils/musicSdk/bi': { bilibiliClient: {
      generateQrLogin: async () => ({ url: 'test', qrcodeKey: 'key', expiresAt: 180000 }),
      pollQrLogin: async (_, signal) => poll(++polls, signal),
      verifyQrLogin: async (_, signal) => verify(++checks, signal),
      invalidateWbiCache: noop,
    } },
  }
  const context = {
    exports: {}, Error, AbortController, require: id => dependencies[id],
    setTimeout: fn => { timers.add(fn); return fn }, clearTimeout: fn => timers.delete(fn),
    Date: { now: () => time },
  }
  vm.runInNewContext(code, context)
  const tree = context.exports.default({ onConnected: () => completed++ })
  const cleanups = effects.map(fn => fn())
  const button = (node, name) => {
    if (node?.type === 'button' && node.props.children.props.children === name) return node.props
    if (node?.props?.children) {
      for (const child of [node.props.children].flat()) {
        const found = button(child, name)
        if (found) return found
      }
    }
  }
  return {
    timers, listeners, stored,
    get hasQr() { return state.includes('image-data') },
    get counts() { return [polls, checks, completed] },
    get message() { return state.find(value => typeof value === 'string' && /[\u4e00-\u9fff]/.test(value)) },
    change: (status, elapsed = 0) => {
      time += elapsed
      AppState.currentState = status
      for (const fn of listeners) fn(status)
    },
    tick: async () => {
      assert.equal(timers.size, 1)
      const [fn] = timers
      timers.clear()
      fn()
      await flush()
    },
    press: name => button(tree, name).onPress(),
    unmount: () => cleanups.forEach(fn => fn?.()),
  }
}

test('同机扫码从后台返回时立即查结果；本地计时超时不覆盖服务端成功，重复唤醒不并发', async () => {
  const page = mount({ poll: n => n === 1 ? { status: 'waiting' } : connected })
  await flush()
  assert.equal(page.timers.size, 1)
  page.change('background')
  assert.equal(page.timers.size, 0)
  page.change('active', 190000)
  page.change('active')
  assert.deepEqual(page.counts, [2, 0, 0])
  await flush()
  assert.deepEqual(page.counts, [2, 1, 1])
  assert.deepEqual(page.stored, [['123', 5]])
  assert.equal(page.listeners.size + page.timers.size, 0)
})

test('扫码已授权后网络恢复只重试验证，不再消费二维码', async () => {
  const page = mount({ verify: n => n === 1 ? fail('profile_unavailable') : profile })
  await flush()
  assert.deepEqual(page.stored, [])
  await page.tick()
  assert.deepEqual(page.counts, [1, 2, 1])
  assert.equal(page.message, '登录成功')
})

for (const [reason, config, message] of [
  ['服务器明确过期', { poll: () => ({ status: 'expired' }) }, /已过期/],
  ['无凭据', { poll: () => fail('missing_session_cookie') }, /未收到登录凭据/],
  ['凭据无效', { verify: () => fail('qr_session_invalid') }, /凭据无效/],
  ['切换账号', { save: () => { throw Error('account_changed') } }, /账号已切换/],
  ['安全存储不可用', { save: () => fail('disk') }, /安全存储/],
]) test('扫码中止：' + reason, async () => {
  const page = mount(config)
  await flush()
  assert.match(page.message, message)
  assert.equal(page.listeners.size + page.timers.size, 0)
  assert.deepEqual(page.stored, [])
  assert.equal(page.counts[2], 0)
})

test('首次状态查询异常仍展示二维码，恢复后继续用原码登录', async () => {
  const page = mount({ poll: n => n === 1 ? fail('qr_status_unavailable') : connected })
  await flush()
  assert.equal(page.hasQr, true)
  await page.tick()
  assert.deepEqual(page.counts, [2, 1, 1])
  assert.equal(page.message, '登录成功')
})

test('连续三次查不到状态才移除二维码，防止继续扫码', async () => {
  const page = mount({ poll: () => fail('qr_status_unavailable') })
  await flush()
  await page.tick()
  assert.equal(page.hasQr, true)
  await page.tick()
  assert.equal(page.hasQr, false)
  assert.match(page.message, /无法确认扫码状态/)
  assert.equal(page.listeners.size + page.timers.size, 0)
})

for (const step of ['poll', 'verify']) test('持续失败时停止并区分网络和账号校验：' + step, async () => {
  const page = mount({ [step]: () => fail('offline') })
  await flush()
  await page.tick()
  await page.tick()
  assert.match(page.message, step === 'poll' ? /连接失败/ : /未能验证账号/)
  assert.deepEqual(page.counts, step === 'poll' ? [3, 0, 0] : [1, 3, 0])
  assert.equal(page.listeners.size + page.timers.size, 0)
})

for (const action of ['刷新二维码', 'Cookie 登录', '卸载']) test(action + '后忽略迟到的账号校验结果', async () => {
  let resolve, signal
  const page = mount({ verify: (_, current) => new Promise(done => { resolve = done; signal = current }) })
  await flush()
  if (action === '卸载') page.unmount()
  else page.press(action)
  assert.equal(signal.aborted, true)
  resolve(profile)
  await flush()
  assert.deepEqual(page.stored, [])
  assert.deepEqual(page.counts, [1, 1, 0])
  assert.equal(page.listeners.size + page.timers.size, 0)
})
