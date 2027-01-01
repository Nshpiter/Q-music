// 驱动实际 LoginPage 的 WebView/前后台事件；不需要设备，也不使用真实账号。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const vm = require('node:vm')
const root = path.join(__dirname, '..')
function load(file, dependencies = {}, extra = {}) {
  const context = { exports: {}, ...extra, require: name => {
    if (name in dependencies) return dependencies[name]
    throw Error(name)
  } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
  }).outputText, context)
  return context.exports
}
const login = load('src/core/musicAccount/login.ts')
const bridge = load('src/core/musicAccount/qqAuthorization.ts')
const kuwo = load('src/core/musicAccount/kuwoLoginPage.ts')
function mount(provider) {
  const effects = [], state = [], refs = [], scripts = [], links = [], timers = new Map(), events = {}
  let timer = 0, refreshed = 0, stateIndex = 0, refIndex = 0
  const jsx = (type, props) => ({ type, props })
  const native = { View: 'View', ActivityIndicator: 'Spinner', Platform: { OS: 'android', Version: 35 },
    StyleSheet: { create: value => value },
    AppState: { currentState: 'active', addEventListener: (_, fn) => { events.resume = fn; return { remove() {} } } },
    Linking: { addEventListener: (_, fn) => { events.link = fn; return { remove() {} } }, openURL: async url => { links.push(url) } },
  }
  const deps = {
    react: {
      useCallback: fn => fn,
      useEffect: fn => effects.push(fn),
      useRef: value => refs[refIndex++] ??= { current: value },
      useState: value => {
        const index = stateIndex++
        if (index >= state.length) state.push(value)
        return [state[index], next => { state[index] = typeof next == 'function' ? next(state[index]) : next }]
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': native,
    'react-native-webview': { WebView: 'WebView' },
    '@/components/common/Text': { default: 'Text' },
    '@/components/common/Button': { default: 'Button' },
    '@/components/common/Icon': { Icon: 'Icon' },
    '@/lang': { useI18n: () => key => key },
    '@/store/theme/hook': { useTheme: () => ({}) },
    '@/core/musicAccount/login': login,
    '@/core/musicAccount/kuwoLoginPage': kuwo,
    '@/core/musicAccount/qqAuthorization': bridge,
    '@/core/musicAccount/dailyAuthorization': {},
    '@/core/musicAccount/wechatAuthorization': { isWechatLoginPage: () => false },
  }
  const Page = load('src/screens/MusicAccount/LoginPage.tsx', deps, {
    setTimeout: fn => { timers.set(++timer, fn); return timer }, clearTimeout: id => timers.delete(id),
    setInterval: () => ++timer, clearInterval() {},
  }).default
  function find(node, match) {
    if (!node) return
    if (match(node)) return node.props
    for (const child of [node.props?.children].flat()) { const found = find(child, match); if (found) return found }
  }
  function render() {
    stateIndex = refIndex = 0
    const tree = Page({ provider, connected: false, onConnected: () => { refreshed++ }, onVerifyNow() {} })
    const web = find(tree, node => node.type == 'WebView')
    const button = label => find(tree, node => node.type == 'Button' && node.props.children?.props?.children === label)
    web.ref.current = { injectJavaScript: script => scripts.push(script) }
    return { web, button }
  }
  const initial = render()
  const cleanup = effects.map(fn => fn()).filter(Boolean)
  return { ...initial, render, scripts, links, state, events, timers, cleanup, get refreshed() { return refreshed } }
}

test('酷我授权页只打开官方登录面板，保留协议选择和 QQ OAuth 上下文，不重复拦截移动授权', () => {
  const page = mount('kw')
  const end = url => page.web.onLoadEnd({ nativeEvent: { url } })
  end(login.LOGIN_URLS.kw)
  assert.equal(page.scripts.length, 1)
  assert.equal(page.scripts[0], kuwo.KW_LOGIN_SCRIPT)
  const redirect = 'https://i.kuwo.cn/US/platform/qq.jsp?next=a%2Bb'
  const auth = 'https://graph.qq.com/oauth2.0/show?client_id=100243533&redirect_uri=' + encodeURIComponent(redirect) + '&state=x%2By%3D&scope=get_user_info&display=pc'
  page.web.onOpenWindow({ nativeEvent: { targetUrl: auth } })
  const mobile = new URL(page.state[0])
  assert.equal(mobile.pathname, '/oauth2.0/authorize')
  assert.equal(mobile.searchParams.get('state'), 'x+y=')
  assert.equal(mobile.searchParams.get('scope'), 'get_user_info')
  assert.equal(mobile.searchParams.get('redirect_uri'), redirect)
  assert.equal(mobile.searchParams.get('display'), 'mobile')
  assert.equal(mobile.searchParams.get('response_type'), 'code')
  assert.equal(page.web.onShouldStartLoadWithRequest({ url: mobile.href }), true)
  assert.equal(page.web.onShouldStartLoadWithRequest({ url: auth.replace('&display=pc', '') }), true, '服务端二跳 show 不得改写回 authorize')
  end('https://xui.ptlogin2.qq.com/login')
  assert.equal(page.scripts.at(-1), bridge.QQ_START_AUTH)
  end('https://xui.ptlogin2.qq.com/login')
  assert.equal(page.scripts.filter(script => script === bridge.QQ_START_AUTH).length, 1)
  end(login.LOGIN_URLS.kw)
  page.web.onOpenWindow({ nativeEvent: { targetUrl: auth } })
  end('https://xui.ptlogin2.qq.com/login')
  assert.equal(page.scripts.filter(script => script === bridge.QQ_START_AUTH).length, 2, '取消回官网后可以再次发起授权')
  end('https://www.kuwo.cn/callback?code=fixture')
  assert.equal(page.scripts.length, 5)
  assert.equal(page.links.length, 0)
  for (const url of ['https://www.kuwo.cn.evil.test/', 'https://www.kuwo.cn@evil.test/', 'http://www.kuwo.cn/', 'https://evil.test/']) {
    assert.equal(page.web.onShouldStartLoadWithRequest({ url }), false)
    page.web.onOpenWindow({ nativeEvent: { targetUrl: url } })
    assert.equal(page.state[0], mobile.href)
  }
  page.cleanup.forEach(fn => fn())
})

for (const provider of ['wy', 'tx', 'kw']) test(`${provider} 的 QQ 一键登录保留官方轮询并在回前台后续接`, () => {
  const page = mount(provider)
  if (provider === 'kw') {
    page.web.onOpenWindow({ nativeEvent: { targetUrl: 'wtloginmqq://ptlogin/qlogin?qrcode=foreign' } })
    assert.equal(page.links.length, 0, '非 QQ 官方登录页不能拉起客户端')
    page.web.onNavigationStateChange({ url: 'https://xui.ptlogin2.qq.com/login' })
  }
  page.web.onLoadEnd()
  assert.ok(page.scripts.includes(bridge.QQ_AUTH_BRIDGE))
  assert.equal(page.web.onShouldStartLoadWithRequest({ url: 'wtloginmqq://ptlogin/qlogin?p=fixture' }), false)
  assert.equal(page.scripts.at(-1), bridge.QQ_START_AUTH)
  assert.equal(page.links.length, 0, '不能跳进旧的浏览器授权分支')
  const message = (type, url, origin = 'https://xui.ptlogin2.qq.com') => page.web.onMessage({ nativeEvent: { url: origin, data: JSON.stringify({ type, url }) } })
  message('qq-pending')
  message('qq-open', 'wtloginmqq://ptlogin/qlogin?qrcode=fixture')
  assert.equal(page.links.length, 1)
  assert.equal(new URL(page.links[0]).searchParams.get('schemacallback'), login.QQ_RETURN)
  page.events.resume('active')
  assert.equal(page.scripts.at(-1), bridge.QQ_RESUME_AUTH)
  page.events.link({ url: login.QQ_RETURN })
  assert.equal(page.scripts.at(-1), bridge.QQ_RESUME_AUTH)
  message('qq-open', 'wtloginmqq://ptlogin/qlogin?qrcode=foreign', 'https://example.com')
  assert.equal(page.links.length, 1)
  for (const fn of page.timers.values()) fn()
  assert.ok(page.refreshed > 0, '回前台后检查 WebView Cookie，推动账号状态更新')
  page.cleanup.forEach(fn => fn())
})

test('酷我首页延迟挂载、隐藏占位和窄屏适配，不代选协议，不重复打开', () => {
  let ready = false, opened = 0, interval, resize, click
  const styles = {}, head = []
  const button = { getClientRects: () => [1], click: () => { opened++ } }
  const modal = { getClientRects: () => ready ? [1] : [], querySelector() { assert.fail('不得操作协议') } }
  const panel = {
    ...modal, offsetWidth: 480, scrollWidth: 480, offsetHeight: 400, scrollHeight: 460,
    style: { setProperty: (k, v) => { styles[k] = v } },
  }
  const document = {
    createElement: () => ({}), head: { appendChild: node => head.push(node) },
    addEventListener: (type, fn) => { if (type === 'click') click = fn },
    querySelector: selector => {
      assert.ok(!selector.includes('check1'))
      return { '.reg_login': modal, '.reg_login .inner': panel, '.reg_text': button }[selector]
    },
  }
  const window = {
    innerWidth: 1280, innerHeight: 2080, getComputedStyle: () => ({ opacity: '1', visibility: 'visible' }),
    visualViewport: {
      width: 320, height: 520,
      addEventListener(type, fn) { if (type === 'resize') this.resize = fn },
    },
    addEventListener: (type, fn) => { if (type === 'resize') resize = fn },
  }
  const context = {
    document, location: new URL(login.LOGIN_URLS.kw), window,
    setInterval: fn => { interval = fn; return 1 }, clearInterval: () => { interval = null },
  }
  vm.runInNewContext(kuwo.KW_LOGIN_SCRIPT, context)
  assert.equal(head.find(node => node.name === 'viewport').content, 'width=device-width,initial-scale=1')
  for (let i = 0; i < 5; i++) interval()
  assert.equal(opened, 2, '首次按钮尚未绑定事件时不能提前停止')
  click({ isTrusted: true })
  for (let i = 0; i < 5; i++) interval()
  assert.equal(opened, 2, '用户手动操作后停止自动点击')
  ready = true
  interval()
  assert.equal(interval, null)
  assert.equal(styles.transform, 'scale(' + (320 - 24) / 480 + ')')
  assert.equal(styles.left, '12px')
  window.visualViewport.width = 700
  window.visualViewport.height = 220
  window.visualViewport.resize()
  assert.equal(styles.top, '12px')
  assert.equal(styles.transform, 'scale(0.75)')
  delete window.visualViewport
  document.documentElement = { clientWidth: 700, clientHeight: 220 }
  resize()
  assert.equal(styles.top, '12px')
  assert.equal(styles.transform, 'scale(0.75)')
  vm.runInNewContext(kuwo.KW_LOGIN_SCRIPT, context)
  assert.equal(interval, null, '重复加载事件不能再次打开')
})

test('酷我官网原页保留官方布局和 OAuth 入口，切回后恢复适配', () => {
  const page = mount('kw')
  page.button('官网原页').onPress()
  const original = page.render()
  assert.equal(original.web.source.uri, login.KUWO_HOME)
  original.web.onLoadEnd({ nativeEvent: { url: login.KUWO_HOME } })
  assert.equal(page.scripts.length, 0)
  const auth = 'https://graph.qq.com/oauth2.0/show?client_id=100243533&redirect_uri=https%3A%2F%2Fi.kuwo.cn%2FUS%2Fplatform%2Fqq.jsp'
  assert.equal(original.web.onShouldStartLoadWithRequest({ url: auth }), true)
  assert.equal(original.web.onShouldStartLoadWithRequest({ url: 'https://www.kuwo.cn.evil.test/' }), false)
  original.button('适配页面').onPress()
  const adapted = page.render()
  assert.equal(adapted.web.source.uri, login.LOGIN_URLS.kw)
  adapted.web.onLoadEnd({ nativeEvent: { url: login.KUWO_HOME } })
  assert.deepEqual(page.scripts, [kuwo.KW_LOGIN_SCRIPT])
  assert.equal(adapted.web.onShouldStartLoadWithRequest({ url: auth }), false)
  assert.equal(new URL(page.state[0]).searchParams.get('display'), 'mobile')
  page.cleanup.forEach(fn => fn())
})

test('酷我回调保留写入时间，用户离开或官网继续跳转时不抢导航', () => {
  for (const mode of ['stuck', 'redirected', 'closed', 'error', 'retry']) {
    const page = mount('kw')
    const callback = 'https://www.kuwo.cn/callback?' + (mode === 'error' ? 'error=access_denied' : 'code=fixture')
    page.web.onNavigationStateChange({ url: callback })
    page.web.onLoadEnd({ nativeEvent: { url: callback } })
    assert.equal(page.state[0], login.LOGIN_URLS.kw, '回调刚加载时不能重定向')
    if (mode === 'redirected') {
      page.web.onLoadStart()
      page.web.onNavigationStateChange({ url: 'https://www.kuwo.cn/profile' })
    }
    if (mode === 'closed') page.cleanup.forEach(fn => fn())
    if (mode === 'retry') page.button('官网原页').onPress()
    for (const fn of page.timers.values()) fn()
    if (mode === 'stuck') {
      assert.equal(page.state[0], login.KUWO_HOME)
      page.web.onLoadEnd({ nativeEvent: { url: login.KUWO_HOME } })
      assert.equal(page.scripts.length, 0, '回调完成后不应自动重开登录框')
      assert.ok(page.refreshed > 0)
    } else if (mode !== 'retry') assert.equal(page.state[0], login.LOGIN_URLS.kw)
    if (mode !== 'closed') page.cleanup.forEach(fn => fn())
    assert.equal(page.timers.size, 0)
  }
})

test('网易第三方授权 HTTP 回调在原 WebView 升级 HTTPS，参数原样保留', () => {
  const page = mount('wy')
  const callback = 'http://music.163.com/back/qq?code=fixture%2Bcode&state=unchanged'
  assert.equal(page.web.onShouldStartLoadWithRequest({ url: callback }), false)
  assert.ok(page.state.includes(callback.replace('http:', 'https:')))
  page.web.onOpenWindow({ nativeEvent: { targetUrl: callback } })
  assert.equal(page.links.length, 0)
  page.cleanup.forEach(fn => fn())
})
