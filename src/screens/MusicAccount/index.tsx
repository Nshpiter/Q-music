import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Image, StyleSheet, useWindowDimensions, View } from 'react-native'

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
import { getKuwoLoginStage } from '@/core/musicAccount/cookies'
import Playlists from './Playlists'
import KugouLogin from './KugouLogin'
import BilibiliLogin from './BilibiliLogin'
import LoginPage from './LoginPage'
import AccountTransfer from './AccountTransfer'
import CookieLogin from './CookieLogin'
import DailySettings from '@/screens/Home/Views/Search/BlankView/DailySettings'
import { ACCOUNT_PROVIDERS } from '@/screens/Home/Views/AccountLogos'
import { getDailyProvider, setDailyProvider, type DailyProvider } from '@/core/musicAccount/daily'
import { toast } from '@/utils/tools'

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
  const { width, fontScale } = useWindowDimensions()
  const shortNames = width / Math.max(1, fontScale) < 420
  const [provider, setProvider] = useState<MusicAccountProvider>(initialProvider)
  const [profiles, setProfiles] = useState<Record<MusicAccountProvider, MusicAccountProfile | null>>({ tx: null, wy: null, kg: null, bi: null, kw: null })
  const [refreshingStatus, setRefreshingStatus] = useState(false)
  const [kuwoLoginOpen, setKuwoLoginOpen] = useState(false)
  const [dailyProvider, setSelectedDailyProvider] = useState<DailyProvider>('tx')
  const [dailySettings, setDailySettings] = useState(false)
  const [transferring, setTransferring] = useState(false)
  const [revision, setRevision] = useState(0)
  const [loggingOut, setLoggingOut] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [qqLoginMethod, setQQLoginMethod] = useState<'web' | 'cookie' | 'wechat'>('web')
  const [wyLoginMethod, setWyLoginMethod] = useState<'web' | 'cookie'>('web')
  const mounted = useRef(false)
  const pendingChecks = useRef(new Map<MusicAccountProvider, symbol>())
  const previousStatus = useRef(new Map<MusicAccountProvider, boolean>())

  useEffect(() => {
    if (!transferring) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setTransferring(false); return true })
    return () => { subscription.remove() }
  }, [transferring])

  const onTransferred = () => {
    invalidateMusicAccountVerification('tx')
    invalidateMusicAccountProfile('tx')
    pendingChecks.current.delete('tx')
    previousStatus.current.set('tx', true)
    setTransferring(false)
    setRevision(value => value + 1)
    notifyMusicAccountChange('tx')
    toast('已导入 QQ 音乐账号')
  }

  // 登录页会定时检查，按平台合并并发请求，避免较慢的平台拖住全部账号。
  const checkProfile = useCallback(async(p: MusicAccountProvider, force = false) => {
    const pending = pendingChecks.current
    if (!force && pending.has(p)) return
    const token = Symbol('account-check')
    pending.set(p, token)
    try {
      const next = await getMusicAccountProfile(p, force)
      if (!mounted.current || pending.get(p) !== token) return
      if (p == 'kw') {
        // 回调可能分多次写入。已打开的授权页不能被中途一次失败的探测卸载。
        if (next.connected) setKuwoLoginOpen(false)
        else if (!next.issue) setKuwoLoginOpen(true)
      }
      setProfiles(prev => ({ ...prev, [p]: next }))
      const previous = previousStatus.current.get(p)
      previousStatus.current.set(p, next.connected)
      if (previous != null && previous !== next.connected) notifyMusicAccountChange(p)
      return next
    } finally {
      if (pending.get(p) === token) pending.delete(p)
    }
  }, [])
  const checkConnections = useCallback(() => { void checkProfile(provider) }, [checkProfile, provider])
  useEffect(() => {
    mounted.current = true
    const pending = pendingChecks.current
    for (const p of ACCOUNT_PROVIDERS) void checkProfile(p)
    void getDailyProvider().then(value => { if (mounted.current) setSelectedDailyProvider(value) })
    return () => { mounted.current = false; pending.clear() }
  }, [checkProfile, revision])

  const refreshCurrentStatus = async() => {
    if (refreshingStatus || loggingOut) return
    setRefreshingStatus(true)
    try {
      invalidateMusicAccountVerification(provider)
      invalidateMusicAccountProfile(provider)
      const next = await checkProfile(provider, true)
      if (!next) return
      toast(next.connected ? '账号资料已刷新' : next.issue == 'unavailable' ? t('music_account_verify_unavailable') : '登录状态已失效，请重新登录')
    } catch {
      if (mounted.current) toast('刷新账号状态失败，请稍后重试')
    } finally {
      if (mounted.current) setRefreshingStatus(false)
    }
  }

  const verifyCurrentLoginNow = async() => {
    invalidateMusicAccountVerification(provider)
    invalidateMusicAccountProfile(provider)
    const next = await checkProfile(provider, true)
    if (!next) return
    if (next.connected) {
      toast(next.webOnly ? t('music_account_kw_web_hint') : `${next.displayName || providerTitle(provider)} 已连接`)
    } else if (provider == 'kw') {
      if (next.issue) {
        toast(t(next.issue == 'expired' ? 'account_lists_login_expired' : 'music_account_verify_unavailable'))
        return
      }
      const stage = await getKuwoLoginStage().catch(() => 'verifying')
      if (mounted.current) toast(t(stage == 'site_only' ? 'music_account_kw_site_only' : stage == 'waiting' ? 'music_account_kw_waiting' : 'music_account_verify_unavailable'))
    } else {
      toast(next.issue == 'unavailable' ? t('music_account_verify_unavailable') : '暂未检测到有效登录态，请先在网页内完成登录')
    }
  }

  const logout = async() => {
    setLoggingOut(true)
    pendingChecks.current.delete(provider)
    try {
      await logoutMusicAccount(provider)
      if (mounted.current) {
        previousStatus.current.set(provider, false)
        setProfiles(value => ({ ...value, [provider]: null }))
        setRevision(value => value + 1)
      }
    } catch {
      if (mounted.current) toast('退出登录失败，请稍后重试')
    } finally {
      if (mounted.current) setLoggingOut(false)
    }
  }

  const reconnect = async() => {
    // 失效 Cookie 仍可能存在；先清除再打开网页，避免轮询将旧会话判成新授权。
    setLoggingOut(true)
    pendingChecks.current.delete(provider)
    try {
      invalidateMusicAccountVerification(provider)
      clearLastKnownMusicAccountProfile(provider)
      if (provider == 'kg' || provider == 'bi' || provider == 'kw') await logoutMusicAccount(provider)
      else {
        await clearProviderCookies(provider)
        notifyMusicAccountChange(provider)
      }
      if (mounted.current) {
        setProfiles(value => ({ ...value, [provider]: null }))
        previousStatus.current.set(provider, false)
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

  const currentProfile = profiles[provider]
  const isConnected = Boolean(currentProfile?.connected)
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
        {ACCOUNT_PROVIDERS.map(p => {
          const active = p == provider
          const prof = profiles[p]
          const ok = Boolean(prof?.connected)
          const hasVip = Boolean(ok && prof?.isVip && prof.vipLabel)
          const status = !prof ? '检测中' : hasVip ? prof.vipLabel : t(prof.webOnly ? 'music_account_kw_web' : prof.issue == 'unavailable' ? 'music_account_unverified' : ok ? 'setting_music_account_connected' : 'setting_music_account_disconnected')
          return (
            <Button
              key={p}
              pressScale={0.97}
              disabled={syncing || loggingOut}
              accessibilityRole="tab"
              accessibilityLabel={`${providerTitle(p)} · ${status}`}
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
                adjustsFontSizeToFit
                numberOfLines={1}
                style={{ maxWidth: '100%', fontWeight: active ? '700' : '600' }}
                color={active ? theme['q-accent-text'] : theme['q-text-primary']}
              >
                {shortNames ? t(`playlist_group_${p}`) : providerTitle(p)}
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
                  style={{ flexShrink: 1, fontWeight: hasVip ? '700' : '400' }}
                  adjustsFontSizeToFit
                  numberOfLines={1}
                >
                  {status}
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
                    : t(currentProfile?.webOnly ? 'music_account_kw_web_hint' : 'music_account_kuwo_connected')}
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
          key={`${provider}-${revision}-${currentProfile?.webOnly ? 'web' : 'account'}`}
          provider={provider}
          onBusyChange={setSyncing}
          onLogin={() => { void reconnect().catch(() => { toast(t('music_account_action_failed')) }) }}
          onOpenLibrary={() => { void pop(componentId) }}
        />
      ) : provider == 'kw' && !currentProfile ? (
        <ActivityIndicator style={styles.accountStatus} color={theme['q-accent']} />
      ) : provider == 'kw' && currentProfile?.issue && !kuwoLoginOpen ? (
        <View style={styles.accountStatus}>
          <Text color={theme['q-text-secondary']} size={14}>
            {t(currentProfile.issue == 'expired' ? 'account_lists_login_expired' : 'music_account_verify_unavailable')}
          </Text>
          <View style={styles.connectedActions}>
            <Button disabled={loggingOut || refreshingStatus} style={[styles.actionChip, { borderColor: theme['q-outline'] }]} onPress={() => { void refreshCurrentStatus() }}>
              {refreshingStatus ? <ActivityIndicator size="small" color={theme['q-accent']} /> : <Text size={13}>{t('list_retry')}</Text>}
            </Button>
            <Button disabled={loggingOut || refreshingStatus} style={[styles.actionChip, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]} onPress={() => { void reconnect() }}>
              <Text size={13} color={theme['q-accent-text']}>{t('account_lists_relogin')}</Text>
            </Button>
          </View>
        </View>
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

          {provider == 'kw' && currentProfile?.issue ? (
            <View style={styles.kuwoNotice}>
              <Text accessibilityLiveRegion="polite" size={12} style={{ flex: 1 }} color={theme['q-text-secondary']}>
                {t(currentProfile.issue == 'expired' ? 'account_lists_login_expired' : 'music_account_verify_unavailable')}
              </Text>
              <Button disabled={loggingOut} onPress={() => { void reconnect() }} style={styles.kuwoRetry}>
                <Text size={12} color={theme['q-accent-text']}>{t('account_lists_relogin')}</Text>
              </Button>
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
  accountStatus: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 16 },
  kuwoNotice: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 14, gap: 6 },
  kuwoRetry: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 6 },
  providerGrid: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    paddingTop: 4,
    paddingBottom: 10,
    gap: 4,
  },
  providerCard: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 10,
    paddingHorizontal: 3,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  statusRow: {
    maxWidth: '100%',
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
