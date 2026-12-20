import { markRawList } from '@common/utils/vueTools'
import music from '@renderer/utils/musicSdk'
import { withBrowseTimeout } from '@renderer/store/browseRequest'
import { sortInsert, similar } from '@common/utils/common'

import type { ListInfoItem } from './state'
import { sources, maxPages, listInfos } from './state'

interface SearchResult {
  list: ListInfoItem[]
  limit: number
  total: number
  source: LX.OnlineSource
}


/**
 * 按搜索关键词重新排序列表
 * @param list 歌曲列表
 * @param keyword 搜索关键词
 * @returns 排序后的列表
 */
const handleSortList = (list: ListInfoItem[], keyword: string) => {
  let arr: any[] = []
  for (const item of list) {
    sortInsert(arr, {
      num: similar(keyword, item.name),
      data: item,
    })
  }
  return arr.map(item => item.data).reverse()
}


const activeSearches = new Map<string, symbol>()
const setLists = (results: SearchResult[], page: number, text: string): ListInfoItem[] => {
  let totals = []
  let limit = 0
  let list = []
  for (const source of results) {
    list.push(...source.list)
    totals.push(source.total)
    maxPages[source.source] = Math.ceil(source.total / source.limit)
    limit = Math.max(source.limit, limit)
  }
  markRawList(list)

  let listInfo = listInfos.all
  const total = Math.max(0, ...totals)
  if (page == 1 || (total && list.length)) listInfo.total = total
  else listInfo.total = limit * page
  listInfo.page = page
  listInfo.list = handleSortList(list, text)
  if (text && !list.length) listInfo.noItemLabel = window.i18n.t(page > 1 ? 'search__page_empty' : 'no_item')
  else listInfo.noItemLabel = ''
  return listInfo.list
}

const setList = (datas: SearchResult, page: number, text: string): ListInfoItem[] => {
  // console.log(datas.source, datas.list)
  let listInfo = listInfos[datas.source]!
  listInfo.list = markRawList(datas.list)
  if (page == 1 || (datas.total && datas.list.length)) listInfo.total = datas.total
  else listInfo.total = datas.limit * page
  listInfo.page = page
  listInfo.limit = datas.limit
  if (text && !datas.list.length) listInfo.noItemLabel = window.i18n.t(page > 1 ? 'search__page_empty' : 'no_item')
  else listInfo.noItemLabel = ''
  return listInfo.list
}

export const resetListInfo = (sourceId: LX.OnlineSource | 'all'): [] => {
  activeSearches.delete(sourceId)
  let listInfo = listInfos[sourceId]
  if (!listInfo) return []
  listInfo.page = 1
  listInfo.limit = 20
  listInfo.total = 0
  listInfo.list = []
  listInfo.key = null
  listInfo.noItemLabel = ''
  listInfo.tagId = ''
  listInfo.sortId = ''
  return []
}

export const search = async(text: string, page: number, sourceId: LX.OnlineSource | 'all'): Promise<ListInfoItem[]> => {
  const listInfo = listInfos[sourceId]!
  if (!text) return resetListInfo(sourceId)
  const key = `${page}__${sourceId}__${text}`
  if (listInfo.key == key && listInfo.list.length) return listInfo.list
  const request = Symbol(key)
  activeSearches.set(sourceId, request)
  const sameQuery = listInfo.key == `${listInfo.page}__${sourceId}__${text}`
  listInfo.list = []
  listInfo.page = page
  listInfo.noItemLabel = window.i18n.t('list__loading')
  listInfo.key = key
  const fetch = async(source: LX.OnlineSource): Promise<SearchResult> => {
    return withBrowseTimeout(music[source].songList.search(text, page, listInfo.limit))
  }
  try {
    if (sourceId != 'all') {
      const data = await fetch(sourceId)
      if (activeSearches.get(sourceId) !== request) return []
      return setList(data, page, text)
    }
    const tasks = []
    for (const source of sources) {
      if (source == 'all' || (sameQuery && page > 1 && page > (maxPages[source] ?? Infinity))) continue
      tasks.push(fetch(source))
    }
    const results = await Promise.allSettled(tasks)
    if (activeSearches.get(sourceId) !== request) return []
    const matches = results.flatMap(item => item.status == 'fulfilled' ? [item.value] : [])
    if (tasks.length && !matches.length) throw new Error('playlist search failed')
    return setLists(matches, page, text)
  } catch {
    if (activeSearches.get(sourceId) !== request) return []
    listInfo.key = null
    listInfo.noItemLabel = window.i18n.t('list__load_failed')
    return []
  }
}

