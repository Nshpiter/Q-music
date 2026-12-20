import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react'

import { search } from '@/core/search/songlist'
import Songlist, { type SonglistProps, type SonglistType } from '@/screens/Home/Views/SongList/components/Songlist'
import searchSonglistState, { type Source } from '@/store/search/songlist/state'

export interface MusicListType {
  loadList: (text: string, source: Source) => void
}

export default forwardRef<MusicListType, {}>((props, ref) => {
  const listRef = useRef<SonglistType>(null)
  const searchInfoRef = useRef<{ text: string, source: Source }>({ text: '', source: 'kw' })
  const isUnmountedRef = useRef(false)
  const requestIdRef = useRef(0)
  const retryRefresh = useRef(false)
  const loadPage = useCallback(async(page: number, refresh = false) => {
    const requestId = ++requestIdRef.current
    retryRefresh.current = false
    const { text, source } = searchInfoRef.current
    listRef.current?.setStatus(refresh ? 'refreshing' : 'loading')
    try {
      const list = await search(text, page, source, refresh)
      if (isUnmountedRef.current || requestId != requestIdRef.current) return
      listRef.current?.setList(list, source == 'all')
      listRef.current?.setStatus((searchSonglistState.maxPages[source] ?? 0) <= page ? 'end' : 'idle')
    } catch {
      if (isUnmountedRef.current || requestId != requestIdRef.current) return
      retryRefresh.current = refresh
      listRef.current?.setStatus('error')
    }
  }, [])

  useImperativeHandle(ref, () => ({
    loadList(text, source) {
      searchInfoRef.current = { text, source }
      const info = searchSonglistState.listInfos[source]!
      const resume = searchSonglistState.searchText == text && searchSonglistState.source == source && !!info.list.length
      if (!resume) listRef.current?.setList([], source == 'all')
      void loadPage(resume ? info.page : 1)
    },
  }), [loadPage])

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])


  const handleRefresh: SonglistProps['onRefresh'] = () => {
    void loadPage(1, true)
  }
  const handleLoadMore: SonglistProps['onLoadMore'] = () => {
    if (retryRefresh.current) {
      handleRefresh()
      return
    }
    const { source } = searchInfoRef.current
    const info = searchSonglistState.listInfos[source]!
    void loadPage(info.list.length ? info.page + 1 : 1)
  }

  return <Songlist
    ref={listRef}
    onRefresh={handleRefresh}
    onLoadMore={handleLoadMore}
  />
})

