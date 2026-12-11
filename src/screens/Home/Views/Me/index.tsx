import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Image, ScrollView, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import SourceLogo from '@/components/SourceLogo'
import DownloadEntry from '@/components/DownloadEntry'
import TimeoutExitEditModal, { type TimeoutExitEditModalType, useTimeInfo } from '@/components/TimeoutExitEditModal'
import { useDockInset } from '@/components/common/DockInset'
import { LIST_IDS } from '@/config/constant'
import { setNavActiveId } from '@/core/common'
import { getListMusics } from '@/core/list'
import {
  getMusicAccountProfile,
  peekMusicAccountProfile,
  subscribeMusicAccountChange,
  type MusicAccountProfile,
  type MusicAccountProvider,
} from '@/core/musicAccount'
import { useTimeoutExitTimeInfo } from '@/core/player/timeoutExit'
import { useI18n } from '@/lang'
import { useNavigationComponentDidAppear } from '@/navigation'
import { pushMusicAccountScreen, pushPlayHistoryScreen } from '@/navigation/navigation'
import commonState from '@/store/common/state'
import { useNavActiveId } from '@/store/common/hook'
import { selectSettingSection } from '@/store/setting/navigation'
import { useTheme } from '@/store/theme/hook'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import { openPlaylistInTab } from '../Mylist/openPlaylist'

const ACCOUNT_PROVIDERS: readonly MusicAccountProvider[] = ['tx', 'wy', 'kg']

const AVATAR_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const getAvatarHeaders = (provider: MusicAccountProvider) => ({
  Referer: provider == 'tx' ? 'https://y.qq.com/' : provider == 'wy' ? 'https://music.163.com/' : 'https://www.kugou.com/',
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
        <Text size={11} color={accentSubtitle ? theme['q-accent-text'] : theme['q-text-secondary']} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
    </Button>
  )
}

