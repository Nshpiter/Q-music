import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import SourceLogo from '@/components/SourceLogo'
import Text from '@/components/common/Text'
import Button from '@/components/common/Button'
import { useTheme } from '@/store/theme/hook'
import { useI18n, type Message } from '@/lang'
import { addQQFavoriteSong } from '@/core/musicAccount/qqFavorite'
import { addNeteaseFavoriteSong } from '@/core/musicAccount/neteaseFavorite'
import { createKugouFavoriteAction } from '@/core/musicAccount/kugouFavorite'
import type { KugouFavoriteResult } from '@/utils/kugouFavorite'
import { useKugouVerification } from './useKugouVerification'
import { syncQQFavorites } from '@/core/musicAccount/autoSync'
import type { QQFavoriteResult } from '@/types/qqFavorite'
import PlaylistDestination from './PlaylistDestination'

export default ({ musicInfo, disabled, onBusy, onLogin }: {
  musicInfo: LX.Music.MusicInfo
  disabled: boolean
  onBusy: (busy: boolean) => void
  onLogin: (provider: 'tx' | 'wy' | 'kg') => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const [result, setResult] = useState<QQFavoriteResult | KugouFavoriteResult>()
  const { present, dialog } = useKugouVerification()
  const addKugouFavoriteSong = useMemo(() => createKugouFavoriteAction(present), [present])
  const [working, setWorking] = useState(false)
  // 空字符串是明确选择“我喜欢”；自建目标失效必须重新选择。
  const [playlistId, setPlaylistId] = useState<string | null>('')
  const [loadingTargets, setLoadingTargets] = useState(false)
  const refreshing = useRef(false)
  const results = useRef(new Map<string, QQFavoriteResult | KugouFavoriteResult | undefined>())
  const [syncMessage, setSyncMessage] = useState<keyof Message>()
  const syncRevision = useRef(0)
  const mounted = useRef(true)
  const running = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const provider = musicInfo.source == 'wy' ? 'wy' : musicInfo.source == 'kg' ? 'kg' : 'tx'
  const prefix = provider == 'wy' ? 'wy_favorite' : provider == 'kg' ? 'kg_favorite' : 'qq_favorite'
  const supported = musicInfo.source == 'kg' ? /^[a-f0-9]{32}$/i.test(String(musicInfo.meta.hash)) : musicInfo.source == 'wy' ? /^[1-9]\d*$/.test(String(musicInfo.meta.songId)) : musicInfo.source == 'tx' && /^[a-zA-Z0-9]{1,64}$/.test(String(musicInfo.meta.songId))
  const checking = result?.status == 'unknown' || result?.status == 'unconfirmed' || result?.status == 'verification_expired'
  const needsVerify = provider == 'kg' && !!result?.status.startsWith('verification_') && result.status != 'verification_expired' && result.status != 'verification_unsupported'
  const needsLogin = result?.status == 'login_required' || result?.status == 'verification_unsupported'
  const actionLabel: keyof Message = working ? `${prefix}_working` : result?.status == 'added' ? 'favorite_action_added' : needsLogin ? `${prefix}_login` : needsVerify ? 'kg_favorite_verify' : checking ? `${prefix}_check` : 'favorite_action_add'
  const buttonLabel: keyof Message = working ? 'favorite_action_working' : needsLogin ? 'favorite_action_login' : needsVerify ? 'favorite_action_verify' : checking ? 'favorite_action_check' : 'favorite_action_add'
  const selectTarget = (id: string | null) => {
    if (id == null) {
      results.current.clear()
      syncRevision.current++
      setSyncMessage(undefined)
    } else if (playlistId != null) results.current.set(playlistId, result)
    setPlaylistId(id)
    setResult(id == null ? undefined : results.current.get(id))
  }
  const submitDisabled = disabled || working || !supported || loadingTargets || playlistId == null
  const submit = async() => {
    if (running.current || refreshing.current || submitDisabled || result?.status == 'added') return
    if (needsLogin) { onLogin(provider); return }
    running.current = true
    setWorking(true)
    onBusy(true)
    try {
      const next = await (musicInfo.source == 'kg'
        ? addKugouFavoriteSong({ hash: musicInfo.meta.hash, name: [musicInfo.singer, musicInfo.name].filter(Boolean).join(' - '), albumId: musicInfo.meta.albumId === '' ? undefined : musicInfo.meta.albumId, playlistId: playlistId || undefined, action: needsVerify ? 'verify' : checking ? 'check' : 'add' })
        : provider == 'wy'
          ? addNeteaseFavoriteSong({ songId: String(musicInfo.meta.songId), playlistId: playlistId || undefined, action: checking ? 'check' : 'add' })
          : addQQFavoriteSong({ songMid: String(musicInfo.meta.songId), playlistId: playlistId || undefined, action: checking ? 'check' : 'add' }))
      if (!mounted.current) return
      if (next.status == 'account_changed') selectTarget(null)
      setResult(checking && next.status == 'unavailable' ? { ...next, status: 'unknown' } : next)
      const qqResult = next as QQFavoriteResult
      if (provider == 'tx' && !playlistId && next.status == 'added' && qqResult.owner && qqResult.accountId) {
        const request = ++syncRevision.current
        const updateSync = (value: keyof Message) => {
          if (mounted.current && request == syncRevision.current) setSyncMessage(value)
        }
        updateSync('list_sync_favorite_pending')
        void syncQQFavorites(qqResult.owner, qqResult.accountId).then(sync => {
          updateSync(sync.failed ? 'list_sync_favorite_failed' : sync.total ? 'list_sync_favorite_done' : 'list_sync_favorite_unlinked')
        }).catch(() => { updateSync('list_sync_favorite_failed') })
      }
    } catch { if (mounted.current) setResult({ status: 'unknown' }) } finally {
      running.current = false
      if (mounted.current) { setWorking(false); onBusy(false) }
    }
  }
  if (!['tx', 'wy', 'kg'].includes(musicInfo.source)) return null
  return <View style={{ marginHorizontal: 16, marginTop: 12, marginBottom: 8 }}>
    <Text size={11.5} color={theme['q-text-secondary']} style={{ marginBottom: 8, paddingHorizontal: 2, fontWeight: '600', letterSpacing: 0.2 }}>{t('favorite_platform_section')}</Text>
    <View style={{ padding: 14, borderRadius: 16, backgroundColor: theme['q-surface-raised'], borderWidth: StyleSheet.hairlineWidth, borderColor: theme['q-outline'], gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
        <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: theme['q-surface-base'], borderWidth: StyleSheet.hairlineWidth, borderColor: theme['q-outline'], alignItems: 'center', justifyContent: 'center' }}>
          <SourceLogo source={provider} size={22} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text size={14} color={theme['q-text-primary']} style={{ fontWeight: '600' }}>{t('favorite_destination_title')}</Text>
          <Text size={11} color={theme['q-text-secondary']} style={{ lineHeight: 16 }}>{t('favorite_destination_hint')}</Text>
        </View>
      {result?.status == 'added' ? <View accessible accessibilityLabel={t(actionLabel)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, backgroundColor: theme['q-surface-tint'], borderWidth: StyleSheet.hairlineWidth, borderColor: theme['q-outline'] }}>
        <Icon accessible={false} name="check" rawSize={13} color={theme['q-accent-text']} /><Text size={11.5} style={{ fontWeight: '600' }} color={theme['q-accent-text']}>{t('favorite_action_added')}</Text>
      </View> : <Button pressScale={0.96} accessibilityLabel={t(actionLabel)} accessibilityState={{ busy: working }} disabled={submitDisabled} onPress={() => { void submit() }} style={{ minHeight: 38, maxWidth: 112, flexDirection: 'row', gap: 6, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 13, borderRadius: 11, backgroundColor: theme['q-surface-tint'], borderWidth: StyleSheet.hairlineWidth, borderColor: theme['q-outline'] }}>
        {working ? <ActivityIndicator size="small" color={theme['q-accent-text']} /> : null}
        <Text size={12} color={theme['q-accent-text']} style={{ flexShrink: 1, textAlign: 'center', fontWeight: '600' }}>{t(buttonLabel)}</Text>
      </Button>
      }
      </View>
      <PlaylistDestination provider={provider} selected={playlistId} disabled={disabled || working} onLogin={() => { onLogin(provider) }} onSelect={selectTarget} loading={loadingTargets} onLoading={value => {
        refreshing.current = value
        setLoadingTargets(value)
      }} />
      {result != null || !supported ? <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme['q-outline'], paddingTop: 10 }}>
        <Text size={11.5} accessibilityLiveRegion="polite" style={{ lineHeight: 17 }} color={theme['q-text-secondary']}>{t(result ? `${['added', 'unconfirmed', 'not_found'].includes(result.status) ? 'favorite_destination' : result.status.startsWith('verification_') ? 'kg_favorite' : prefix}_${result.status}` as keyof Message : `${prefix}_supported`)}{result?.code != null ? ` ${t(`${prefix}_error_code`, { code: result.code })}` : ''}</Text>
        {playlistId === '' && syncMessage ? <Text size={11} accessibilityLiveRegion="polite" style={{ lineHeight: 16, marginTop: 5 }} color={theme['q-text-secondary']}>{t(syncMessage)}</Text> : null}
      </View> : null}
    </View>
    {dialog}
  </View>
}
