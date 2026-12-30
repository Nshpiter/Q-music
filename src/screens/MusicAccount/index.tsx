import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Image, StyleSheet, View } from 'react-native'

import Text from '@/components/common/Text'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import SourceLogo from '@/components/SourceLogo'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { useStatusbarHeight } from '@/store/common/hook'
import { pop } from '@/navigation'
import {
  clearLastKnownMusicAccountProfile,
  clearProviderCookies,
  getMusicAccountProfile,
  invalidateMusicAccountProfile,
  invalidateMusicAccountVerification,
  logoutMusicAccount,
  notifyMusicAccountChange,
  type MusicAccountProfile,
  type MusicAccountProvider,
} from '@/core/musicAccount'
import { LOGIN_URLS } from '@/core/musicAccount/login'
import Playlists from './Playlists'
import KugouLogin from './KugouLogin'
import BilibiliLogin from './BilibiliLogin'
import LoginPage from './LoginPage'
import AccountTransfer from './AccountTransfer'
import CookieLogin from './CookieLogin'
import DailySettings from '@/screens/Home/Views/Search/BlankView/DailySettings'
import { getDailyProvider, setDailyProvider, type DailyProvider } from '@/core/musicAccount/daily'
import { toast } from '@/utils/tools'

const PROVIDERS: MusicAccountProvider[] = ['tx', 'wy', 'kg', 'kw', 'bi']

