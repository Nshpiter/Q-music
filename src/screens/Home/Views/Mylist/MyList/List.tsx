import { memo, useEffect, useRef, useState } from 'react'
import { View, FlatList, type NativeScrollEvent, type NativeSyntheticEvent, type FlatListProps } from 'react-native'

import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'

import { useTheme } from '@/store/theme/hook'
import { filterAuditionList, useActiveListId, useHasAuditionMusic, useListFetching, useMyList } from '@/store/list/hook'
import { createStyle, toast } from '@/utils/tools'
import { LIST_IDS, LIST_SCROLL_POSITION_KEY } from '@/config/constant'
import { getListPosition, saveListPosition } from '@/utils/data'
import { setActiveList, updateUserListPosition } from '@/core/list'
import listState from '@/store/list/state'
import { userListsUpdatePosition } from '@/utils/listManage'
import { useI18n } from '@/lang'
import PlaylistIdentity, { getPlaylistLabel, getPlaylistSource } from '@/components/PlaylistIdentity'
import { type Position } from './ListMenu'
import { scaleSizeH } from '@/utils/pixelRatio'
import Loading from '@/components/common/Loading'
import Button, { type BtnType } from '@/components/common/Button'
import PlaylistSummary from './PlaylistSummary'
import { useDockInset } from '@/components/common/DockInset'

type FlatListType = FlatListProps<LX.List.MyListInfo>

const ITEM_HEIGHT = scaleSizeH(62)

