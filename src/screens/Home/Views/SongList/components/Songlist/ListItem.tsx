import { memo } from 'react'
import { StyleSheet, View } from 'react-native'
import { type ListInfoItem } from '@/store/songlist/state'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { useTheme } from '@/store/theme/hook'
import Image from '@/components/common/Image'
import Badge from '@/components/common/Badge'
import Button from '@/components/common/Button'
import { scaleSizeH } from '@/utils/pixelRatio'

export const ITEM_HEIGHT = Math.max(96, scaleSizeH(96))

export default memo(({ item, index, showSource, onPress }: {
  item: ListInfoItem
  index: number
  showSource: boolean
  onPress: (item: ListInfoItem, index: number) => void
}) => {
  const theme = useTheme()
  const handlePress = () => {
    onPress(item, index)
  }

  const detail = [item.total, item.play_count, item.time].filter(Boolean).join(' · ')

  return (
    <View style={styles.rowSlot}>
      <Button
        pressScale={0.985}
        accessibilityLabel={item.name}
        style={[
          styles.card,
          {
            backgroundColor: theme['q-surface-raised'],
            borderColor: theme['q-outline'],
          },
        ]}
        onPress={handlePress}
      >
        <View
          style={{
            ...styles.cover,
            backgroundColor: theme['q-surface-tint'],
            borderColor: theme['q-outline'],
          }}
        >
          <Image
            url={item.img}
            nativeID={`${NAV_SHEAR_NATIVE_IDS.songlistDetail_pic}_from_${item.id}`}
            style={styles.coverImage}
          />
        </View>
        <View style={styles.content}>
          <Text style={styles.title} size={14} color={theme['q-text-primary']} numberOfLines={2}>
            {item.name}
          </Text>
          {
            item.author
              ? <Text style={styles.author} size={12} color={theme['q-text-secondary']} numberOfLines={1}>{item.author}</Text>
              : null
          }
          {showSource || detail ? (
            <View style={styles.meta}>
              {showSource ? <Badge type="tertiary">{item.source.toUpperCase()}</Badge> : null}
              {
                detail
                  ? <Text style={styles.detail} size={11} color={theme['q-text-secondary']} numberOfLines={1}>{detail}</Text>
                  : null
              }
            </View>
          ) : null}
        </View>
        <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} style={styles.chevron} />
      </Button>
    </View>
  )
})

const styles = StyleSheet.create({
  rowSlot: {
    height: ITEM_HEIGHT,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  card: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cover: {
    width: 70,
    height: 70,
    flexShrink: 0,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  coverImage: {
    width: 70,
    height: 70,
  },
  content: {
    minWidth: 0,
    flex: 1,
    paddingLeft: 13,
    paddingRight: 6,
  },
  title: {
    fontWeight: '600',
    lineHeight: 19,
  },
  author: {
    marginTop: 3,
  },
  meta: {
    minHeight: 16,
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  detail: {
    minWidth: 0,
    flexShrink: 1,
  },
  chevron: {
    opacity: 0.65,
  },
})
