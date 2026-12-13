const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const load = () => {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/core/music/sourceMemory.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const context = { exports: {} }
  vm.runInNewContext(code, context)
  return context.exports
}

test('换源会话缓存按字符串 key 读写，超出容量只淘汰最久未用的一条', () => {
  const { createSourceMemory } = load()
  const memory = createSourceMemory(2)
  memory.set('kw_1', 'a')
  memory.set('kw_2', 'b')
  assert.equal(memory.get('kw_1'), 'a') // 读取会刷新为最近使用
  memory.set('kw_3', 'c')
  assert.equal(memory.get('kw_2'), undefined, '最久未用的条目被淘汰')
  assert.equal(memory.get('kw_1'), 'a', '刚读过的条目保留，不会整表清空')
  assert.equal(memory.get('kw_3'), 'c')
  memory.delete('kw_3')
  assert.equal(memory.get('kw_3'), undefined)
})

test('歌曲换源 key 与对象引用无关：同一首歌的不同对象副本命中同一条记忆', () => {
  const { getSourceMemoryKey } = load()
  assert.equal(getSourceMemoryKey({ id: 'kw_1', source: 'kw' }), getSourceMemoryKey({ id: 'kw_1', source: 'kw', meta: {} }))
  assert.equal(getSourceMemoryKey({ id: 'd1', progress: 0, metadata: { musicInfo: { id: 'kw_1', source: 'kw' } } }), 'kw_kw_1')
  assert.notEqual(getSourceMemoryKey({ id: 'kw_1', source: 'kw' }), getSourceMemoryKey({ id: 'kw_1', source: 'kg' }))
})
