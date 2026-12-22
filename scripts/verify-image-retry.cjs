const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const load = (file, deps, timers) => {
  const src = fs.readFileSync(path.join(__dirname, '../src/components/common', file), 'utf8')
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const exports = {}
  vm.runInNewContext(outputText, { exports, require: id => deps[id], ...timers })
  return exports.default
}

// 模拟同一张图的原生事件和布局清理，避免依赖真实网络与定时器。
const mount = () => {
  const tasks = new Map()
  const refs = []
  let index, value, cleanup
  const jsx = (type, props, key) => ({ type, props, key })
  const deps = {
    react: {
      forwardRef: fn => fn,
      memo: fn => fn,
      useRef: initial => (refs[index++] ??= { current: initial }),
      useState: initial => [value ??= initial, next => { value = next }],
      useLayoutEffect: fn => { cleanup = fn() },
    },
    'react-native': { Image: 'Image', View: 'View', StyleSheet: { flatten: s => s } },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/utils/tools': { createStyle: s => s },
    '@/theme': { BorderRadius: {} },
  }
  const retry = load('RetryImage.tsx', deps, {
    setTimeout: (fn, delay) => { tasks.set(fn, delay); return fn },
    clearTimeout: fn => tasks.delete(fn),
  })
  deps['./RetryImage'] = { default: retry }
  const request = element => {
    assert.equal(element.type, retry)
    return retry(element.props, element.props.ref)
  }
  const render = element => {
    cleanup?.()
    index = 0
    return element.type(element.props, element.props.ref)
  }
  return {
    image: load('Image.tsx', deps),
    background: load('ImageBackground.tsx', deps),
    tasks, request, render,
    unmount: () => cleanup(),
    advance: () => {
      assert.equal(tasks.size, 1)
      const [[fn, delay]] = tasks
      tasks.delete(fn)
      fn()
      return delay
    },
  }
}

test('#70 背景网络错误后同地址重新加载，保留原生引用、模糊参数和加载完成回调', () => {
  const view = mount()
  const calls = []
  const source = { uri: 'https://example.com/a', headers: { Accept: 'image/*' } }
  const ref = () => {}
  const parent = view.background({
    source, imageRef: ref, blurRadius: 24, children: '歌词',
    onError: () => calls.push('error'), onLoad: () => calls.push('load'), onLoadEnd: () => calls.push('end'),
  })
  assert.equal(parent.props.children[1], '歌词')
  const request = view.request(parent.props.children[0])
  const first = view.render(request)
  first.props.onError()
  first.props.onError()
  first.props.onLoadEnd()
  assert.deepEqual(calls, [])
  assert.ok(view.advance() > 0)
  const second = view.render(request)
  assert.notEqual(first.key, second.key)
  assert.equal(second.props.ref, ref)
  assert.equal(second.props.source, source)
  assert.equal(second.props.blurRadius, 24)
  first.props.onError()
  first.props.onLoad()
  second.props.onLoad()
  second.props.onLoadEnd()
  assert.deepEqual(calls, ['load', 'end'])
  assert.equal(view.tasks.size, 0)
})

test('#70 封面退避重试有上限，失败只上报一次，保留缓存策略和占位图', () => {
  const view = mount()
  const failed = []
  const url = 'http://example.com/b'
  const request = view.request(view.image({ url, cache: false, onError: uri => failed.push(uri) }))
  const initial = view.render(request)
  assert.equal(initial.props.source.cache, 'reload')
  initial.props.onError()
  const delay = view.advance()
  view.render(request).props.onError()
  assert.ok(view.advance() > delay)
  assert.deepEqual(failed, [])
  const final = view.render(request)
  final.props.onError()
  final.props.onError()
  assert.deepEqual(failed, [url])
  assert.equal(view.tasks.size, 0)
  assert.equal(view.render(request), request.props.fallback)
})

test('#70 换图或卸载后取消旧重试并忽略旧事件', () => {
  const view = mount()
  const first = view.request(view.image({ url: 'https://example.com/1' }))
  const second = view.request(view.image({ url: 'https://example.com/2' }))
  assert.notEqual(first.key, second.key)
  const native = view.render(first)
  assert.equal(native.props.source.cache, 'force-cache')
  native.props.onError()
  assert.equal(view.tasks.size, 1)
  view.unmount()
  native.props.onError()
  assert.equal(view.tasks.size, 0)
})

test('#70 本地路径和打包资源不重试，背景最终失败时补齐 Android 缺失的结束事件', () => {
  for (const url of ['/sdcard/test.jpg', 42]) {
    const view = mount()
    const request = view.request(view.image({ url }))
    const native = view.render(request)
    assert.equal(native.props.source.uri ?? native.props.source, url === 42 ? 42 : 'file://' + url)
    native.props.onError()
    assert.equal(view.render(request), request.props.fallback)
    assert.equal(view.tasks.size, 0)
  }
  const view = mount()
  const calls = []
  const bg = view.background({ source: { uri: 'https://example.com/missing' }, onError: () => calls.push('error'), onLoadEnd: () => calls.push('end') })
  const request = view.request(bg.props.children[0])
  for (let i = 0; i < 2; i++) {
    view.render(request).props.onError()
    view.advance()
  }
  const final = view.render(request)
  final.props.onError()
  assert.deepEqual(calls, ['error', 'end'])
  final.props.onLoadEnd()
  assert.deepEqual(calls, ['error', 'end'])
})
