import { memo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
// import { BorderWidths } from '@/theme'
import { Icon } from '@/components/common/Icon'
import { createStyle, type RowInfo } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import Text from '@/components/common/Text'
import SourceLogo from '@/components/SourceLogo'
import TrackArtwork from '@/components/TrackArtwork'
import SongDownloadButton from '@/components/SongDownloadButton'
import { ActivePlayingWave } from '@/components/player/PlayingWave'
import Button, { type BtnType } from '@/components/common/Button'
import { Q_UI } from '@/theme/ui'

import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'


export default memo(({ item, index, activeIndex, onPress, onShowMenu, onLongPress, selectedList, isMultiSelectMode, rowInfo, isShowAlbumName, isShowInterval }: {
  item: LX.Music.MusicInfo
  index: number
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
  const theme = useTheme()
  const [measuredWidth, setMeasuredWidth] = useState(0)
  const { songRowHeight, isCar } = useAdaptiveLayout()

  const isSelected = selectedList.includes(item)
  // console.log(item.name, selectedList, selectedList.includes(item))
  const moreButtonRef = useRef<BtnType>(null)
  const handleShowMenu = () => {
    if (moreButtonRef.current?.measure) {
      moreButtonRef.current.measure((fx, fy, width, height, px, py) => {
        // console.log(fx, fy, width, height, px, py)
        onShowMenu(item, index, { x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }
  const active = activeIndex == index

  const singer = `${item.singer}${isShowAlbumName && item.meta.albumName ? ` · ${item.meta.albumName}` : ''}`

  return (
    <View style={[styles.row, { width: rowInfo.rowWidth, height: songRowHeight }]} onLayout={event => { setMeasuredWidth(event.nativeEvent.layout.width) }}>
      <View style={[
        styles.listItem,
        isSelected && active
          ? {
              backgroundColor: theme['q-surface-tint'],
              borderColor: theme['q-accent'],
              borderWidth: 1,
              borderRadius: Q_UI.radius.item,
            }
          : active
            ? {
                backgroundColor: theme['q-surface-tint'],
                borderColor: theme['q-outline'],
                borderWidth: StyleSheet.hairlineWidth,
                borderRadius: Q_UI.radius.item,
              }
            : isSelected
              ? {
                  backgroundColor: theme.isDark ? 'rgba(255, 255, 255, 0.075)' : 'rgba(28, 30, 32, 0.055)',
                  borderColor: theme['q-outline'],
                  borderWidth: StyleSheet.hairlineWidth,
                  borderRadius: Q_UI.radius.item,
                }
              : {
                  backgroundColor: 'transparent',
                  borderBottomColor: theme.isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(40, 50, 66, 0.06)',
                  borderBottomWidth: StyleSheet.hairlineWidth,
                },
      ]}>
        {active ? <View pointerEvents="none" style={[styles.playingRail, { backgroundColor: theme['q-accent'] }]} /> : null}
        <Button
          pressScale={0.988}
          accessibilityLabel={`${item.name} · ${singer}`}
          accessibilityRole={isMultiSelectMode ? 'checkbox' : 'button'}
          accessibilityState={isMultiSelectMode ? { checked: isSelected } : { selected: active }}
          style={styles.listItemLeft}
          onPress={() => { onPress(item, index) }}
          onLongPress={() => { onLongPress(item, index) }}
        >
          {
            isMultiSelectMode
              ? <View style={styles.sn}>
                  <View style={{ ...styles.selection, backgroundColor: isSelected ? theme['q-accent'] : 'transparent', borderColor: isSelected ? theme['q-accent'] : theme['q-outline'] }}>
                    {isSelected ? <Icon accessible={false} name="check" rawSize={13} color={theme['q-on-accent']} /> : null}
                  </View>
                </View>
              : active
                ? <ActivePlayingWave style={styles.sn} size={14} color={theme['q-accent-text']} />
                : <Text style={styles.sn} size={12} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} color={theme['q-text-secondary']}>{index + 1}</Text>
          }
          <TrackArtwork
            item={item}
            style={{
              width: isCar ? 48 : 42,
              height: isCar ? 48 : 42,
              borderRadius: 10,
              marginRight: 11,
              flexShrink: 0,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme['q-outline'],
            }}
          />
          <View style={styles.itemInfo}>
            <View style={styles.titleLine}>
              <Text size={isCar ? 18 : 14.5} style={[styles.titleText, active ? styles.playingTitle : undefined]} color={active ? theme['q-accent-text'] : theme['q-text-primary']} numberOfLines={1}>{item.name}</Text>
              {isMultiSelectMode && active ? <ActivePlayingWave size={12} color={theme['q-accent-text']} style={styles.inlineWave} /> : null}
            </View>
            <View style={styles.listItemSingle}>
              {item.source != 'local' ? <SourceLogo source={item.source} size={16} style={styles.sourceLogo} /> : null}
              <Text style={styles.listItemSingleText} size={isCar ? 13 : 11.5} color={theme['q-text-secondary']} numberOfLines={1}>
                {singer}
              </Text>
            </View>
          </View>
          {
            isShowInterval && measuredWidth >= 360 ? (
              <Text size={11.5} style={styles.intervalText} color={theme['q-text-secondary']} numberOfLines={1}>{item.interval}</Text>
            ) : null
          }
        </Button>
        {!isMultiSelectMode && measuredWidth >= 480 ? <SongDownloadButton music={item} /> : null}
        <Button pressScale={0.9} accessibilityLabel={`${item.name} · ${global.i18n.t('more_actions')}`} onPress={handleShowMenu} ref={moreButtonRef} style={[styles.moreButton, isCar && { width: 48, height: 48 }]}>
          <Icon accessible={false} name="dots-vertical" style={{ color: theme['q-text-secondary'] }} size={18} />
        </Button>
      </View>
    </View>
  )
}, (prevProps, nextProps) => {
  return !!(prevProps.item === nextProps.item &&
    prevProps.index === nextProps.index &&
    prevProps.rowInfo.rowWidth === nextProps.rowInfo.rowWidth &&
    prevProps.isShowAlbumName === nextProps.isShowAlbumName &&
    prevProps.isShowInterval === nextProps.isShowInterval &&
    prevProps.isMultiSelectMode === nextProps.isMultiSelectMode &&
    prevProps.activeIndex != nextProps.index &&
    nextProps.activeIndex != nextProps.index &&
    nextProps.selectedList.includes(nextProps.item) == prevProps.selectedList.includes(nextProps.item)
  )
})


const styles = createStyle({
  row: {
    paddingHorizontal: 12,
    paddingVertical: 1.5,
  },
  listItem: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    overflow: 'hidden',
    borderRadius: 14,
  },
  playingRail: {
    position: 'absolute',
    left: 0,
    top: 10,
    bottom: 10,
    width: 3.5,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
  },
  listItemLeft: {
    flex: 1,
    minWidth: 0,
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%',
    paddingLeft: 4,
    paddingRight: 4,
    borderRadius: Q_UI.radius.item,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  titleText: {
    flexShrink: 1,
    fontWeight: '500',
    letterSpacing: -0.1,
  },
  intervalText: {
    marginLeft: 6,
    fontVariant: ['tabular-nums'],
  },
  inlineWave: {
    flexShrink: 0,
  },
  sn: {
    width: 24,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    // fontSize: 12,
    textAlign: 'center',
    // backgroundColor: 'rgba(0,0,0,0.2)',
    paddingLeft: 1,
    paddingRight: 1,
  },
  itemInfo: {
    minWidth: 0,
    flexGrow: 1,
    flexShrink: 1,
    // paddingTop: 10,
    // paddingBottom: 10,
    paddingRight: 2,
  },
  playingTitle: {
    fontWeight: '700',
  },
  selection: {
    width: 20,
    height: 20,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // listItemTitle: {
  //   flexGrow: 0,
  //   flexShrink: 1,
  // },
  listItemSingle: {
    paddingTop: 3,
    flexDirection: 'row',
    alignItems: 'center',
  },
  listItemSingleText: {
    flexGrow: 0,
    flexShrink: 1,
    fontWeight: '400',
  },
  sourceLogo: {
    marginRight: 5,
  },
  // listItemBadge: {
  //   // fontSize: 10,
  //   paddingLeft: 5,
  //   paddingTop: 2,
  //   alignSelf: 'flex-start',
  // },
  listItemRight: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    justifyContent: 'center',
  },

  moreButton: {
    width: 40,
    height: 40,
    marginRight: 2,
    borderRadius: 12,
    flexShrink: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
})