export default memo(() => {
  const theme = useTheme()
  const t = useI18n()
  const dockInset = useDockInset()
  const activeId = useNavActiveId()
  const { wide } = useAdaptiveLayout()
  const [loveCount, setLoveCount] = useState(0)
  const [defaultCount, setDefaultCount] = useState(0)
  const [profiles, setProfiles] = useState<Record<MusicAccountProvider, MusicAccountProfile | null>>({ tx: null, wy: null, kg: null })
  const sleepModalRef = useRef<TimeoutExitEditModalType>(null)
  const timeInfo = useTimeInfo()
  const countdown = useTimeoutExitTimeInfo()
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
    const refreshCounts = () => {
      void getListMusics(LIST_IDS.LOVE).then(musics => {
        if (mountedRef.current) setLoveCount(musics.length)
      }).catch(() => {})
      void getListMusics(LIST_IDS.DEFAULT).then(musics => {
        if (mountedRef.current) setDefaultCount(musics.length)
      }).catch(() => {})
    }
    refreshCounts()
    refreshAccounts(false)
    const handleMusicUpdate = (ids: string[]) => {
      if (ids.includes(LIST_IDS.LOVE) || ids.includes(LIST_IDS.DEFAULT)) refreshCounts()
    }
    const appSub = AppState.addEventListener('change', state => {
      if (state == 'active') refreshAccounts(true)
    })
    const accountSub = subscribeMusicAccountChange(() => { refreshAccounts(true) })
    global.app_event.on('myListMusicUpdate', handleMusicUpdate)
    return () => {
      mountedRef.current = false
      appSub.remove()
      accountSub()
      global.app_event.off('myListMusicUpdate', handleMusicUpdate)
    }
  }, [refreshAccounts])

  useEffect(() => {
    if (activeId == 'nav_love') refreshAccounts(true)
  }, [activeId, refreshAccounts])

  const handleScreenAppear = useCallback(() => { refreshAccounts(true) }, [refreshAccounts])
  useNavigationComponentDidAppear(commonState.componentIds.home ?? '', handleScreenAppear)

  const openLove = () => { openPlaylistInTab(LIST_IDS.LOVE) }
  const openDefaultList = () => { openPlaylistInTab(LIST_IDS.DEFAULT) }
  const openHistory = () => {
    if (commonState.componentIds.home) pushPlayHistoryScreen(commonState.componentIds.home)
  }
  const openAccount = (provider?: MusicAccountProvider) => {
    if (commonState.componentIds.home) pushMusicAccountScreen(commonState.componentIds.home, provider)
  }
  const openSleepTimer = () => {
    sleepModalRef.current?.show()
  }
  const openBackup = () => {
    selectSettingSection('backup', '', 'nav_love')
    setNavActiveId('nav_setting')
  }
  const openSettings = () => {
    selectSettingSection('overview', '', null)
    setNavActiveId('nav_setting')
  }

  const sleepActive = timeInfo.active || timeInfo.isPlayedStop
  const sleepSubtitle = timeInfo.isPlayedStop
    ? t('timeout_exit_btn_wait_tip')
    : timeInfo.active
      ? t('timeout_exit_tip_on', { time: formatCompactCountdown(countdown.time) })
      : t('me_sleep_timer_off')

  return (
    <>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          wide && styles.wideScroll,
          { paddingBottom: 32 + dockInset },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHead}>
            <Text size={12} color={theme['q-text-secondary']} style={styles.sectionTitle}>
              {t('setting_music_account_title')}
            </Text>
            <Button pressScale={0.96} onPress={() => { openAccount() }} style={styles.manageAllBtn}>
              <Text size={12} color={theme['q-accent-text']} style={{ fontWeight: '600' }}>
                管理账号 ›
              </Text>
            </Button>
          </View>
          <View style={styles.platformRow}>
            {ACCOUNT_PROVIDERS.map(provider => {
              const profile = profiles[provider]
              const ok = Boolean(profile?.connected)
              const isVip = Boolean(ok && profile?.isVip && profile.vipLabel)
              const label = t(
                provider == 'tx'
                  ? 'setting_music_account_qq'
                  : provider == 'kg'
                    ? 'setting_music_account_kugou'
                    : 'setting_music_account_netease',
              )
              const displayName = ok && profile?.displayName ? profile.displayName : label
              const vipBg = theme.isDark ? 'rgba(245, 184, 65, 0.20)' : 'rgba(217, 138, 18, 0.14)'
              const vipColor = theme.isDark ? '#fbbf24' : '#b45309'
              const vipBorder = theme.isDark ? 'rgba(245, 184, 65, 0.45)' : 'rgba(217, 138, 18, 0.40)'
              const badgeText = isVip ? profile!.vipLabel : ok ? t('setting_music_account_connected') : '去登录 ›'
              return (
                <Button
                  key={provider}
                  pressScale={0.97}
                  accessibilityLabel={`${displayName}，${isVip ? profile!.vipLabel : t(ok ? 'setting_music_account_connected' : 'setting_music_account_disconnected')}`}
                  onPress={() => { openAccount(provider) }}
                  style={[
                    styles.platformCard,
                    {
                      backgroundColor: theme['q-surface-raised'],
                      borderColor: isVip ? vipBorder : ok ? theme['q-accent'] : theme['q-outline'],
                    },
                  ]}
                >
                  <AccountAvatar provider={provider} avatar={profile?.avatar ?? ''} connected={ok} />
                  <Text size={13} color={theme['q-text-primary']} style={styles.platformName} numberOfLines={1}>
                    {displayName}
                  </Text>
                  <View
                    style={[
                      styles.platformBadge,
                      { backgroundColor: isVip ? vipBg : ok ? theme['q-surface-tint'] : theme['q-surface-base'] },
                    ]}
                  >
                    <Text
                      size={10.5}
                      color={isVip ? vipColor : ok ? theme['q-accent-text'] : theme['q-text-secondary']}
                      style={{ fontWeight: ok ? '700' : '500' }}
                      numberOfLines={1}
                    >
                      {badgeText}
                    </Text>
                  </View>
                </Button>
              )
            })}
          </View>
        </View>

        <View style={styles.sectionBlock}>
          <Text size={12} color={theme['q-text-secondary']} style={styles.sectionTitle}>
            {t('setting_group_library')}
          </Text>
          <View style={styles.gridStack}>
            <View style={styles.quickGrid}>
              <Button
                pressScale={0.97}
                accessibilityLabel={`${t('list_name_love')}，${t('library_track_count', { count: loveCount })}`}
                onPress={openLove}
                style={[
                  styles.quickCard,
                  { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] },
                ]}
              >
                <View style={[styles.quickIcon, { backgroundColor: theme['q-surface-tint'] }]}>
                  <Icon accessible={false} name="love" rawSize={20} color={theme['q-accent-text']} />
                </View>
                <Text size={15} color={theme['q-text-primary']} style={styles.quickTitle} numberOfLines={1}>
                  {t('list_name_love')}
                </Text>
                <Text size={11} color={theme['q-text-secondary']} numberOfLines={1}>
                  {t('library_track_count', { count: loveCount })}
                </Text>
              </Button>

              <Button
                pressScale={0.97}
                accessibilityLabel={`${t('play_history_title')}，${t('play_history_rank')}`}
                onPress={openHistory}
                style={[
                  styles.quickCard,
                  { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] },
                ]}
              >
                <View style={[styles.quickIcon, { backgroundColor: theme['q-surface-tint'] }]}>
                  <Icon accessible={false} name="music_time" rawSize={20} color={theme['q-accent-text']} />
                </View>
                <Text size={15} color={theme['q-text-primary']} style={styles.quickTitle} numberOfLines={1}>
                  {t('play_history_title')}
                </Text>
                <Text size={11} color={theme['q-text-secondary']} numberOfLines={1}>
                  {`${t('play_history_recent')} · ${t('play_history_rank')}`}
                </Text>
              </Button>
            </View>

            <View style={styles.quickGrid}>
              <Button
                pressScale={0.97}
                accessibilityLabel={`${t('list_name_default')}，${t('library_track_count', { count: defaultCount })}`}
                onPress={openDefaultList}
                style={[
                  styles.quickCard,
                  { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] },
                ]}
              >
                <View style={[styles.quickIcon, { backgroundColor: theme['q-surface-tint'] }]}>
                  <Icon accessible={false} name="album" rawSize={20} color={theme['q-accent-text']} />
                </View>
                <Text size={15} color={theme['q-text-primary']} style={styles.quickTitle} numberOfLines={1}>
                  {t('list_name_default')}
                </Text>
                <Text size={11} color={theme['q-text-secondary']} numberOfLines={1}>
                  {t('library_track_count', { count: defaultCount })}
                </Text>
              </Button>

              <DownloadEntry gridCard />
            </View>
          </View>
        </View>

        <View style={styles.sectionBlock}>
          <Text size={12} color={theme['q-text-secondary']} style={styles.sectionTitle}>
            {t('setting_group_app')}
          </Text>
          <View style={[styles.groupCard, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
            <EntryRow
              icon="music_time"
              title={t('timeout_exit_tip_off')}
              subtitle={sleepSubtitle}
              accentSubtitle={sleepActive}
              onPress={openSleepTimer}
            />
            <EntryRow
              icon="save"
              title={t('setting_backup')}
              subtitle={t('setting_summary_backup')}
              onPress={openBackup}
            />
            <EntryRow
              icon="setting"
              title={t('nav_setting')}
              subtitle={t('me_settings_summary')}
              onPress={openSettings}
              isLast
            />
          </View>
        </View>
      </ScrollView>
      <TimeoutExitEditModal ref={sleepModalRef} timeInfo={timeInfo} />
    </>
  )
})

const styles = StyleSheet.create({
  scroll: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 16,
  },
  wideScroll: {
    width: '100%',
    maxWidth: 860,
    alignSelf: 'center',
    paddingHorizontal: 24,
  },
  gridStack: {
    gap: 10,
  },
  quickGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  quickCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 102,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'space-between',
    gap: 6,
  },
  quickIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  quickTitle: {
    fontWeight: '700',
  },
  sectionBlock: {
    gap: 8,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  sectionTitle: {
    paddingHorizontal: 4,
    fontWeight: '600',
  },
  manageAllBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  platformRow: {
    flexDirection: 'row',
    gap: 10,
  },
  platformCard: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 13,
    paddingHorizontal: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    gap: 6,
  },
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
  platformName: {
    fontWeight: '600',
  },
  platformBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 10,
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
