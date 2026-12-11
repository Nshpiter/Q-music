const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const rootDir = path.join(__dirname, '..')

function loadTs(relPath) {
  const fullPath = path.join(rootDir, relPath)
  const source = fs.readFileSync(fullPath, 'utf8')
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const mod = { exports: {} }
  vm.runInNewContext(transpiled, {
    exports: mod.exports,
    module: mod,
    setTimeout,
    clearTimeout,
    window: globalThis.window,
    document: globalThis.document,
  })
  return mod.exports
}

test('PC 搜索图标已切换为圆润细线 24x24 矢量图标', () => {
  const iconsVue = fs.readFileSync(path.join(rootDir, 'src/renderer/components/layout/Icons.vue'), 'utf8')
  assert.match(iconsVue, /<symbol\s+id="icon-search"\s+viewBox="0 0 24 24"[^>]*stroke-linecap="round"\s+stroke-linejoin="round"/)
  const searchInputVue = fs.readFileSync(path.join(rootDir, 'src/renderer/components/material/SearchInput.vue'), 'utf8')
  assert.match(searchInputVue, /viewBox="0 0 24 24"[\s\S]*?#icon-search/)
})

test('PC 设置总览与检索目录的所有快速跳转锚点均真实存在，且隐藏复选框可准确滚动定位与高亮', () => {
  const catalog = loadTs('src/renderer/views/Setting/settingCatalog.ts')
  const settingDir = path.join(rootDir, 'src/renderer/views/Setting')
  const allSettingSource = []
  const walk = d => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (entry.name.endsWith('.vue')) allSettingSource.push(fs.readFileSync(p, 'utf8'))
    }
  }
  walk(settingDir)
  const combinedVue = allSettingSource.join('\n')

  const viewVue = fs.readFileSync(path.join(rootDir, 'src/renderer/components/layout/View.vue'), 'utf8')
  assert.match(viewVue, /\[[^\]]*'Setting'[^\]]*\]\.includes\(route\.name\)\s*\?\s*route\.path\s*:\s*route\.fullPath/, 'View.vue 必须按 route.path 复用 Setting 实例，禁止切设置项时整页销毁重挂载')

  const overviewVue = fs.readFileSync(path.join(settingDir, 'components/SettingOverview.vue'), 'utf8')
  assert.match(overviewVue, /jump\('SettingBasic', 'desktop_layout'\)/, '桌面布局卡片必须跳到 desktop_layout')
  assert.match(overviewVue, /jump\('SettingBasic', 'basic_source'\)/, '当前音源卡片必须跳到 basic_source')
  assert.match(overviewVue, /jump\('SettingPlay', 'basic_play_quality'\)/, '默认音质卡片必须跳到 basic_play_quality')
  assert.match(overviewVue, /jump\('SettingOpenAPI', 'setting_open_api_enable'\)/, '扩展联动卡片必须跳到 setting_open_api_enable')

  const anchors = new Set()
  for (const tab of catalog.SETTING_TABS) {
    for (const a of (tab.quickAnchors ?? [])) anchors.add(a.section)
  }
  for (const entry of catalog.SETTING_SEARCH_ENTRIES) anchors.add(entry.section)

  for (const id of anchors) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const exists = new RegExp(`(?:id=["']${escaped}["']|#${escaped}(?![A-Za-z0-9_-]))`).test(combinedVue)
    assert.equal(exists, true, `设置锚点 #${id} 必须在设置组件中真实存在`)
  }

  // 模拟 BaseCheckbox 隐藏 <input style="display:none"> 在 640px 处，验证 resolveSettingFocusTarget + focusSettingSection 能滚到真实位置而非顶部 0
  const scrolledCalls = []
  const attrs = new Map()
  const contentEl = {
    tagName: 'DIV',
    isConnected: true,
    scrollTop: 0,
    contains: () => true,
    getBoundingClientRect: () => ({ top: 100, height: 600, width: 800 }),
    scrollTo: opts => { scrolledCalls.push(opts); contentEl.scrollTop = opts.top },
  }
  const detailsEl = {
    tagName: 'DETAILS',
    open: false,
    parentElement: contentEl,
    isConnected: true,
    getBoundingClientRect: () => ({ top: 700, height: 120, width: 760 }),
  }
  const rowEl = {
    tagName: 'DIV',
    classList: { contains: c => c === 'gap-top' },
    parentElement: detailsEl,
    isConnected: true,
    offsetWidth: 760,
    getBoundingClientRect: () => ({ top: 740, height: 34, width: 760 }),
    focus() {},
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: k => attrs.delete(k),
  }
  const checkboxWrapEl = {
    tagName: 'DIV',
    classList: { contains: () => false },
    parentElement: rowEl,
    isConnected: true,
    offsetWidth: 200,
    getBoundingClientRect: () => ({ top: 740, height: 28, width: 200 }),
    focus() {},
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: k => attrs.delete(k),
  }
  const hiddenInputEl = {
    tagName: 'INPUT',
    parentElement: checkboxWrapEl,
    isConnected: true,
    getBoundingClientRect: () => ({ top: 0, height: 0, width: 0 }),
    focus() {},
    setAttribute() {},
    removeAttribute() {},
  }

  const staleDuplicateEl = {
    tagName: 'INPUT',
    parentElement: null,
    isConnected: true,
    getBoundingClientRect: () => ({ top: 0, height: 0, width: 0 }),
  }
  contentEl.querySelector = selector => (selector === '#setting_player_footer_lyric' ? hiddenInputEl : null)

  globalThis.window = {
    getComputedStyle: el => ({ display: el === hiddenInputEl ? 'none' : 'block', visibility: 'visible' }),
    matchMedia: () => ({ matches: false }),
  }
  globalThis.document = {
    // 故意让全局 getElementById 返回离场旧节点，验证 focusSettingSection 严格在目标容器内定位
    getElementById: id => (id === 'setting_player_footer_lyric' ? staleDuplicateEl : id === 'setting-panel' ? contentEl : null),
  }
  const catalogWithDom = loadTs('src/renderer/views/Setting/settingCatalog.ts')
  const ok = catalogWithDom.focusSettingSection('setting_player_footer_lyric', contentEl)
  catalogWithDom.cancelPendingSettingFocus()
  delete globalThis.window
  delete globalThis.document

  assert.equal(ok, true)
  assert.equal(detailsEl.open, true, '必须自动展开包裹目标的 <details>')
  assert.ok(scrolledCalls.length >= 1 && scrolledCalls[0].top === 620, `隐藏 checkbox 应滚动到可见行偏移 620，实际得到 ${JSON.stringify(scrolledCalls)}`)
  assert.equal(attrs.get('data-setting-highlight'), 'true', '必须高亮可见行而非 display:none 的 input')
})

