import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Keyboard, NativeModules, ScrollView, StyleSheet, View } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import Button from '@/components/common/Button'
import Input from '@/components/common/Input'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import {
  clearProviderCookies,
  invalidateMusicAccountProfile,
  invalidateMusicAccountVerification,
  notifyMusicAccountChange,
  verifyProviderCookies,
} from '@/core/musicAccount'
import { getProviderCookies, getQQCredentials, isNeteaseLoginCookieValid, isQQLoginCookieValid } from '@/core/musicAccount/cookies'
import { clearDailyCache } from '@/core/musicAccount/daily'

const ATTR_NAMES = new Set(['path', 'domain', 'expires', 'max-age', 'secure', 'httponly', 'samesite', 'priority'])

const QQ_KNOWN_KEYS = new Set([
  'qqmusic_key',
  'qm_keyst',
  'musickey',
  'qqmusic_uin',
  'musicid',
  'login_type',
  'wxuin',
  'uin',
  'skey',
  'p_skey',
  'lskey',
  'p_lskey',
])

const normalizeCookieKey = (rawKey: string, provider: 'tx' | 'wy'): string => {
  const key = rawKey.trim()
  const lower = key.toLowerCase()
  if (provider == 'tx' && QQ_KNOWN_KEYS.has(lower)) return lower
  if (provider == 'wy') {
    if (lower == 'music_u') return 'MUSIC_U'
    if (lower == '__csrf' || lower == 'csrf') return '__csrf'
    if (lower == 'nmtid') return 'NMTID'
  }
  return key
}

const hasControlChars = (text: string) => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if ((code < 32 && code != 9 && code != 10 && code != 13) || code == 127) return true
  }
  return false
}

const sanitizeCookiePairs = (raw: string, provider: 'tx' | 'wy'): Record<string, string> => {
  const trimmed = raw.trim()
  if (!trimmed || hasControlChars(trimmed)) {
    throw new Error('invalid_format')
  }
  const pairs: Record<string, string> = {}

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error('invalid_format')
    }
    if (!parsed || typeof parsed != 'object' || Array.isArray(parsed)) throw new Error('invalid_format')
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v != 'string' && typeof v != 'number') continue
      const key = normalizeCookieKey(k, provider)
      const val = String(v).trim()
      if (key && val && !/[\r\n;]/.test(key) && !/[\r\n;]/.test(val) && /^[!-:<-~]+$/.test(val)) {
        pairs[key] = val
      }
    }
  } else if (provider == 'wy' && !trimmed.includes('=') && /^[A-Za-z0-9._-]{24,2048}$/.test(trimmed)) {
    pairs.MUSIC_U = trimmed
  } else {
    const cleaned = trimmed.replace(/^cookie\s*:\s*/i, '').replace(/[\r\n]+/g, ';')
    for (const segment of cleaned.split(';')) {
      const part = segment.trim()
      if (!part) continue
      const eq = part.indexOf('=')
      if (eq <= 0) continue
      const rawName = part.slice(0, eq).trim()
      const value = part.slice(eq + 1).trim()
      if (!rawName || !value || ATTR_NAMES.has(rawName.toLowerCase())) continue
      const name = normalizeCookieKey(rawName, provider)
      if (!/^[A-Za-z0-9._-]+$/.test(name) || /[\r\n;]/.test(value) || !/^[!-:<-~]+$/.test(value)) continue
      pairs[name] = value
    }
  }

  if (provider == 'wy') {
    if (!pairs.MUSIC_U) throw new Error('missing_music_u')
    return pairs
  }
  const { uin, authst } = getQQCredentials(pairs)
  if (!uin || !authst) throw new Error('missing_qq_music_key')
  if (!/^[1-9]\d{3,15}$/.test(uin) || authst.length < 16) throw new Error('missing_qq_music_key')
  return pairs
}

const writeProviderWebCookies = async(provider: 'tx' | 'wy', pairs: Record<string, string>) => {
  const setWebCookie = NativeModules.UtilsModule?.setWebCookie as ((url: string, cookie: string) => Promise<boolean>) | undefined
  if (!setWebCookie) throw new Error('cookie_bridge_unavailable')
  await clearProviderCookies(provider)
  const targets = provider == 'tx'
    ? [
        { url: 'https://y.qq.com', domain: '.qq.com' },
        { url: 'https://u.y.qq.com', domain: '.qq.com' },
      ]
    : [{ url: 'https://music.163.com', domain: '.music.163.com' }]

  for (const target of targets) {
    for (const [name, value] of Object.entries(pairs)) {
      await setWebCookie(target.url, `${name}=${value}; Path=/; Domain=${target.domain}; Secure`)
    }
  }
  const stored = await getProviderCookies(provider)
  const persisted = provider == 'tx' ? isQQLoginCookieValid(stored) : isNeteaseLoginCookieValid(stored)
  if (!persisted) throw new Error('cookie_bridge_unavailable')
}

