import { useState } from 'react'
import { Image as NativeImage, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import Image, { defaultHeaders } from '@/components/common/Image'
import Slider from '@/components/common/Slider'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'

import { getCoverUri, getImmersiveBlurRadius, IMMERSIVE_BG_BLUR_DEFAULT } from '@/theme/immersiveBackground'

type Layout = 'classic' | 'immersive'
const LAYOUTS: readonly Layout[] = ['classic', 'immersive']
const PHONE_WIDTH = 66
const PHONE_HEIGHT = 118
const FALLBACK_ART = '#8f9e96'
const IMMERSIVE_BG = '#1d1b22'

const Artwork = ({ pic, size, radius }: { pic?: string | null, size: number, radius: number }) => (
  pic
    ? <Image url={pic} style={{ width: size, height: size, borderRadius: radius }} />
    : <View style={{ width: size, height: size, borderRadius: radius, backgroundColor: FALLBACK_ART }} />
)

/** 原版：跟随主题配色，大封面居中，居中标题，主题色进度与实心圆形播放键 */
const ClassicPhone = ({ pic }: { pic?: string | null }) => {
  const theme = useTheme()
  return (
    <View style={[styles.phone, { backgroundColor: theme['c-content-background'], borderColor: theme['q-outline'] }]}>
      <View style={styles.center}><Artwork pic={pic} size={50} radius={8} /></View>
      <View style={[styles.line, styles.centerLine, { width: 30, marginTop: 8, backgroundColor: theme['q-text-primary'] }]} />
      <View style={[styles.line, styles.lineThin, styles.centerLine, { width: 20, backgroundColor: theme['q-text-secondary'] }]} />
      <View style={[styles.progress, { backgroundColor: theme['q-outline'] }]}>
        <View style={[styles.progressFill, { backgroundColor: theme['q-accent'] }]} />
      </View>
      <View style={styles.classicControls}>
        <View style={[styles.miniDot, { backgroundColor: theme['q-text-secondary'] }]} />
        <View style={[styles.classicPlay, { backgroundColor: theme['q-accent'] }]}>
          <Icon accessible={false} name="play" rawSize={7} color={theme['q-on-accent']} />
        </View>
        <View style={[styles.miniDot, { backgroundColor: theme['q-text-secondary'] }]} />
      </View>
      <View style={styles.classicTools}>
        {[0, 1, 2].map(index => <View key={index} style={[styles.toolDot, { backgroundColor: theme['q-text-secondary'] }]} />)}
      </View>
    </View>
  )
}

// 沉浸歌词：一行高亮、其余压暗，粗大字号是 Apple 歌词页的标志
const LYRIC_LINES = [
  { width: 46, opacity: 0.38 },
  { width: 40, opacity: 1 },
  { width: 48, opacity: 1 },
  { width: 30, opacity: 0.38 },
] as const

/** Apple 沉浸：封面虚化铺满背景，左上小封面 + 标题，大号粗体歌词，白色无底播放键 */
const ImmersivePhone = ({ pic, blurPercent }: { pic?: string | null, blurPercent: number | null }) => {
  return (
    <View style={[styles.phone, styles.immersivePhone, { backgroundColor: IMMERSIVE_BG, borderColor: 'rgba(255,255,255,0.12)' }]}>
      {pic && blurPercent != null ? <NativeImage source={{ uri: pic, headers: defaultHeaders }} resizeMethod="resize" fadeDuration={0} blurRadius={getImmersiveBlurRadius(blurPercent)} style={[StyleSheet.absoluteFill, styles.blurBg]} /> : null}
      <View style={[StyleSheet.absoluteFill, styles.immersiveShade]} />
      <View style={styles.immersiveHeader}>
        <Artwork pic={pic} size={16} radius={3} />
        <View style={styles.immersiveTitle}>
          <View style={[styles.line, { width: 22, height: 3, backgroundColor: '#fff' }]} />
          <View style={[styles.line, { width: 14, height: 2, marginBottom: 0, backgroundColor: 'rgba(255,255,255,0.55)' }]} />
        </View>
      </View>
      <View style={styles.lyrics}>
        {LYRIC_LINES.map((line, index) => <View key={index} style={[styles.lyricLine, { width: line.width, opacity: line.opacity }]} />)}
      </View>
      <View style={[styles.progress, { marginHorizontal: 0, backgroundColor: 'rgba(255,255,255,0.22)' }]}>
        <View style={[styles.progressFill, { backgroundColor: '#fff' }]} />
      </View>
      <View style={styles.immersiveControls}>
        <Icon accessible={false} name="play" rawSize={11} color="#fff" />
      </View>
    </View>
  )
}

export default () => {
  const t = useI18n()
  const theme = useTheme()
  const layout = useSettingValue('playDetail.style.layout')
  const performanceMode = useSettingValue('theme.performanceMode')
  const immersiveBgBlur = useSettingValue('playDetail.immersiveBgBlur')
  const [dragBlur, setDragBlur] = useState<number | null>(null)
  const displayBlur = dragBlur ?? immersiveBgBlur
  const pic = getCoverUri(usePlayerMusicInfo().pic)
  return <View style={styles.container}>
    <Text size={14} style={styles.heading}>{t('player_appearance_title')}</Text>
    <View style={styles.options}>
      {LAYOUTS.map(value => {
        const selected = value == layout
        return <Button key={value} pressScale={0.97} accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={t(`player_appearance_${value}`)}
          onPress={() => { updateSetting({ 'playDetail.style.layout': value }) }}
          style={[styles.option, {
            backgroundColor: theme[selected ? 'q-surface-tint' : 'q-surface-raised'],
            borderColor: selected ? theme['q-accent'] : theme['q-outline'],
            borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
          }]}>
          <View accessible={false} importantForAccessibility="no-hide-descendants" style={styles.stage}>
            {value == 'classic' ? <ClassicPhone pic={pic} /> : <ImmersivePhone pic={pic} blurPercent={performanceMode ? null : displayBlur} />}
          </View>
          {selected ? <View style={[styles.badge, { backgroundColor: theme['q-accent'] }]}>
            <Icon accessible={false} name="check" rawSize={12} color={theme['q-on-accent']} />
          </View> : null}
          <Text size={14} numberOfLines={1} color={theme[selected ? 'q-accent-text' : 'q-text-primary']} style={styles.optionTitle}>{t(`player_appearance_${value}`)}</Text>
          <Text size={11} numberOfLines={2} color={theme['q-text-secondary']} style={styles.optionHint}>{t(`player_appearance_${value}_hint`)}</Text>
        </Button>
      })}
    </View>
    {layout == 'immersive' && !performanceMode ? (
      <View style={[styles.blurControl, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
        <View style={styles.blurHead}>
          <Text size={13} numberOfLines={1} color={theme['q-text-primary']} style={styles.blurLabel}>{t('play_detail_immersive_bg_blur')}</Text>
          <Text size={13} color={theme['q-accent-text']} style={styles.blurValue}>{`${displayBlur}%`}</Text>
          {displayBlur != IMMERSIVE_BG_BLUR_DEFAULT ? (
            <Button
              pressScale={0.94}
              accessibilityLabel={`${t('play_detail_immersive_bg_blur_reset')} ${t('play_detail_immersive_bg_blur')}`}
              onPress={() => { setDragBlur(null); updateSetting({ 'playDetail.immersiveBgBlur': IMMERSIVE_BG_BLUR_DEFAULT }) }}
              style={[styles.blurReset, { backgroundColor: theme['q-surface-tint'] }]}
            >
              <Text size={12} color={theme['q-accent-text']} style={styles.blurResetLabel}>{t('play_detail_immersive_bg_blur_reset')}</Text>
            </Button>
          ) : null}
        </View>
        <Slider
          accessibilityLabel={t('play_detail_immersive_bg_blur')}
          minimumValue={0}
          maximumValue={100}
          step={5}
          value={immersiveBgBlur}
          onValueChange={setDragBlur}
          onSlidingComplete={value => { updateSetting({ 'playDetail.immersiveBgBlur': value }); setDragBlur(null) }}
          style={styles.blurSlider}
        />
      </View>
    ) : null}
    <Text size={11} color={theme['q-text-secondary']} style={styles.hint}>{t('player_appearance_hint')}</Text>
  </View>
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, paddingVertical: 12, alignSelf: 'stretch' },
  heading: { fontWeight: '600', marginBottom: 12 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  option: { flex: 1, minWidth: 140, maxWidth: 360, paddingTop: 14, paddingBottom: 12, paddingHorizontal: 12, borderRadius: 18, alignItems: 'center' },
  stage: { height: PHONE_HEIGHT + 6, justifyContent: 'center' },
  phone: {
    width: PHONE_WIDTH,
    height: PHONE_HEIGHT,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingTop: 11,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  center: { alignItems: 'center' },
  line: { height: 4, borderRadius: 2, marginBottom: 3 },
  lineThin: { height: 3 },
  centerLine: { alignSelf: 'center' },
  progress: { height: 2, borderRadius: 1, marginTop: 4, overflow: 'hidden' },
  progressFill: { width: '38%', height: 2 },
  classicControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', marginTop: 6 },
  classicPlay: { width: 14, height: 14, borderRadius: 7, alignItems: 'center', justifyContent: 'center', paddingLeft: 1 },
  miniDot: { width: 4, height: 4, borderRadius: 2 },
  classicTools: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, paddingHorizontal: 2 },
  toolDot: { width: 5, height: 3, borderRadius: 1.5, opacity: 0.7 },
  immersivePhone: { paddingHorizontal: 7, paddingTop: 10 },
  blurBg: { opacity: 0.9 },
  immersiveShade: { backgroundColor: 'rgba(0,0,0,0.38)' },
  immersiveHeader: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  immersiveTitle: { flex: 1, minWidth: 0 },
  lyrics: { marginTop: 10, gap: 5, flex: 1 },
  lyricLine: { height: 6, borderRadius: 3, backgroundColor: '#fff' },
  immersiveControls: { alignItems: 'center', paddingTop: 5, paddingBottom: 8 },
  badge: { position: 'absolute', top: 10, right: 10, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  optionTitle: { marginTop: 10, fontWeight: '700' },
  optionHint: { marginTop: 3, textAlign: 'center', lineHeight: 15 },
  blurControl: { marginTop: 12, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 2, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  blurHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 26 },
  blurLabel: { flex: 1, minWidth: 0, fontWeight: '600' },
  blurValue: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  blurReset: { height: 24, paddingHorizontal: 10, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  blurResetLabel: { fontWeight: '600' },
  blurSlider: { alignSelf: 'stretch', marginHorizontal: -10, minHeight: 36, height: 36 },
  hint: { marginTop: 10, lineHeight: 17 },
})
