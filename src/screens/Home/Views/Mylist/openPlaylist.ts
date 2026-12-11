import { setNavActiveId } from '@/core/common'
import { setActiveList } from '@/core/list'

type Listener = (listId: string) => void

let pendingListId: string | null = null
const listeners = new Set<Listener>()

export const openPlaylistInTab = (listId: string) => {
  pendingListId = listId
  setActiveList(listId)
  setNavActiveId('nav_songlist')
  for (const listener of listeners) listener(listId)
}

export const consumePendingPlaylistId = (): string | null => {
  const id = pendingListId
  pendingListId = null
  return id
}

export const subscribeOpenPlaylist = (listener: Listener) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
