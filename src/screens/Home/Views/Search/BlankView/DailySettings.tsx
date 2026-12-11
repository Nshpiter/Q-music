import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import BottomSheet from '@/components/common/BottomSheet'
import Text from '@/components/common/Text'
import Button from '@/components/common/Button'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import {
  clearQQDailyKey,
  getQQDailyKeyStatus,
  saveQQDailyKey,
  verifyQQDailyKeyStatus,
  type QQDailyKeyVerification,
} from '@/core/musicAccount/daily'
import type { MusicAccountProvider } from '@/core/musicAccount'
import LoginPage from '@/screens/MusicAccount/LoginPage'
import { extractQQDailyKey, QQ_DAILY_PAGE } from '@/core/musicAccount/dailyAuthorization'

const noop = () => {}

const EMPTY_VERIFICATION: QQDailyKeyVerification = {
  configured: false,
  available: true,
  verified: false,
  songCount: 0,
  checkedAt: 0,
  reason: '',
}

const formatCheckedTime = (ts: number) => {
  if (!ts) return ''
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

const maskDailyKey = (value: string) => {
  if (value.length <= 18) return value
  return `${value.slice(0, 10)}…${value.slice(-6)}`
}

export default ({ visible, provider, onClose, onChanged, onLogin }: {
  visible: boolean
  provider: MusicAccountProvider
  onClose: () => void
  onChanged: () => void
  onLogin?: () => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const [status, setStatus] = useState<QQDailyKeyVerification>(EMPTY_VERIFICATION)
  const [checking, setChecking] = useState(false)
  const [clipboardKey, setClipboardKey] = useState('')
  const [authorizing, setAuthorizing] = useState(false)
  const [manual, setManual] = useState(false)
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const busy = useRef(false)
  const alive = useRef(true)
  const loginAfterClose = useRef(false)
  const request = useRef<AbortController>()
  const verifyRequest = useRef<AbortController>()

  const runLiveVerify = useCallback(async(force: boolean) => {
    verifyRequest.current?.abort()
    const controller = new AbortController()
    verifyRequest.current = controller
    setChecking(true)
    try {
      const next = await verifyQQDailyKeyStatus(force, controller.signal)
      if (!alive.current || controller.signal.aborted || verifyRequest.current != controller) return
      setStatus(next)
    } catch {
      // 取消或瞬时异常保持现有状态
    } finally {
      if (verifyRequest.current == controller && alive.current) setChecking(false)
    }
  }, [])

  useEffect(() => {
    if (!visible) return
    let active = true
    alive.current = true
    setAuthorizing(false)
    setManual(false)
    setKey('')
    setNotice('')
    setSaving(false)
    setClipboardKey('')

    if (provider == 'tx') {
      void getQQDailyKeyStatus().then(base => {
        if (!active) return
        setStatus(prev => ({
          ...EMPTY_VERIFICATION,
          configured: base.configured,
          available: base.available,
          verified: prev.configured && base.configured ? prev.verified : false,
          songCount: prev.configured && base.configured ? prev.songCount : 0,
          checkedAt: prev.configured && base.configured ? prev.checkedAt : 0,
        }))
        if (base.configured && base.available) {
          void runLiveVerify(false)
        } else {
          setChecking(false)
        }
      }).catch(() => {
        if (active) {
          setStatus({ ...EMPTY_VERIFICATION, available: false })
          setChecking(false)
        }
      })

      void Clipboard.getString().then(text => {
        if (!active) return
        const found = extractQQDailyKey(String(text || ''))
        if (found) setClipboardKey(found)
      }).catch(() => {})
    }

    return () => {
      active = false
      alive.current = false
      request.current?.abort()
      request.current = undefined
      verifyRequest.current?.abort()
      verifyRequest.current = undefined
      busy.current = false
    }
  }, [provider, runLiveVerify, visible])

  const save = useCallback(async(value: string) => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setNotice('')
    const controller = new AbortController()
    request.current = controller
    try {
      await saveQQDailyKey(value, controller.signal)
      if (!alive.current || controller.signal.aborted || request.current != controller) return
      const verified = await verifyQQDailyKeyStatus(false, controller.signal).catch(() => ({
        configured: true,
        available: true,
        verified: true,
        songCount: 0,
        checkedAt: Date.now(),
        reason: '' as const,
      }))
      if (!alive.current || controller.signal.aborted || request.current != controller) return
      setKey('')
      setClipboardKey('')
      setAuthorizing(false)
      setManual(false)
      setStatus(verified)
      setNotice(
        verified.verified && verified.songCount > 0
          ? `${t('daily_key_saved')} · 已验证可获取 ${verified.songCount} 首官方日推`
          : t('daily_key_saved'),
      )
      onChanged()
    } catch (error) {
      if (!alive.current || controller.signal.aborted || request.current != controller) return
      const reason = error instanceof Error ? error.message : ''
      setNotice(t(reason == 'login_required' || reason == 'account_changed' ? 'daily_login_needed' : reason == 'credential_storage' ? 'daily_key_storage' : reason == 'invalid_key' ? 'daily_key_invalid' : 'daily_key_unavailable'))
    } finally {
      if (request.current == controller) {
        busy.current = false
        if (alive.current) setSaving(false)
      }
    }
  }, [onChanged, t])

  const pasteFromClipboardNow = async() => {
    try {
      const text = await Clipboard.getString()
      const found = extractQQDailyKey(String(text || ''))
      if (!found) {
        setNotice('剪贴板中未检测到 qmk- 开头的日推 Key，请先在页面内点击「复制」按钮。')
        return
      }
      await save(found)
    } catch {
      setNotice('读取剪贴板失败，请改用下方手动粘贴。')
    }
  }

  const close = () => {
    request.current?.abort()
    request.current = undefined
    busy.current = false
    if (authorizing) { setAuthorizing(false); setSaving(false) } else onClose()
  }
  const dismiss = () => {
    request.current?.abort()
    request.current = undefined
    verifyRequest.current?.abort()
    verifyRequest.current = undefined
    busy.current = false
    onClose()
  }

  const isOk = status.configured && status.verified
  const isInvalid = status.configured && !checking && (status.reason == 'invalid_key' || status.reason == 'login_required')
  const badgeBg = isOk
    ? (theme.isDark ? 'rgba(46, 196, 122, 0.18)' : 'rgba(22, 163, 74, 0.12)')
    : isInvalid
      ? (theme.isDark ? 'rgba(239, 68, 68, 0.18)' : 'rgba(220, 38, 38, 0.12)')
      : theme['q-surface-base']
  const badgeColor = isOk
    ? (theme.isDark ? '#4ade80' : '#15803d')
    : isInvalid
      ? (theme.isDark ? '#f87171' : '#b91c1c')
      : theme['q-text-secondary']
  let badgeLabel = '待验证'
  if (checking) badgeLabel = '校验中…'
  else if (!status.configured) badgeLabel = t('daily_key_disabled')
  else if (status.verified) badgeLabel = '已验证生效'
  else if (status.reason == 'invalid_key') badgeLabel = 'Key 已失效'
  else if (status.reason == 'login_required') badgeLabel = '需重登账号'

  let verifyDetailText = '本次暂未连通官方校验接口，可点击右侧重试。'
  if (checking) verifyDetailText = '正在请求 QQ 音乐官方日推接口校验当前 Key…'
  else if (status.verified) verifyDetailText = `今日可获取 ${status.songCount || 30} 首官方专属日推${status.checkedAt ? `（${formatCheckedTime(status.checkedAt)} 已校验）` : ''}`
  else if (status.reason == 'invalid_key') verifyDetailText = '当前 Key 已被官方拒绝或已过期，请点击下方重新授权获取。'
  else if (status.reason == 'login_required') verifyDetailText = 'QQ 音乐账号登录态已失效，请先重新登录账号后再校验。'

  return <BottomSheet visible={visible} onClose={dismiss} onBack={close} onClosed={() => {
    if (loginAfterClose.current) { loginAfterClose.current = false; requestAnimationFrame(() => { onLogin?.() }) }
  }} maxHeight={720} testID="daily-settings-sheet">
    <View style={[styles.container, { backgroundColor: theme['c-content-background'] }]}>
      <View style={styles.header}>
        <Button accessibilityLabel={t('back')} style={styles.icon} onPress={close}><Icon name="chevron-left" size={24} color={theme['q-text-primary']} /></Button>
        <Text size={17} style={styles.title}>{t(authorizing ? 'daily_key_authorize' : 'daily_settings')}</Text>
        {authorizing ? (
          <Button
            disabled={saving}
            onPress={() => { void pasteFromClipboardNow() }}
            style={[styles.headerAction, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}
          >
            <Text size={11.5} color={theme['q-accent-text']} style={{ fontWeight: '700' }}>读剪贴板</Text>
          </Button>
        ) : <View style={styles.icon} />}
      </View>
      {notice ? <Text accessibilityLiveRegion="polite" size={12} color={theme['q-accent-text']} style={styles.notice}>{notice}</Text> : null}
      {saving ? <View style={styles.busy}><ActivityIndicator color={theme['q-accent']} /><Text size={12}>{t('daily_key_saving')}</Text></View> : null}
      {authorizing ? (
        <View style={styles.authBody}>
          <View style={[styles.authBanner, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
            <Text size={11.5} color={theme['q-text-secondary']} style={styles.authBannerText}>
              之前已生成过 Key？打开页面后会自动检测；若页面仅展示「复制」按钮，点一下复制即可自动识别并绑定。
            </Text>
          </View>
          <LoginPage provider="tx" initialUrl={QQ_DAILY_PAGE} connected={false} onConnected={noop} onDailyKey={value => { void save(value) }} />
        </View>
      ) : <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text size={22} style={styles.heading}>{t(provider == 'tx' ? 'setting_music_account_qq' : provider == 'kg' ? 'setting_music_account_kugou' : 'setting_music_account_netease')}</Text>
        <Text size={13} color={theme['q-text-secondary']} style={styles.description}>{t(provider == 'tx' ? 'daily_qq_explanation' : provider == 'kg' ? 'daily_kg_explanation' : 'daily_wy_explanation')}</Text>
        {onLogin ? <Button style={[styles.button, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => { loginAfterClose.current = true; onClose() }}><Text color={theme['q-accent-text']}>{t('daily_manage_account')}</Text><Icon name="chevron-right" size={18} color={theme['q-accent-text']} /></Button> : null}
        {provider == 'tx' ? <View style={[styles.card, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          <View style={styles.row}>
            <Text size={17} style={styles.heading}>{t('daily_official_daily')}</Text>
            <View style={[styles.statusPill, { backgroundColor: badgeBg }]}>
              {checking ? <ActivityIndicator size="small" color={theme['q-accent']} /> : null}
              <Text size={11.5} color={badgeColor} style={{ fontWeight: '700' }}>{badgeLabel}</Text>
            </View>
          </View>

          {status.configured ? (
            <View style={[styles.verifyBox, { backgroundColor: theme['q-surface-base'], borderColor: isInvalid ? badgeColor : theme['q-outline'] }]}>
              <Text size={12} color={isInvalid ? badgeColor : theme['q-text-primary']} style={styles.verifyText}>
                {verifyDetailText}
              </Text>
              <Button
                disabled={checking || saving}
                onPress={() => { void runLiveVerify(true) }}
                style={[styles.verifyNowBtn, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}
              >
                <Text size={11.5} color={theme['q-accent-text']} style={{ fontWeight: '700' }}>
                  {checking ? '校验中' : '立即验证'}
                </Text>
              </Button>
            </View>
          ) : null}

          {clipboardKey && (!status.configured || !status.verified) && status.available ? (
            <View style={[styles.clipBanner, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-accent'] }]}>
              <View style={styles.clipTextWrap}>
                <Text size={12.5} color={theme['q-accent-text']} style={{ fontWeight: '700' }}>检测到剪贴板中的日推 Key</Text>
                <Text size={11} color={theme['q-text-secondary']} numberOfLines={1}>{maskDailyKey(clipboardKey)}</Text>
              </View>
              <Button
                disabled={saving}
                onPress={() => { void save(clipboardKey) }}
                style={[styles.clipApplyBtn, { backgroundColor: theme['q-accent'] }]}
              >
                <Text size={12} color={theme['q-on-accent']} style={{ fontWeight: '700' }}>一键启用</Text>
              </Button>
            </View>
          ) : null}

          <Text size={12} color={theme['q-text-secondary']} style={styles.description}>{t('daily_key_description')}</Text>
          {!status.available ? <Text size={12} style={styles.description}>{t('daily_key_storage')}</Text> : null}
          <Button disabled={saving || !status.available} style={[styles.button, { backgroundColor: theme['q-accent'] }]} onPress={() => { setAuthorizing(true); setNotice('') }}><Text color={theme['q-on-accent']}>{t('daily_key_authorize')}</Text></Button>
          <Button disabled={saving} style={styles.link} onPress={() => { setManual(value => !value) }}><Text size={12} color={theme['q-text-secondary']}>{t('daily_key_manual')}</Text></Button>
          {manual ? <View style={styles.manual}>
            <TextInput secureTextEntry autoCapitalize="none" autoCorrect={false} value={key} onChangeText={setKey} placeholder="qmk-…" accessibilityLabel={t('daily_key_input')} placeholderTextColor={theme['q-text-secondary']} style={[styles.input, { color: theme['q-text-primary'], borderColor: theme['q-outline'] }]} />
            <Button disabled={saving || !key.trim() || !status.available} style={[styles.button, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => { void save(key) }}><Text color={theme['q-accent-text']}>{t('daily_key_save')}</Text></Button>
          </View> : null}
          {status.configured ? <Button disabled={saving} style={styles.link} onPress={() => {
            void clearQQDailyKey().then(() => {
              if (alive.current) {
                setStatus({ ...EMPTY_VERIFICATION, available: status.available })
                setNotice('')
                onChanged()
              }
            }).catch(() => { if (alive.current) setNotice(t('daily_key_storage')) })
          }}><Text size={12} color={theme['q-text-secondary']}>{t('daily_key_disable')}</Text></Button> : null}
        </View> : null}
        <Text size={12} color={theme['q-text-secondary']} style={styles.description}>{t('daily_fallback_explanation')}</Text>
      </ScrollView>}
    </View>
  </BottomSheet>
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8 },
  icon: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerAction: { minHeight: 32, paddingHorizontal: 10, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  title: { flex: 1, textAlign: 'center', fontWeight: '600' },
  authBody: { flex: 1 },
  authBanner: { marginHorizontal: 12, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  authBannerText: { lineHeight: 17 },
  content: { padding: 20, gap: 12, paddingBottom: 40 },
  heading: { fontWeight: '700' },
  description: { lineHeight: 21 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 22, padding: 18, gap: 12, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  verifyBox: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  verifyText: { flex: 1, lineHeight: 18 },
  verifyNowBtn: { minHeight: 30, paddingHorizontal: 10, borderRadius: 15, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  clipBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  clipTextWrap: { flex: 1, minWidth: 0, gap: 2 },
  clipApplyBtn: { minHeight: 32, paddingHorizontal: 12, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  button: { minHeight: 48, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  link: { minHeight: 40, justifyContent: 'center', alignItems: 'center' },
  manual: { gap: 10 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12 },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 10 },
  notice: { paddingHorizontal: 20, paddingVertical: 8, lineHeight: 19 },
})
