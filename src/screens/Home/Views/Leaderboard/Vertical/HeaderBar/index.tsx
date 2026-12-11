import { forwardRef, useImperativeHandle, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

import SourceSelector, {
  type SourceSelectorType,
} from './SourceSelector'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import ActiveListName, { type ActiveListNameType } from './ActiveListName'
import type { DropdownAnchor } from '@/components/common/AnchoredDropdown'

export interface HeaderBarProps {
  boardOpen?: boolean
  onShowBound: (anchor: DropdownAnchor) => void
  onSourceChange: (source: LX.OnlineSource) => void
  onPlayCurrent: () => void
}

export interface HeaderBarType {
  setBound: (source: LX.OnlineSource, id: string, name: string) => void
}


export default forwardRef<HeaderBarType, HeaderBarProps>(({ boardOpen = false, onShowBound, onSourceChange, onPlayCurrent }, ref) => {
  const activeListNameRef = useRef<ActiveListNameType>(null)
  const sourceSelectorRef = useRef<SourceSelectorType>(null)
  const theme = useTheme()
  const t = useI18n()

  useImperativeHandle(ref, () => ({
    setBound(source, id, name) {
      sourceSelectorRef.current?.setSource(source)
      activeListNameRef.current?.setBound(id, name)
    },
  }), [])


  return (
    <View style={[styles.toolbar, { borderBottomColor: theme['q-outline'] }]}>
      <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} />
      <ActiveListName ref={activeListNameRef} expanded={boardOpen} onShowBound={onShowBound} />
      <Button
        pressScale={0.96}
        accessibilityRole="button"
        accessibilityLabel={t('search_daily_recommend_play')}
        onPress={onPlayCurrent}
        style={[styles.playBtn, { backgroundColor: theme['q-accent'] }]}
      >
        <Icon accessible={false} name="play" rawSize={13} color={theme['q-on-accent']} />
        <Text size={12} color={theme['q-on-accent']} style={styles.playLabel}>{t('play')}</Text>
      </Button>
    </View>
  )
})

const styles = StyleSheet.create({
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    zIndex: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  playBtn: {
    height: 38,
    paddingHorizontal: 13,
    borderRadius: 19,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    flexShrink: 0,
  },
  playLabel: {
    fontWeight: '700',
  },
})
