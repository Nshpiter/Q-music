import { useRef, forwardRef, useImperativeHandle } from 'react'
import { Image, StyleSheet, View } from 'react-native'

import SourceSelector, {
  type SourceSelectorType as _SourceSelectorType,
  type SourceSelectorProps as _SourceSelectorProps,
} from '@/components/SourceSelector'
import SearchInput, { type SearchInputType, type SearchInputProps } from './SearchInput'
import { useTheme } from '@/store/theme/hook'
import { type Source as MusicSource } from '@/store/search/music/state'
import { type Source as SonglistSource } from '@/store/search/songlist/state'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import MusicRecognition from '@/components/MusicRecognition'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'

type Sources = Readonly<Array<MusicSource | SonglistSource>>
type SourceSelectorProps = _SourceSelectorProps<Sources>
type SourceSelectorType = _SourceSelectorType<Sources>

export interface HeaderBarProps {
  showBack: boolean
  backLabel?: string
  onBack: () => void
  onSourceChange: SourceSelectorProps['onSourceChange']
  onTipSearch: SearchInputProps['onChangeText']
  onSearch: SearchInputProps['onSubmit']
  onHideTipList: SearchInputProps['onBlur']
  onShowTipList: SearchInputProps['onFocusText']
}

export interface HeaderBarType {
  setSourceList: SourceSelectorType['setSourceList']
  setText: SearchInputType['setText']
  focus: SearchInputType['focus']
  blur: SearchInputType['blur']
}


export default forwardRef<HeaderBarType, HeaderBarProps>(({ showBack, backLabel, onBack, onSourceChange, onTipSearch, onSearch, onHideTipList, onShowTipList }, ref) => {
  const sourceSelectorRef = useRef<SourceSelectorType>(null)
  const searchInputRef = useRef<SearchInputType>(null)
  const theme = useTheme()
  const t = useI18n()
  const { wide } = useAdaptiveLayout()

  useImperativeHandle(ref, () => ({
    setSourceList(list, source) {
      sourceSelectorRef.current?.setSourceList(list, source)
    },
    setText(text) {
      searchInputRef.current?.setText(text)
    },
    focus() {
      searchInputRef.current?.focus()
    },
    blur() {
      searchInputRef.current?.blur()
    },
  }), [])


  return (
    <View style={[styles.searchBar, { backgroundColor: theme['q-surface-raised'], borderBottomColor: theme['q-outline'] }]}>
      {showBack ? (
        <Button accessibilityLabel={backLabel ?? t('search_back_home')} style={styles.leadingSlot} onPress={onBack}>
          <Icon name="chevron-left" rawSize={22} color={theme['q-text-primary']} />
        </Button>
      ) : !wide ? (
        <View style={styles.leadingSlot}>
          <Image source={require('../../../../../resources/images/q-music.png')} style={styles.logo} />
        </View>
      ) : null}
      <View
        style={{
          ...styles.searchControl,
          backgroundColor: theme['q-surface-base'],
          borderColor: theme['q-outline'],
        }}
      >
        <View style={styles.selector}>
          <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} fontSize={13} center plain iconOnly />
        </View>
        <View style={{ ...styles.divider, backgroundColor: theme['q-outline'] }} />
        <SearchInput
          ref={searchInputRef}
          onChangeText={onTipSearch}
          onSubmit={onSearch}
          onBlur={onHideTipList}
          onFocusText={onShowTipList}
        />
        <View style={{ ...styles.divider, backgroundColor: theme['q-outline'] }} />
        <MusicRecognition />
      </View>
    </View>
  )
})

const styles = StyleSheet.create({
  leadingSlot: {
    width: 34,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  logo: {
    width: 30,
    height: 30,
    borderRadius: 8,
  },
  searchBar: {
    flexDirection: 'row',
    flexShrink: 0,
    minHeight: 62,
    alignItems: 'center',
    gap: 10,
    zIndex: 2,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  searchControl: {
    flex: 1,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 24,
    overflow: 'hidden',
  },
  selector: {
    flexShrink: 0,
    height: 48,
    justifyContent: 'center',
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 20,
  },
})
