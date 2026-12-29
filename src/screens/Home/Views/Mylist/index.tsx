import { useCallback, useEffect, useRef, useState } from 'react'
import MusicList from './MusicList'
import MyList from './MyList'
import AlbumDetail from './AlbumDetail'
import type { AccountFavoriteAlbum } from '@/core/musicAccount/favoriteAlbums'
import { useTheme } from '@/store/theme/hook'
import { View } from 'react-native'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { setActiveList } from '@/core/list'
import { getListPrevSelectId } from '@/utils/data'
import playerState from '@/store/player/state'
import { subscribeOpenLibrary } from './openPlaylist'

export default () => {
  const [opened, setOpened] = useState(false)
  const [openedAlbum, setOpenedAlbum] = useState<AccountFavoriteAlbum | null>(null)
  const [focusAlbums, setFocusAlbums] = useState(0)
  const selectionMade = useRef(false)
  const theme = useTheme()
  const { splitLibrary, width, railWidth } = useAdaptiveLayout()
  const close = useCallback(() => { setOpened(false); setOpenedAlbum(null) }, [])
  const closeAlbum = useCallback(() => { setOpenedAlbum(null) }, [])
  const open = useCallback((id: string) => {
    selectionMade.current = true
    setOpenedAlbum(null)
    setActiveList(id)
    setOpened(!splitLibrary)
  }, [splitLibrary])
  const openAlbum = useCallback((album: AccountFavoriteAlbum) => { selectionMade.current = true; setOpened(false); setOpenedAlbum(album) }, [])

  useEffect(() => subscribeOpenLibrary(target => {
    if (target.type == 'favoriteAlbums') {
      close()
      setFocusAlbums(value => value + 1)
    } else {
      open(target.listId)
    }
  }), [close, open])

  useEffect(() => {
    let cancelled = false
    const onSelection = () => { cancelled = true; setOpenedAlbum(null) }
    global.state_event.on('mylistToggled', onSelection)
    void getListPrevSelectId().then(id => { if (!cancelled && !selectionMade.current && !global.lx.jumpMyListPosition) setActiveList(id) }).catch(() => {})
    return () => { cancelled = true; global.state_event.off('mylistToggled', onSelection) }
  }, [])

  useEffect(() => {
    const jump = () => {
      // 分栏展示专辑时歌曲列表已卸载，需要先切回列表才能消费定位请求。
      if (splitLibrary ? !openedAlbum : opened) return
      const id = playerState.playMusicInfo.listId
      if (!id) return
      global.lx.jumpMyListPosition = true
      open(id)
    }
    global.app_event.on('jumpListPosition', jump)
    if (global.lx.jumpMyListPosition) jump()
    return () => { global.app_event.off('jumpListPosition', jump) }
  }, [open, opened, openedAlbum, splitLibrary])

  useEffect(() => {
    const showCatalog = (visible: boolean) => { if (visible) close() }
    global.app_event.on('changeLoveListVisible', showCatalog)
    return () => { global.app_event.off('changeLoveListVisible', showCatalog) }
  }, [close])

  if (splitLibrary) {
    return <View style={{ flex: 1, flexDirection: 'row' }}>
      <View style={{ width: Math.min(280, (width - railWidth) * 0.3), borderRightWidth: 1, borderRightColor: theme['q-outline'] }}>
        <MyList embedded onSelect={open} onOpenAlbum={openAlbum} focusAlbums={focusAlbums} activeAlbumKey={openedAlbum?.key} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>{openedAlbum ? <AlbumDetail record={openedAlbum} onBack={closeAlbum} /> : <MusicList />}</View>
    </View>
  }

  const showingDetail = opened || openedAlbum != null
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, display: showingDetail ? 'none' : 'flex' }} importantForAccessibility={showingDetail ? 'no-hide-descendants' : 'auto'}>
        <MyList catalog onSelect={open} onOpenAlbum={openAlbum} focusAlbums={focusAlbums} />
      </View>
      {openedAlbum ? <AlbumDetail record={openedAlbum} onBack={closeAlbum} /> : opened ? <MusicList onBack={close} /> : null}
    </View>
  )
}
