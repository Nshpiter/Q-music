const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function fixture() {
  let fail = true, confirm = true, count = 8
  const messages = [], cleared = []
  const dialog = async info => { messages.push(info.message) }
  dialog.confirm = async() => confirm
  const deps = {
    '@common/utils/vueTools': require('vue'), '@renderer/plugins/Dialog': { dialog },
    '@renderer/plugins/i18n': { useI18n: () => key => key }, '@common/utils/common': { sizeFormate: size => size + ' B' },
    '@renderer/core/music/utils': { clearSourceMatchCache: () => cleared.push('memory') },
    '@renderer/store/setting': {}, '@renderer/store/list/listManage': {}, '@renderer/store/dislikeList': {},
    './DislikeListModal.vue': {}, '@common/constants': {},
    '@renderer/utils/ipc': new Proxy({}, { get: (_, key) => async() => {
      if (key.startsWith('get')) return count
      if (fail) throw Error('IPC unavailable')
      cleared.push(key)
      count = 0
    } }),
  }
  const file = path.join(__dirname, '../src/renderer/views/Setting/components/SettingOther.vue')
  const source = require('@vue/compiler-sfc').parse(fs.readFileSync(file, 'utf8')).descriptor.script.content
  const context = { exports: {}, require: id => {
    if (id in deps) return deps[id]
    throw Error(id)
  } }
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context)
  return { api: context.exports.default.setup(), cleared, messages, allow: () => { fail = false }, cancel: () => { confirm = false } }
}

test('五种清理操作失败恢复可用、重复点击不重复提交，重试时只清所选项', async() => {
  for (const [name, count, command] of [
    ['Resource', 'cacheSize', 'clearCache'], ['OtherSource', 'otherSourceCount', 'clearOtherSource'],
    ['MusicUrl', 'musicUrlCount', 'clearMusicUrl'], ['LyricRaw', 'lyricRawCount', 'clearLyricRaw'],
    ['LyricEdited', 'lyricEditedCount', 'clearLyricEdited'],
  ]) {
    const f = fixture()
    const action = f.api[name == 'Resource' ? 'clearResourceCache' : 'handleClear' + name + 'Cache']
    const busy = f.api['isDisabled' + name + 'CacheClear']
    await Promise.all([action(), action()])
    assert.deepEqual(f.messages, ['setting__other_cache_clear_failed'])
    assert.deepEqual(f.cleared, [])
    assert.equal(busy.value, false)
    f.allow()
    await Promise.all([action(), action()])
    assert.deepEqual(f.cleared, name == 'OtherSource' ? [command, 'memory'] : [command])
    assert.equal(f.api[count].value, name == 'Resource' ? '0 B' : 0)
    assert.equal(busy.value, false)
  }
})

test('取消资源或手改歌词清理后不提交，按钮恢复可用', async() => {
  const f = fixture()
  f.allow()
  f.cancel()
  await f.api.clearResourceCache()
  await f.api.handleClearLyricEditedCache()
  assert.equal(f.api.isDisabledResourceCacheClear.value, false)
  assert.equal(f.api.isDisabledLyricEditedCacheClear.value, false)
  assert.deepEqual(f.cleared, [])
})
