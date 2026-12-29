import { memo, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'

import { Icon } from '@/components/common/Icon'
import SourceLogo, { SOURCE_LOGOS } from '@/components/SourceLogo'
import Text from '@/components/common/Text'
import { setPlaybackSource, setPlayQuality } from '@/core/player/player'
import { getDownloadTasks } from '@/core/download/store'
import { getOtherSource, getPlayQualityCandidates, isCustomApiSource, TRY_QUALITYS_LIST } from '@/core/music/utils'
import { isQualityDowngraded } from '@/utils/userApiFallback'
import { useI18n } from '@/lang'
import { usePlayMusicInfo, usePlayerMusicInfo } from '@/store/player/hook'
import playerState from '@/store/player/state'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { useStatus, useUserApiList } from '@/store/userApi'
import Button from '@/components/common/Button'
import { getQualityLabel } from '../../PlaybackQualityBadge'

const QUALITY_INFO: Partial<Record<LX.Quality, { name: 'standard' | 'high' | 'lossless' | 'hires', desc: string }>> = {
  '128k': { name: 'standard', desc: '128 kbps' },
  '320k': { name: 'high', desc: '320 kbps' },
  flac: { name: 'lossless', desc: 'FLAC' },
  flac24bit: { name: 'hires', desc: '24-bit' },
}

export default memo(() => {
  const quality = useSettingValue('player.playQuality')
  const apiSource = useSettingValue('common.apiSource')
  const backupSources = useSettingValue('common.apiBackupSources')
  const sourceNameType = useSettingValue('common.sourceNameType')
  const qualitys = useMemo(() => [...TRY_QUALITYS_LIST, '128k'].reverse() as LX.Quality[], [])
  const playMusicInfo = usePlayMusicInfo()
  const playerMusicInfo = usePlayerMusicInfo()
  const userApiList = useUserApiList()
  const apiStatus = useStatus()
  const theme = useTheme()
  const t = useI18n()
  const currentMusic = playMusicInfo.musicInfo
  const isCurrentTrack = Boolean(currentMusic && playerMusicInfo.id == currentMusic.id)
  // 高亮以实际播放档位为准，与播放页音质徽标保持一致；未解析出实际档位时再回退到请求档位（#61）。
  const reported = isCurrentTrack ? playerMusicInfo.quality ?? playerMusicInfo.requestedQuality : null
  const onlineMusic = currentMusic && !('progress' in currentMusic) && currentMusic.source != 'local' && !currentMusic.offlinePlayback
    ? currentMusic
    : null

  const [matches, setMatches] = useState<{ track: LX.Music.MusicInfoOnline, items: LX.Music.MusicInfoOnline[] } | null>(null)
  const [loadingSources, setLoadingSources] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!onlineMusic || onlineMusic.source === 'bi') {
      setMatches(null)
      setLoadingSources(false)
      return
    }
    setLoadingSources(true)
    void getOtherSource(onlineMusic).then(list => {
      if (!cancelled) setMatches({ track: onlineMusic, items: list })
    }).catch(() => {
      if (!cancelled) setMatches(null)
    }).finally(() => {
      if (!cancelled) setLoadingSources(false)
    })
    return () => { cancelled = true }
  }, [onlineMusic])

  const manualSelection = onlineMusic?.meta.toggleMusicInfo
  const sourceOptions = useMemo(() => {
    if (!onlineMusic || onlineMusic.source === 'bi') return []
    const candidates = [onlineMusic, manualSelection, ...(matches?.track === onlineMusic ? matches.items : [])]
    const seen = new Set<string>()
    return candidates.filter((item): item is LX.Music.MusicInfoOnline => {
      if (!item?.source || seen.has(item.source)) return false
      seen.add(item.source)
      return true
    })
  }, [onlineMusic, manualSelection, matches])

  const requestedPlatform = onlineMusic ? (onlineMusic.meta.toggleMusicInfo?.source ?? onlineMusic.source) : null
  const resolvedPlatform = onlineMusic
    ? ((isCurrentTrack && playerMusicInfo.resolvedSource) ? playerMusicInfo.resolvedSource : requestedPlatform)
    : null
  const effectiveTrack = useMemo(() => {
    if (!onlineMusic) return null
    if (!resolvedPlatform) return onlineMusic
    return sourceOptions.find(item => item.source === resolvedPlatform) ?? onlineMusic.meta.toggleMusicInfo ?? onlineMusic
  }, [onlineMusic, resolvedPlatform, sourceOptions])

  const activeQuality = effectiveTrack ? reported ?? getPlayQualityCandidates(quality, effectiveTrack)[0] : currentMusic && 'progress' in currentMusic ? currentMusic.metadata.quality : null
  const normalizedActiveQuality = activeQuality && ['ape', 'wav'].includes(activeQuality) ? 'flac' : activeQuality
  const customApi = isCustomApiSource(apiSource)
  const actualApi = isCurrentTrack && playerMusicInfo.apiSourceId?.length ? playerMusicInfo.apiSourceId : undefined
  const streamUrl = isCurrentTrack ? playerMusicInfo.streamUrl : ''
  const localFile = streamUrl && !/^https?:\/\//i.test(streamUrl) ? streamUrl : ''
  const isDownloaded = useMemo(() => Boolean(localFile && getDownloadTasks().some(task =>
    task.status === 'completed' && task.filePath === localFile,
  )), [localFile])
  const isCached = isCurrentTrack && playerMusicInfo.isFromCache
  const isOfficialActive = isCurrentTrack && (playerMusicInfo.isOfficialRoute === true || actualApi?.startsWith('bilibili:') === true)
  const usedCustomApi = !isOfficialActive && (actualApi ? isCustomApiSource(actualApi) : customApi && onlineMusic?.source !== 'bi')
  const customApiName = usedCustomApi ? userApiList.find(item => item.id == (actualApi ?? apiSource))?.name : null
  const backupOrder = actualApi && actualApi !== apiSource
    ? backupSources.filter(id => id !== apiSource).indexOf(actualApi) + 1
    : 0

  const actualQuality = isCurrentTrack ? playerMusicInfo.quality : null
  const initialRequested = isCurrentTrack ? playerMusicInfo.initialRequestedQuality : null
  const streamSpec = isCurrentTrack ? playerMusicInfo.streamSpec : ''
  const resolvedSongName = isCurrentTrack ? (playerMusicInfo.resolvedSongName ?? '') : ''
  const resolvedSinger = isCurrentTrack ? (playerMusicInfo.resolvedSinger ?? '') : ''

  const getSourceLabel = (source: LX.Source) => {
    if (source === 'bi') return t('source_real_bi')
    if (['tx', 'wy', 'kg', 'kw', 'mg', 'bd'].includes(source)) {
      const key = `source_${sourceNameType}_${source}` as 'source_real_tx'
      return t(key)
    }
    return SOURCE_LOGOS[source]?.label ?? source.toUpperCase()
  }

  const apiStatusLabel = !!actualApi || apiStatus.status
    ? t('setting_basic_source_status_success')
    : apiStatus.message == 'initing'
      ? t('setting_basic_source_status_initing')
      : t('setting_basic_source_status_failed')

  const getRouteTitle = () => {
    if (localFile || (!streamUrl && currentMusic && !onlineMusic)) {
      return isDownloaded || (currentMusic && 'progress' in currentMusic)
        ? t('play_detail_quality_route_download_live')
        : t('play_detail_quality_route_local_live')
    }
    if (isCached) {
      const label = t('play_detail_quality_route_cached_live')
      return actualApi && customApiName ? `${label} · ${customApiName}` : label
    }
    if (isOfficialActive) return t('play_detail_quality_route_official_live')
    if (actualApi && usedCustomApi) {
      const displayName = customApiName ?? t('play_detail_quality_custom_source')
      if (backupOrder > 0) return t('play_detail_quality_route_backup_live', { order: backupOrder, name: displayName })
      return t(actualApi === apiSource ? 'play_detail_quality_route_primary_live' : 'play_detail_quality_route_custom_live', { name: displayName })
    }
    if (streamUrl) return t('play_detail_quality_route_online_live')
    return usedCustomApi ? t('play_detail_quality_custom_first') : t('play_detail_quality_official_first')
  }

  const getRouteDetailLines = () => {
    const lines: string[] = []
    if (onlineMusic && requestedPlatform && resolvedPlatform && requestedPlatform !== resolvedPlatform) {
      lines.push(t('play_detail_quality_route_cross_platform', {
        from: getSourceLabel(requestedPlatform),
        to: getSourceLabel(resolvedPlatform),
      }))
      const norm = (s: string) => s.trim().toLowerCase()
      if (resolvedSongName && (norm(resolvedSongName) !== norm(onlineMusic.name) || (resolvedSinger && norm(resolvedSinger) !== norm(onlineMusic.singer)))) {
        const label = resolvedSinger ? `${resolvedSongName} · ${resolvedSinger}` : resolvedSongName
        lines.push(t('play_detail_quality_matched_track', { name: label }))
      }
    }
    if (initialRequested && actualQuality && isQualityDowngraded(actualQuality, initialRequested)) {
      const requested = getQualityLabel(t, initialRequested)
      const actual = getQualityLabel(t, actualQuality)
      if (requested !== actual) lines.push(t('play_detail_quality_route_downgraded', { requested, actual }))
    }
    if (isCurrentTrack && playerMusicInfo.routeLookupMs != null) {
      const times = [t('play_detail_quality_route_lookup', { time: playerMusicInfo.routeLookupMs })]
      if (playerMusicInfo.routeBufferMs != null) times.push(t('play_detail_quality_route_buffer', { time: playerMusicInfo.routeBufferMs }))
      lines.push(times.join(' · '))
    }
    if (streamSpec) {
      lines.push(t('play_detail_quality_stream_verified', { spec: streamSpec }))
    }
    if (!lines.length && !streamUrl && !actualApi && !isOfficialActive && !isCached && (!currentMusic || onlineMusic)) {
      lines.push(usedCustomApi
        ? t('play_detail_quality_custom_desc', { name: customApiName ?? t('play_detail_quality_custom_source'), status: apiStatusLabel })
        : t('play_detail_quality_official_desc'))
    }
    return lines
  }
  const isDowngraded = Boolean(initialRequested && actualQuality && isQualityDowngraded(actualQuality, initialRequested) && getQualityLabel(t, initialRequested) !== getQualityLabel(t, actualQuality))
  const routeDetailLines = getRouteDetailLines()

  const handleChange = (id: LX.Quality, available: boolean) => {
    if (!available || normalizedActiveQuality == id) return
    setPlayQuality(id)
  }

  const handleSelectPlatform = (item: LX.Music.MusicInfoOnline) => {
    if (!onlineMusic || playerState.playMusicInfo.musicInfo?.id !== onlineMusic.id) return
    // 官方、备用或保留的旧源仍在播放时，重选当前平台可重新尝试主音源。
    const retry = customApi && !playerState.isPlayPending && (isOfficialActive || (actualApi && actualApi !== apiSource))
    if (item.source === resolvedPlatform && !retry) return
    setPlaybackSource(item.source === onlineMusic.source && item.id === onlineMusic.id ? null : item)
  }

  return (
    <View style={styles.container}>
      <Text size={15} style={styles.sectionTitle} color={theme['q-text-primary']}>{t('play_detail_setting_quality')}</Text>
      <View style={[styles.routeCard, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
        <View style={[styles.routeIconTile, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
          {resolvedPlatform
            ? <SourceLogo source={resolvedPlatform} size={24} />
            : <Icon name="music_time" color={theme['q-accent-text']} rawSize={20} />}
        </View>
        <View style={styles.routeCopy}>
          <Text size={13.5} style={styles.routeTitle} color={theme['q-text-primary']}>
            {getRouteTitle()}
          </Text>
          {routeDetailLines.length > 0 ? <View style={styles.routeDetails}>
            {routeDetailLines.map((line, index) => {
              const isVerified = index === routeDetailLines.length - 1 && Boolean(streamSpec)
              const isDowngradeLine = isDowngraded && line === t('play_detail_quality_route_downgraded', {
                requested: getQualityLabel(t, initialRequested!),
                actual: getQualityLabel(t, actualQuality!),
              })
              return (
                <Text
                  key={index}
                  size={11}
                  style={styles.routeDetailLine}
                  color={isVerified ? theme['q-accent-text'] : isDowngradeLine ? theme['q-warning-text'] : theme['q-text-secondary']}
                  numberOfLines={2}
                >
                  {line}
                </Text>
              )
            })}
          </View> : null}
        </View>
      </View>

      {onlineMusic && onlineMusic.source !== 'bi' && (sourceOptions.length > 0 || loadingSources) ? (
        <View style={styles.platformSection}>
          <View style={styles.platformHeader}>
            <Text size={12} color={theme['q-text-secondary']} style={styles.platformLabel}>{t('play_detail_quality_source_select')}</Text>
            {loadingSources ? <ActivityIndicator size="small" color={theme['q-accent-text']} /> : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.platformChips}>
            {sourceOptions.map(item => {
              const active = resolvedPlatform === item.source
              const label = getSourceLabel(item.source)
              return (
                <Button
                  key={`${item.source}_${item.id}`}
                  pressScale={0.96}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ checked: active }}
                  style={[
                    styles.platformChip,
                    {
                      backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-base'],
                      borderColor: active ? theme['q-accent'] : theme['q-outline'],
                      borderWidth: active ? 1 : StyleSheet.hairlineWidth,
                    },
                  ]}
                  onPress={() => { handleSelectPlatform(item) }}
                >
                  <SourceLogo source={item.source} size={18} />
                  <Text size={12} numberOfLines={1} style={[styles.platformChipText, active && styles.platformChipActiveText]} color={active ? theme['q-accent-text'] : theme['q-text-primary']}>
                    {label}
                  </Text>
                  {active ? <Icon accessible={false} name="check" color={theme['q-accent-text']} rawSize={14} /> : null}
                </Button>
              )
            })}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.qualityList}>
        {qualitys.map(id => {
          const info = QUALITY_INFO[id]!
          const active = normalizedActiveQuality == id
          const available = !!effectiveTrack && getPlayQualityCandidates(id, effectiveTrack)[0] == id
          return (
            <Button
              key={id}
              pressScale={0.97}
              accessibilityRole="radio"
              accessibilityLabel={`${t(`play_detail_quality_${info.name}`)} · ${info.desc}`}
              accessibilityState={{ checked: active, disabled: !available }}
              disabled={!available}
              style={[
                styles.qualityItem,
                {
                  backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-base'],
                  borderColor: active ? theme['q-accent'] : theme['q-outline'],
                  borderWidth: active ? 1 : StyleSheet.hairlineWidth,
                  opacity: available ? 1 : 0.48,
                },
              ]}
              onPress={() => { handleChange(id, available) }}
            >
              <View style={styles.qualityTop}>
                <Text size={14} style={[styles.qualityName, active && styles.qualityNameActive]} color={active ? theme['q-accent-text'] : theme['q-text-primary']}>
                  {t(`play_detail_quality_${info.name}`)}
                </Text>
                {active ? <Icon accessible={false} name="checkbox-marked" color={theme['q-accent-text']} rawSize={17} /> : null}
              </View>
              <Text size={11} style={styles.qualityDesc} color={theme['q-text-secondary']}>{info.desc}</Text>
            </Button>
          )
        })}
      </View>
      {effectiveTrack ? <Text size={10.5} style={styles.tip} color={theme['q-text-secondary']}>{t('play_detail_quality_reload_tip')}</Text> : null}
    </View>
  )
})

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 18,
  },
  sectionTitle: {
    marginBottom: 11,
    fontWeight: '700',
  },
  routeCard: {
    minHeight: 68,
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  routeIconTile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  routeCopy: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },
  routeTitle: {
    fontWeight: '600',
    lineHeight: 19,
  },
  routeDetails: {
    marginTop: 4,
    gap: 2.5,
  },
  routeDetailLine: {
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  platformSection: {
    marginTop: 14,
  },
  platformHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 7,
    paddingHorizontal: 2,
  },
  platformLabel: {
    fontWeight: '600',
  },
  platformChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  platformChip: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  platformChipText: {
    fontWeight: '500',
    maxWidth: 96,
  },
  platformChipActiveText: {
    fontWeight: '600',
  },
  qualityList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
    marginTop: 13,
  },
  qualityItem: {
    width: '47%',
    flexGrow: 1,
    minHeight: 66,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    justifyContent: 'center',
  },
  qualityTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  qualityName: {
    flexShrink: 1,
    minWidth: 0,
    marginRight: 4,
    fontWeight: '600',
  },
  qualityNameActive: {
    fontWeight: '700',
  },
  qualityDesc: {
    fontVariant: ['tabular-nums'],
  },
  tip: {
    marginTop: 10,
    lineHeight: 16,
    paddingHorizontal: 2,
  },
})
