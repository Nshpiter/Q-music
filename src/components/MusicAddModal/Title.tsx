import { StyleSheet, View } from 'react-native'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import SourceLogo from '@/components/SourceLogo'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'

export default ({ musicInfo, isMove }: {
  musicInfo: LX.Music.MusicInfo
  isMove: boolean
}) => {
  const theme = useTheme()
  const t = useI18n()
  return (
    <View style={{
      flexDirection: 'row',
      gap: 12,
      alignItems: 'center',
      marginHorizontal: 16,
      marginTop: 14,
      marginBottom: 6,
      paddingHorizontal: 13,
      paddingVertical: 11,
      borderRadius: 14,
      backgroundColor: theme['q-surface-base'],
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme['q-outline'],
    }}>
      <View style={{
        width: 38,
        height: 38,
        borderRadius: 11,
        backgroundColor: theme['q-surface-raised'],
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme['q-outline'],
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}>
        {musicInfo.source == 'local' ? <Icon name="album" rawSize={20} color={theme['q-text-secondary']} /> : <SourceLogo source={musicInfo.source} size={24} />}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text size={14.5} numberOfLines={2} color={theme['q-text-primary']} style={{ fontWeight: '600', lineHeight: 19 }}>{musicInfo.name}</Text>
        <Text size={12} numberOfLines={1} color={theme['q-text-secondary']}>{isMove ? t('list_add_title_first_move') + ' · ' : ''}{musicInfo.singer || '—'}</Text>
      </View>
    </View>
  )
}
