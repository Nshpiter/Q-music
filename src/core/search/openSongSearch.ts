import { popToRoot } from '@/navigation'
import { setNavActiveId } from '@/core/common'
import commonState from '@/store/common/state'
import { getSearchSetting } from '@/utils/data'
import { buildSongSearchRequest, requestSearch } from './navigation'

export const openSongSearch = async(...args: Parameters<typeof buildSongSearchRequest>) => {
  const request = buildSongSearchRequest(...args)
  if (!request.keyword) return
  const playerId = commonState.componentIds.playDetail
  // 专辑详情必须使用原平台的 ID；普通关键词搜索沿用用户手选的音乐搜索源。
  const preference = request.related ? null : getSearchSetting().catch(() => null)
  if (playerId) await popToRoot(playerId)
  const saved = await preference
  requestSearch({ ...request, source: saved?.musicSource ?? saved?.source ?? request.source })
  setNavActiveId('nav_search')
}
