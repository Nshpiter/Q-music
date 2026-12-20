import searchSonglistState, { type Source, type ListInfoItem } from '@/store/search/songlist/state'
import searchSonglistActions, { type SearchResult } from '@/store/search/songlist/action'
import musicSdk from '@/utils/musicSdk'
import { withBrowseTimeout } from '@/core/browseRequest'

// 各平台共用当前关键词和分页状态，切换平台或刷新时也要作废上一次请求。
let revision = 0

export const setSource: typeof searchSonglistActions['setSource'] = (source) => {
  searchSonglistActions.setSource(source)
}
export const setSearchText: typeof searchSonglistActions['setSearchText'] = (text) => {
  searchSonglistActions.setSearchText(text)
}
const setListInfo: typeof searchSonglistActions.setListInfo = (result, page, text) => {
  return searchSonglistActions.setListInfo(result, page, text)
}

export const clearListInfo: typeof searchSonglistActions.clearListInfo = (source) => {
  revision++
  searchSonglistActions.clearListInfo(source)
}


export const search = async(text: string, page: number, sourceId: Source, refresh = false): Promise<ListInfoItem[]> => {
  const request = ++revision
  const listInfo = searchSonglistState.listInfos[sourceId]!
  const key = `${page}__${sourceId}__${text}`
  if (!refresh && listInfo.key == key && listInfo.list.length) {
    setSearchText(text)
    setSource(sourceId)
    return listInfo.list
  }
  const fetch = async(source: LX.OnlineSource): Promise<SearchResult> => {
    return withBrowseTimeout(musicSdk[source].songList.search(text, page, listInfo.limit) as Promise<SearchResult>)
  }
  try {
    let result: SearchResult | SearchResult[]
    if (sourceId == 'all') {
      const tasks = []
      for (const source of searchSonglistState.sources) {
        if (source == 'all' || (page > 1 && page > (searchSonglistState.maxPages[source] ?? Infinity))) continue
        tasks.push(fetch(source))
      }
      const responses = await Promise.allSettled(tasks)
      result = responses.flatMap(item => item.status == 'fulfilled' ? [item.value] : [])
      if (tasks.length && !result.length) throw new Error('playlist search failed')
    } else result = await fetch(sourceId)
    if (request !== revision) return []
    const list = setListInfo(result, page, text)
    listInfo.key = key
    setSearchText(text)
    return list
  } catch (error) {
    if (request !== revision) return []
    if (page == 1 && !refresh) clearListInfo(sourceId)
    throw error
  }
}
