import { memo, useRef } from 'react'
import type { RowInfo } from '@/utils/tools'
import type { BtnType } from '@/components/common/Button'
import SongListRow from '@/components/SongListRow'

export default memo(({ item, index, displayIndex, activeIndex, onPress, onShowMenu, onLongPress, selectedList, isMultiSelectMode, rowInfo, isShowAlbumName, isShowInterval }: {
  item: LX.Music.MusicInfo
  index: number
  displayIndex?: number
  activeIndex: number
  onPress: (item: LX.Music.MusicInfo, index: number) => void
  onLongPress: (item: LX.Music.MusicInfo, index: number) => void
  onShowMenu: (item: LX.Music.MusicInfo, index: number, position: { x: number, y: number, w: number, h: number }) => void
  selectedList: LX.Music.MusicInfo[]
  isMultiSelectMode: boolean
  rowInfo: RowInfo
  isShowAlbumName: boolean
  isShowInterval: boolean
}) => {
  const moreButtonRef = useRef<BtnType>(null)
  const handleShowMenu = () => {
    if (moreButtonRef.current?.measure) {
      moreButtonRef.current.measure((fx, fy, width, height, px, py) => {
        onShowMenu(item, index, { x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }

  return <SongListRow
    item={item}
    ordinal={(displayIndex ?? index) + 1}
    width={rowInfo.rowWidth}
    active={activeIndex == index}
    isSelected={selectedList.includes(item)}
    isMultiSelectMode={isMultiSelectMode}
    isShowAlbumName={isShowAlbumName}
    isShowInterval={isShowInterval}
    showDownload
    onPress={() => { onPress(item, index) }}
    onLongPress={() => { onLongPress(item, index) }}
    moreButtonRef={moreButtonRef}
    onMore={handleShowMenu}
  />
}, (prevProps, nextProps) => {
  return !!(prevProps.item === nextProps.item &&
    prevProps.index === nextProps.index &&
    prevProps.displayIndex === nextProps.displayIndex &&
    prevProps.rowInfo.rowWidth === nextProps.rowInfo.rowWidth &&
    prevProps.isShowAlbumName === nextProps.isShowAlbumName &&
    prevProps.isShowInterval === nextProps.isShowInterval &&
    prevProps.isMultiSelectMode === nextProps.isMultiSelectMode &&
    prevProps.activeIndex != nextProps.index &&
    nextProps.activeIndex != nextProps.index &&
    nextProps.selectedList.includes(nextProps.item) == prevProps.selectedList.includes(nextProps.item)
  )
})
