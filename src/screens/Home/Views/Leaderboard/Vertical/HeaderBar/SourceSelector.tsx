import { forwardRef, useImperativeHandle, useRef } from 'react'
import { StyleSheet, View, type ViewStyle } from 'react-native'

import SourceSelector, {
  type SourceSelectorType as _SourceSelectorType,
  type SourceSelectorProps as _SourceSelectorProps,
} from '@/components/SourceSelector'
import leaderboardState, { type Source, type InitState } from '@/store/leaderboard/state'
import { useTheme } from '@/store/theme/hook'

type Sources = Readonly<InitState['sources']>
type SourceSelectorCommonProps = _SourceSelectorProps<Sources>
type SourceSelectorCommonType = _SourceSelectorType<Sources>

export interface SourceSelectorProps {
  onSourceChange: SourceSelectorCommonProps['onSourceChange']
  style?: ViewStyle
}

export interface SourceSelectorType {
  setSource: (source: Source) => void
}

export default forwardRef<SourceSelectorType, SourceSelectorProps>(({ style, onSourceChange }, ref) => {
  const sourceSelectorRef = useRef<SourceSelectorCommonType>(null)
  const theme = useTheme()

  useImperativeHandle(ref, () => ({
    setSource(source) {
      sourceSelectorRef.current?.setSourceList(leaderboardState.sources, source)
    },
  }), [])

  return (
    <View
      style={[
        styles.selector,
        {
          backgroundColor: theme['q-surface-raised'],
          borderColor: theme['q-outline'],
        },
        style,
      ]}
    >
      <SourceSelector ref={sourceSelectorRef} onSourceChange={onSourceChange} fontSize={12} center plain />
    </View>
  )
})

const styles = StyleSheet.create({
  selector: {
    height: 38,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 3,
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
  },
})
