import EmptyList from './EmptyList'
import ListSkeleton from '@/components/common/ListSkeleton'
import { playFromList } from '@/core/player/selection'
import { useMemo, useRef, useState, useEffect, useLayoutEffect, useCallback, forwardRef, useImperativeHandle } from 'react'
import { FlatList, Keyboard, View, type NativeScrollEvent, type NativeSyntheticEvent, type FlatListProps } from 'react-native'

import listState from '@/store/list/state'
import playerState from '@/store/player/state'
import { getListPosition, saveListPosition } from '@/utils/data'
// import { useMusicList } from '@/store/list/hook'
import { getListMusics, setActiveList } from '@/core/list'
import ListItem from './ListItem'
import SongIndex, { IndexHeading, type SongIndexRef, useSongIndex } from './SongIndex'
import { SearchSummary } from './ListMusicSearch'
import { searchListMusic } from '@/utils/filterTracks'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { createStyle, getRowInfo } from '@/utils/tools'
import { usePlayInfo, usePlayMusicInfo } from '@/store/player/hook'
import type { Position } from './ListMenu'
import type { SelectMode } from './MultipleModeBar'
import { useActiveListId } from '@/store/list/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useDockInset } from '@/components/common/DockInset'

type FlatListType = FlatListProps<LX.Music.MusicInfo>

export interface ListProps {
  onExitSearch: () => void
  onShowMenu: (musicInfo: LX.Music.MusicInfo, index: number, position: Position) => void
  onMuiltSelectMode: () => void
  onSelectAll: (isAll: boolean) => void
}
export interface ListType {
  setIsMultiSelectMode: (isMultiSelectMode: boolean) => void
  setSelectMode: (mode: SelectMode) => void
  selectAll: (isAll: boolean) => void
  getSelectedList: () => LX.List.ListMusics
  search: (keyword: string | null) => void
  scrollToTop: () => void
  closeIndex: () => boolean
}

const usePlayIndex = () => {
  const activeListId = useActiveListId()
  const playMusicInfo = usePlayMusicInfo()
  const playInfo = usePlayInfo()

  const playIndex = useMemo(() => {
    return playMusicInfo.listId == activeListId ? playInfo.playIndex : -1
  }, [activeListId, playInfo.playIndex, playMusicInfo.listId])

  return playIndex
}


