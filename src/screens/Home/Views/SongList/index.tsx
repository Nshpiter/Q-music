import { useCallback, useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import AnchoredDropdown, { type DropdownAnchor } from '@/components/common/AnchoredDropdown'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { type Source } from '@/store/songlist/state'
import Content from './Content'
import TagList from './TagList'
import { useTheme } from '@/store/theme/hook'

export default ({ active: _active = true }: { active?: boolean }) => {
  const theme = useTheme()
  const t = useI18n()
  const [tagDropdown, setTagDropdown] = useState<{
    visible: boolean
    source: Source
    activeId: string
    anchor: DropdownAnchor | null
  }>({
    visible: false,
    source: 'kw',
    activeId: '',
    anchor: null,
  })

  const closeTagDropdown = useCallback(() => {
    setTagDropdown(prev => (prev.visible ? { ...prev, visible: false } : prev))
  }, [])

  useEffect(() => {
    const handleShow = (source: Source, activeId: string, anchor?: DropdownAnchor) => {
      setTagDropdown({
        visible: true,
        source,
        activeId,
        anchor: anchor ?? null,
      })
    }
    const handleHide = () => {
      closeTagDropdown()
    }

    global.app_event.on('showSonglistTagList', handleShow)
    global.app_event.on('hideSonglistTagList', handleHide)

    return () => {
      global.app_event.off('showSonglistTagList', handleShow)
      global.app_event.off('hideSonglistTagList', handleHide)
    }
  }, [closeTagDropdown])

  return (
    <View style={styles.container}>
      <Content />
      <AnchoredDropdown
        visible={tagDropdown.visible}
        anchor={tagDropdown.anchor}
        onClose={closeTagDropdown}
        fullWidth
        maxHeight={480}
        testID="songlist-tag-dropdown"
      >
        <View style={[styles.dropdownHeader, { borderBottomColor: theme['q-outline'] }]}>
          <Text size={13} style={styles.dropdownTitle} color={theme['q-text-secondary']}>
            {t('discovery_category')}
          </Text>
        </View>
        <TagList
          source={tagDropdown.source}
          activeId={tagDropdown.activeId}
          visible={tagDropdown.visible}
        />
      </AnchoredDropdown>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
  },
  dropdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dropdownTitle: {
    fontWeight: '600',
  },
})
