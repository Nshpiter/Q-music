import { useCallback, useEffect, useRef, useState } from 'react'
import music from '@/utils/musicSdk'
import List, { type Status } from './components/List'
import { filterList, type Comment, type CommentInfo } from './utils'

export type CommentReader = (song: LX.Music.MusicInfoOnline, page: number, limit: number, active: () => boolean) => Promise<CommentInfo>

export const createCommentPage = (read: CommentReader) => {
  const CommentPage = ({ musicInfo, onUpdateTotal }: {
    musicInfo: LX.Music.MusicInfoOnline
    onUpdateTotal: (total: number) => void
  }) => {
    const [comments, setComments] = useState<Comment[]>([])
    const [status, setStatus] = useState<Status>('loading')
    const currentRequest = useRef<symbol>()
    const pagination = useRef({ next: 1, end: false })

    const load = useCallback(async(refresh = false) => {
      if (!musicInfo.id || !music[musicInfo.source]?.comment) {
        setStatus('end')
        return
      }
      if (!refresh && (currentRequest.current != null || pagination.current.end)) return
      const request = Symbol('comment request')
      currentRequest.current = request
      const active = () => currentRequest.current == request
      const page = refresh ? 1 : pagination.current.next
      setStatus(refresh ? 'refreshing' : 'loading')
      try {
        const { comments, maxPage, total } = await read(musicInfo, page, 15, active)
        if (!active()) return
        const end = !comments.length || page >= maxPage
        pagination.current = { next: page + 1, end }
        setComments(previous => filterList(page == 1 ? comments : [...previous, ...comments]))
        setStatus(end ? 'end' : 'idle')
        if (page == 1) onUpdateTotal(total)
      } catch {
        if (active()) setStatus('error')
      } finally {
        if (active()) currentRequest.current = undefined
      }
    }, [musicInfo, onUpdateTotal])

    useEffect(() => {
      pagination.current = { next: 1, end: false }
      setComments([])
      void load()
      return () => { currentRequest.current = undefined }
    }, [load])

    return <List currentList={comments} status={status} onLoadMore={() => { void load() }} onRefresh={() => { void load(true) }} />
  }
  return CommentPage
}
