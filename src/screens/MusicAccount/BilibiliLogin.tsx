import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, AppState, Image, NativeModules, PermissionsAndroid, Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import Button from '@/components/common/Button'
import Input from '@/components/common/Input'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import {
  invalidateMusicAccountProfile,
  invalidateMusicAccountVerification,
  notifyMusicAccountChange,
} from '@/core/musicAccount'
import { getBilibiliSessionRevision, parseBilibiliCookieInput, saveBilibiliSession } from '@/core/musicAccount/bilibili'
import { bilibiliClient } from '@/utils/musicSdk/bi'
import type { BilibiliQrPollResult, BilibiliQrSession } from '@/utils/bilibili'
import { generateQrCodeDataUrl } from '@/utils/nativeModules/utils'
import { toast } from '@/utils/tools'

export default ({ onConnected }: { onConnected: () => void }) => {
  const theme = useTheme()
  const { width } = useWindowDimensions()
  const [revision, setRevision] = useState(0)
  const [qrImage, setQrImage] = useState('')
  const [message, setMessage] = useState('正在获取二维码…')
  const [loading, setLoading] = useState(true)
  const [savingQr, setSavingQr] = useState(false)
  const [method, setMethod] = useState<'qr' | 'cookie'>('qr')
  const [credential, setCredential] = useState('')
  const [saving, setSaving] = useState(false)
  const mounted = useRef(false)
  const savingRef = useRef(false)
  const cancelQr = useRef<() => void>()
  const size = Math.min(250, Math.max(168, width - 92))

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (method != 'qr') {
      setLoading(false)
      setMessage('粘贴 B 站 Cookie 或 SESSDATA，仅在本机加密保存')
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const sessionRevision = getBilibiliSessionRevision()
    let timer: ReturnType<typeof setTimeout> | undefined
    let subscription: ReturnType<typeof AppState.addEventListener> | undefined
    const cancel = () => {
      controller.abort()
      clearTimeout(timer)
      subscription?.remove()
      subscription = undefined
    }
    cancelQr.current = cancel
    const finish = (message: string) => {
      if (signal.aborted) return
      cancel()
      setQrImage('')
      setLoading(false)
      setSaving(false)
      setMessage(message)
    }

    const start = async() => {
      setLoading(true)
      setQrImage('')
      setMessage('正在获取二维码…')
      let session: BilibiliQrSession
      let dataUrl: string
      try {
        session = await bilibiliClient.generateQrLogin(signal)
        if (signal.aborted) return
        dataUrl = await generateQrCodeDataUrl(session.url, 420)
      } catch {
        finish('二维码加载失败，请刷新重试或改用 Cookie 登录')
        return
      }
      if (signal.aborted) return
      setQrImage(dataUrl)
      setLoading(false)
      setMessage('请使用哔哩哔哩 App 扫码登录')

      let pending: Promise<void> | undefined
      let failures = 0
      let authorization: BilibiliQrPollResult | undefined
      const checkQr = async() => {
        const result = await bilibiliClient.pollQrLogin(session.qrcodeKey, signal)
        if (signal.aborted) return
        failures = 0
        if (result.status == 'expired') {
          finish('二维码已过期，请刷新')
        } else if (result.status == 'connected') {
          authorization = result
          setQrImage('')
          setMessage('已授权，正在验证账号…')
        } else if (Date.now() >= session.expiresAt && AppState.currentState == 'active') {
          finish('等待授权超时，请刷新二维码')
        } else {
          setMessage(result.status == 'scanned' ? '已扫码，请在哔哩哔哩 App 中确认登录' : '等待扫码…')
        }
      }
      const poll = async() => {
        try {
          // 确认后的二维码只能消费一次。校验失败时重试账号校验，不再请求原二维码。
          if (!authorization) await checkQr()
          if (signal.aborted) return
          if (authorization) {
            if (!authorization.cookie) throw new Error('Bilibili: missing_session_cookie')
            const nav = await bilibiliClient.verifyQrLogin(authorization, signal)
            if (signal.aborted) return
            savingRef.current = true
            setSaving(true)
            try {
              await saveBilibiliSession({
                cookie: authorization.cookie,
                mid: nav.mid,
                refreshToken: authorization.refreshToken,
                name: nav.name,
                avatar: nav.avatar,
                vip: nav.vip,
                vipLabel: nav.vipLabel,
              }, sessionRevision)
            } catch (error) {
              finish(error instanceof Error && error.message == 'account_changed'
                ? '账号已切换，请重新登录'
                : '无法安全保存登录状态，请检查设备的安全存储')
              return
            } finally {
              savingRef.current = false
            }
            if (signal.aborted) return
            finish('登录成功')
            bilibiliClient.invalidateWbiCache()
            invalidateMusicAccountVerification('bi')
            invalidateMusicAccountProfile('bi')
            notifyMusicAccountChange('bi')
            onConnected()
            return
          }
        } catch (error) {
          if (signal.aborted) return
          const reason = error instanceof Error ? error.message : ''
          if (reason == 'Bilibili: missing_session_cookie') {
            finish('已授权，但未收到登录凭据，请刷新二维码重试')
          } else if (reason == 'Bilibili: qr_session_invalid') {
            finish('已授权，但登录凭据无效，请重新扫码')
          } else if (++failures >= 3) {
            if (reason == 'Bilibili: qr_status_unavailable') finish('暂时无法确认扫码状态，请刷新二维码重试')
            else finish(authorization ? '已授权，但未能验证账号，请检查网络后重新扫码' : '连接失败，请检查网络后刷新二维码')
          } else {
            setMessage(authorization ? '已授权，正在重新验证账号…' : '连接暂时失败，正在重试')
          }
        }
        if (!signal.aborted && AppState.currentState == 'active') timer = setTimeout(run, 2000)
      }
      const run = () => {
        if (signal.aborted || AppState.currentState != 'active') return
        pending ??= poll().finally(() => { pending = undefined })
      }
      // 同机扫码需要切出应用。恢复时先取服务端结果，即使本地计时已经结束。
      subscription = AppState.addEventListener('change', state => {
        clearTimeout(timer)
        if (state == 'active') run()
      })
      run()
    }
    void start()
    return () => {
      cancel()
      cancelQr.current = undefined
    }
  }, [revision, onConnected, method])

  const saveQrToAlbum = async() => {
    if (!qrImage || savingQr) return
    setSavingQr(true)
    try {
      if (Platform.OS == 'android' && Number(Platform.Version) < 29) {
        const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE)
        if (granted != PermissionsAndroid.RESULTS.GRANTED) {
          toast('请授予存储权限以保存二维码')
          return
        }
      }
      await NativeModules.UtilsModule?.saveWechatLoginQr?.(qrImage)
      toast('二维码已保存到相册，可打开 B 站扫一扫从相册识别')
    } catch {
      toast('保存二维码失败，可直接截图扫码')
    } finally {
      if (mounted.current) setSavingQr(false)
    }
  }

  const connectCookie = async(fromClipboard = false) => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    const sessionRevision = getBilibiliSessionRevision()
    try {
      let selected = credential.trim()
      if (fromClipboard) {
        try {
          selected = (await Clipboard.getString()).trim()
        } catch {
          if (mounted.current) setMessage('无法读取剪贴板，请手动粘贴')
          return
        }
        if (!mounted.current) return
        if (!selected) { setMessage('剪贴板为空，请先复制 B 站 Cookie'); return }
        setCredential(selected)
      }
      const candidate = parseBilibiliCookieInput(selected)
      const nav = await bilibiliClient.getNavProfile(candidate.cookie)
      if (!mounted.current) return
      if (!nav.connected || !nav.mid) {
        setMessage('凭证已失效或缺少有效的 SESSDATA，请重新获取')
        return
      }
      await saveBilibiliSession({
        ...candidate,
        mid: nav.mid,
        name: nav.name,
        avatar: nav.avatar,
        vip: nav.vip,
        vipLabel: nav.vipLabel,
      }, sessionRevision)
      bilibiliClient.invalidateWbiCache()
      invalidateMusicAccountVerification('bi')
      invalidateMusicAccountProfile('bi')
      notifyMusicAccountChange('bi')
      if (!mounted.current) return
      setCredential('')
      setMessage('登录成功')
      onConnected()
    } catch (error) {
      if (!mounted.current) return
      const reason = error instanceof Error ? error.message : ''
      if (reason == 'credential_storage') {
        setMessage('无法安全保存登录状态，请检查设备的安全存储')
        return
      }
      setMessage(reason == 'invalid_credentials'
        ? '凭证格式不完整，需要包含 SESSDATA'
        : '验证失败，请检查网络或重新复制 B 站 Cookie')
    } finally {
      savingRef.current = false
      if (mounted.current) setSaving(false)
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text size={20} style={styles.title}>哔哩哔哩登录</Text>
      <Text size={13} color={theme['q-text-secondary']} style={styles.tip}>
        登录后可同步公开和私密收藏夹。Hi-Res 音质取决于视频和账号权益。
      </Text>
      <View style={styles.methodRow}>
        {(['qr', 'cookie'] as const).map(value => (
          <Button
            key={value}
            disabled={saving}
            accessibilityState={{ selected: value == method }}
            onPress={() => {
              if (method == value || savingRef.current) return
              cancelQr.current?.()
              setMethod(value)
              setMessage('')
            }}
            style={[styles.refresh, { backgroundColor: method == value ? theme['q-surface-tint'] : 'transparent' }]}
          >
            <Text color={theme['q-accent-text']}>{value == 'qr' ? '扫码登录' : 'Cookie 登录'}</Text>
          </Button>
        ))}
      </View>

      {method == 'cookie' ? (
        <View style={styles.cookieBox}>
          <Button
            disabled={saving}
            onPress={() => { void connectCookie(true) }}
            style={[styles.refresh, { backgroundColor: theme['q-accent'] }]}
          >
            <Text style={{ fontWeight: '600' }} color={theme['q-on-accent']}>
              {saving ? '正在验证…' : '从剪贴板一键粘贴并登录'}
            </Text>
          </Button>
          <Input
            secureTextEntry
            value={credential}
            onChangeText={setCredential}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!saving}
            placeholder="SESSDATA=…; DedeUserID=…; bili_jct=…"
            accessibilityLabel="B 站登录凭证"
            clearBtn
          />
          <Text size={12} color={theme['q-text-secondary']}>
            支持完整 Cookie、仅 SESSDATA 或 JSON 格式，仅向 B 站官方接口验证并在本机加密保存。
          </Text>
          <Button
            disabled={saving || !credential.trim()}
            onPress={() => { void connectCookie() }}
            style={[styles.refresh, { backgroundColor: theme['q-surface-tint'] }]}
          >
            <Text style={{ fontWeight: '600' }} color={theme['q-accent-text']}>
              {saving ? '正在验证…' : '验证并登录'}
            </Text>
          </Button>
          {message ? <Text size={13} accessibilityLiveRegion="polite" style={styles.tip}>{message}</Text> : null}
        </View>
      ) : (
        <>
          <View style={[styles.code, { width: size, height: size, borderColor: theme['q-outline'], backgroundColor: qrImage ? '#fff' : theme['q-surface-raised'] }]}>
            {qrImage
              ? <Image source={{ uri: qrImage }} style={{ width: size - 16, height: size - 16 }} resizeMode="contain" accessibilityLabel="哔哩哔哩登录二维码" />
              : loading ? <ActivityIndicator color={theme['q-accent']} />
                : <Text size={14} accessibilityLiveRegion="polite" style={styles.tip}>{message}</Text>}
          </View>
          {qrImage || loading ? <Text size={14} accessibilityLiveRegion="polite" style={styles.tip}>{message}</Text> : null}
          <View style={styles.qrActions}>
            <Button
              disabled={loading || !qrImage || savingQr}
              onPress={() => { void saveQrToAlbum() }}
              style={[styles.refresh, { backgroundColor: theme['q-accent'] }]}
            >
              <Text style={{ fontWeight: '600' }} color={theme['q-on-accent']}>
                {savingQr ? '保存中…' : '保存二维码'}
              </Text>
            </Button>
            <Button
              disabled={loading || saving || savingQr}
              onPress={() => {
                if (savingRef.current) return
                cancelQr.current?.()
                setRevision(value => value + 1)
              }}
              style={[styles.refresh, { backgroundColor: theme['q-surface-tint'] }]}
            >
              <Text color={theme['q-accent-text']}>刷新二维码</Text>
            </Button>
          </View>
          <Text size={12} color={theme['q-text-secondary']} style={styles.tip}>
            同一手机可点击“保存二维码”，再打开哔哩哔哩 App 扫一扫选择相册图片完成授权。
          </Text>
        </>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 24, paddingTop: 18, paddingBottom: 24 },
  title: { fontWeight: '600', marginBottom: 8 },
  tip: { textAlign: 'center', lineHeight: 21, marginVertical: 10 },
  methodRow: { flexDirection: 'row', gap: 8 },
  cookieBox: { alignSelf: 'stretch', gap: 12, marginTop: 16 },
  code: {
    paddingHorizontal: 8,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 10,
  },
  qrActions: { flexDirection: 'row', gap: 10 },
  refresh: { borderRadius: 12, minHeight: 44, paddingHorizontal: 20, justifyContent: 'center', alignItems: 'center' },
})
