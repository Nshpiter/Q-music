import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { toast } from '@/utils/tools'
import { MUSIC_TOGGLE_MODE_LIST } from '@/config/constant'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { updateSetting } from '@/core/common'
import PlayModeMenu, {
  getPlayModeIcon,
  getPlayModeMessage,
  type PlayModeAnchor,
  type PlayModeValue,
} from '@/components/player/PlayModeMenu'
import Btn from './Btn'

export default memo(({ iconSize, color, surfaceTone = 'theme' }: {
  iconSize?: number
  color?: string
  surfaceTone?: 'theme' | 'immersive'
}) => {
  const togglePlayMethod = useSettingValue('player.togglePlayMethod')
  const t = useI18n()
  const anchorRef = useRef<View>(null)
  const [menuVisible, setMenuVisible] = useState(false)
  const [anchor, setAnchor] = useState<PlayModeAnchor | null>(null)

  const openMenu = useCallback(() => {
    if (anchorRef.current) {
      anchorRef.current.measureInWindow((x, y, w, h) => {
        setAnchor(w > 0 && h > 0 ? { x, y, w, h } : null)
        setMenuVisible(true)
      })
    } else {
      setAnchor(null)
      setMenuVisible(true)
    }
  }, [])

  const selectMode = useCallback((mode: PlayModeValue) => {
    if (mode != togglePlayMethod) {
      updateSetting({ 'player.togglePlayMethod': mode })
      toast(t(getPlayModeMessage(mode)))
    }
  }, [t, togglePlayMethod])

  const quickCycleMode = useCallback(() => {
    let index = MUSIC_TOGGLE_MODE_LIST.indexOf(togglePlayMethod)
    if (++index >= MUSIC_TOGGLE_MODE_LIST.length) index = 0
    const mode = MUSIC_TOGGLE_MODE_LIST[index]
    updateSetting({ 'player.togglePlayMethod': mode })
    toast(t(getPlayModeMessage(mode)))
  }, [t, togglePlayMethod])

  const playModeIcon = useMemo(() => getPlayModeIcon(togglePlayMethod), [togglePlayMethod])

  return (
    <View ref={anchorRef} collapsable={false}>
      <Btn
        icon={playModeIcon}
        iconSize={iconSize}
        color={color}
        accessibilityLabel={t(getPlayModeMessage(togglePlayMethod))}
        onPress={openMenu}
        onLongPress={quickCycleMode}
      />
      <PlayModeMenu
        visible={menuVisible}
        anchor={anchor}
        currentMode={togglePlayMethod}
        surfaceTone={surfaceTone}
        onSelect={selectMode}
        onClose={() => { setMenuVisible(false) }}
      />
    </View>
  )
})
