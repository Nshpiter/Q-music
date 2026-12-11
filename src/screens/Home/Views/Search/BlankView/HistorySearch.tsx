import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { type InitState } from '@/store/hotSearch/state'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { clearHistoryList, getSearchHistory, removeHistoryWord } from '@/core/search/search'
import IconButton from '@/components/common/IconButton'
import { Q_TOUCH_HIT_SLOP } from '@/theme/ui'
import { Icon } from '@/components/common/Icon'


export type List = NonNullable<InitState['sourceList'][keyof InitState['sourceList']]>

const ListItem = ({ keyword, onSearch, onRemove }: {
  keyword: string
  onSearch: (keyword: string) => void
  onRemove: (keyword: string) => void
}) => {
  const theme = useTheme()
  return (
    <View style={[styles.chip, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
      <Button accessibilityLabel={keyword} style={styles.chipSearch} onPress={() => { onSearch(keyword) }}>
        <Text color={theme['q-text-primary']} size={13} numberOfLines={1}>{keyword}</Text>
      </Button>
      <Button accessibilityLabel={`${global.i18n.t('delete')} ${keyword}`} hitSlop={Q_TOUCH_HIT_SLOP} style={styles.chipRemove} onPress={() => { onRemove(keyword) }}>
        <Icon accessible={false} name="close" rawSize={12} color={theme['q-text-secondary']} />
      </Button>
    </View>
  )
}


interface HistorySearchProps {
  onSearch: (keyword: string) => void
  hideWhenEmpty?: boolean
  card?: boolean
}
export interface HistorySearchType {
  show: () => void
}

export default forwardRef<HistorySearchType, HistorySearchProps>(({ onSearch, hideWhenEmpty = false, card = false }, ref) => {
  const [list, setList] = useState<List>([])
  const [expanded, setExpanded] = useState(false)
  const isUnmountedRef = useRef(false)
  const t = useI18n()
  const theme = useTheme()

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  useImperativeHandle(ref, () => ({
    show() {
      setExpanded(false)
      void getSearchHistory().then((nextList) => {
        if (isUnmountedRef.current) return
        setList(nextList)
      }).catch(() => { if (!isUnmountedRef.current) setList([]) })
    },
  }), [])

  const handleClear = () => {
    clearHistoryList()
    setList([])
    setExpanded(false)
  }

  const handleRemove = useCallback((keyword: string) => {
    const index = list.indexOf(keyword)
    if (index < 0) return
    removeHistoryWord(index)
    setList(list.filter(item => item != keyword))
  }, [list])

  if (hideWhenEmpty && !list.length) return null

  return (
    <View
      style={[
        styles.card,
        card && {
          backgroundColor: theme['q-surface-raised'],
          borderColor: theme['q-outline'],
          borderRadius: 18,
          borderWidth: StyleSheet.hairlineWidth,
        },
      ]}
    >
      <View style={styles.titleContent}>
        <Text style={styles.title} color={theme['q-text-primary']} size={15}>{t('search_history_search')}</Text>
        {list.length ? <IconButton
          accessibilityLabel={`${t('delete')} ${t('search_history_search')}`}
          name="eraser"
          size={38}
          iconSize={15}
          iconColor={theme['q-text-secondary']}
          variant="tonal"
          onPress={handleClear}
          style={styles.titleBtn}
        /> : null}
      </View>
      {!list.length ? <Text size={12} color={theme['q-text-secondary']} style={{ lineHeight: 20, paddingVertical: 8 }}>{t('search_history_empty')}</Text> : null}
      <View style={styles.list}>
        {(expanded ? list : list.slice(0, 8)).map(keyword => <ListItem keyword={keyword} key={keyword} onSearch={onSearch} onRemove={handleRemove} />)}
      </View>
      {list.length > 8 ? <Button accessibilityLabel={t(expanded ? 'search_history_less' : 'search_history_more')} style={styles.more} onPress={() => { setExpanded(value => !value) }}>
        <Text size={12} color={theme['q-accent-text']}>{t(expanded ? 'search_history_less' : 'search_history_more')}</Text>
        <Icon accessible={false} name="chevron-down" rawSize={15} color={theme['q-accent-text']} style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }} />
      </Button> : null}
    </View>
  )
})


const styles = createStyle({
  card: {
    paddingTop: 8,
    paddingBottom: 14,
    paddingLeft: 16,
    paddingRight: 16,
  },
  titleContent: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontWeight: '700',
  },
  titleBtn: {
    borderRadius: 12,
  },
  list: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  chip: {
    maxWidth: '100%',
    minHeight: 36,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
  },
  chipSearch: {
    maxWidth: 210,
    paddingLeft: 13,
    paddingRight: 4,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  chipRemove: { width: 30, height: 34, alignItems: 'center', justifyContent: 'center' },
  more: { height: 36, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6 },
})