const AVATAR_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const HeroAvatar = ({ provider, avatar }: { provider: MusicAccountProvider, avatar: string }) => {
  const theme = useTheme()
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [avatar])
  if (!avatar || failed) {
    return (
      <View style={[styles.heroAvatarFallback, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
        <SourceLogo source={provider} size={28} />
      </View>
    )
  }
  const headers = {
    Referer: provider == 'tx'
      ? 'https://y.qq.com/'
      : provider == 'wy'
        ? 'https://music.163.com/'
        : provider == 'bi'
          ? 'https://www.bilibili.com/'
          : provider == 'kw'
            ? 'https://www.kuwo.cn/'
            : 'https://www.kugou.com/',
    'User-Agent': AVATAR_UA,
  }
  return (
    <View style={styles.heroAvatarWrap}>
      <Image
        source={{ uri: avatar, headers }}
        onError={() => { setFailed(true) }}
        style={[styles.heroAvatarImg, { borderColor: theme['q-outline'], backgroundColor: theme['q-surface-base'] }]}
      />
      <View style={[styles.heroAvatarBadge, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-surface-raised'] }]}>
        <SourceLogo source={provider} size={15} />
      </View>
    </View>
  )
}

export default ({ componentId, initialProvider = 'tx' }: { componentId: string, initialProvider?: MusicAccountProvider }) => {
  const theme = useTheme()
  const t = useI18n()
  const statusBarHeight = useStatusbarHeight()
  const [provider, setProvider] = useState<MusicAccountProvider>(initialProvider)
  const [connected, setConnected] = useState<Record<MusicAccountProvider, boolean | null>>({ tx: null, wy: null, kg: null, bi: null, kw: null })
  const [profiles, setProfiles] = useState<Record<MusicAccountProvider, MusicAccountProfile | null>>({ tx: null, wy: null, kg: null, bi: null, kw: null })
  const [refreshingStatus, setRefreshingStatus] = useState(false)
  const [dailyProvider, setSelectedDailyProvider] = useState<DailyProvider>('tx')
  const [dailySettings, setDailySettings] = useState(false)
  const [transferring, setTransferring] = useState(false)
  const [revision, setRevision] = useState(0)
  const [loggingOut, setLoggingOut] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [qqLoginMethod, setQQLoginMethod] = useState<'web' | 'cookie' | 'wechat'>('web')
  const [wyLoginMethod, setWyLoginMethod] = useState<'web' | 'cookie'>('web')
  const mounted = useRef(false)
  const checkId = useRef(0)

  useEffect(() => {
    if (!transferring) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setTransferring(false); return true })
    return () => { subscription.remove() }
  }, [transferring])

  const onTransferred = () => {
    invalidateMusicAccountVerification('tx')
    invalidateMusicAccountProfile('tx')
    setConnected(value => ({ ...value, tx: true }))
    setTransferring(false)
    setRevision(value => value + 1)
    notifyMusicAccountChange('tx')
    toast('已导入 QQ 音乐账号')
  }

  const checkConnections = useCallback((force = false) => {
    const id = ++checkId.current
    void Promise.all(PROVIDERS.map(async p => [p, await getMusicAccountProfile(p, force)] as const)).then(results => {
      if (mounted.current && checkId.current == id) {
        setProfiles(Object.fromEntries(results) as Record<MusicAccountProvider, MusicAccountProfile | null>)
        setConnected(prev => {
          const next = Object.fromEntries(results.map(([p, prof]) => [p, prof.connected])) as Record<MusicAccountProvider, boolean>
          for (const p of PROVIDERS) {
            if (prev[p] !== null && prev[p] !== next[p]) notifyMusicAccountChange(p)
          }
          return next
        })
      }
    }).catch(() => {})
  }, [])
  useEffect(() => {
    mounted.current = true
    checkConnections(false)
    void getDailyProvider().then(value => { if (mounted.current) setSelectedDailyProvider(value) })
    return () => { mounted.current = false }
  }, [checkConnections, revision])

  const refreshCurrentStatus = async() => {
    if (refreshingStatus || loggingOut) return
    setRefreshingStatus(true)
    try {
      invalidateMusicAccountVerification(provider)
      invalidateMusicAccountProfile(provider)
      const next = await getMusicAccountProfile(provider, true)
      if (!mounted.current) return
      setProfiles(prev => ({ ...prev, [provider]: next }))
      setConnected(prev => ({ ...prev, [provider]: next.connected }))
      toast(next.connected ? '账号资料已刷新' : '登录状态已失效，请重新登录')
    } catch {
      if (mounted.current) toast('刷新账号状态失败，请稍后重试')
    } finally {
      if (mounted.current) setRefreshingStatus(false)
    }
  }

  const verifyCurrentLoginNow = async() => {
    invalidateMusicAccountVerification(provider)
    invalidateMusicAccountProfile(provider)
    const next = await getMusicAccountProfile(provider, true)
    if (!mounted.current) return
    setProfiles(prev => ({ ...prev, [provider]: next }))
    setConnected(prev => ({ ...prev, [provider]: next.connected }))
    if (next.connected) {
      notifyMusicAccountChange(provider)
      toast(`${next.displayName || providerTitle(provider)} 已连接`)
    } else {
      toast('暂未检测到有效登录态，请先在网页内完成登录')
    }
  }

  const logout = async() => {
    setLoggingOut(true)
    checkId.current++
    try {
      await logoutMusicAccount(provider)
      if (mounted.current) setRevision(value => value + 1)
    } catch {
      if (mounted.current) toast('退出登录失败，请稍后重试')
    } finally {
      if (mounted.current) setLoggingOut(false)
    }
  }

  const reconnect = async() => {
    // 失效 Cookie 仍可能存在；先清除再打开网页，避免轮询将旧会话判成新授权。
    setLoggingOut(true)
    checkId.current++
    try {
      invalidateMusicAccountVerification(provider)
      clearLastKnownMusicAccountProfile(provider)
      if (provider == 'kg' || provider == 'bi') await logoutMusicAccount(provider)
      else await clearProviderCookies(provider)
      notifyMusicAccountChange(provider)
      if (mounted.current) {
        setProfiles(value => ({ ...value, [provider]: null }))
        setConnected(value => ({ ...value, [provider]: false }))
        setRevision(value => value + 1)
      }
    } catch {
      if (mounted.current) toast('清除登录状态失败，请稍后重试')
    } finally {
      if (mounted.current) setLoggingOut(false)
    }
  }

  if (transferring) {
    return (
      <View style={[styles.container, { paddingTop: statusBarHeight, backgroundColor: theme['c-content-background'] }]}>
        <View style={styles.header}>
          <Button style={styles.backBtn} accessibilityLabel={t('back')} onPress={() => { setTransferring(false) }}>
            <Icon name="chevron-left" size={24} color={theme['c-font']} />
          </Button>
          <Text size={16} style={styles.heading}>从电脑连接账号</Text>
          <View style={styles.backBtn} />
        </View>
        <AccountTransfer onConnected={onTransferred} />
      </View>
    )
  }

  const isConnected = Boolean(connected[provider])
  const currentProfile = profiles[provider]
  const vipBg = theme.isDark ? 'rgba(245, 184, 65, 0.20)' : 'rgba(217, 138, 18, 0.14)'
  const vipColor = theme.isDark ? '#fbbf24' : '#b45309'
  const providerTitle = (p: MusicAccountProvider) =>
    t(p == 'bi'
      ? 'setting_music_account_bilibili'
      : p == 'kg'
        ? 'setting_music_account_kugou'
        : p == 'kw'
          ? 'setting_music_account_kuwo'
          : p == 'tx'
            ? 'setting_music_account_qq'
            : 'setting_music_account_netease')

  return (
    <View style={[styles.container, { paddingTop: statusBarHeight, backgroundColor: theme['c-content-background'] }]}>
      <View style={styles.header}>
        <Button style={styles.backBtn} accessibilityLabel={t('back')} onPress={() => { void pop(componentId) }}>
          <Icon accessible={false} name="chevron-left" size={24} color={theme['c-font']} />
        </Button>
        <Text size={17} style={styles.heading}>{t('setting_music_account_title')}</Text>
        <View style={styles.backBtn} />
      </View>

      <View style={styles.providerGrid}>
        {PROVIDERS.map(p => {
          const active = p == provider
          const ok = Boolean(connected[p])
          const prof = profiles[p]
          const hasVip = Boolean(ok && prof?.isVip && prof.vipLabel)
          return (
            <Button
              key={p}
              pressScale={0.97}
              disabled={syncing || loggingOut}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => { setProvider(p) }}
              style={[
                styles.providerCard,
                {
                  backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-raised'],
                  borderColor: active ? theme['q-accent'] : theme['q-outline'],
                },
              ]}
            >
              <SourceLogo source={p} size={22} />
              <Text
                size={12.5}
                numberOfLines={1}
                style={{ fontWeight: active ? '700' : '600' }}
                color={active ? theme['q-accent-text'] : theme['q-text-primary']}
              >
                {providerTitle(p)}
              </Text>
              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: hasVip ? vipColor : ok ? theme['q-accent'] : theme['q-outline'] },
                  ]}
                />
                <Text
                  size={10.5}
                  color={hasVip ? vipColor : ok ? theme['q-accent-text'] : theme['q-text-secondary']}
                  style={hasVip ? { fontWeight: '700' } : undefined}
                  numberOfLines={1}
                >
                  {connected[p] == null ? '检测中' : hasVip ? prof!.vipLabel : t(ok ? 'setting_music_account_connected' : 'setting_music_account_disconnected')}
                </Text>
              </View>
            </Button>
          )
        })}
      </View>

      {isConnected ? (
        <View style={[styles.connectedCard, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          <View style={styles.connectedTop}>
            <View style={styles.connectedInfo}>
              <HeroAvatar provider={provider} avatar={currentProfile?.avatar ?? ''} />
              <View style={styles.connectedTextWrap}>
                <View style={styles.connectedNameRow}>
                  <Text size={15} style={styles.connectedLabel} color={theme['q-text-primary']} numberOfLines={1}>
                    {currentProfile?.displayName ? currentProfile.displayName : providerTitle(provider)}
                  </Text>
                  {currentProfile?.isVip && currentProfile.vipLabel ? (
                    <View style={[styles.vipPill, { backgroundColor: vipBg }]}>
                      <Text size={10.5} color={vipColor} style={{ fontWeight: '700' }} numberOfLines={1}>
                        {currentProfile.vipLabel}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text size={11.5} color={theme['q-text-secondary']} numberOfLines={1}>
                  {currentProfile?.accountHint ? currentProfile.accountHint : `${providerTitle(provider)} · ${t('setting_music_account_connected')}`}
                </Text>
              </View>
            </View>
            <View style={styles.connectedRightActions}>
              <Button
                disabled={refreshingStatus || loggingOut || syncing}
                accessibilityLabel="刷新账号资料"
                style={[styles.iconPill, { borderColor: theme['q-outline'], backgroundColor: theme['q-surface-base'] }]}
                onPress={() => { void refreshCurrentStatus() }}
              >
                {refreshingStatus ? (
                  <ActivityIndicator size="small" color={theme['q-accent']} />
                ) : (
                  <Icon accessible={false} name="available_updates" rawSize={15} color={theme['q-text-secondary']} />
                )}
              </Button>
              <Button
                disabled={loggingOut || syncing}
                style={[styles.logoutPill, { borderColor: theme['q-outline'], backgroundColor: theme['q-surface-base'] }]}
                onPress={() => { void logout().catch(() => { toast(t('music_account_action_failed')) }) }}
              >
                <Text size={11.5} color={theme['q-text-secondary']} style={{ fontWeight: '600' }}>
                  {t('setting_music_account_logout')}
                </Text>
              </Button>
            </View>
          </View>
          <View style={styles.connectedActions}>
            {provider == 'bi' || provider == 'kw' ? (
              <View style={[styles.actionChip, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
                <Text size={11.5} color={theme['q-accent-text']} style={{ fontWeight: '600' }}>
                  {provider == 'bi'
                    ? (currentProfile?.isVip ? '大会员 · 部分视频支持 Hi-Res 音质' : '已连接 · 支持同步公开/私密收藏夹')
                    : '已连接 · 支持将酷我歌单导入到本地歌单'}
                </Text>
              </View>
            ) : (
              <>
                <Button
                  disabled={loggingOut || syncing}
                  accessibilityState={{ selected: dailyProvider == provider }}
                  style={[
                    styles.actionChip,
                    {
                      backgroundColor: dailyProvider == provider ? theme['q-surface-tint'] : theme['q-surface-base'],
                      borderColor: dailyProvider == provider ? theme['q-accent'] : theme['q-outline'],
                    },
                  ]}
                  onPress={() => {
                    void setDailyProvider(provider).then(() => {
                      if (mounted.current) { setSelectedDailyProvider(provider); toast(t('daily_provider_saved')) }
                    }).catch(() => { toast(t('daily_preference_failed')) })
                  }}
                >
                  <Text size={11.5} color={dailyProvider == provider ? theme['q-accent-text'] : theme['q-text-primary']} style={{ fontWeight: '600' }}>
                    {t(dailyProvider == provider ? 'daily_provider_current' : 'daily_provider_use')}
                  </Text>
                </Button>
                <Button
                  disabled={loggingOut || syncing}
                  style={[styles.actionChip, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}
                  onPress={() => { setDailySettings(true) }}
                >
                  <Text size={11.5} color={theme['q-text-secondary']}>
                    {`${t(provider == 'tx' ? 'daily_official_daily' : 'daily_settings')} ›`}
                  </Text>
                </Button>
                {provider == 'tx' ? (
                  <Button
                    disabled={loggingOut || syncing}
                    style={[styles.actionChip, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}
                    onPress={() => { setTransferring(true) }}
                  >
                    <Text size={11.5} color={theme['q-accent-text']}>电脑换号 ›</Text>
                  </Button>
                ) : null}
              </>
            )}
          </View>
        </View>
      ) : null}

      <DailySettings
        visible={dailySettings}
        provider={provider == 'tx' || provider == 'wy' || provider == 'kg' ? provider : 'tx'}
        onClose={() => { setDailySettings(false) }}
        onChanged={checkConnections}
      />

      {isConnected ? (
        <Playlists
          key={`${provider}-${revision}`}
          provider={provider}
          onBusyChange={setSyncing}
          onLogin={() => { void reconnect().catch(() => { toast(t('music_account_action_failed')) }) }}
          onOpenLibrary={() => { void pop(componentId) }}
        />
      ) : (
        <>
          {provider == 'tx' ? (
            <View style={[styles.methodTrack, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
              {([
                { id: 'web', label: '网页 / App 授权' },
                { id: 'cookie', label: 'Cookie 粘贴' },
                { id: 'wechat', label: '电脑微信配对' },
              ] as const).map(item => {
                const active = qqLoginMethod == item.id
                return (
                  <Button
                    key={item.id}
                    ripple={null}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => { setQQLoginMethod(item.id) }}
                    style={[
                      styles.methodBtn,
                      active && { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-accent'], borderWidth: StyleSheet.hairlineWidth },
                    ]}
                  >
                    <Text size={12} numberOfLines={1} style={{ fontWeight: active ? '700' : '500' }} color={active ? theme['q-accent-text'] : theme['q-text-secondary']}>
                      {item.label}
                    </Text>
                  </Button>
                )
              })}
            </View>
          ) : provider == 'wy' ? (
            <View style={[styles.methodTrack, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
              {([
                { id: 'web', label: '网页 / App 授权' },
                { id: 'cookie', label: 'Cookie 粘贴登录' },
              ] as const).map(item => {
                const active = wyLoginMethod == item.id
                return (
                  <Button
                    key={item.id}
                    ripple={null}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => { setWyLoginMethod(item.id) }}
                    style={[
                      styles.methodBtn,
                      active && { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-accent'], borderWidth: StyleSheet.hairlineWidth },
                    ]}
                  >
                    <Text size={12} numberOfLines={1} style={{ fontWeight: active ? '700' : '500' }} color={active ? theme['q-accent-text'] : theme['q-text-secondary']}>
                      {item.label}
                    </Text>
                  </Button>
                )
              })}
            </View>
          ) : null}

          {provider == 'tx' && qqLoginMethod == 'wechat' ? (
            <AccountTransfer onConnected={onTransferred} />
          ) : provider == 'tx' && qqLoginMethod == 'cookie' ? (
            <CookieLogin key={`tx-cookie-${revision}`} provider="tx" onConnected={checkConnections} />
          ) : provider == 'wy' && wyLoginMethod == 'cookie' ? (
            <CookieLogin key={`wy-cookie-${revision}`} provider="wy" onConnected={checkConnections} />
          ) : provider == 'kg' ? (
            <KugouLogin key={revision} onConnected={checkConnections} />
          ) : provider == 'bi' ? (
            <BilibiliLogin key={revision} onConnected={checkConnections} />
          ) : (
            <LoginPage
              key={`${provider}-${revision}-${provider == 'tx' ? qqLoginMethod : wyLoginMethod}`}
              provider={provider}
              initialUrl={LOGIN_URLS[provider]}
              connected={false}
              onConnected={checkConnections}
              onVerifyNow={verifyCurrentLoginNow}
            />
          )}
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', height: 54, paddingHorizontal: 8 },
  heading: { flex: 1, textAlign: 'center', fontWeight: '700' },
  backBtn: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  providerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 10,
    gap: 6,
  },
  providerCard: {
    width: '31%',
    flexGrow: 1,
    minWidth: 0,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  connectedCard: {
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 9,
  },
  connectedTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  connectedInfo: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  heroAvatarWrap: {
    width: 44,
    height: 44,
    position: 'relative',
  },
  heroAvatarImg: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
  },
  heroAvatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroAvatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectedTextWrap: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  connectedNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  connectedLabel: {
    fontWeight: '700',
    flexShrink: 1,
  },
  vipPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 9,
  },
  connectedRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconPill: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutPill: {
    minHeight: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectedActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  actionChip: {
    minHeight: 32,
    paddingHorizontal: 11,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  methodTrack: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 3,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  methodBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
})
