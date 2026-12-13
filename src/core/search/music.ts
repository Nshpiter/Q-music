import searchMusicState, { type Source } from '@/store/search/music/state'
import searchMusicActions, { type SearchResult } from '@/store/search/music/action'
import musicSdk from '@/utils/musicSdk'
import { bilibiliClient } from '@/utils/musicSdk/bi'

export const setSource: typeof searchMusicActions['setSource'] = (source) => {
  searchMusicActions.setSource(source)
  if (source == 'bi') void bilibiliClient.prepareSearch().catch(() => {})
}
export const setSearchText: typeof searchMusicActions['setSearchText'] = (text) => {
  searchMusicActions.setSearchText(text)
}
export const setListInfo: typeof searchMusicActions.setListInfo = (result, id, page) => {
  return searchMusicActions.setListInfo(result, id, page)
}

export const clearListInfo: typeof searchMusicActions.clearListInfo = (source) => {
  searchMusicActions.clearListInfo(source)
}


let latestRequest = 0
export const search = async(text: string, page: number, sourceId: Source, refresh = false): Promise<LX.Music.MusicInfoOnline[]> => {
  const request = ++latestRequest
  const listInfo = searchMusicState.listInfos[sourceId]!
  if (!text) return []
  const key = `${page}__${text}`
  if (!refresh && listInfo.list.length && (listInfo.key == key || (page == 1 && listInfo.key == `${listInfo.page}__${text}`))) {
    setSearchText(text)
    setSource(sourceId)
    return listInfo.list
  }
  if (sourceId == 'all') {
    let task = []
    for (const source of searchMusicState.sources) {
      if (source == 'all' || source == 'bi') continue
      task.push(((musicSdk[source]?.musicSearch.search(text, page, searchMusicState.listInfos.all.limit) as Promise<SearchResult>) ?? Promise.reject(new Error('source not found: ' + source))).catch((error: any) => {
        console.log(error)
        return {
          allPage: 1,
          limit: 30,
          list: [],
          source,
          total: 0,
        }
      }))
    }
    return Promise.all(task).then((results: SearchResult[]) => {
      if (request != latestRequest) return []
      listInfo.key = key
      setSearchText(text)
      setSource(sourceId)
      return setListInfo(results, page, text)
    })
  } else {
    return (musicSdk[sourceId]?.musicSearch.search(text, page, listInfo.limit).then((data: SearchResult) => {
      if (request != latestRequest) return []
      listInfo.key = key
      setSearchText(text)
      return setListInfo(data, page, text)
    }) ?? Promise.reject(new Error('source not found: ' + sourceId))).catch((err: any) => {
      if (request != latestRequest) return []
      if (page == 1) {
        listInfo.key = null
        clearListInfo(sourceId)
      }
      throw err
    })
  }
}

