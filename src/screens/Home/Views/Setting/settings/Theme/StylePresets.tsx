import { memo, useCallback } from 'react'
import { ScrollView, StyleSheet, View, type ImageSourcePropType } from 'react-native'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import themes from '@/theme/themes/themes'
import { BG_IMAGES } from '@/theme/themes'
import { type QBlurLevel } from '@/theme/ui'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import ImageBackground from '@/components/common/ImageBackground'
import { Icon } from '@/components/common/Icon'

type PresetAppearance = 'light' | 'dark' | 'system'

interface StylePreset {
  id: 'fresh' | 'midnight' | 'cover' | 'ink' | 'pure'
  themeId: string
  appearance: PresetAppearance
  liquidGlass: boolean
  blurLevel: QBlurLevel
  dynamicBg: boolean
}

// 预设只组合已有设置项，套用后用户仍可逐项微调；匹配全部字段才视为“当前预设”。
export const STYLE_PRESETS: readonly StylePreset[] = [
  { id: 'fresh', themeId: 'green', appearance: 'light', liquidGlass: true, blurLevel: 'balance', dynamicBg: false },
  { id: 'midnight', themeId: 'blue2', appearance: 'dark', liquidGlass: true, blurLevel: 'immersive', dynamicBg: false },
  { id: 'cover', themeId: 'blue', appearance: 'system', liquidGlass: true, blurLevel: 'immersive', dynamicBg: true },
  { id: 'ink', themeId: 'china_ink', appearance: 'light', liquidGlass: false, blurLevel: 'balance', dynamicBg: false },
  { id: 'pure', themeId: 'ming', appearance: 'light', liquidGlass: false, blurLevel: 'clear', dynamicBg: false },
]

const LIGHT_CANVAS = '#f4f5f3'
const DARK_CANVAS = '#15171b'
const CARD_WIDTH = 140
const PREVIEW_HEIGHT = 84

const getThemeVisual = (themeId: string): { color: string, image?: ImageSourcePropType } => {
  const theme = themes.find(item => item.id == themeId)
  const image = theme?.config.extInfo['bg-image']
  return {
    color: theme?.config.themeColors['c-theme'] ?? '#1f6b52',
    image: image ? BG_IMAGES[image] : undefined,
  }
}

const applyPreset = (preset: StylePreset) => {
  updateSetting({
    'theme.id': preset.themeId,
    'theme.appearance': preset.appearance,
    'theme.autoByTime': false,
    'common.isAutoTheme': false,
    'theme.liquidGlass': preset.liquidGlass,
    'theme.blurLevel': preset.blurLevel,
    'theme.dynamicBg': preset.dynamicBg,
    'theme.performanceMode': false,
  })
}

// 小样：画布表现明暗，顶部色带表现主题色，底部悬浮条表现玻璃/实色，彩色光斑表现动态背景。
const PresetPreview = ({ preset }: { preset: StylePreset }) => {
  const { color, image } = getThemeVisual(preset.themeId)
  const dark = preset.appearance == 'dark'
  const canvas = dark ? DARK_CANVAS : LIGHT_CANVAS
  const ink = dark ? 'rgba(255,255,255,0.78)' : 'rgba(20,24,28,0.72)'
  const faint = dark ? 'rgba(255,255,255,0.22)' : 'rgba(20,24,28,0.16)'
  const content = <>
    {preset.dynamicBg ? <>
      <View style={[styles.glow, styles.glowA, { backgroundColor: color }]} />
      <View style={[styles.glow, styles.glowB, { backgroundColor: '#f2a65a' }]} />
    </> : null}
    {preset.appearance == 'system' ? <View style={[styles.systemHalf, { backgroundColor: DARK_CANVAS }]} /> : null}
    <View style={styles.lines}>
      <View style={[styles.line, { width: 46, backgroundColor: ink }]} />
      <View style={[styles.line, { width: 30, backgroundColor: faint }]} />
    </View>
    <View style={[
      styles.dock,
      preset.liquidGlass
        ? { backgroundColor: dark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.62)', borderColor: dark ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.9)' }
        : { backgroundColor: dark ? '#23262c' : '#ffffff', borderColor: faint },
    ]}>
      <View style={[styles.dockArt, { backgroundColor: color }]} />
      <View style={[styles.dockLine, { backgroundColor: faint }]} />
      <View style={[styles.dockPlay, { backgroundColor: color }]} />
    </View>
  </>
  return image
    ? <ImageBackground source={image} style={[styles.preview, { backgroundColor: canvas }]} imageStyle={styles.previewImage}>{content}</ImageBackground>
    : <View style={[styles.preview, { backgroundColor: canvas }]}>
        <View style={[styles.band, { backgroundColor: color }]} />
        {content}
      </View>
}

