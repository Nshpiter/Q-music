import { memo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import Button, { type BtnType } from '@/components/common/Button'
import Text from '@/components/common/Text'
import Badge, { type BadgeType } from '@/components/common/Badge'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { usePlayMusicInfo } from '@/store/player/hook'
import { Q_UI } from '@/theme/ui'
import { createStyle, type RowInfo } from '@/utils/tools'
import SourceLogo from '@/components/SourceLogo'
import TrackArtwork from '@/components/TrackArtwork'
import SongDownloadButton from '@/components/SongDownloadButton'
import BilibiliPartsButton from '@/components/BilibiliPartsButton'
import { ActivePlayingWave } from '@/components/player/PlayingWave'

import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'

const useQualityTag = (musicInfo: LX.Music.MusicInfoOnline) => {
  const t = useI18n()
  let info: { type: BadgeType | null, text: string } = { type: null, text: '' }
  if (musicInfo.meta._qualitys.flac24bit) {
    info.type = 'secondary'
    info.text = t('quality_lossless_24bit')
  } else if (musicInfo.meta._qualitys.flac ?? musicInfo.meta._qualitys.ape) {
    info.type = 'secondary'
    info.text = t('quality_lossless')
  } else if (musicInfo.meta._qualitys['320k']) {
    info.type = 'tertiary'
    info.text = t('quality_high_quality')
  }

  return info
}

export default memo(({ item, index, showSource, isMultiSelectMode, rowHeight, onPress, onLongPress, onShowMenu, selectedList, rowInfo, isShowAlbumName, isShowInterval }: {
  item: LX.Music.MusicInfoOnline
  index: number
  showSource?: boolean
  isMultiSelectMode: boolean
  rowHeight: number
  onPress: (item: LX.Music.MusicInfoOnline, index: number) => void
  onLongPress: (item: LX.Music.MusicInfoOnline, index: number) => void
  onShowMenu: (item: LX.Music.MusicInfoOnline, index: number, position: { x: number, y: number, w: number, h: number }) => void
  selectedList: LX.Music.MusicInfoOnline[]
  rowInfo: RowInfo
  isShowAlbumName: boolean
  isShowInterval: boolean
}) => {
  const theme = useTheme()
  const [measuredWidth, setMeasuredWidth] = useState(0)
  const { isCar } = useAdaptiveLayout()
  const playMusicInfo = usePlayMusicInfo()

  const isSelected = selectedList.includes(item)
  const isPlaying = playMusicInfo.musicInfo?.id == item.id

  const moreButtonRef = useRef<BtnType>(null)
  const handleShowMenu = () => {
    if (moreButtonRef.current?.measure) {
      moreButtonRef.current.measure((fx, fy, width, height, px, py) => {
        // console.log(fx, fy, width, height, px, py)
        onShowMenu(item, index, { x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }
  const tagInfo = useQualityTag(item)

  const singer = `${item.singer}${isShowAlbumName && item.meta.albumName && item.source != 'bi' ? ` · ${item.meta.albumName}` : ''}`

  return (
    <View style={[styles.row, { width: rowInfo.rowWidth, height: rowHeight }]} onLayout={event => { setMeasuredWidth(event.nativeEvent.layout.width) }}>
      <View style={[
        styles.listItem,
        isSelected && isPlaying
          ? {
              backgroundColor: theme['q-surface-tint'],
              borderColor: theme['q-accent'],
              borderWidth: 1,
              borderRadius: Q_UI.radius.item,
            }
          : isPlaying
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
        {isPlaying ? <View pointerEvents="none" style={[styles.playingRail, { backgroundColor: theme['q-accent'] }]} /> : null}
        <Button
          pressScale={0.988}
          accessibilityLabel={`${item.name} · ${singer}`}
          accessibilityRole={isMultiSelectMode ? 'checkbox' : 'button'}
          accessibilityState={isMultiSelectMode ? { checked: isSelected } : { selected: isPlaying }}
          style={styles.listItemLeft}
          onPress={() => { onPress(item, index) }}
          onLongPress={() => { onLongPress(item, index) }}
        >
          {
            isMultiSelectMode
              ? <View style={styles.sn}>
                  <View style={[styles.selection, { backgroundColor: isSelected ? theme['q-accent'] : 'transparent', borderColor: isSelected ? theme['q-accent'] : theme['q-outline'] }]}>
                    {isSelected ? <Icon accessible={false} name="check" rawSize={13} color={theme['q-on-accent']} /> : null}
                  </View>
                </View>
              : isPlaying
                ? <ActivePlayingWave style={styles.sn} size={14} color={theme['q-accent-text']} />
                : <Text style={[styles.sn, index < 3 && styles.topRank]} size={12} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} color={index < 3 ? theme['q-accent-text'] : theme['q-text-secondary']}>{index + 1}</Text>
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
              <Text size={isCar ? 18 : 14.5} style={[styles.titleText, isPlaying ? styles.playingTitle : undefined]} color={isPlaying ? theme['q-accent-text'] : theme['q-text-primary']} numberOfLines={item.source == 'bi' ? 2 : 1}>{item.name}</Text>
              {isMultiSelectMode && isPlaying ? <ActivePlayingWave size={12} color={theme['q-accent-text']} style={styles.inlineWave} /> : null}
            </View>
            <View style={styles.listItemSingle}>
              { tagInfo.type ? <Badge type={tagInfo.type}>{tagInfo.text}</Badge> : null }
              { showSource ? <SourceLogo source={item.source} size={16} style={styles.sourceLogo} /> : null }
              <Text style={styles.listItemSingleText} size={isCar ? 13 : 11.5} color={theme['q-text-secondary']} numberOfLines={1}>{singer}</Text>
            </View>
          </View>
          {
            isShowInterval && measuredWidth >= 360 && item.source != 'bi' ? (
              <Text size={11.5} style={styles.intervalText} color={theme['q-text-secondary']} numberOfLines={1}>{item.interval}</Text>
            ) : null
          }
        </Button>
        {!isMultiSelectMode && item.source == 'bi' ? <BilibiliPartsButton music={item} /> : null}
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
    prevProps.showSource === nextProps.showSource &&
    prevProps.isMultiSelectMode === nextProps.isMultiSelectMode &&
    prevProps.rowHeight === nextProps.rowHeight &&
    prevProps.rowInfo.rowWidth === nextProps.rowInfo.rowWidth &&
    prevProps.isShowAlbumName === nextProps.isShowAlbumName &&
    prevProps.isShowInterval === nextProps.isShowInterval &&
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
  topRank: {
    fontWeight: '700',
  },
  intervalText: {
    marginLeft: 6,
    fontVariant: ['tabular-nums'],
  },
  inlineWave: {
    flexShrink: 0,
  },
  sn: {
    width: 26,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    paddingLeft: 1,
    paddingRight: 1,
    fontVariant: ['tabular-nums'],
  },
  itemInfo: {
    minWidth: 0,
    flexGrow: 1,
    flexShrink: 1,
    paddingRight: 2,
    // paddingTop: 10,
    // paddingBottom: 10,
  },
  // listItemTitle: {
  //   // backgroundColor: 'rgba(0,0,0,0.2)',
  //   flexGrow: 0,
  //   flexShrink: 1,
  //   // fontSize: 15,
  // },
  listItemSingle: {
    paddingTop: 3,
    flexDirection: 'row',
    alignItems: 'center',
  },
  listItemTimeLabel: {
    marginRight: 5,
    fontWeight: '400',
  },
  listItemSingleText: {
    flexGrow: 0,
    flexShrink: 1,
    fontWeight: '400',
  },
  sourceLogo: {
    marginRight: 5,
  },
  listItemBadge: {
    // fontSize: 10,
    paddingLeft: 5,
    paddingTop: 2,
    alignSelf: 'flex-start',
  },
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
  playingTitle: {
    fontWeight: '700',
  },
  selection: { width: 20, height: 20, borderRadius: 7, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
})

