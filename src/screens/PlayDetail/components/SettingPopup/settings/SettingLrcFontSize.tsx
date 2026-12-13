import { useState } from 'react'

import { useSettingValue } from '@/store/setting/hook'
import { type SliderProps } from '@/components/common/Slider'
import SliderRow from './SliderRow'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'


const LrcFontSize = ({ direction }: {
  direction: 'horizontal' | 'vertical'
}) => {
  const settingKey = direction == 'horizontal' ? 'playDetail.horizontal.style.lrcFontSize' : 'playDetail.vertical.style.lrcFontSize'
  const lrcFontSize = useSettingValue(settingKey)
  const [sliderSize, setSliderSize] = useState(lrcFontSize)
  const [isSliding, setSliding] = useState(false)
  const depth = useSettingValue('playDetail.lyricDepth')
  const [dragDepth, setDragDepth] = useState<number | null>(null)
  const edgeFade = useSettingValue('playDetail.lyricEdgeFade')
  const [dragFade, setDragFade] = useState<number | null>(null)
  const dimming = useSettingValue('playDetail.lyricDimming')
  const [dragDimming, setDragDimming] = useState<number | null>(null)
  const t = useI18n()

  const handleSlidingStart: SliderProps['onSlidingStart'] = value => {
    setSliding(true)
  }
  const handleValueChange: SliderProps['onValueChange'] = value => {
    setSliderSize(value)
  }
  const handleSlidingComplete: SliderProps['onSlidingComplete'] = value => {
    setSliding(false)
    if (lrcFontSize == value) return
    updateSetting({ [settingKey]: value })
  }

  return (
    <>
      <SliderRow
        label={t('play_detail_setting_lrc_font_size')}
        display={`${isSliding ? sliderSize : lrcFontSize}%`}
        minimumValue={100}
        maximumValue={300}
        onSlidingComplete={handleSlidingComplete}
        onValueChange={handleValueChange}
        onSlidingStart={handleSlidingStart}
        step={2}
        value={lrcFontSize}
      />
      <SliderRow label={t('lyric_edge_fade')} display={`${dragFade ?? edgeFade}%`} minimumValue={0} maximumValue={36} step={1} value={edgeFade} onValueChange={setDragFade}
        onSlidingComplete={value => { updateSetting({ 'playDetail.lyricEdgeFade': value }); setDragFade(null) }} />
      <SliderRow label={t('lyric_depth')} display={`${dragDepth ?? depth}%`} minimumValue={0} maximumValue={24} step={1} value={depth} onValueChange={setDragDepth}
        onSlidingComplete={value => { updateSetting({ 'playDetail.lyricDepth': value }); setDragDepth(null) }} />
      <SliderRow label={t('lyric_background_dimming')} display={`${dragDimming ?? dimming}%`} minimumValue={0} maximumValue={60} step={5} value={dimming} onValueChange={setDragDimming}
        onSlidingComplete={value => { updateSetting({ 'playDetail.lyricDimming': value }); setDragDimming(null) }} />
    </>
  )
}

export default LrcFontSize
