import { memo } from 'react'
import { StyleSheet, View } from 'react-native'

import Badge from '@/components/common/Badge'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { usePlayMusicInfo, usePlayerMusicInfo } from '@/store/player/hook'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'

const SOURCE_LABELS: Record<string, string> = {
  tx: 'TX',
  wy: 'WY',
  kg: 'KG',
  kw: 'KW',
  mg: 'MG',
  bi: 'B站',
}

// 徽标与音质面板使用同一套叫法（标准 / 高品质 / 无损 / Hi-Res），不再显示 SQ、HQ 等平台术语。
const QUALITY_NAME_KEYS: Partial<Record<LX.Quality, 'standard' | 'high' | 'lossless' | 'hires'>> = {
  '128k': 'standard',
  '320k': 'high',
  flac: 'lossless',
  ape: 'lossless',
  wav: 'lossless',
  flac24bit: 'hires',
}

export const getQualityLabel = (t: ReturnType<typeof useI18n>, quality: LX.Quality): string => {
  const key = QUALITY_NAME_KEYS[quality]
  return key ? t(`play_detail_quality_${key}`) : quality.toUpperCase()
}

// 播放页展示当前实际音源与真实音质徽标（如 TX → WY SQ），支持点击直接查看线路与实测音频规格。
export default memo(({ compact = false, onPress }: { compact?: boolean, onPress?: () => void }) => {
  const theme = useTheme()
  const t = useI18n()
  const playMusicInfo = usePlayMusicInfo()
  const playerMusicInfo = usePlayerMusicInfo()

  const track = playMusicInfo.musicInfo
  if (!track) return null
  const musicInfo = 'progress' in track ? track.metadata.musicInfo : track
  if (musicInfo.offlinePlayback) return <Badge type="normal">{t('play_history_offline')}</Badge>
  if (musicInfo.source == 'local') return null
  const isCurrent = playerMusicInfo.id == track.id
  const quality = 'progress' in track ? track.metadata.quality : isCurrent ? playerMusicInfo.quality : null
  const requestedSource = musicInfo.meta.toggleMusicInfo?.source ?? musicInfo.source
  const resolvedSource = !('progress' in track) && isCurrent && playerMusicInfo.resolvedSource
    ? playerMusicInfo.resolvedSource
    : requestedSource
  const reqLabel = SOURCE_LABELS[requestedSource] ?? requestedSource.toUpperCase()
  const resLabel = SOURCE_LABELS[resolvedSource] ?? resolvedSource.toUpperCase()
  const sourceLabel = resolvedSource != requestedSource ? `${reqLabel}→${resLabel}` : resLabel
  const qualityLabel = quality ? getQualityLabel(t, quality) : ''

  const content = (
    <View style={compact ? styles.compact : styles.container}>
      <Text size={10} color={theme['q-accent-text']} style={styles.source}>
        {sourceLabel}
      </Text>
      {qualityLabel ? <Badge type="normal">{qualityLabel}</Badge> : null}
    </View>
  )

  if (!onPress) return content
  return (
    <Button
      accessibilityRole="button"
      accessibilityLabel={`${sourceLabel} ${qualityLabel}`.trim()}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 6 }}
      onPress={onPress}
      style={styles.touchWrap}
    >
      {content}
    </Button>
  )
})

const styles = StyleSheet.create({
  touchWrap: {
    alignSelf: 'center',
    justifyContent: 'center',
  },
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: 4,
  },
  compact: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    marginLeft: 6,
  },
  source: {
    marginRight: 4,
    fontWeight: '700',
  },
})
