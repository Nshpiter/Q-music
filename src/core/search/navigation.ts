export interface SearchNavigationRequest {
  keyword: string
  source: LX.OnlineSource | 'all'
  related?: { kind: 'album', song: LX.Music.MusicInfo }
}

// 搜索页可能尚未挂载；保留最新请求，避免切换主页时丢失自动搜索。
let pending: SearchNavigationRequest | null = null
const listeners = new Set<() => void>()
export const requestSearch = (request: SearchNavigationRequest) => {
  pending = request
  for (const listener of listeners) listener()
}
export const takeSearchRequest = () => {
  const request = pending
  pending = null
  return request
}
export const onSearchRequest = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// 从发现页点击顶部搜索框跳转搜索页时，自动聚焦输入框唤起键盘与热搜面板。
let pendingFocus = false
const focusListeners = new Set<() => void>()
export const requestSearchFocus = () => {
  pendingFocus = true
  for (const listener of focusListeners) listener()
}
export const takeSearchFocusRequest = () => {
  const shouldFocus = pendingFocus
  pendingFocus = false
  return shouldFocus
}
export const onSearchFocusRequest = (listener: () => void) => {
  focusListeners.add(listener)
  return () => { focusListeners.delete(listener) }
}

// 同步发现页与搜索页顶栏的平台选择器状态
type SearchNavSource = LX.OnlineSource | 'all'
const sourceListeners = new Set<(source: SearchNavSource) => void>()
export const notifySearchSourceChanged = (source: SearchNavSource) => {
  for (const listener of sourceListeners) listener(source)
}
export const onSearchSourceChanged = (listener: (source: SearchNavSource) => void) => {
  sourceListeners.add(listener)
  return () => { sourceListeners.delete(listener) }
}

export const buildSongSearchRequest = (song: LX.Music.MusicInfo, kind: 'song' | 'artist' | 'album' | 'albumKeyword', artist = song.singer): SearchNavigationRequest => {
  const keyword = (kind == 'artist' ? artist : kind == 'song' ? song.name : song.meta.albumName ?? '').trim()
  const albumId = song.source == 'local' ? null : song.source == 'tx' && song.meta.albumMid ? song.meta.albumMid : song.meta.albumId
  return {
    keyword,
    source: song.source == 'local' ? 'all' : song.source,
    ...(kind == 'album' && ['tx', 'wy', 'kg'].includes(song.source) && albumId ? { related: { kind, song } } : {}),
  }
}