export default ({ provider, onConnected }: { provider: 'tx' | 'wy', onConnected: () => void }) => {
  const theme = useTheme()
  const [credential, setCredential] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const mounted = useRef(true)
  const busyRef = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const submitCookie = async(rawValue: string) => {
    if (busyRef.current) return
    const text = rawValue.trim()
    if (!text) {
      setMessage('请先粘贴或输入平台 Cookie 凭证')
      return
    }
    busyRef.current = true
    Keyboard.dismiss()
    setSaving(true)
    setMessage('正在向官方服务器实时核验账号与密钥有效性…')
    try {
      const pairs = sanitizeCookiePairs(text, provider)
      // 先在内存中向官方鉴权接口做严格核验，通过后才写入本机 CookieManager，
      // 杜绝无效或伪造 Cookie 污染本地登录态。
      await verifyProviderCookies(provider, pairs)
      await writeProviderWebCookies(provider, pairs)
      invalidateMusicAccountVerification(provider)
      invalidateMusicAccountProfile(provider)
      clearDailyCache()
      notifyMusicAccountChange(provider)
      if (!mounted.current) return
      setCredential('')
      setMessage('官方鉴权验证通过，已连接账号')
      onConnected()
    } catch (error) {
      const reason = error instanceof Error ? error.message : ''
      if (!mounted.current) return
      if (reason == 'missing_music_u') {
        setMessage('未识别到有效的 MUSIC_U，请从 music.163.com 复制完整 Cookie 或直接粘贴 MUSIC_U 值')
      } else if (reason == 'missing_qq_music_key') {
        setMessage('缺少有效的 QQ 音乐凭证（需包含合法 uin 与 qm_keyst / qqmusic_key），请从 y.qq.com 复制完整 Cookie')
      } else if (reason == 'invalid_format') {
        setMessage('凭证格式不正确，请粘贴标准的 Cookie 字符串或 JSON')
      } else if (reason == 'login_required') {
        setMessage('官方鉴权未通过：该 Cookie 无效、已过期或账号与密钥不匹配，请重新登录获取')
      } else if (reason == 'restricted') {
        setMessage('平台接口请求过于频繁或触发风控，请稍后再试')
      } else if (reason == 'network') {
        setMessage('网络连接超时或不可用，无法完成官方登录校验，请检查网络后重试')
      } else {
        setMessage('官方鉴权验证失败，请确认网络正常且粘贴的 Cookie 完整有效')
      }
    } finally {
      busyRef.current = false
      if (mounted.current) setSaving(false)
    }
  }

  const pasteAndConnect = async() => {
    if (busyRef.current) return
    try {
      const clip = (await Clipboard.getString()).trim()
      if (!mounted.current) return
      if (!clip) {
        setMessage('剪贴板为空，请先复制平台 Cookie')
        return
      }
      setCredential(clip.slice(0, 8192))
      await submitCookie(clip.slice(0, 8192))
    } catch {
      if (mounted.current) setMessage('无法读取剪贴板，请在下方输入框手动长按粘贴')
    }
  }

  const isQQ = provider == 'tx'

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View style={[styles.card, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
        <Text size={17} style={styles.title} color={theme['q-text-primary']}>
          {isQQ ? 'QQ 音乐 Cookie 快捷登录' : '网易云音乐 Cookie 快捷登录'}
        </Text>
        <Text size={12} color={theme['q-text-secondary']} style={styles.subtitle}>
          {isQQ
            ? '支持粘贴 y.qq.com 网页版完整 Cookie（含 uin 与 qm_keyst / qqmusic_key）。凭证仅保存在本机并直接向官方接口校验。'
            : '支持粘贴 music.163.com 完整 Cookie，或直接粘贴 MUSIC_U 的值。凭证仅保存在本机并直接向官方接口校验。'}
        </Text>

        <Button
          disabled={saving}
          onPress={() => { void pasteAndConnect() }}
          style={[styles.primaryBtn, { backgroundColor: theme['q-accent'] }]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={theme['q-on-accent']} />
          ) : (
            <Icon accessible={false} name="copy" rawSize={16} color={theme['q-on-accent']} />
          )}
          <Text size={13} style={styles.btnLabel} color={theme['q-on-accent']}>
            {saving ? '正在验证并连接…' : '从剪贴板一键粘贴并登录'}
          </Text>
        </Button>

        <View style={styles.inputGroup}>
          <Input
            secureTextEntry
            value={credential}
            onChangeText={setCredential}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!saving}
            placeholder={isQQ ? 'uin=…; qm_keyst=…（或完整 Cookie）' : 'MUSIC_U=…（或直接粘贴 MUSIC_U 值）'}
            accessibilityLabel={isQQ ? 'QQ 音乐 Cookie' : '网易云音乐 Cookie'}
            clearBtn
          />
          <Button
            disabled={saving || !credential.trim()}
            onPress={() => { void submitCookie(credential) }}
            style={[
              styles.secondaryBtn,
              {
                backgroundColor: theme['q-surface-tint'],
                borderColor: theme['q-outline'],
                opacity: saving || !credential.trim() ? 0.5 : 1,
              },
            ]}
          >
            <Text size={13} style={styles.btnLabel} color={theme['q-accent-text']}>
              验证并保存此凭证
            </Text>
          </Button>
        </View>

        {message ? (
          <View style={[styles.noticeBox, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
            <Text size={12} accessibilityLiveRegion="polite" color={theme['q-text-secondary']} style={styles.noticeText}>
              {message}
            </Text>
          </View>
        ) : null}
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 28,
  },
  card: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 14,
  },
  title: {
    fontWeight: '700',
  },
  subtitle: {
    lineHeight: 19,
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 23,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  inputGroup: {
    gap: 10,
    marginTop: 2,
  },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnLabel: {
    fontWeight: '600',
  },
  noticeBox: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  noticeText: {
    lineHeight: 18,
  },
})
