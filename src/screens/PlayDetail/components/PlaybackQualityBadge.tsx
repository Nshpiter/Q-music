import { memo } from 'react'
import { StyleSheet, View } from 'react-native'

import Badge from '@/components/common/Badge'
import Text from '@/components/common/Text'
import { usePlayMusicInfo, usePlayerMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'

const SOURCE_LABELS: Record<string, string> = {
  tx: 'TX',
  wy: 'WY',
  kg: 'KG',
  kw: 'KW',
  mg: 'MG',
  bilibili: 'B站',
}

const QUALITY_LABELS: Record<LX.Quality, string> = {
  flac24bit: 'Hi-Res',
  flac: 'SQ',
  '320k': 'HQ',
  '192k': '192K',
  '128k': '128K',
  ape: 'APE',
  wav: 'WAV',
}

// 2026-12-04: 播放页展示当前音源与音质徽标（如 TX SQ），移植自 lx 的
// PlaybackSourceQuality 思路，保持 Q-music 现有的 Badge 样式。
export default memo(({ compact = false }: { compact?: boolean }) => {
  const theme = useTheme()
  const playMusicInfo = usePlayMusicInfo()
  const playerMusicInfo = usePlayerMusicInfo()
  const playQuality = useSettingValue('player.playQuality')

  const musicInfo = playMusicInfo.musicInfo
  if (!musicInfo || musicInfo.source == 'local') return null

  const quality = playerMusicInfo.quality ?? playQuality
  const label = QUALITY_LABELS[quality] ?? String(quality).toUpperCase()
  const sourceLabel = musicInfo.source == 'webdav'
    ? 'WebDAV'
    : SOURCE_LABELS[musicInfo.source] ?? musicInfo.source.toUpperCase()

  return (
    <View style={compact ? styles.compact : styles.container}>
      <Text size={10} color={theme['q-accent-text']} style={styles.source}>
        {sourceLabel}
      </Text>
      <Badge type="normal">{label}</Badge>
    </View>
  )
})

const styles = StyleSheet.create({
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
