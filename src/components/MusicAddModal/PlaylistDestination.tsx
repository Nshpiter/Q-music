import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { type AccountPlaylist } from '@/core/musicAccount/playlists'
import { getWritablePlaylists } from '@/core/musicAccount/playlistTargets'
import type { MusicAccountProvider } from '@/core/musicAccount/types'
import KugouVerifyButton from '@/components/KugouVerifyButton'

export default ({ provider, selected, disabled, loading, onLoading, onSelect, onLogin }: {
  provider: MusicAccountProvider
  selected: string | null
  disabled: boolean
  loading: boolean
  onLoading: (loading: boolean) => void
  onSelect: (id: string | null) => void
  onLogin: () => void
}) => {
  const t = useI18n()
  const theme = useTheme()
  const [expanded, setExpanded] = useState(false)
  const [lists, setLists] = useState<AccountPlaylist[]>([])
  const [error, setError] = useState<'login' | 'error' | 'verification'>()
  const revision = useRef(0)
  const controller = useRef<AbortController>()
  useEffect(() => () => { revision.current++; controller.current?.abort() }, [provider])
  const load = async() => {
    if (disabled || loading) return
    const current = ++revision.current
    controller.current?.abort()
    const request = controller.current = new AbortController()
    onLoading(true); setError(undefined)
    try {
      const next = await getWritablePlaylists(provider, request.signal)
      if (current == revision.current) {
        setLists(next)
        if (selected && !next.some(item => item.id == selected)) onSelect(null)
      }
    } catch (err) {
      if (current != revision.current) return
      setLists([])
      if ((selected != null && selected !== '') || (err instanceof Error && err.message == 'account_changed')) onSelect(null)
      setError(err instanceof Error && err.message == 'verification_required' ? 'verification' : err instanceof Error && err.message == 'login_required' ? 'login' : 'error')
    } finally { if (current == revision.current) onLoading(false) }
  }
  const select = (id: string) => { onSelect(id); setExpanded(false) }
  const row = (id: string, name: string) => <Button key={id} pressScale={0.985} disabled={disabled || loading} accessibilityState={{ selected: selected == id }} onPress={() => { select(id) }} style={{ minHeight: 44, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: selected == id ? theme['q-surface-tint'] : 'transparent' }}>
    <Text size={13} color={selected == id ? theme['q-accent-text'] : theme['q-text-primary']} style={{ flex: 1, fontWeight: selected == id ? '600' : '400' }}>{name}</Text>
    {selected == id ? <Icon accessible={false} name="check" rawSize={15} color={theme['q-accent-text']} /> : null}
  </Button>
  return <View style={{ gap: 8 }}>
    <Button pressScale={0.985} disabled={disabled || loading} accessibilityState={{ expanded }} onPress={() => { setExpanded(!expanded); if (!expanded) void load() }} style={{ minHeight: 44, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: expanded ? theme['q-accent'] : theme['q-outline'], backgroundColor: theme['q-surface-base'], flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text size={13} numberOfLines={1} color={theme['q-text-primary']} style={{ flex: 1, fontWeight: '500' }}>{selected === '' ? t('favorite_destination_liked') : lists.find(list => list.id == selected)?.name ?? t('favorite_destination_reselect')}</Text>
      {loading ? <ActivityIndicator size="small" color={theme['q-accent-text']} /> : <Icon accessible={false} name={expanded ? 'chevron-up' : 'chevron-down'} rawSize={16} color={theme['q-text-secondary']} />}
    </Button>
    {expanded ? <ScrollView nestedScrollEnabled style={{ maxHeight: 208, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: theme['q-outline'], backgroundColor: theme['q-surface-base'] }} contentContainerStyle={{ padding: 5, gap: 2 }}>
      <Button pressScale={0.98} disabled={disabled || loading} onPress={() => { void load() }} style={{ paddingHorizontal: 11, paddingVertical: 9, borderRadius: 9, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon accessible={false} name="available_updates" rawSize={12} color={theme['q-accent-text']} />
        <Text size={12} style={{ fontWeight: '500' }} color={theme['q-accent-text']}>{loading ? t('bili_loading') : t('favorite_destination_retry')}</Text>
      </Button>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme['q-outline'], marginHorizontal: 6, marginVertical: 2 }} />
      {row('', t('favorite_destination_liked'))}
      {lists.map(list => row(list.id, list.name))}
      {error ? <View style={{ padding: 10, gap: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme['q-outline'], marginTop: 4 }}><Text size={12} style={{ lineHeight: 17 }} color={theme['q-text-secondary']}>{t(error == 'verification' ? 'list_sync_verification_required' : `favorite_destination_${error}`)}</Text><Button pressScale={0.97} disabled={disabled || loading} onPress={() => { if (error == 'login') onLogin(); else void load() }} style={{ alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, backgroundColor: theme['q-surface-tint'] }}><Text size={12.5} style={{ fontWeight: '600' }} color={theme['q-accent-text']}>{t(error == 'login' ? 'favorite_action_login' : 'favorite_destination_retry')}</Text></Button></View> : !loading && !lists.length ? <Text size={12} style={{ padding: 11 }} color={theme['q-text-secondary']}>{t('favorite_destination_empty')}</Text> : null}
    </ScrollView> : null}
    {expanded && provider == 'kg' && error == 'verification' ? <KugouVerifyButton disabled={disabled || loading} onVerified={() => { void load() }} /> : null}
  </View>
}