const PresetCard = ({ preset, active, onPress }: { preset: StylePreset, active: boolean, onPress: (preset: StylePreset) => void }) => {
  const theme = useTheme()
  const t = useI18n()
  const name = t(`style_preset_${preset.id}`)
  return (
    <Button
      pressScale={0.97}
      accessibilityRole="radio"
      accessibilityLabel={name}
      accessibilityState={{ selected: active }}
      style={[styles.card, { borderColor: active ? theme['q-accent'] : theme['q-outline'], backgroundColor: active ? theme['q-surface-tint'] : 'transparent' }]}
      onPress={() => { onPress(preset) }}
    >
      <PresetPreview preset={preset} />
      <View style={styles.meta}>
        <Text size={14} numberOfLines={1} style={styles.name} color={active ? theme['q-accent-text'] : theme['q-text-primary']}>{name}</Text>
        {active ? <Icon name="check" rawSize={14} color={theme['q-accent-text']} /> : null}
      </View>
      <Text size={11} numberOfLines={2} style={styles.desc} color={theme['q-text-secondary']}>{t(`style_preset_${preset.id}_desc`)}</Text>
    </Button>
  )
}

export default memo(() => {
  const themeId = useSettingValue('theme.id')
  const appearance = useSettingValue('theme.appearance')
  const liquidGlass = useSettingValue('theme.liquidGlass')
  const blurLevel = useSettingValue('theme.blurLevel')
  const dynamicBg = useSettingValue('theme.dynamicBg')
  const performanceMode = useSettingValue('theme.performanceMode')
  const isActive = (preset: StylePreset) => !performanceMode &&
    preset.themeId == themeId && preset.appearance == appearance &&
    preset.liquidGlass == liquidGlass && preset.blurLevel == blurLevel && preset.dynamicBg == dynamicBg
  const handlePress = useCallback((preset: StylePreset) => {
    requestAnimationFrame(() => { applyPreset(preset) })
  }, [])

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.list}>
      {STYLE_PRESETS.map(preset => <PresetCard key={preset.id} preset={preset} active={isActive(preset)} onPress={handlePress} />)}
    </ScrollView>
  )
})

const styles = StyleSheet.create({
  list: { paddingHorizontal: 12, paddingVertical: 12, gap: 10 },
  card: { width: CARD_WIDTH, padding: 6, paddingBottom: 10, borderRadius: 18, borderWidth: 1.5 },
  preview: { height: PREVIEW_HEIGHT, borderRadius: 13, overflow: 'hidden' },
  previewImage: { borderRadius: 13 },
  band: { position: 'absolute', left: 0, right: 0, top: 0, height: 22, opacity: 0.9 },
  systemHalf: { position: 'absolute', top: 0, bottom: 0, right: 0, width: '50%' },
  glow: { position: 'absolute', width: 64, height: 64, borderRadius: 32, opacity: 0.55 },
  glowA: { left: -12, top: -18 },
  glowB: { right: -14, top: 10 },
  lines: { position: 'absolute', left: 10, top: 30, gap: 5 },
  line: { height: 4, borderRadius: 2 },
  dock: { position: 'absolute', left: 8, right: 8, bottom: 8, height: 22, borderRadius: 11, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, gap: 5 },
  dockArt: { width: 14, height: 14, borderRadius: 4 },
  dockLine: { flex: 1, height: 3, borderRadius: 2 },
  dockPlay: { width: 12, height: 12, borderRadius: 6 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 9, marginBottom: 2, paddingHorizontal: 4 },
  name: { flexShrink: 1, fontWeight: '600' },
  desc: { paddingHorizontal: 4, lineHeight: 15 },
})
