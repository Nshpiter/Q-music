import { StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import PlaylistIdentity, { getPlaylistLabel } from '@/components/PlaylistIdentity'
import { Icon } from '@/components/common/Icon'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { useMusicExistsList } from '@/store/list/hook'
import { Q_UI } from '@/theme/ui'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'

export default ({ listInfo, onPress, musicInfo, disabled = false }: {
  listInfo: LX.List.MyListInfo
  onPress: (listInfo: LX.List.MyListInfo) => void
  musicInfo: LX.Music.MusicInfo
  disabled?: boolean
}) => {
  const theme = useTheme()
  const t = useI18n()
  const isExists = useMusicExistsList(listInfo, musicInfo)

  const handlePress = () => {
    if (disabled || isExists) return
    onPress(listInfo)
  }

  const content = <>
    <PlaylistIdentity list={listInfo} subtitle localCopy />
    {isExists ? <View style={[styles.existsBadge, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
      <Icon accessible={false} name="check" rawSize={12} color={theme['q-accent-text']} />
      <Text size={11} style={styles.existsText} color={theme['q-accent-text']}>{t('favorite_local_exists')}</Text>
    </View> : <View style={[styles.addIconWrap, { backgroundColor: theme.isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(28, 30, 32, 0.045)' }]}>
      <Icon accessible={false} name="add" rawSize={15} color={theme['q-text-secondary']} />
    </View>}
  </>
  const rowStyle = {
    ...styles.button,
    backgroundColor: isExists ? theme['q-surface-base'] : theme['q-surface-raised'],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme['q-outline'],
  }
  return isExists
    ? <View accessible accessibilityLabel={`${getPlaylistLabel(listInfo)}，${t('favorite_local_exists')}`} accessibilityState={{ disabled: true }} style={[rowStyle, styles.existsRow]}>{content}</View>
    : (
      <Button
        pressScale={0.985}
        accessibilityLabel={getPlaylistLabel(listInfo)}
        disabled={disabled}
        style={rowStyle}
        onPress={handlePress}
      >
        {content}
      </Button>
      )
}

export const styles = createStyle({
  button: {
    minHeight: 58,
    paddingVertical: 10,
    flexDirection: 'row',
    gap: 12,
    paddingLeft: 14,
    paddingRight: 13,
    borderRadius: Math.max(Q_UI.radius.control, 14),
    width: '100%',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  existsRow: {
    opacity: 0.88,
  },
  existsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  existsText: {
    fontWeight: '600',
  },
  addIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
