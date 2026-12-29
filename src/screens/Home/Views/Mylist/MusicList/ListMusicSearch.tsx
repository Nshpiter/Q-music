import { View } from 'react-native'
import Text from '@/components/common/Text'
import Button from '@/components/common/Button'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'

export const SearchSummary = ({ count, onLocate }: { count: number, onLocate?: () => void }) => {
  const theme = useTheme()
  return <View style={styles.row}>
    <Text size={13} color={theme['q-text-secondary']} style={styles.count} accessibilityLiveRegion="polite">
      {count ? global.i18n.t('list_search_matches', { count }) : global.i18n.t('list_search_empty')}
    </Text>
    {onLocate ? <Button style={styles.locate} onPress={onLocate}>
      <Text size={13} color={theme['q-accent-text']}>{global.i18n.t('queue_locate')}</Text>
    </Button> : null}
  </View>
}

const styles = createStyle({
  row: { flexDirection: 'row', minHeight: 44, paddingLeft: 18, paddingRight: 6, alignItems: 'center' },
  count: { flex: 1 },
  locate: { paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' },
})

