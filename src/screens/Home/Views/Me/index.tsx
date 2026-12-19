import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Image, ScrollView, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import SourceLogo from '@/components/SourceLogo'
import TrackArtwork from '@/components/TrackArtwork'
import DownloadEntry from '@/components/DownloadEntry'
import TimeoutExitEditModal, { type TimeoutExitEditModalType, useTimeInfo } from '@/components/TimeoutExitEditModal'
import { useDockInset } from '@/components/common/DockInset'
import { setNavActiveId } from '@/core/common'
import {
  getMusicAccountProfile,
  peekMusicAccountProfile,
  subscribeMusicAccountChange,
  type MusicAccountProfile,
  type MusicAccountProvider,
} from '@/core/musicAccount'
import { useTimeoutExitTimeInfo } from '@/core/player/timeoutExit'
import { playHistory } from '@/core/playHistory'
import { playFromPage } from '@/core/player/selection'
import { useI18n } from '@/lang'
import { useNavigationComponentDidAppear } from '@/navigation'
import { pushMusicAccountScreen, pushPlayHistoryScreen } from '@/navigation/navigation'
import commonState from '@/store/common/state'
import { useNavActiveId } from '@/store/common/hook'
import { selectSettingSection } from '@/store/setting/navigation'
import { useTheme } from '@/store/theme/hook'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { toast } from '@/utils/tools'

const ACCOUNT_PROVIDERS: readonly MusicAccountProvider[] = ['tx', 'wy', 'kg', 'bi']

const AVATAR_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const getAvatarHeaders = (provider: MusicAccountProvider) => ({
  Referer: provider == 'tx'
    ? 'https://y.qq.com/'
    : provider == 'wy'
      ? 'https://music.163.com/'
      : provider == 'bi'
        ? 'https://www.bilibili.com/'
        : 'https://www.kugou.com/',
  'User-Agent': AVATAR_UA,
})

const AccountAvatar = ({ provider, avatar, connected }: {
  provider: MusicAccountProvider
  avatar: string
  connected: boolean
}) => {
  const theme = useTheme()
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [avatar])
  if (!connected || !avatar || failed) {
    return (
      <View style={styles.avatarSlot}>
        <SourceLogo source={provider} size={26} />
      </View>
    )
  }
  return (
    <View style={styles.avatarSlot}>
      <View style={styles.avatarWrap}>
        <Image
          source={{ uri: avatar, headers: getAvatarHeaders(provider) }}
          onError={() => { setFailed(true) }}
          style={[styles.avatarImg, { borderColor: theme['q-outline'], backgroundColor: theme['q-surface-base'] }]}
        />
        <View style={[styles.avatarBadge, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-surface-raised'] }]}>
          <SourceLogo source={provider} size={13} />
        </View>
      </View>
    </View>
  )
}

const formatCompactCountdown = (seconds: number) => {
  const s = Math.max(0, Math.trunc(seconds))
  const h = Math.trunc(s / 3600)
  const m = Math.trunc((s % 3600) / 60).toString().padStart(2, '0')
  const sec = Math.trunc(s % 60).toString().padStart(2, '0')
  return h > 0 ? `${h}:${m}:${sec}` : `${m}:${sec}`
}

interface EntryRowProps {
  icon: string
  title: string
  subtitle: string
  accentSubtitle?: boolean
  onPress: () => void
  isLast?: boolean
}

const EntryRow = ({ icon, title, subtitle, accentSubtitle = false, onPress, isLast = false }: EntryRowProps) => {
  const theme = useTheme()
  return (
    <Button
      pressScale={0.985}
      accessibilityLabel={`${title}，${subtitle}`}
      onPress={onPress}
      style={[
        styles.row,
        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme['q-outline'] },
      ]}
    >
      <View style={[styles.rowIcon, { backgroundColor: theme['q-surface-tint'] }]}>
        <Icon accessible={false} name={icon} rawSize={18} color={theme['q-accent-text']} />
      </View>
      <View style={styles.rowText}>
        <Text size={14} color={theme['q-text-primary']} style={{ fontWeight: '600' }} numberOfLines={1}>
          {title}
        </Text>
        <Text size={12} color={accentSubtitle ? theme['q-accent-text'] : theme['q-text-secondary']} numberOfLines={2}>
          {subtitle}
        </Text>
      </View>
      <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
    </Button>
  )
}

const SleepTimerRow = () => {
  const t = useI18n()
  const modal = useRef<TimeoutExitEditModalType>(null)
  const timeInfo = useTimeInfo()
  const countdown = useTimeoutExitTimeInfo()
  const subtitle = timeInfo.isPlayedStop
    ? t('timeout_exit_btn_wait_tip')
    : timeInfo.active
      ? t('timeout_exit_tip_on', { time: formatCompactCountdown(countdown.time) })
      : t('me_sleep_timer_off')
  return <>
    <EntryRow icon="music_time" title={t('timeout_exit_tip_off')} subtitle={subtitle}
      accentSubtitle={timeInfo.active || timeInfo.isPlayedStop} onPress={() => { modal.current?.show() }} />
    <TimeoutExitEditModal ref={modal} timeInfo={timeInfo} />
  </>
}

