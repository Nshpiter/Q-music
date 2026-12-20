import { StyleSheet, View } from 'react-native'
import SourceLogo, { SOURCE_LOGOS } from './SourceLogo'
import { Icon } from './common/Icon'
import Text from './common/Text'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'

export const getPlaylistSource = (list: LX.List.MyListInfo) => 'source' in list ? list.source : undefined
export const getPlaylistLabel = (list: LX.List.MyListInfo) => {
  const source = getPlaylistSource(list)
  return source ? `${list.name}，${SOURCE_LOGOS[source]?.label ?? source}` : list.name
}

export default ({ list, name, subtitle = false, active = false, localCopy = false }: {
  list: LX.List.MyListInfo
  name?: string
  subtitle?: boolean
  active?: boolean
  localCopy?: boolean
}) => {
  const theme = useTheme()
  const t = useI18n()
  const source = getPlaylistSource(list)
  const label = source ? SOURCE_LOGOS[source]?.label ?? source : t('playlist_local')
  return <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 11 }}>
    {source
      ? <SourceLogo source={source} size={26} />
      : <View style={{
        width: 28,
        height: 28,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(28, 30, 32, 0.045)',
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme['q-outline'],
      }}>
          <Icon name={list.id == 'love' ? 'love' : 'album'} rawSize={15} color={active ? theme['q-accent-text'] : theme['q-text-secondary']} />
        </View>}
    <View style={{ flex: 1, minWidth: 0, gap: 2.5 }}>
      <Text numberOfLines={1} size={14} color={theme[active ? 'q-accent-text' : 'q-text-primary']} style={{ fontWeight: active ? '600' : '500' }}>{name ?? list.name}</Text>
      {subtitle ? <Text numberOfLines={1} size={11} color={theme['q-text-secondary']}>{localCopy && source ? t('favorite_local_copy', { source: label }) : label}</Text> : null}
    </View>
  </View>
}
