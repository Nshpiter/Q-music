import { toOldMusicInfo } from '@/utils'
import music from '@/utils/musicSdk'

export interface Comment {
  id: string
  text: string
  images?: string[]
  location?: string
  timeStr?: string
  userName: string
  avatar?: string
  userId?: string
  likedCount?: number
  replyNum?: number
  reply: Comment[]
}
export interface CommentInfo {
  source: LX.OnlineSource
  comments: Comment[]
  total: number
  page: number
  limit: number
  maxPage: number
}

const readComments = async(method: 'getComment' | 'getHotComment', musicInfo: LX.Music.MusicInfoOnline, page: number, limit: number, active: () => boolean): Promise<CommentInfo> => {
  const api = music[musicInfo.source].comment
  const track = toOldMusicInfo(musicInfo)
  for (let attempt = 1; ; attempt++) {
    try {
      return await api[method](track, page, limit) as CommentInfo
    } catch (error) {
      if (!active() || attempt >= 3 || (error instanceof Error && error.message == '取消请求')) throw error
    }
  }
}

export const getNewComment = async(song: LX.Music.MusicInfoOnline, page: number, limit: number, active: () => boolean) =>
  readComments('getComment', song, page, limit, active)

export const getHotComment = async(song: LX.Music.MusicInfoOnline, page: number, limit: number, active: () => boolean) =>
  readComments('getHotComment', song, page, limit, active)

export const filterList = (list: Comment[]) => {
  const set = new Set()
  return list.filter(c => {
    let id = String(c.id)
    if (set.has(id)) return false
    set.add(id)
    return true
  })
}