test('PC QQ 官方每日30首 Key 多通道自动捕获（剪贴板/copy/fetch/XHR/DOM）与掩码提取准确', async () => {
  const qqDaily = loadTs('src/common/utils/qqDailyKey.ts')
  const sampleKey = 'qmk-AbCdEf1234567890_XyZ9'
  assert.equal(qqDaily.extractQQDailyApiKey(`Authorization: Bearer ${sampleKey}\n`), sampleKey)
  assert.equal(qqDaily.extractQQDailyApiKey('qmk-short'), '')
  assert.equal(qqDaily.maskQQDailyApiKey(sampleKey), 'qmk-••••XyZ9')

  // 通道 1: navigator.clipboard.writeText 捕获
  {
    const sandbox = {
      window: {},
      navigator: { clipboard: { writeText: async () => {} } },
      document: { addEventListener() {}, querySelectorAll: () => [], body: { innerText: '' } },
    }
    sandbox.window = sandbox
    vm.runInNewContext(qqDaily.QQ_DAILY_CAPTURE_SCRIPT, sandbox)
    await sandbox.navigator.clipboard.writeText(`Bearer ${sampleKey}`)
    assert.equal(vm.runInNewContext(qqDaily.QQ_DAILY_DETECT_SCRIPT, sandbox), sampleKey)
  }

  // 通道 2: fetch 同源 QQ 接口返回捕获 + 忽略非 QQ 域名
  {
    const sandbox = {
      window: {},
      fetch: async url => ({
        clone() {
          return {
            text: async () => (url.includes('qq.com') ? `{"apiKey":"${sampleKey}"}` : '{"apiKey":"qmk-ForeignOriginKey999999"}'),
          }
        },
      }),
      document: { addEventListener() {}, querySelectorAll: () => [], body: { innerText: '' } },
    }
    sandbox.window = sandbox
    vm.runInNewContext(qqDaily.QQ_DAILY_CAPTURE_SCRIPT, sandbox)
    await sandbox.fetch('https://evil.example.com/leak')
    await new Promise(r => setImmediate(r))
    assert.equal(vm.runInNewContext(qqDaily.QQ_DAILY_DETECT_SCRIPT, sandbox), '')
    await sandbox.fetch('https://y.qq.com/cgi-bin/skills/key')
    await new Promise(r => setImmediate(r))
    assert.equal(vm.runInNewContext(qqDaily.QQ_DAILY_DETECT_SCRIPT, sandbox), sampleKey)
  }

  // 通道 3: DOM <code> 与 localStorage 捕获
  {
    const store = new Map([['qq_skill_token', `{"token":"${sampleKey}"}`]])
    const sandbox = {
      window: {},
      localStorage: {
        get length() { return store.size },
        key: i => Array.from(store.keys())[i] ?? null,
        getItem: k => store.get(k) ?? null,
      },
      document: { querySelectorAll: () => [], body: { innerText: '' } },
    }
    sandbox.window = sandbox
    assert.equal(vm.runInNewContext(qqDaily.QQ_DAILY_DETECT_SCRIPT, sandbox), sampleKey)
  }

  // 确认主进程与渲染端都已接入实时在线校验与多通道捕获
  const mainAccountSrc = fs.readFileSync(path.join(rootDir, 'src/main/modules/winMain/musicAccount.ts'), 'utf8')
  assert.match(mainAccountSrc, /onBeforeSendHeaders/)
  assert.doesNotMatch(mainAccountSrc, /clipboard\.readText\(\)/)
  assert.match(mainAccountSrc, /window\.webContents === contents/)
  assert.match(mainAccountSrc, /QQ_DAILY_CAPTURE_SCRIPT/)
  const blankViewSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/views/Search/components/BlankView.vue'), 'utf8')
  assert.match(blankViewSrc, /verifyOfficialDailyKey/)
  assert.match(blankViewSrc, /avatarCornerBadge/)
})
