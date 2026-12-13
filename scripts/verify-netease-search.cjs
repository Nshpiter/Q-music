const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const sdk = path.join(__dirname, '../src/utils/musicSdk/wy')
const adapter = ts.transpileModule(fs.readFileSync(path.join(sdk, 'musicSearch.js'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText

function fixture(...responses) {
  const calls = []
  const dependencies = {
    '../../index': { sizeFormate: String, formatPlayTime: String },
    './utils/index': {
      eapiRequest(endpoint, params) {
        calls.push({ endpoint, params })
        const next = responses.shift()
        assert.ok(next, 'unexpected request')
        return { promise: next instanceof Error ? Promise.reject(next) : Promise.resolve({ body: next }) }
      },
    },
  }
  const context = { exports: {}, require: key => dependencies[key] }
  vm.runInNewContext(adapter, context)
  return { api: context.exports.default, calls }
}

test('网易云搜索保留正常歌曲并容忍无音质、歌手、专辑的条目', async () => {
  const fullSong = { id: 11, name: '甲', ar: [{ name: '歌手' }], al: { name: '专辑', picUrl: 'cover' }, privilege: { maxbr: 999000, maxBrLevel: 'hires' }, dt: 12000 }
  const { api, calls } = fixture({ code: 200, data: { resources: [null, { baseInfo: {} }, { baseInfo: { simpleSongData: fullSong } }, { baseInfo: { simpleSongData: { id: 12, name: '乙' } } }], totalCount: 45 } })
  const result = await api.search('测试', 1, 20)
  assert.equal(result.list.length, 2)
  assert.equal(result.list[0].types.map(item => item.type).join(','), '128k,320k,flac,flac24bit')
  assert.equal(result.list[0].singer, '歌手')
  assert.equal(result.list[0].interval, '12')
  assert.equal(result.list[1].albumName, '')
  assert.equal(result.allPage, 3)
  assert.equal(result.limit, 20)
  assert.equal(calls.length, 1)
})

test('网易云搜索在主接口异常时以同一关键词和分页请求备用接口', async () => {
  for (const failure of [new Error('network'), { code: 503 }, { code: 200, data: { resources: [{}] } }]) {
    const { api, calls } = fixture(failure, { code: 200, result: { songs: [{ id: 31, name: '备用', artists: [{ name: '艺人' }], album: { name: '旧专辑' } }], songCount: 21 } })
    const result = await api.search('测试', 2, 20)
    assert.equal(calls.length, 2)
    assert.equal(calls[1].params.s, '测试')
    assert.equal(calls[1].params.offset, 20)
    assert.equal(calls[1].params.limit, 20)
    assert.equal(result.list[0].singer, '艺人')
    assert.equal(result.list[0].albumName, '旧专辑')
    assert.equal(result.total, 21)
  }
})

test('网易云无匹配不重试，总数缺失的满页可以继续翻，末页停止', async () => {
  const song = { id: 11, name: '测试' }
  const { api, calls } = fixture({ code: 200, data: { totalCount: 0 } }, { code: 200, data: { resources: [song, song], totalCount: 0 } }, { code: 200, data: { resources: [song] } }, { code: 200, data: { resources: [], totalCount: 99 } })
  assert.equal((await api.search('无匹配')).total, 0)
  assert.equal((await api.search('测试', 2, 2)).allPage, 3)
  assert.equal((await api.search('测试', 3, 2)).allPage, 3)
  assert.equal((await api.search('测试', 4, 2)).allPage, 3)
  assert.equal(calls.length, 4)
})

test('网易云主备接口均失败时保留加载失败提示', async () => {
  const { api, calls } = fixture({ code: 500 }, { code: 503 })
  await assert.rejects(api.search('测试'), /搜索请求失败/)
  assert.equal(calls.length, 2)
})

test('手机连续搜索时迟到的失败不能擦掉新结果，下拉刷新重新请求', async () => {
  const info = { limit: 30, list: [], page: 0, key: null }
  const pending = []
  const deps = {
    '@/store/search/music/state': { default: { listInfos: { wy: info }, sources: ['wy'] } },
    '@/store/search/music/action': { default: {
      setListInfo(data, page) { info.list = data.list; info.page = page; return info.list },
      clearListInfo() { info.list = [] },
      setSearchText() {},
      setSource() {},
    } },
    '@/utils/musicSdk': { default: { wy: { musicSearch: { search() { return new Promise((resolve, reject) => pending.push({ resolve, reject })) } } } } },
    '@/utils/musicSdk/bi': {},
  }
  const source = fs.readFileSync(path.join(__dirname, '../src/core/search/music.ts'), 'utf8')
  const context = { exports: {}, require: key => deps[key] }
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
  const { search } = context.exports
  const stale = search('旧', 1, 'wy')
  const current = search('新', 1, 'wy')
  pending[1].resolve({ list: ['新歌'] })
  await current
  pending[0].reject(new Error('timeout'))
  await stale
  assert.deepEqual(await search('新', 1, 'wy'), ['新歌'])
  assert.equal(pending.length, 2)
  const refresh = search('新', 1, 'wy', true)
  pending[2].resolve({ list: ['刷新结果'] })
  assert.deepEqual(await refresh, ['刷新结果'])
})

test('网易云搜索透传歌曲别名与译名原始数据，供歌单内用中文名检索外语歌（#63）', async () => {
  const song = { id: 41, name: 'Lemon', alia: ['柠檬'], tns: ['檸檬'], ar: [{ name: '米津玄師' }], al: { name: 'Lemon' } }
  const { api } = fixture({ code: 200, data: { resources: [{ baseInfo: { simpleSongData: song } }], totalCount: 1 } })
  const result = await api.search('柠檬', 1, 20)
  assert.deepEqual(JSON.parse(JSON.stringify(result.list[0].alias)), [['柠檬'], ['檸檬']])
})
