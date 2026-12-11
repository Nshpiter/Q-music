import Button, { type BtnType } from '@/components/common/Button'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
import type { DropdownAnchor } from '@/components/common/AnchoredDropdown'


export interface CurrentTagBtnProps {
  onShowList: (anchor: DropdownAnchor) => void
}

export interface CurrentTagBtnType {
  setCurrentTagInfo: (name: string) => void
}

export default forwardRef<CurrentTagBtnType, CurrentTagBtnProps>(({ onShowList }, ref) => {
  const t = useI18n()
  const theme = useTheme()
  const [rawName, setRawName] = useState('')
  const buttonRef = useRef<BtnType>(null)

  useImperativeHandle(ref, () => ({
    setCurrentTagInfo(nextName) {
      setRawName(nextName)
    },
  }))

  const hasCustomTag = !!rawName && rawName != t('songlist_tag_default')
  const displayName = rawName || t('songlist_tag_default')

  const handlePress = () => {
    if (buttonRef.current?.measure) {
      buttonRef.current.measure((_fx, _fy, width, height, px, py) => {
        onShowList({
          x: Math.ceil(px),
          y: Math.ceil(py),
          w: Math.ceil(width),
          h: Math.ceil(height),
        })
      })
    } else {
      onShowList({ x: 14, y: 184, w: 120, h: 34 })
    }
  }

  return (
    <Button
      ref={buttonRef}
      style={[
        styles.btn,
        {
          backgroundColor: hasCustomTag ? theme['q-surface-tint'] : theme['q-surface-raised'],
          borderColor: hasCustomTag ? theme['q-accent'] : theme['q-outline'],
        },
      ]}
      onPress={handlePress}
    >
      <Icon
        accessible={false}
        name="slider"
        rawSize={13}
        color={hasCustomTag ? theme['q-accent-text'] : theme['q-text-secondary']}
      />
      <Text
        size={12}
        color={hasCustomTag ? theme['q-accent-text'] : theme['q-text-primary']}
        style={[styles.sourceMenu, hasCustomTag && styles.activeText]}
        numberOfLines={1}
      >
        {displayName}
      </Text>
      <Icon
        accessible={false}
        name="chevron-down"
        rawSize={13}
        color={hasCustomTag ? theme['q-accent-text'] : theme['q-text-secondary']}
      />
    </Button>
  )
})


const styles = StyleSheet.create({
  btn: {
    minHeight: 34,
    maxWidth: '66%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
  },
  sourceMenu: {
    flexShrink: 1,
    textAlign: 'center',
    fontWeight: '500',
  },
  activeText: {
    fontWeight: '700',
  },
})
