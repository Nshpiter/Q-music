import { useEffect, useMemo, useState } from 'react'
import state, { type InitState } from './state'
import { getListMusics } from '@/core/list'
import { LIST_IDS } from '@/config/constant'

export const useMyList = () => {
  const [lists, setList] = useState(state.allList)
  lists[0].name = global.i18n.t('list_name_default')
  lists[1].name = global.i18n.t('list_name_love')

  useEffect(() => {
    const handleConfigUpdate = (keys: Array<keyof LX.AppSetting>) => {
      if (!keys.includes('common.langId')) return
      setList((lists) => {
        lists[0].name = global.i18n.t('list_name_default')
        lists[1].name = global.i18n.t('list_name_love')
        return [...lists]
      })
    }
    global.state_event.on('mylistUpdated', setList)
    global.state_event.on('configUpdated', handleConfigUpdate)
    return () => {
      global.state_event.off('mylistUpdated', setList)
      global.state_event.off('configUpdated', handleConfigUpdate)
    }
  }, [])

  return lists
}

/**
 * 试听列表是否还有歌曲。
 * 试听列表已被播放历史取代，界面默认隐藏；只有老用户里面仍有歌时才显示，方便把歌移走。
 */
// 缓存上一次的结果，后续挂载的页面和弹窗同步拿到，避免试听列表行晚一拍插入造成跳动。
let cachedHasAuditionMusic = false

export const useHasAuditionMusic = (): boolean => {
  const [hasMusic, setHasMusic] = useState(cachedHasAuditionMusic)

  useEffect(() => {
    let active = true
    const refresh = () => {
      void getListMusics(LIST_IDS.DEFAULT).then(musics => {
        cachedHasAuditionMusic = musics.length > 0
        if (active) setHasMusic(cachedHasAuditionMusic)
      }).catch(() => {
        // 读取失败时保持显示，避免把仍有数据的列表藏起来。
        cachedHasAuditionMusic = true
        if (active) setHasMusic(true)
      })
    }
    const handleUpdate = (ids: string[]) => { if (ids.includes(LIST_IDS.DEFAULT)) refresh() }
    refresh()
    global.app_event.on('myListMusicUpdate', handleUpdate)
    return () => {
      active = false
      global.app_event.off('myListMusicUpdate', handleUpdate)
    }
  }, [])

  return hasMusic
}

export const filterAuditionList = <T extends { id: string }>(lists: readonly T[], hasAuditionMusic: boolean): T[] => {
  return hasAuditionMusic ? [...lists] : lists.filter(list => list.id != LIST_IDS.DEFAULT)
}

/** 界面上可见的歌单：空的试听列表不再展示。 */
export const useVisibleMyList = () => {
  const lists = useMyList()
  const hasAuditionMusic = useHasAuditionMusic()
  return useMemo(() => filterAuditionList(lists, hasAuditionMusic), [lists, hasAuditionMusic])
}

export const useActiveListId = () => {
  const [id, setId] = useState(state.activeListId)

  useEffect(() => {
    global.state_event.on('mylistToggled', setId)
    return () => {
      global.state_event.off('mylistToggled', setId)
    }
  }, [])

  return id
}


export const useMusicList = () => {
  const [list, setList] = useState<LX.List.ListMusics>([])

  useEffect(() => {
    const handleToggle = (activeListId: string) => {
      void getListMusics(activeListId).then((list) => {
        setList([...list])
      })
    }
    const handleChange = (ids: string[]) => {
      if (!ids.includes(state.activeListId)) return
      void getListMusics(state.activeListId).then((list) => {
        setList([...list])
      })
    }
    global.state_event.on('mylistToggled', handleToggle)
    global.app_event.on('myListMusicUpdate', handleChange)

    handleToggle(state.activeListId)

    return () => {
      global.state_event.off('mylistToggled', handleToggle)
      global.app_event.off('myListMusicUpdate', handleChange)
    }
  }, [])

  return list
}

export const useMusicExistsList = (list: LX.List.MyListInfo, musicInfo: LX.Music.MusicInfo) => {
  const [isExists, setExists] = useState(false)

  useEffect(() => {
    void getListMusics(list.id).then((musics) => {
      setExists(musics.some(s => s.id == musicInfo.id))
    })
  }, [list.id, musicInfo.id])

  return isExists
}

export const useListFetching = (listId: string) => {
  const [fetching, setFetching] = useState(!!state.fetchingListStatus[listId])

  useEffect(() => {
    let prevStatus = state.fetchingListStatus[listId]
    const handleUpdate = (status: InitState['fetchingListStatus']) => {
      let currentStatus = status[listId]
      if (currentStatus == null || prevStatus == status[listId]) return
      setFetching(prevStatus = currentStatus)
    }
    global.state_event.on('fetchingListStatusUpdated', handleUpdate)
    return () => {
      global.state_event.off('fetchingListStatusUpdated', handleUpdate)
    }
  }, [listId])

  return fetching
}

