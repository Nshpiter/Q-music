import { StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'

export interface OptionGroupItem<T extends string | number> {
  value: T
  label: string
  accessibilityLabel?: string
}

interface OptionGroupProps<T extends string | number> {
  items: ReadonlyArray<OptionGroupItem<T>>
  value: T | null
  onChange: (value: T) => void
  columns?: 2 | 3 | 4
}

export default function OptionGroup<T extends string | number>({
  items,
  value,
  onChange,
  columns,
}: OptionGroupProps<T>) {
  const theme = useTheme()
  const maxCols = columns ?? (items.length <= 4 ? items.length : 3)

  if (items.length <= maxCols) {
    return (
      <View style={[styles.segmentedTrack, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
        {items.map(item => {
          const active = item.value === value
          return (
            <Button
              key={String(item.value)}
              pressScale={0.97}
              ripple={null}
              accessibilityRole="radio"
              accessibilityLabel={item.accessibilityLabel ?? item.label}
              accessibilityState={{ checked: active }}
              onPress={() => { onChange(item.value) }}
              style={[
                styles.segmentedBtn,
                active && {
                  backgroundColor: theme['q-surface-tint'],
                  borderColor: theme['q-accent'],
                  borderWidth: StyleSheet.hairlineWidth,
                },
              ]}
            >
              <Text
                size={13}
                numberOfLines={1}
                color={active ? theme['q-accent-text'] : theme['q-text-primary']}
                style={{ fontWeight: active ? '700' : '500' }}
              >
                {item.label}
              </Text>
            </Button>
          )
        })}
      </View>
    )
  }

  const rows: Array<ReadonlyArray<OptionGroupItem<T>>> = []
  for (let i = 0; i < items.length; i += maxCols) {
    rows.push(items.slice(i, i + maxCols))
  }

  return (
    <View style={styles.grid}>
      {rows.map((row, rowIndex) => (
        <View key={rowIndex} style={styles.gridRow}>
          {row.map(item => {
            const active = item.value === value
            return (
              <Button
                key={String(item.value)}
                pressScale={0.97}
                accessibilityRole="radio"
                accessibilityLabel={item.accessibilityLabel ?? item.label}
                accessibilityState={{ checked: active }}
                onPress={() => { onChange(item.value) }}
                style={[
                  styles.gridBtn,
                  {
                    backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-base'],
                    borderColor: active ? theme['q-accent'] : theme['q-outline'],
                  },
                ]}
              >
                <Text
                  size={13}
                  numberOfLines={1}
                  color={active ? theme['q-accent-text'] : theme['q-text-primary']}
                  style={{ fontWeight: active ? '700' : '500' }}
                >
                  {item.label}
                </Text>
              </Button>
            )
          })}
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  segmentedTrack: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  segmentedBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid: {
    gap: 8,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 8,
  },
  gridBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