const List = forwardRef<ListType, ListProps>(({ onShowMenu, onMuiltSelectMode, onSelectAll, onExitSearch }, ref) => {
  const dockInset = useDockInset()
  const { songRowHeight } = useAdaptiveLayout()
  const [loaded, setLoaded] = useState(false)
  const flatListRef = useRef<FlatList>(null)
  const [currentList, setList] = useState<LX.List.ListMusics>([])
  // 列表行做了 memo，旧行的点击回调需通过 ref 读取最新列表。
  const currentListRef = useRef(currentList)
  currentListRef.current = currentList
  const listFirstScrollRef = useRef(false)
  const isMultiSelectModeRef = useRef(false)
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false)
  const selectModeRef = useRef<SelectMode>('single')
  const prevSelectIndexRef = useRef(-1)
  const [selectedList, setSelectedList] = useState<LX.List.ListMusics>([])
  const selectedListRef = useRef<LX.List.ListMusics>([])
  const currentListIdRef = useRef('')
  const selectAllCallbackRef = useRef(onSelectAll)
  selectAllCallbackRef.current = onSelectAll
  const waitJumpListPositionRef = useRef(false)
  const rowInfo = useRef(getRowInfo())
  const songIndex = useSongIndex(currentList)
  const railRef = useRef<SongIndexRef>(null)
  const [indexOpen, setIndexOpen] = useState(false)
  const [search, setSearch] = useState<string | null>(null)
  const searchRef = useRef(search)
  searchRef.current = search
  const keyword = search ?? ''
  const filtered = useMemo(() => searchListMusic(currentList, keyword), [currentList, keyword])
  const indexed = indexOpen && search == null ? songIndex : undefined
  const displayed = filtered ?? indexed
  const originalOffset = useRef(0)
  const previousKeyword = useRef('')
  // 仅关键词改变时滚动；播放高亮和补齐封面不会重置搜索结果的位置。
  useLayoutEffect(() => {
    if (keyword || previousKeyword.current) {
      flatListRef.current?.scrollToOffset({ offset: keyword ? 0 : originalOffset.current, animated: false })
    }
    previousKeyword.current = keyword
  }, [keyword])
  const browsingIndex = useRef(false)
  const scrollingTracks = useRef(false)
  const closeIndex = useCallback((offset = originalOffset.current) => {
    if (!browsingIndex.current) return false
    browsingIndex.current = false
    setIndexOpen(false)
    railRef.current?.highlight(-1)
    flatListRef.current?.scrollToOffset({ offset, animated: false })
    return true
  }, [])
  useLayoutEffect(() => {
    if (!songIndex) closeIndex()
  }, [songIndex, closeIndex])
  const jumpToGroup = useCallback((group: number) => {
    if (!songIndex?.groups[group]) return
    scrollingTracks.current = false
    // 只在第一次定位时切换数据，跨字母时不重渲整个 FlatList。
    if (!browsingIndex.current) {
      browsingIndex.current = true
      setIndexOpen(true)
    }
    const row = Math.floor(songIndex.groups[group].start / (rowInfo.current.rowNum ?? 1))
    flatListRef.current?.scrollToOffset({ offset: row * songRowHeight, animated: false })
  }, [songIndex, songRowHeight])
  const isShowAlbumName = useSettingValue('list.isShowAlbumName')
  const isShowInterval = useSettingValue('list.isShowInterval')
  // console.log('render music list')

  useImperativeHandle(ref, () => ({
    closeIndex,
    setIsMultiSelectMode(isMultiSelectMode) {
      isMultiSelectModeRef.current = isMultiSelectMode
      setIsMultiSelectMode(isMultiSelectMode)
      if (!isMultiSelectMode) {
        prevSelectIndexRef.current = -1
        handleUpdateSelectedList([])
      }
    },
    setSelectMode(mode) {
      selectModeRef.current = mode
      if (mode == 'range') prevSelectIndexRef.current = currentList.indexOf(selectedListRef.current[0])
    },
    selectAll(isAll) {
      let list: LX.List.ListMusics
      if (isAll) {
        list = [...currentList]
      } else {
        list = []
      }
      prevSelectIndexRef.current = isAll && currentList.length ? 0 : -1
      handleUpdateSelectedList(list)
    },
    getSelectedList() {
      return selectedListRef.current
    },
    search: setSearch,
    scrollToTop() {
      closeIndex(0)
      flatListRef.current?.scrollToOffset({
        offset: 0,
        animated: true,
      })
    },
  }))

  useEffect(() => {
    let isUpdateingList = true
    const updateList = (id: string) => {
      if (currentListIdRef.current == id) return
      if (currentListIdRef.current) onExitSearch()
      closeIndex(0)
      originalOffset.current = 0
      isUpdateingList = true
      setLoaded(false)
      setList([])
      currentListIdRef.current = id
      void Promise.all([getListMusics(id), getListPosition(id)]).then(([list, position]) => {
        requestAnimationFrame(() => {
          if (currentListIdRef.current != id) return
          selectedListRef.current = []
          setSelectedList([])
          selectAllCallbackRef.current(false)
          setList([...list])
          setLoaded(true)
          requestAnimationFrame(() => {
            if (currentListIdRef.current != id) return
            isUpdateingList = false
            listFirstScrollRef.current = true
            if (waitJumpListPositionRef.current) {
              waitJumpListPositionRef.current = false
              if (playerState.playMusicInfo.listId == id && playerState.playInfo.playIndex > -1) {
                try {
                  flatListRef.current?.scrollToIndex({ index: Math.floor(playerState.playInfo.playIndex / (rowInfo.current.rowNum ?? 1)), viewPosition: 0.3, animated: false })
                  return
                } catch {}
              }
            }
            originalOffset.current = position
            flatListRef.current?.scrollToOffset({ offset: position, animated: false })
          })
        })
      })
    }
    const handleChange = (ids: string[]) => {
      if (!ids.includes(listState.activeListId)) return
      const id = listState.activeListId
      void getListMusics(id).then((list) => {
        if (currentListIdRef.current != id) return
        selectedListRef.current = []
        setSelectedList([])
        selectAllCallbackRef.current(false)
        setList([...list])
      })
    }

    const handleJumpPosition = () => {
      onExitSearch()
      closeIndex()
      global.lx.jumpMyListPosition = false
      requestAnimationFrame(() => {
        const listId = playerState.playMusicInfo.listId
        if (!listId) return
        if (listId != listState.activeListId) {
          setActiveList(listId)
          if (currentListIdRef.current != listId) waitJumpListPositionRef.current = true
        } else if (playerState.playInfo.playIndex > -1) {
          if (isUpdateingList) waitJumpListPositionRef.current = true
          else {
            try {
              flatListRef.current?.scrollToIndex({ index: Math.floor(playerState.playInfo.playIndex / (rowInfo.current.rowNum ?? 1)), viewPosition: 0.3, animated: true })
            } catch {}
          }
        }
      })
    }
    if (global.lx.jumpMyListPosition) {
      global.lx.jumpMyListPosition = false
      if (playerState.playMusicInfo.listId) {
        waitJumpListPositionRef.current = true
        updateList(playerState.playMusicInfo.listId)
      } else updateList(listState.activeListId)
    } else updateList(listState.activeListId)

    global.state_event.on('mylistToggled', updateList)
    global.app_event.on('myListMusicUpdate', handleChange)
    global.app_event.on('jumpListPosition', handleJumpPosition)

    return () => {
      global.state_event.off('mylistToggled', updateList)
      global.app_event.off('myListMusicUpdate', handleChange)
      global.app_event.off('jumpListPosition', handleJumpPosition)
    }
  }, [closeIndex, onExitSearch])

  const activeIndex = usePlayIndex()
  const handlePlay = (index: number) => {
    void playFromList(listState.activeListId, index)
  }

  const handleUpdateSelectedList = (newList: LX.List.ListMusics) => {
    const currentList = currentListRef.current
    onSelectAll(currentList.length > 0 && newList.length == currentList.length)
    selectedListRef.current = newList
    setSelectedList(newList)
  }
  const handleSelect = (item: LX.Music.MusicInfo, pressIndex: number) => {
    const currentList = currentListRef.current
    let newList: LX.List.ListMusics
    if (selectModeRef.current == 'single') {
      prevSelectIndexRef.current = pressIndex
      const index = selectedListRef.current.indexOf(item)
      if (index < 0) {
        newList = [...selectedListRef.current, item]
      } else {
        newList = [...selectedListRef.current]
        newList.splice(index, 1)
      }
    } else {
      if (selectedListRef.current.length && prevSelectIndexRef.current >= 0) {
        const prevIndex = prevSelectIndexRef.current
        const currentIndex = pressIndex
        if (prevIndex == currentIndex) {
          newList = []
        } else if (currentIndex > prevIndex) {
          newList = currentList.slice(prevIndex, currentIndex + 1)
        } else {
          newList = currentList.slice(currentIndex, prevIndex + 1)
          newList.reverse()
        }
      } else {
        newList = [item]
        prevSelectIndexRef.current = pressIndex
      }
    }

    handleUpdateSelectedList(newList)
  }

  const handlePress = (item: LX.Music.MusicInfo, index: number) => {
    // console.log(global.lx.homePagerIdle)
    requestAnimationFrame(() => {
      // console.log(global.lx.homePagerIdle)
      if (!global.lx.homePagerIdle || currentListIdRef.current != listState.activeListId || currentListRef.current[index] !== item) return
      if (searchRef.current != null) Keyboard.dismiss()
      if (isMultiSelectModeRef.current) {
        handleSelect(item, index)
      } else {
        handlePlay(index)
      }
    })
  }

  const locate = (index: number) => {
    const offset = Math.floor(index / (rowInfo.current.rowNum ?? 1)) * songRowHeight
    if (searchRef.current) originalOffset.current = offset
    if (searchRef.current != null) onExitSearch()
    closeIndex(offset)
  }
  const handleLongPress = (item: LX.Music.MusicInfo, index: number) => {
    if (isMultiSelectModeRef.current || currentListRef.current[index] !== item) return
    // 范围多选以原歌单为准，先定位到长按的那一首。
    locate(index)
    prevSelectIndexRef.current = index
    handleUpdateSelectedList([item])
    onMuiltSelectMode()
  }

  const handleScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (filtered != null || currentListIdRef.current != listState.activeListId) return
    if (indexed != null || browsingIndex.current) {
      if (!indexed || !browsingIndex.current || !scrollingTracks.current) return
      const first = Math.floor(nativeEvent.contentOffset.y / songRowHeight) * (rowInfo.current.rowNum ?? 1)
      let group = indexed.groups.length - 1
      while (group > 0 && indexed.groups[group].start > first) group--
      railRef.current?.highlight(group)
      return
    }
    originalOffset.current = nativeEvent.contentOffset.y
    if (listFirstScrollRef.current) {
      listFirstScrollRef.current = false
      return
    }
    void saveListPosition(listState.activeListId, nativeEvent.contentOffset.y)
  }


  const renderItem: FlatListType['renderItem'] = ({ item, index }) => (
    <ListItem
      item={item}
      index={displayed?.positions[index] ?? index}
      displayIndex={index}
      activeIndex={activeIndex}
      onPress={handlePress}
      onLongPress={handleLongPress}
      onShowMenu={onShowMenu}
      selectedList={selectedList}
      isMultiSelectMode={isMultiSelectMode}
      rowInfo={rowInfo.current}
      isShowAlbumName={isShowAlbumName}
      isShowInterval={isShowInterval}
    />
  )
  const getkey: FlatListType['keyExtractor'] = item => item.id
  const getItemLayout: FlatListType['getItemLayout'] = (data, index) => {
    return { length: songRowHeight, offset: songRowHeight * index, index }
  }

  const list = (
    <FlatList
      key={songRowHeight}
      ref={flatListRef}
      onScroll={handleScroll}
      onScrollBeginDrag={() => { scrollingTracks.current = true }}
      style={styles.list}
      contentContainerStyle={{ paddingBottom: dockInset }}
      data={displayed?.tracks ?? currentList}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={!songIndex || isMultiSelectMode || search != null}
      ListEmptyComponent={!loaded ? <ListSkeleton variant="song" itemHeight={songRowHeight} /> : filtered ? null : <EmptyList />}
      maxToRenderPerBatch={indexed ? 8 : 4}
      numColumns={rowInfo.current.rowNum}
      horizontal={false}
      windowSize={indexed ? 3 : 8}
      removeClippedSubviews={true}
      initialNumToRender={12}
      renderItem={renderItem}
      keyExtractor={getkey}
      extraData={activeIndex}
      getItemLayout={getItemLayout}
    />
  )
  return <View style={styles.body}>
    <View style={styles.container}>
      {indexed && <IndexHeading onClose={closeIndex} />}
      {filtered && loaded && <SearchSummary count={filtered.tracks.length} onLocate={activeIndex >= 0 && activeIndex < currentList.length ? () => { locate(activeIndex) } : undefined} />}
      {list}
    </View>
    {songIndex && search == null && !isMultiSelectMode && <SongIndex ref={railRef} groups={songIndex.groups} onJump={jumpToGroup} />}
  </View>
})

const styles = createStyle({
  body: { flex: 1, flexDirection: 'row' },
  container: {
    flex: 1,
  },
  list: {
    flexGrow: 1,
    flexShrink: 1,
  },
})

export default List
