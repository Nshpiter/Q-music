import { StyleSheet, View } from 'react-native'

import Button from '@/components/common/Button'
import { type TagInfoItem } from '@/store/songlist/state'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import Text from '@/components/common/Text'

export interface TagGroupProps {
  name: string
  list: TagInfoItem[]
  onTagChange: (name: string, id: string) => void
  activeId: string
}

export default ({ name, list, onTagChange, activeId }: TagGroupProps) => {
  const theme = useTheme()
  return (
    <View style={styles.group}>
      {
        name
          ? <Text size={12.5} style={styles.tagTypeTitle} color={theme['q-text-secondary']}>{name}</Text>
          : null
      }
      <View style={styles.tagTypeList}>
        {list.map(item => {
          const active = activeId == item.id
          return (
            <Button
              accessibilityRole="tab"
              accessibilityLabel={item.name}
              accessibilityState={{ selected: active }}
              style={{
                ...styles.tagButton,
                backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-base'],
                borderColor: active ? theme['q-accent'] : theme['q-outline'],
              }}
              key={item.id}
              onPress={() => {
                if (active) {
                  global.app_event.hideSonglistTagList()
                } else {
                  onTagChange(item.name, item.id)
                }
              }}
            >
              <Text
                size={13}
                style={[styles.tagButtonText, active && styles.tagButtonTextActive]}
                color={active ? theme['q-accent-text'] : theme['q-text-primary']}
              >
                {item.name}
              </Text>
            </Button>
          )
        })}
      </View>
    </View>
  )
}

const styles = createStyle({
  group: {
    marginBottom: 8,
  },
  tagTypeTitle: {
    marginTop: 8,
    marginBottom: 9,
    fontWeight: '600',
  },
  tagTypeList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tagButton: {
    minHeight: 36,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tagButtonText: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    fontWeight: '500',
  },
  tagButtonTextActive: {
    fontWeight: '700',
  },
})
