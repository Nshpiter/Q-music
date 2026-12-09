import { memo, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'

import { Icon } from '@/components/common/Icon'
import SourceLogo, { SOURCE_LOGOS } from '@/components/SourceLogo'
import Text from '@/components/common/Text'
import { setPlaybackSource, setPlayQuality } from '@/core/player/player'
import { getOtherSource, getPlayQualityCandidates, isCustomApiSource, TRY_QUALITYS_LIST } from '@/core/music/utils'
import { useI18n } from '@/lang'
import { usePlayMusicInfo, usePlayerMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import { useStatus, useUserApiList } from '@/store/userApi'
import Button from '@/components/common/Button'
import { QUALITY_SHORT_LABELS } from '../../PlaybackQualityBadge'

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
  const reported = isCurrentTrack ? playerMusicInfo.requestedQuality ?? playerMusicInfo.quality : null
  const onlineMusic = currentMusic && !('progress' in currentMusic) && currentMusic.source != 'local'
    ? currentMusic
    : null

  const [otherSources, setOtherSources] = useState<LX.Music.MusicInfoOnline[]>([])
  const [loadingSources, setLoadingSources] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!onlineMusic || onlineMusic.source === 'bi') {
      setOtherSources([])
      setLoadingSources(false)
      return
    }
    setLoadingSources(true)
    void getOtherSource(onlineMusic).then(list => {
      if (!cancelled) setOtherSources(list)
    }).catch(() => {
      if (!cancelled) setOtherSources([])
    }).finally(() => {
      if (!cancelled) setLoadingSources(false)
    })
    return () => { cancelled = true }
  }, [onlineMusic])

  const sourceOptions = useMemo(() => {
    if (!onlineMusic || onlineMusic.source === 'bi') return []
    const candidates = [onlineMusic, onlineMusic.meta.toggleMusicInfo ?? null, ...otherSources]
    const seen = new Set<string>()
    return candidates.filter((item): item is LX.Music.MusicInfoOnline => {
      if (!item?.source || seen.has(item.source)) return false
      seen.add(item.source)
      return true
    })
  }, [onlineMusic, otherSources])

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
  const isOfficialActive = isCurrentTrack && Boolean(playerMusicInfo.isOfficialRoute)
  const usedCustomApi = !isOfficialActive && (!!actualApi || (!currentMusic && customApi))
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

  const routeTitle = useMemo(() => {
    if (!onlineMusic) {
      return usedCustomApi ? t('play_detail_quality_custom_first') : t('play_detail_quality_official_first')
    }
    if (isOfficialActive) return t('play_detail_quality_route_official_live')
    if (actualApi && actualApi !== 'bilibili:public') {
      const displayName = customApiName ?? t('play_detail_quality_custom_source')
      if (backupOrder > 0) return t('play_detail_quality_route_backup_live', { order: backupOrder, name: displayName })
      return t('play_detail_quality_route_primary_live', { name: displayName })
    }
    if (isCurrentTrack && playerMusicInfo.isFromCache) return t('play_detail_quality_route_cached_live')
    return usedCustomApi ? t('play_detail_quality_custom_first') : t('play_detail_quality_official_first')
  }, [actualApi, backupOrder, customApiName, isCurrentTrack, isOfficialActive, onlineMusic, playerMusicInfo.isFromCache, t, usedCustomApi])

  const routeDetailLines = useMemo(() => {
    const lines: string[] = []
    if (onlineMusic && requestedPlatform && resolvedPlatform && requestedPlatform !== resolvedPlatform) {
      lines.push(t('play_detail_quality_route_cross_platform', {
        from: requestedPlatform.toUpperCase(),
        to: resolvedPlatform.toUpperCase(),
      }))
      const norm = (s: string) => s.trim().toLowerCase()
      if (resolvedSongName && (norm(resolvedSongName) !== norm(onlineMusic.name) || (resolvedSinger && norm(resolvedSinger) !== norm(onlineMusic.singer)))) {
        const label = resolvedSinger ? `${resolvedSongName} · ${resolvedSinger}` : resolvedSongName
        lines.push(t('play_detail_quality_matched_track', { name: label }))
      }
    }
    if (initialRequested && actualQuality && initialRequested !== actualQuality) {
      lines.push(t('play_detail_quality_route_downgraded', {
        requested: QUALITY_SHORT_LABELS[initialRequested] ?? initialRequested.toUpperCase(),
        actual: QUALITY_SHORT_LABELS[actualQuality] ?? actualQuality.toUpperCase(),
      }))
    }
    if (streamSpec) {
      lines.push(t('play_detail_quality_stream_verified', { spec: streamSpec }))
    }
    if (!lines.length) {
      lines.push(usedCustomApi
        ? t('play_detail_quality_custom_desc', { name: customApiName ?? t('play_detail_quality_custom_source'), status: apiStatusLabel })
        : t('play_detail_quality_official_desc'))
    }
    return lines
  }, [actualQuality, apiStatusLabel, customApiName, initialRequested, onlineMusic, requestedPlatform, resolvedPlatform, resolvedSinger, resolvedSongName, streamSpec, t, usedCustomApi])

  const handleChange = (id: LX.Quality, available: boolean) => {
    if (!available || normalizedActiveQuality == id) return
    setPlayQuality(id)
  }

  const handleSelectPlatform = (item: LX.Music.MusicInfoOnline) => {
    if (!onlineMusic || item.source === resolvedPlatform) return
    setPlaybackSource(item.source === onlineMusic.source && item.id === onlineMusic.id ? null : item)
  }

  return (
    <View style={styles.container}>
      <Text size={15} style={styles.sectionTitle} color={theme['q-text-primary']}>{t('play_detail_setting_quality')}</Text>
      <View style={{ ...styles.routeCard, backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }}>
        {resolvedPlatform
          ? <SourceLogo source={resolvedPlatform} size={30} />
          : <Icon name="music_time" color={theme['q-accent-text']} rawSize={24} />}
        <View style={styles.routeCopy}>
          <Text size={13} style={styles.routeTitle} color={theme['q-text-primary']}>
            {routeTitle}
          </Text>
          {routeDetailLines.map((line, index) => (
            <Text key={index} size={11} color={index === routeDetailLines.length - 1 && Boolean(streamSpec) ? theme['q-accent-text'] : theme['q-text-secondary']} numberOfLines={2}>
              {line}
            </Text>
          ))}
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
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityState={{ checked: active }}
                  style={[
                    styles.platformChip,
                    {
                      backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-base'],
                      borderColor: active ? theme['q-accent'] : theme['q-outline'],
                    },
                  ]}
                  onPress={() => { handleSelectPlatform(item) }}
                >
                  <SourceLogo source={item.source} size={18} />
                  <Text size={12} numberOfLines={1} style={styles.platformChipText} color={active ? theme['q-accent-text'] : theme['q-text-primary']}>
                    {label}
                  </Text>
                  {active ? <Icon accessible={false} name="checkbox-marked" color={theme['q-accent-text']} rawSize={14} /> : null}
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
              accessibilityRole="radio"
              accessibilityLabel={`${t(`play_detail_quality_${info.name}`)} · ${info.desc}`}
              accessibilityState={{ checked: active, disabled: !available }}
              disabled={!available}
              style={[
                styles.qualityItem,
                {
                  backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-base'],
                  borderColor: active ? theme['q-accent'] : theme['q-outline'],
                },
              ]}
              onPress={() => { handleChange(id, available) }}
            >
              <View style={styles.qualityTop}>
                <Text size={14} style={styles.qualityName} color={active ? theme['q-accent-text'] : theme['q-text-primary']}>
                  {t(`play_detail_quality_${info.name}`)}
                </Text>
                {active ? <Icon accessible={false} name="checkbox-marked" color={theme['q-accent-text']} rawSize={17} /> : null}
              </View>
              <Text size={11} color={theme['q-text-secondary']}>{info.desc}</Text>
            </Button>
          )
        })}
      </View>
      <Text size={10} style={styles.tip} color={theme['q-text-secondary']}>{t('play_detail_quality_reload_tip')}</Text>
    </View>
  )
})

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16,
  },
  sectionTitle: {
    marginBottom: 10,
    fontWeight: '700',
  },
  routeCard: {
    minHeight: 66,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 15,
    flexDirection: 'row',
    alignItems: 'center',
  },
  routeCopy: {
    flex: 1,
    marginLeft: 10,
    gap: 2,
  },
  routeTitle: {
    marginBottom: 1,
    fontWeight: '700',
  },
  platformSection: {
    marginTop: 11,
  },
  platformHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    paddingHorizontal: 2,
  },
  platformLabel: {
    fontWeight: '600',
  },
  platformChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 1,
  },
  platformChip: {
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  platformChipText: {
    fontWeight: '600',
    maxWidth: 92,
  },
  qualityList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 11,
  },
  qualityItem: {
    width: '47%',
    flexGrow: 1,
    minHeight: 62,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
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
    fontWeight: '700',
  },
  tip: {
    marginTop: 9,
    lineHeight: 15,
  },
})
