import { setNavActiveId } from '@/core/common'
import { setActiveList } from '@/core/list'

type LibraryTarget = { type: 'playlist', listId: string } | { type: 'favoriteAlbums' }
type Listener = (target: LibraryTarget) => void

let pending: LibraryTarget | null = null
const listeners = new Set<Listener>()

const openInTab = (target: LibraryTarget) => {
  pending = target
  if (target.type == 'playlist') setActiveList(target.listId)
  setNavActiveId('nav_songlist')
  if (pending && listeners.size) {
    pending = null
    for (const listener of listeners) listener(target)
  }
}

export const openPlaylistInTab = (listId: string) => { openInTab({ type: 'playlist', listId }) }
export const openFavoriteAlbumsInTab = () => { openInTab({ type: 'favoriteAlbums' }) }

export const subscribeOpenLibrary = (listener: Listener) => {
  listeners.add(listener)
  if (pending) {
    const target = pending
    pending = null
    listener(target)
  }
  return () => {
    listeners.delete(listener)
  }
}
