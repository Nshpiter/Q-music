const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const ts = require('typescript')
function load(file, modules = {}) {
  const context = { exports: {}, require: id => { if (!(id in modules)) throw Error(id); return modules[id] } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/core/search', file), 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText, context)
  return context.exports
}
const song = { id: 'tx_1', name: '歌曲', singer: '歌手甲、歌手乙', source: 'tx', meta: { albumName: '专辑', albumId: '123' } }

function playlistFixture() {
  const pending = []
  const sdk = { sources: [{ id: 'tx' }, { id: 'wy' }] }
  for (const { id } of sdk.sources) {
    sdk[id] = { songList: { search: (text, page, limit) => new Promise((resolve, reject) => pending.push({
      text, page, reject, success: name => resolve({ source: id, list: [{ name }], limit, total: 50 }),
    })) } }
  }
  const modules = { '@/utils/musicSdk': { default: sdk } }
  const state = load('../../store/search/songlist/state.ts', modules)
  const action = load('../../store/search/songlist/action.ts', {
    './state': state, '@/utils/common': { similar: () => 1, sortInsert: (arr, value) => arr.push(value) },
  })
  const api = load('songlist.ts', {
    ...modules, '@/store/search/songlist/state': state, '@/store/search/songlist/action': action,
    '@/core/browseRequest': { withBrowseTimeout: operation => operation },
  })
  return { ...api, pending, state: state.default }
}

test('歌单同词重搜后旧成功和旧失败不覆盖结果，换平台也不回写上次搜索', async() => {
  const { search, pending, state } = playlistFixture()
  const first = search('A', 1, 'tx')
  const second = search('B', 1, 'tx')
  const newest = search('A', 1, 'tx')
  pending[2].success('new')
  await newest
  pending[1].reject(Error('offline'))
  pending[0].success('stale')
  await Promise.all([first, second])
  assert.equal(state.listInfos.tx.list[0].name, 'new')
  const previousSource = search('other', 1, 'wy')
  await search('A', 1, 'tx')
  pending[3].success('wy')
  await previousSource
  assert.equal(state.source, 'tx')
  assert.equal(state.searchText, 'A')
  assert.equal(pending.length, 4)
})

test('歌单下拉刷新绕过缓存并替换旧结果；失败保留原列表且可重试', async() => {
  for (const source of ['tx', 'all']) {
    const { search, pending, state } = playlistFixture()
    const initial = search('A', 1, source)
    pending.splice(0).forEach(item => item.success('original'))
    await initial
    assert.equal((await search('A', 1, source))[0].name, 'original')
    assert.equal(pending.length, 0)
    const refresh = () => search('A', 1, source, true)
    const failure = refresh()
    pending.splice(0).forEach(item => item.reject(Error('offline')))
    await assert.rejects(failure)
    assert.equal(state.listInfos[source].list[0].name, 'original')
    const retry = refresh()
    pending.splice(0).forEach(item => item.success('refreshed'))
    assert.equal((await retry)[0].name, 'refreshed')
    assert.equal(state.listInfos[source].page, 1)
  }
})

test('歌单下拉刷新失败后按重试仍强制刷新首页，下一次上拉才继续分页', async() => {
  const calls = []
  const api = load('../../screens/Home/Views/Search/SonglistList.tsx', {
    react: {
      forwardRef: render => render, useCallback: fn => fn, useRef: current => ({ current }),
      useEffect: fn => fn(), useImperativeHandle: (ref, init) => { ref.current = init() },
    },
    'react/jsx-runtime': { jsx: (type, props) => props },
    '@/screens/Home/Views/SongList/components/Songlist': {},
    '@/store/search/songlist/state': { default: { source: 'tx', searchText: '歌曲', listInfos: { tx: { page: 1, list: [{}] } }, maxPages: { tx: 3 } } },
    '@/core/search/songlist': { search: async(text, page, source, refresh) => {
      calls.push([page, refresh])
      if (calls.length == 2) throw Error('offline')
      return []
    } },
  })
  const ref = {}
  const list = api.default({}, ref)
  ref.current.loadList('歌曲', 'tx')
  await new Promise(setImmediate)
  list.onRefresh()
  await new Promise(setImmediate)
  list.onLoadMore()
  await new Promise(setImmediate)
  list.onLoadMore()
  assert.deepEqual(calls, [[1, false], [1, true], [1, true], [2, false]])
})

test('聚合专辑按平台及发行 ID 区分同名结果，失败的平台从原页重试', async() => {
  let wyOffline = true
  const calls = []
  const api = load('albums.ts', {
    '@/core/browseRequest': { withBrowseTimeout: pending => pending },
    '@/utils/musicSdk/tx/musicSearch': { default: { musicSearch: async(text, page, limit, retry, type) => {
      calls.push(['tx', page])
      assert.equal(type, 2)
      return { meta: { sum: 21 }, body: { item_album: Array.from({ length: page == 1 ? limit : 1 }, (_, i) => ({ albummid: String((page - 1) * limit + i + 1), name: '同名专辑' })) } }
    } } },
    '@/utils/musicSdk/wy/utils': { eapiRequest: (url, params) => {
      calls.push(['wy', params.offset])
      assert.equal(params.type, 10)
      return { promise: wyOffline ? Promise.reject(Error('offline')) : Promise.resolve({ body: { code: 200, result: { albumCount: 1, albums: [{ id: 1, name: '同名专辑', artists: [{ name: '歌手' }] }] } } }) }
    } },
    '@/utils/request': { httpFetch: url => {
      assert.equal(new URL(url).searchParams.get('keyword'), '同名 & live')
      return { promise: Promise.resolve({ body: { status: 1, data: { total: 1, info: [{ albumid: 1, albumname: '同名专辑' }] } } }) }
    } },
  })
  assert.equal(api.firstAlbumPages('bi').length, 0)
  const first = await api.searchAlbumPages('同名 & live', api.firstAlbumPages('all'))
  assert.deepEqual(Array.from(first.list.slice(0, 2), item => [item.source, item.id]), [['tx', '1'], ['kg', '1']])
  assert.deepEqual(Array.from(first.failed), ['wy'])
  wyOffline = false
  const second = await api.searchAlbumPages('同名 & live', first.next)
  assert.deepEqual(Array.from(second.list, item => [item.source, item.id]), [['tx', '21'], ['wy', '1']])
  assert.equal(second.next.length, 0)
  assert.deepEqual(calls, [['tx', 1], ['wy', 0], ['tx', 2], ['wy', 0]])
})

test('未挂载时保留最后一次搜索，已挂载时即时消费，卸载后不再接收', () => {
  const nav = load('navigation.ts')
  nav.requestSearch(nav.buildSongSearchRequest(song, 'song'))
  nav.requestSearch(nav.buildSongSearchRequest(song, 'artist', '歌手乙'))
  assert.equal(nav.takeSearchRequest().keyword, '歌手乙')
  assert.equal(nav.takeSearchRequest(), null)
  const received = []
  const off = nav.onSearchRequest(() => received.push(nav.takeSearchRequest()))
  nav.requestSearch(nav.buildSongSearchRequest(song, 'album'))
  assert.equal(received[0].related.song.id, song.id)
  off()
  nav.requestSearch(nav.buildSongSearchRequest(song, 'song'))
  assert.equal(received.length, 1)
  assert.equal(nav.takeSearchRequest().keyword, '歌曲')
})

test('发现页搜索入口聚焦请求：未挂载时挂起一次，挂载后立即单次消费', () => {
  const nav = load('navigation.ts')
  assert.equal(nav.takeSearchFocusRequest(), false)
  nav.requestSearchFocus()
  assert.equal(nav.takeSearchFocusRequest(), true)
  assert.equal(nav.takeSearchFocusRequest(), false)

  let focused = 0
  const off = nav.onSearchFocusRequest(() => {
    if (nav.takeSearchFocusRequest()) focused++
  })
  nav.requestSearchFocus()
  assert.equal(focused, 1)
  assert.equal(nav.takeSearchFocusRequest(), false)
  off()
  nav.requestSearchFocus()
  assert.equal(focused, 1)
  assert.equal(nav.takeSearchFocusRequest(), true)
})

test('多歌手单独搜索，缺专辑 ID 时降级关键词，本地音乐不请求平台专辑', () => {
  const nav = load('navigation.ts')
  const artist = nav.buildSongSearchRequest(song, 'artist', '歌手乙')
  assert.equal(artist.source, 'tx'); assert.equal(artist.keyword, '歌手乙'); assert.equal(artist.related, undefined)
  const missing = nav.buildSongSearchRequest({ ...song, meta: { albumName: '专辑' } }, 'album')
  assert.equal(missing.keyword, '专辑'); assert.equal(missing.related, undefined)
  const local = nav.buildSongSearchRequest({ ...song, source: 'local' }, 'album')
  assert.equal(local.source, 'all'); assert.equal(local.related, undefined)
})

test('播放页关键词沿用手选音乐源；切换分类、外部跳转和查看原平台专辑不会覆盖它', async() => {
  const nav = load('navigation.ts')
  let saved = { source: 'wy', type: 'music' }
  const data = load('../../utils/data.ts', {
    '@/plugins/storage': { getData: async() => saved, saveData: async(_, value) => { saved = { ...value } } },
    '@/config/constant': { storageDataPrefix: {}, NAV_MENUS: [], DEFAULT_SETTING: { search: { source: 'all', type: 'music' } } },
    './common': { throttle: fn => fn }, './userApiImport': {},
  })
  const api = load('openSongSearch.ts', {
    './navigation': nav, '@/utils/data': data,
    '@/navigation': {}, '@/core/common': { setNavActiveId() {} },
    '@/store/common/state': { default: { componentIds: {} } },
  })
  const search = async(...args) => { await api.openSongSearch(...args); return nav.takeSearchRequest() }
  assert.equal((await search(song, 'song')).source, 'wy')
  await data.saveSearchSetting({ source: 'bi', musicSource: 'bi' })
  await data.saveSearchSetting({ type: 'album', source: 'all' })
  assert.equal(saved.musicSource, 'bi')
  assert.equal((await search(song, 'artist', '歌手甲')).source, 'bi')
  const keyword = await search(song, 'albumKeyword')
  assert.equal(keyword.source, 'bi')
  assert.equal(keyword.keyword, '专辑')
  assert.equal(keyword.related, undefined)
  const native = await search(song, 'album')
  assert.equal(native.source, 'tx')
  assert.equal(native.related.song.id, song.id)
  assert.equal((await search({ ...song, source: 'local' }, 'album')).source, 'bi')
  await data.saveSearchSetting({ source: 'all', musicSource: 'all' })
  assert.equal((await search(song, 'song')).source, 'all')
  assert.equal(await search({ ...song, meta: {} }, 'albumKeyword'), null)
})

test('播放器关闭完成后才切换主页搜索；导航失败不发布残留请求', async() => {
  const nav = load('navigation.ts')
  const calls = []
  let finish
  const state = { componentIds: { home: 'home', playDetail: 'player' } }
  const api = load('openSongSearch.ts', {
    './navigation': nav,
    '@/utils/data': { getSearchSetting: async() => { throw Error('unavailable') } },
    '@/navigation': { popToRoot: id => { calls.push(id); return new Promise(resolve => { finish = resolve }) } },
    '@/core/common': { setNavActiveId: id => calls.push(id) },
    '@/store/common/state': { default: state },
  })
  const pending = api.openSongSearch(song, 'artist', '歌手乙')
  assert.deepEqual(calls, ['player']); assert.equal(nav.takeSearchRequest(), null)
  finish(); await pending
  const request = nav.takeSearchRequest()
  assert.deepEqual(calls, ['player', 'nav_search']); assert.equal(request.keyword, '歌手乙'); assert.equal(request.source, 'tx')
  const failed = load('openSongSearch.ts', {
    './navigation': nav,
    '@/utils/data': { getSearchSetting: async() => ({ source: 'kg' }) },
    '@/navigation': { popToRoot: async() => { throw Error('gone') } },
    '@/core/common': { setNavActiveId: () => assert.fail('must not switch') },
    '@/store/common/state': { default: state },
  })
  await assert.rejects(failed.openSongSearch(song, 'album'), /gone/)
  assert.equal(nav.takeSearchRequest(), null)
})
