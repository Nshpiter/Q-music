import { useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { playNext, playPrev, togglePlay } from '@/core/player/player'
import { usePlayControlState } from '@/store/player/hook'
import { useWindowSize } from '@/utils/hooks'
import TransportButton from '@/components/player/TransportButton'
import PlayQueue, { type PlayQueueType } from '@/components/player/PlayQueue'
import PlayModeBtn from './MoreBtn/PlayModeBtn'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import GridSlot from './GridSlot'

export default () => {
  const { width, height } = useWindowSize()
  const isPlay = usePlayControlState()
  const { isCar } = useAdaptiveLayout()
  const queueRef = useRef<PlayQueueType>(null)
  const size = isCar ? (width < 360 ? 64 : 72) : width < 360 || height < 700 ? 56 : 60
  const targetSize = isCar ? (width < 360 ? 52 : 64) : 48
  return <View style={styles.container}>
    <GridSlot><PlayModeBtn /></GridSlot>
    <GridSlot><TransportButton icon="prevMusic" label={global.i18n.t('play_prev')} size={targetSize} iconSize={isCar ? 30 : 24} onPress={() => { void playPrev() }} /></GridSlot>
    <GridSlot><TransportButton icon={isPlay ? 'pause' : 'play'} label={global.i18n.t(isPlay ? 'pause' : 'play')} primary size={size} faceSize={size - 10} iconSize={24} onPress={togglePlay} /></GridSlot>
    <GridSlot><TransportButton icon="nextMusic" label={global.i18n.t('play_next')} size={targetSize} iconSize={isCar ? 30 : 24} onPress={() => { void playNext() }} /></GridSlot>
    <GridSlot><TransportButton icon="menu" label={global.i18n.t('play_queue_title')} size={targetSize} iconSize={isCar ? 26 : 21} onPress={() => { queueRef.current?.show() }} /></GridSlot>
    <PlayQueue ref={queueRef} />
  </View>
}

const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
})
