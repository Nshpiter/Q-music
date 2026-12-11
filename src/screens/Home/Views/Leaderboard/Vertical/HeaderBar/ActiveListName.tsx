import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import Button, { type BtnType } from '@/components/common/Button'
import type { DropdownAnchor } from '@/components/common/AnchoredDropdown'

export interface ActiveListNameProps {
  expanded?: boolean
  onShowBound: (anchor: DropdownAnchor) => void
}
export interface ActiveListNameType {
  setBound: (id: string, name: string) => void
}

export default forwardRef<ActiveListNameType, ActiveListNameProps>(({ expanded = false, onShowBound }, ref) => {
  const theme = useTheme()
  const [currentListName, setCurrentListName] = useState('')
  const buttonRef = useRef<BtnType>(null)

  useImperativeHandle(ref, () => ({
    setBound(id, name) {
      setCurrentListName(name)
    },
  }), [])

  const handlePress = () => {
    if (buttonRef.current?.measure) {
      buttonRef.current.measure((_fx, _fy, width, height, px, py) => {
        onShowBound({
          x: Math.ceil(px),
          y: Math.ceil(py),
          w: Math.ceil(width),
          h: Math.ceil(height),
        })
      })
    } else {
      onShowBound({ x: 14, y: 140, w: 200, h: 38 })
    }
  }

  return (
    <Button
      ref={buttonRef}
      pressScale={0.98}
      accessibilityLabel={currentListName || global.i18n.t('songlist_open')}
      accessibilityHint={global.i18n.t('songlist_open')}
      accessibilityState={{ expanded }}
      onPress={handlePress}
      style={[
        styles.currentList,
        {
          backgroundColor: expanded ? theme['q-surface-tint'] : theme['q-surface-raised'],
          borderColor: expanded ? theme['q-accent'] : theme['q-outline'],
        },
      ]}
    >
      <Icon accessible={false} name="leaderboard" selected rawSize={15} color={theme['q-accent-text']} />
      <Text size={13} numberOfLines={1} style={styles.currentListText} color={expanded ? theme['q-accent-text'] : theme['q-text-primary']}>
        {currentListName}
      </Text>
      <Icon
        accessible={false}
        name="chevron-down"
        rawSize={14}
        color={expanded ? theme['q-accent-text'] : theme['q-text-secondary']}
        style={expanded ? styles.chevronOpen : undefined}
      />
    </Button>
  )
})


const styles = StyleSheet.create({
  currentList: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    paddingHorizontal: 12,
    height: 38,
    alignItems: 'center',
    gap: 7,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  currentListText: {
    flex: 1,
    minWidth: 0,
    fontWeight: '600',
  },
  chevronOpen: {
    transform: [{ rotate: '180deg' }],
  },
})
