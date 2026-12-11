import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { useDockInset } from '@/components/common/DockInset'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import type { InitState as CommonState } from '@/store/common/state'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { createStyle } from '@/utils/tools'
import HistorySearch, { type HistorySearchType } from './HistorySearch'
import HotSearch, { type HotSearchType } from './HotSearch'

interface BlankViewProps {
  onSearch: (keyword: string) => void
}
type Source = LX.OnlineSource | 'all'

export interface BlankViewType {
  show: (source: Source) => void
}

export default forwardRef<BlankViewType, BlankViewProps>(({ onSearch }, ref) => {
  const [visible, setVisible] = useState(false)
  const [source, setSource] = useState<Source>('all')
  const theme = useTheme()
  const t = useI18n()
  const dockInset = useDockInset()
  const { wide } = useAdaptiveLayout()
  const isShowHistorySearch = useSettingValue('search.isShowHistorySearch')
  const isShowHotSearch = useSettingValue('search.isShowHotSearch')
  const historyRef = useRef<HistorySearchType>(null)
  const hotSearchRef = useRef<HotSearchType>(null)

  useImperativeHandle(ref, () => ({
    show(nextSource) {
      setSource(nextSource)
      setVisible(true)
    },
  }), [])

  useEffect(() => {
    if (!visible) return
    const frame = requestAnimationFrame(() => {
      if (isShowHistorySearch) historyRef.current?.show()
      if (isShowHotSearch) hotSearchRef.current?.show(source)
    })
    return () => { cancelAnimationFrame(frame) }
  }, [visible, source, isShowHistorySearch, isShowHotSearch])

  useEffect(() => {
    if (!visible) return
    const handleNavUpdate = (id: CommonState['navActiveId']) => {
      if (id == 'nav_search' && isShowHistorySearch) {
        historyRef.current?.show()
      }
    }
    global.state_event.on('navActiveIdUpdated', handleNavUpdate)
    return () => {
      global.state_event.off('navActiveIdUpdated', handleNavUpdate)
    }
  }, [visible, isShowHistorySearch])

  if (!visible) return null

  return (
    <ScrollView
      contentContainerStyle={[
        styles.scrollContent,
        wide && styles.wideContent,
        { paddingBottom: 32 + dockInset },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {isShowHistorySearch ? (
        <HistorySearch ref={historyRef} onSearch={onSearch} hideWhenEmpty card />
      ) : null}
      {isShowHotSearch ? (
        <View style={[styles.card, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          <HotSearch ref={hotSearchRef} onSearch={onSearch} />
        </View>
      ) : null}
      {!isShowHistorySearch && !isShowHotSearch ? (
        <View style={[styles.emptyCard, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          <Text size={14} color={theme['q-text-primary']} style={{ fontWeight: '600' }}>{t('mobile_search_hint')}</Text>
          <Text size={12} color={theme['q-text-secondary']} style={{ lineHeight: 19 }}>{t('search_blank_disabled_hint')}</Text>
        </View>
      ) : null}
    </ScrollView>
  )
})

const styles = createStyle({
  wideContent: {
    width: '100%',
    maxWidth: 1080,
    alignSelf: 'center',
    paddingHorizontal: 24,
  },
  scrollContent: {
    paddingTop: 12,
    paddingHorizontal: 14,
    gap: 12,
  },
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  emptyCard: {
    paddingHorizontal: 18,
    paddingVertical: 22,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
})