const RECENT_PREVIEW_COUNT = 3

// 同一首歌可能来自不同平台（id 不同），预览区按“歌名 + 歌手”去重，并保留原始下标用于播放。
const pickRecentPreview = <T extends { track: { name: string, singer: string } }>(entries: readonly T[]) => {
  const seen = new Set<string>()
  const picked: Array<{ entry: T, index: number }> = []
  for (let index = 0; index < entries.length && picked.length < RECENT_PREVIEW_COUNT; index++) {
    const entry = entries[index]
    const key = `${entry.track.name.trim().toLowerCase()}|${entry.track.singer.trim().toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    picked.push({ entry, index })
  }
  return picked
}

const RecentPlayback = memo(({ active }: { active: boolean }) => {
  const t = useI18n()
  const theme = useTheme()
  const [entries, setEntries] = useState(() => playHistory.snapshot().entries)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    if (!active) return
    let current = true
    const refresh = () => { setEntries(playHistory.snapshot().entries) }
    const unsubscribe = playHistory.subscribe(refresh)
    refresh()
    void playHistory.load().then(() => {
      if (current) setUnavailable(false)
    }).catch(() => { if (current) setUnavailable(true) })
    return () => { current = false; unsubscribe() }
  }, [active])
  const openHistory = () => {
    if (commonState.componentIds.home) pushPlayHistoryScreen(commonState.componentIds.home)
  }
  const play = (index: number) => {
    void playFromPage('play-history', entries.map(entry => entry.track), index).catch(() => { toast(t('play_history_failed')) })
  }
  return <View style={styles.sectionBlock}>
    <View style={styles.sectionHead}>
      <Text accessibilityRole="header" size={18} style={styles.sectionTitle}>{t('play_history_recent')}</Text>
      <Button onPress={openHistory} accessibilityLabel={t('play_history_title')} style={styles.historyLink}>
        <Text size={13} color={theme['q-accent-text']}>{t('play_history_title')}</Text>
        <Icon accessible={false} name="chevron-right" rawSize={15} color={theme['q-accent-text']} />
      </Button>
    </View>
    {entries.length ? <View style={[styles.groupCard, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
      {pickRecentPreview(entries).map(({ entry: { track }, index }) => <Button key={`${track.source}:${track.id}`} onPress={() => { play(index) }}
        accessibilityLabel={`${t('play')} ${track.name} ${track.singer}`} style={styles.trackRow}>
        <TrackArtwork item={track} style={styles.trackCover} />
        <View style={styles.rowText}>
          <Text size={15} numberOfLines={1} style={styles.trackName}>{track.name}</Text>
          {track.singer ? <Text size={12} numberOfLines={1} color={theme['q-text-secondary']}>{track.singer}</Text> : null}
        </View>
        <Icon accessible={false} name="play-outline" rawSize={17} color={theme['q-text-secondary']} />
      </Button>)}
    </View> : <View style={[styles.emptyRecent, { backgroundColor: theme['q-surface-base'] }]}>
      <Icon accessible={false} name="music_time" rawSize={24} color={theme['q-text-secondary']} />
      <Text size={13} color={theme['q-text-secondary']} style={styles.rowText}>{t(unavailable ? 'play_history_failed' : 'play_history_empty')}</Text>
    </View>}
  </View>
})

export default memo(() => {
  const theme = useTheme()
  const t = useI18n()
  const dockInset = useDockInset()
  const activeId = useNavActiveId()
  const { wide, splitLibrary } = useAdaptiveLayout()
  const [profiles, setProfiles] = useState<Record<MusicAccountProvider, MusicAccountProfile | null>>({ tx: null, wy: null, kg: null, bi: null })
  const mountedRef = useRef(true)
  const refreshSeqRef = useRef(0)

  const refreshAccounts = useCallback((force = false) => {
    const seq = ++refreshSeqRef.current
    // 0ms 立即用本地凭证预填充，避免页面切入时短暂闪烁「去登录」
    void Promise.all(ACCOUNT_PROVIDERS.map(async p => [p, await peekMusicAccountProfile(p)] as const)).then(rows => {
      if (!mountedRef.current || refreshSeqRef.current != seq) return
      setProfiles(prev => {
        const next = { ...prev }
        for (const [p, peeked] of rows) {
          const existing = next[p]
          if (!existing || existing.connected != peeked.connected || (peeked.avatar && !existing.avatar)) {
            next[p] = peeked
          }
        }
        return next
      })
    }).catch(() => {})

    void Promise.all(ACCOUNT_PROVIDERS.map(async p => [p, await getMusicAccountProfile(p, force)] as const)).then(rows => {
      if (mountedRef.current && refreshSeqRef.current == seq) {
        setProfiles(Object.fromEntries(rows) as Record<MusicAccountProvider, MusicAccountProfile | null>)
      }
    }).catch(() => {})
  }, [])

  useEffect(() => {
    mountedRef.current = true
    const appSub = AppState.addEventListener('change', state => {
      if (state == 'active' && commonState.navActiveId == 'nav_love') refreshAccounts()
    })
    const accountSub = subscribeMusicAccountChange(() => { refreshAccounts(true) })
    return () => {
      mountedRef.current = false
      appSub.remove()
      accountSub()
    }
  }, [refreshAccounts])

  useEffect(() => {
    if (activeId == 'nav_love') refreshAccounts()
  }, [activeId, refreshAccounts])

  const handleScreenAppear = useCallback(() => { if (commonState.navActiveId == 'nav_love') refreshAccounts() }, [refreshAccounts])
  useNavigationComponentDidAppear(commonState.componentIds.home ?? '', handleScreenAppear)

  const openAccount = (provider: MusicAccountProvider) => {
    if (commonState.componentIds.home) pushMusicAccountScreen(commonState.componentIds.home, provider)
  }
  const openBackup = () => {
    selectSettingSection('backup', '', 'nav_love')
    setNavActiveId('nav_setting')
  }
  const openSettings = () => {
    selectSettingSection('overview', '', null)
    setNavActiveId('nav_setting')
  }

  const panel = { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }
  return (
    <ScrollView
      contentContainerStyle={[styles.scroll, wide && styles.wideScroll, { paddingBottom: dockInset + 16 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={splitLibrary && styles.columns}>
        <View style={[styles.column, splitLibrary && styles.wideColumn]}>
          <RecentPlayback active={activeId == 'nav_love'} />
          <DownloadEntry />
        </View>
        <View style={[styles.column, splitLibrary ? styles.wideColumn : styles.nextSection]}>
          <View style={styles.sectionBlock}>
            <Text accessibilityRole="header" size={16} style={styles.sectionTitle}>{t('setting_music_account_title')}</Text>
            <View style={[styles.groupCard, panel]}>
              {ACCOUNT_PROVIDERS.map((provider, index) => {
                const profile = profiles[provider]
                const label = t(`source_real_${provider}`)
                const name = profile?.connected ? profile.displayName : ''
                const stateLabel = profile
                  ? profile.vipLabel || t(profile.connected ? 'setting_music_account_connected' : 'favorite_action_login')
                  : ''
                return (
                  <Button key={provider} pressScale={0.985}
                    accessibilityLabel={[label, name, stateLabel].filter(Boolean).join('，')}
                    onPress={() => { openAccount(provider) }}
                    style={[styles.row, index < ACCOUNT_PROVIDERS.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme['q-outline'] }]}
                  >
                    <AccountAvatar provider={provider} avatar={profile?.avatar ?? ''} connected={!!profile?.connected} />
                    <View style={styles.rowText}>
                      <Text size={15} style={styles.trackName}>{label}</Text>
                      {name && name != label ? <Text size={12} numberOfLines={1} color={theme['q-text-secondary']}>{name}</Text> : null}
                    </View>
                    <Text size={12} numberOfLines={2} color={theme[profile?.connected ? 'q-text-secondary' : 'q-accent-text']} style={styles.accountStatus}>{stateLabel}</Text>
                    <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
                  </Button>
                )
              })}
            </View>
          </View>
          <View style={styles.sectionBlock}>
            <Text accessibilityRole="header" size={16} style={styles.sectionTitle}>{t('me_section_tools')}</Text>
            <View style={[styles.groupCard, panel]}>
              <SleepTimerRow />
              <EntryRow icon="save" title={t('setting_backup')} subtitle={t('setting_summary_backup')} onPress={openBackup} />
              <EntryRow icon="setting" title={t('nav_setting')} subtitle={t('me_settings_summary')} onPress={openSettings} isLast />
            </View>
          </View>
        </View>
      </View>
    </ScrollView>
  )
})

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingTop: 12 },
  wideScroll: { width: '100%', maxWidth: 960, alignSelf: 'center', paddingHorizontal: 24 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: 20 },
  column: { gap: 16 },
  wideColumn: { flex: 1, minWidth: 0 },
  nextSection: { marginTop: 20 },
  sectionBlock: { gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionTitle: { fontWeight: '700', flexShrink: 1 },
  historyLink: { minHeight: 44, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 3 },
  trackRow: { minHeight: 58, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
  trackCover: { width: 42, height: 42, borderRadius: 8 },
  trackName: { fontWeight: '600' },
  emptyRecent: { minHeight: 60, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  accountStatus: { flexShrink: 1, maxWidth: '32%', textAlign: 'right' },
  avatarSlot: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarWrap: {
    width: 34,
    height: 34,
    position: 'relative',
  },
  avatarImg: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
  },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 15,
    height: 15,
    borderRadius: 7.5,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    minHeight: 60,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rowIcon: {
    width: 35,
    height: 35,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
})
