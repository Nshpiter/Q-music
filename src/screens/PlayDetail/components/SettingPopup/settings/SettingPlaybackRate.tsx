import { useState } from 'react'

import { useSettingValue } from '@/store/setting/hook'
import { type SliderProps } from '@/components/common/Slider'
import SliderRow from './SliderRow'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { setPlaybackRate, updateMetaData } from '@/plugins/player'
import { setPlaybackRate as setLyricPlaybackRate } from '@/core/lyric'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'

const MIN_VALUE = 60
const MAX_VALUE = 200

export default () => {
  const playbackRate = Math.trunc(useSettingValue('player.playbackRate') * 100)
  const [sliderSize, setSliderSize] = useState(playbackRate)
  const [isSliding, setSliding] = useState(false)
  const t = useI18n()

  const handleSlidingStart: SliderProps['onSlidingStart'] = value => {
    setSliding(true)
  }
  const handleValueChange: SliderProps['onValueChange'] = value => {
    value = Math.trunc(value)
    setSliderSize(value)
    void setPlaybackRate(parseFloat((value / 100).toFixed(2)))
  }
  const handleSlidingComplete: SliderProps['onSlidingComplete'] = value => {
    setSliding(false)
    value = Math.trunc(value)
    const rate = value / 100
    void setLyricPlaybackRate(rate)
    void updateMetaData(playerState.musicInfo, playerState.isPlay, true) // 更新通知栏的播放速率
    if (playbackRate == value) return
    updateSetting({ 'player.playbackRate': rate })
  }
  const handleReset = () => {
    if (settingState.setting['player.playbackRate'] == 1) return
    setSliderSize(100)
    void setPlaybackRate(1).then(() => {
      void updateMetaData(playerState.musicInfo, playerState.isPlay, true) // 更新通知栏的播放速率
      void setLyricPlaybackRate(1)
    })
    updateSetting({ 'player.playbackRate': 1 })
  }

  return (
    <SliderRow
      label={t('play_detail_setting_playback_rate')}
      display={`${((isSliding ? sliderSize : playbackRate) / 100).toFixed(2)}x`}
      // 只有偏离 1.0x 时才给出重置，常态下不占位置
      action={playbackRate == 100 && !isSliding ? undefined : { label: t('play_detail_setting_playback_rate_reset'), onPress: handleReset }}
      minimumValue={MIN_VALUE}
      maximumValue={MAX_VALUE}
      onSlidingComplete={handleSlidingComplete}
      onValueChange={handleValueChange}
      onSlidingStart={handleSlidingStart}
      step={1}
      value={playbackRate}
    />
  )
}

