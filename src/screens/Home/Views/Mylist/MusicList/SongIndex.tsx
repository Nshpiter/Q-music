import { forwardRef, memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { requireNativeComponent, StyleSheet, Text, View, type NativeSyntheticEvent, type ViewProps } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import { getSongInitials } from '@/utils/nativeModules/utils'
import { buildSongIndex } from '@/utils/songInitials'
import { useDockInset } from '@/components/common/DockInset'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'

export type SongIndexData = Awaited<ReturnType<typeof buildSongIndex<LX.Music.MusicInfo>>>

export const useSongIndex = (tracks: LX.List.ListMusics) => {
  const [index, setIndex] = useState<SongIndexData>()
  const current = useMemo(() => {
    if (!index || index.source === tracks) return index
    // 播放时补时长或封面会替换歌曲对象，但不会改变分组或原始下标。
    if (tracks.length != index.source.length || tracks.some((track, i) => {
      const old = index.source[i]
      return track.id != old.id || track.source != old.source || track.name != old.name
    })) return
    return { ...index, source: tracks, tracks: index.positions.map(i => tracks[i]) }
  }, [index, tracks])
  useEffect(() => {
    setIndex(current)
    if (current != null || tracks.length < 28) return
    let cancelled = false
    void buildSongIndex(tracks, getSongInitials).then(result => {
      if (!cancelled && result.groups.length > 1) setIndex(result)
    }).catch(() => { /* 系统索引不可用时仍可正常浏览和搜索歌单。 */ })
    return () => { cancelled = true }
  }, [tracks, current])
  return current
}

export const IndexHeading = ({ onClose }: { onClose: () => void }) => {
  const theme = useTheme()
  return <Button onPress={() => { onClose() }} accessibilityLabel={global.i18n.t('list_index_close')} style={styles.heading}>
    <Text style={[styles.headingText, { color: theme['q-accent-text'] }]} numberOfLines={1}>{global.i18n.t('list_song_index')}</Text>
    <Icon name="close" rawSize={16} color={theme['q-text-secondary']} />
  </Button>
}

interface RailProps {
  groups: SongIndexData['groups']
  onJump: (group: number) => void
}

interface NativeRailProps extends ViewProps {
  letters: string
  activeIndex: number
  letterColor: string
  accentColor: string
  contrastColor: string
  onIndexChange: (event: NativeSyntheticEvent<{ index: number, finished: boolean }>) => void
}

const NativeRail = requireNativeComponent<NativeRailProps>('QSongIndex')
export interface SongIndexRef {
  highlight: (group: number) => void
}

export default memo(forwardRef<SongIndexRef, RailProps>(({ groups, onJump }, ref) => {
  const theme = useTheme()
  const dockInset = useDockInset()
  const [active, setActive] = useState(-1)
  const drag = useRef({ frame: null as number | null, pending: -1, last: -1 })
  const resetDrag = () => {
    const state = drag.current
    if (state.frame != null) cancelAnimationFrame(state.frame)
    state.frame = null
    state.last = -1
  }
  useLayoutEffect(() => resetDrag, [groups])
  useImperativeHandle(ref, () => ({
    highlight(group) {
      resetDrag()
      setActive(group)
    },
  }), [])

  const flush = () => {
    const state = drag.current
    state.frame = null
    if (state.pending == state.last) return
    state.last = state.pending
    onJump(state.pending)
  }
  const jump = (index: number, finished = true) => {
    if (!groups[index]) return
    const state = drag.current
    state.pending = index
    // JS 忙时可能一次收到多帧事件。跳过过时的目标，松手立即落在最后一个字母。
    if (finished) {
      if (state.frame != null) cancelAnimationFrame(state.frame)
      flush()
      state.last = -1
      setActive(index)
    } else if (state.frame == null) {
      state.frame = requestAnimationFrame(flush)
    }
  }
  return <View style={[styles.container, { marginBottom: dockInset }]}>
    <NativeRail
      style={[styles.rail, { maxHeight: groups.length * 22 }]}
      letters={groups.map(group => group.letter).join('')}
      activeIndex={active}
      letterColor={theme['q-text-secondary']}
      accentColor={theme['q-accent']}
      contrastColor={theme['q-on-accent']}
      onIndexChange={({ nativeEvent }) => { jump(nativeEvent.index, nativeEvent.finished) }}
      accessible accessibilityRole="adjustable"
      accessibilityLabel={global.i18n.t('list_song_index')}
      accessibilityValue={{ text: groups[active]?.letter ?? '' }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        jump(Math.max(0, Math.min(groups.length - 1, active + (nativeEvent.actionName == 'increment' ? 1 : -1))))
      }}
    />
  </View>
}))

const styles = StyleSheet.create({
  container: { width: 30, paddingVertical: 6, justifyContent: 'center' },
  rail: { height: '100%', flexShrink: 1 },
  heading: { minHeight: 40, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 8 },
  headingText: { flex: 1, fontSize: 13, fontWeight: '600' },
})