const ListItem = memo(({ catalog, item, index, activeId, onPress, onShowMenu, sorting, moving, canMoveUp, canMoveDown, onMove }: {
  catalog: boolean
  sorting: boolean
  moving: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  onMove: (id: string, direction: -1 | 1) => void
  onPress: (item: LX.List.MyListInfo) => void
  index: number
  activeId: string
  item: LX.List.MyListInfo
  onShowMenu: (item: LX.List.MyListInfo, index: number, position: { x: number, y: number, w: number, h: number }) => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const moreButtonRef = useRef<BtnType>(null)
  const fetching = useListFetching(item.id)

  const active = !catalog && activeId == item.id

  const handleShowMenu = () => {
    if (moreButtonRef.current?.measure) {
      moreButtonRef.current.measure((fx, fy, width, height, px, py) => {
        // console.log(fx, fy, width, height, px, py)
        onShowMenu(item, index, { x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }

  const handlePress = () => {
    onPress(item)
  }

  return (
    <View
      style={[
        styles.listItem,
        {
          minHeight: catalog ? 72 : ITEM_HEIGHT,
          backgroundColor: active ? theme['q-surface-tint'] : 'transparent',
          borderRadius: 14,
          marginHorizontal: catalog ? 12 : 8,
          paddingHorizontal: catalog ? 0 : 5,
        },
      ]}
    >
      {active ? <View style={{ position: 'absolute', left: 0, top: 16, bottom: 16, width: 3, borderRadius: 2, backgroundColor: theme['q-accent'] }} /> : null}
      <Button
        accessibilityLabel={getPlaylistLabel(item)}
        accessibilityState={{ selected: active }}
        pressScale={0.985}
        style={[styles.listName, { height: catalog ? undefined : ITEM_HEIGHT, minHeight: catalog ? 72 : ITEM_HEIGHT, paddingLeft: catalog ? 4 : 10, paddingVertical: catalog ? 9 : 0, borderRadius: 12, overflow: 'hidden' }]}
        disabled={sorting}
        onPress={handlePress}
      >
        {catalog ? <PlaylistSummary list={item} /> : <PlaylistIdentity list={item} subtitle={'source' in item} active={active} />}
      </Button>
      {fetching ? <Loading color={theme['q-accent-text']} style={styles.loading} /> : null}
      {sorting ? <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {index < 2 ? <Text size={11} color={theme['q-text-secondary']} style={{ width: 88, textAlign: 'center' }}>{t('playlist_order_fixed')}</Text> : ([{ direction: -1, enabled: canMoveUp, icon: 'chevron-up', label: 'playlist_order_up' },
          { direction: 1, enabled: canMoveDown, icon: 'chevron-down', label: 'playlist_order_down' }] as const).map(control => (
          <Button key={control.direction} accessibilityLabel={`${t(control.label)} ${getPlaylistLabel(item)}`} disabled={!control.enabled || moving}
            onPress={() => { onMove(item.id, control.direction) }} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={control.icon} size={19} color={theme['q-accent-text']} />
          </Button>
        ))}
      </View> : <Button
        accessibilityLabel={`${getPlaylistLabel(item)}，${t('more_actions')}`}
        onPress={handleShowMenu}
        ref={moreButtonRef}
        style={styles.listMoreBtn}
      >
        <Icon accessible={false} name="dots-vertical" color={theme['q-text-secondary']} size={17} />
      </Button>}
    </View>
  )
}, (prevProps, nextProps) => {
  return !!(prevProps.catalog === nextProps.catalog && prevProps.item === nextProps.item &&
    prevProps.sorting === nextProps.sorting && prevProps.moving === nextProps.moving &&
    prevProps.canMoveUp === nextProps.canMoveUp && prevProps.canMoveDown === nextProps.canMoveDown &&
    prevProps.index === nextProps.index &&
    prevProps.item.name == nextProps.item.name &&
    prevProps.activeId != nextProps.item.id &&
    nextProps.activeId != nextProps.item.id
  )
})


export default ({ onShowMenu, sorting = false, catalog = false, category, header, topSection, focusAlbums, showActiveList = true, actions, onSelect }: {
  catalog?: boolean
  category?: string
  header?: React.ReactElement
  topSection?: React.ReactElement
  focusAlbums?: number
  showActiveList?: boolean
  actions?: React.ReactElement
  onSelect?: (id: string) => void
  sorting?: boolean
  onShowMenu: (info: { listInfo: LX.List.MyListInfo, index: number }, position: Position) => void
}) => {
  const flatListRef = useRef<FlatList>(null)
  const theme = useTheme()
  const dockInset = useDockInset()
  const allList = useMyList()
  const hasAuditionMusic = useHasAuditionMusic()
  const visibleList = filterAuditionList(allList, hasAuditionMusic)
  const data = category ? visibleList.filter(item => {
    if (item.id == LIST_IDS.LOVE) return category == 'love'
    return (getPlaylistSource(item) ?? 'local') == category
  }) : visibleList
  const selectedId = useActiveListId()
  const activeListId = showActiveList ? selectedId : ''
  const t = useI18n()
  const [moving, setMoving] = useState(false)
  const movingRef = useRef(false)

  const moveList = (id: string, direction: -1 | 1) => {
    const index = listState.userList.findIndex(item => item.id == id)
    const next = index + direction
    if (movingRef.current || index < 0 || next < 0 || next >= listState.userList.length) return
    movingRef.current = true
    setMoving(true)
    void updateUserListPosition(next, [id]).catch(() => {
      // 保存失败恢复当前顺序；固定列表不在 userList 中，不会被移动。
      userListsUpdatePosition(index, [id])
      toast(t('playlist_order_failed'), 'long')
    }).finally(() => {
      movingRef.current = false
      setMoving(false)
    })
  }

  const handleToggleList = (item: LX.List.MyListInfo) => {
    if (onSelect) { onSelect(item.id); return }
    global.app_event.changeLoveListVisible(false)
    requestAnimationFrame(() => {
      setActiveList(item.id)
    })
  }


  const handleScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    void saveListPosition(LIST_SCROLL_POSITION_KEY, nativeEvent.contentOffset.y)
  }

  const showMenu = (listInfo: LX.List.MyListInfo, index: number, position: Position) => {
    onShowMenu({ listInfo, index }, position)
  }

  useEffect(() => {
    if (focusAlbums) {
      const frame = requestAnimationFrame(() => { flatListRef.current?.scrollToOffset({ offset: 0, animated: false }) })
      return () => { cancelAnimationFrame(frame) }
    }
    if (catalog) return
    let cancelled = false
    void getListPosition(LIST_SCROLL_POSITION_KEY).then((offset) => {
      if (!cancelled) flatListRef.current?.scrollToOffset({ offset, animated: false })
    })
    return () => { cancelled = true }
  }, [catalog, focusAlbums])

  const renderItem: FlatListType['renderItem'] = ({ item, index }) => {
    const originalIndex = allList.indexOf(item)
    return <ListItem
      key={item.id}
      catalog={catalog}
      item={item}
      index={originalIndex}
      activeId={activeListId}
      onPress={handleToggleList}
      onShowMenu={showMenu}
      sorting={sorting}
      moving={moving}
      canMoveUp={originalIndex > 2}
      canMoveDown={originalIndex >= 2 && originalIndex < allList.length - 1}
      onMove={moveList}
    />
  }
  const getkey: FlatListType['keyExtractor'] = item => item.id
  const getItemLayout: FlatListType['getItemLayout'] = (data, index) => {
    return { length: ITEM_HEIGHT, offset: ITEM_HEIGHT * index, index }
  }

  return (
    <FlatList
      contentContainerStyle={{ flexGrow: 1, paddingBottom: dockInset }}
      ref={flatListRef}
      onScroll={catalog ? undefined : handleScroll}
      style={styles.container}
      data={data}
      ListHeaderComponent={catalog ? <>
        {header}
        {topSection}
        {data.length > 0 && <View style={styles.groupHeading}>
          <Text size={13} style={styles.groupCount} color={theme['q-text-secondary']}>{t('library_playlist_count', { count: data.length })}</Text>
          {actions}
        </View>}
      </> : topSection}
      ListEmptyComponent={<View style={styles.empty}>
        <View style={[styles.emptyIcon, { backgroundColor: theme['q-surface-tint'] }]}>
          <Icon accessible={false} name="album" rawSize={29} color={theme['q-accent-text']} />
        </View>
        <Text size={15} style={styles.emptyLabel} color={theme['q-text-secondary']}>{t('library_category_empty')}</Text>
        {actions}
      </View>}
      extraData={`${sorting}:${moving}:${activeListId}`}
      maxToRenderPerBatch={9}
      // updateCellsBatchingPeriod={80}
      windowSize={9}
      removeClippedSubviews={true}
      initialNumToRender={18}
      renderItem={renderItem}
      keyExtractor={getkey}
      // extraData={activeIndex}
      getItemLayout={catalog || topSection ? undefined : getItemLayout}
    />
  )
}


const styles = createStyle({
  container: {
    flex: 1,
  },
  groupHeading: { paddingHorizontal: 16, marginTop: 10, marginBottom: 2, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  groupCount: { paddingVertical: 6, fontWeight: '600' },
  empty: { alignItems: 'center', justifyContent: 'center', flexGrow: 1, minHeight: 180, paddingVertical: 28, paddingHorizontal: 18, gap: 14 },
  emptyIcon: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', borderRadius: 18 },
  emptyLabel: { textAlign: 'center' },
  // listContainer: {
  //   // borderBottomWidth: BorderWidths.normal2,
  // },

  listItem: {
    height: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 5,
    paddingLeft: 5,
    // borderBottomWidth: BorderWidths.normal,
  },
  listActiveIcon: {
    // width: 18,
    marginLeft: 3,
    // paddingRight: 5,
    textAlign: 'center',
  },
  loading: {
    marginLeft: 5,
  },
  listName: {
    height: ITEM_HEIGHT,
    minHeight: 48,
    // height: 46,
    // paddingTop: 12,
    // paddingBottom: 12,
    justifyContent: 'center',
    flexGrow: 1,
    flexShrink: 1,
    paddingLeft: 10,
    // backgroundColor: 'rgba(0,0,0,0.1)',
  },
  // listNameText: {
  //   // height: 46,
  //   fontSize: 14,
  // },
  listMoreBtn: {
    height: ITEM_HEIGHT,
    minHeight: 48,
    width: 48,
    minWidth: 48,
    // height: 46,
    // paddingTop: 12,
    // paddingBottom: 12,
    justifyContent: 'center',
    alignItems: 'center',
    // backgroundColor: 'rgba(0,0,0,0.1)',
  },
})

