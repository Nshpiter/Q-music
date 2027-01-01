import { ScrollView, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import SourceLogo, { SOURCE_LOGOS } from '@/components/SourceLogo'
import { useHorizontalCarouselProps } from '@/core/homePagerLock'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

// 平台名用短名，保证所有分组在一行内不换行。
const SHORT_LABEL_KEYS: Record<string, 'playlist_group_tx' | 'playlist_group_wy' | 'playlist_group_kg' | 'playlist_group_bi' | 'playlist_group_kw'> = {
  tx: 'playlist_group_tx',
  wy: 'playlist_group_wy',
  kg: 'playlist_group_kg',
  bi: 'playlist_group_bi',
  kw: 'playlist_group_kw',
}
// “全部”放在最前，展示所有歌单不做分组过滤。
/** 平台分组短名（QQ、网易云…），歌单分组栏与同步弹窗共用。 */
export const getPlatformGroupLabel = (t: ReturnType<typeof useI18n>, group: string) => {
  return SHORT_LABEL_KEYS[group] ? t(SHORT_LABEL_KEYS[group]) : (SOURCE_LOGOS[group]?.label ?? group)
}
const PERSONAL_GROUPS = ['all', 'love', 'local'] as const
const CHIP_ICON_SIZE = 17

interface GroupTabsProps {
  groups: Iterable<string>
  active: string
  onChange: (group: string) => void
  onAdd: () => void
}

const GroupChip = ({ group, selected, onPress }: { group: string, selected: boolean, onPress: () => void }) => {
  const theme = useTheme()
  const t = useI18n()
  const isPersonal = group == 'all' || group == 'love' || group == 'local'
  const label = group == 'all'
    ? t('library_all')
    : group == 'love'
      ? t('list_name_love')
      : group == 'local'
        ? t('playlist_local')
        : getPlatformGroupLabel(t, group)
  const textColor = theme[selected ? 'q-accent-text' : 'q-text-primary']
  return (
    <Button
      pressScale={0.95}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.chip,
        selected
          ? { backgroundColor: theme['q-surface-tint'], borderColor: theme['c-primary-alpha-700'] }
          : { borderColor: theme['q-outline'] },
      ]}
    >
      {isPersonal
        ? <Icon accessible={false} name={group == 'all' ? 'menu' : group == 'love' ? (selected ? 'heart-filled' : 'love') : 'album'} rawSize={CHIP_ICON_SIZE} color={theme[selected ? 'q-accent-text' : 'q-text-secondary']} />
        : <SourceLogo source={group} size={CHIP_ICON_SIZE + 1} />}
      <Text size={13} numberOfLines={1} color={textColor} style={selected ? styles.selectedLabel : styles.label}>{label}</Text>
    </Button>
  )
}

/** 歌单页分组：全部、收藏、本地、各平台用同一套胶囊样式排在一行，右侧固定“添加”。 */
export default ({ groups, active, onChange, onAdd }: GroupTabsProps) => {
  const theme = useTheme()
  const t = useI18n()
  const all = [...PERSONAL_GROUPS, ...groups]
  const carousel = useHorizontalCarouselProps()
  return (
    <View style={styles.row}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.scroll} contentContainerStyle={styles.chips} {...carousel}>
        {all.map(group => <GroupChip key={group} group={group} selected={active == group} onPress={() => { onChange(group) }} />)}
      </ScrollView>
      <Button
        pressScale={0.92}
        accessibilityLabel={t('mylist_import_sources')}
        onPress={onAdd}
        style={[styles.addButton, { backgroundColor: theme['q-surface-tint'] }]}
      >
        <Icon accessible={false} name="add" rawSize={20} color={theme['q-accent-text']} />
      </Button>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingTop: 12, paddingBottom: 6 },
  scroll: { flex: 1, minWidth: 0 },
  chips: { paddingLeft: 16, paddingRight: 8, gap: 8, alignItems: 'center' },
  chip: {
    height: 38,
    paddingHorizontal: 13,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  label: { fontWeight: '500' },
  selectedLabel: { fontWeight: '700' },
  addButton: { width: 38, height: 38, borderRadius: 19, marginRight: 16, alignItems: 'center', justifyContent: 'center' },
})
