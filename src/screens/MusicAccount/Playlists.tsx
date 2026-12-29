import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import KugouVerifyButton from '@/components/KugouVerifyButton'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { confirmDialog } from '@/utils/tools'
import { openFavoriteAlbumsInTab, openPlaylistInTab } from '@/screens/Home/Views/Mylist/openPlaylist'
import { getAccountPlaylists, openPlaylistSession, type AccountPlaylist, type PlaylistSession } from '@/core/musicAccount/playlists'
import { findAccountList, syncAccountPlaylist } from '@/core/musicAccount/playlistSync'
import { getQQSyncIdentity } from '@/core/musicAccount/qqCredentials'
import {
  favoriteAlbumsErrorKey,
  getQQFavoriteAlbums,
  getQQFavoriteAlbumsState,
  hydrateQQFavoriteAlbums,
  importQQFavoriteAlbums,
  subscribeQQFavoriteAlbums,
  type AccountFavoriteAlbum,
} from '@/core/musicAccount/favoriteAlbums'
import type { MusicAccountProvider } from '@/core/musicAccount'

const isLoginError = (reason: unknown) => reason instanceof Error && reason.message == 'login_required'
type FilterKind = 'all' | 'created' | 'favorite' | 'albums'

export default ({ provider, onLogin, onOpenLibrary, onBusyChange }: {
  provider: MusicAccountProvider
  onLogin: () => void
  onOpenLibrary: () => void
  onBusyChange: (busy: boolean) => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const favoriteAlbumState = useSyncExternalStore(subscribeQQFavoriteAlbums, getQQFavoriteAlbumsState)
  const [lists, setLists] = useState<AccountPlaylist[]>([])
  const [albums, setAlbums] = useState<AccountFavoriteAlbum[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [selectedAlbums, setSelectedAlbums] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState<FilterKind>('all')
  const [loading, setLoading] = useState(true)
  const [albumsLoading, setAlbumsLoading] = useState(false)
  const [syncing, setBusy] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const busy = syncing || verifying
  const [error, setError] = useState('')
  const [albumsError, setAlbumsError] = useState('')
  // 「重新登录」会清除当前登录态，旧账号请求返回时不能让用户误登出新账号。
  const [needsLogin, setNeedsLogin] = useState(false)
  const [albumsNeedsLogin, setAlbumsNeedsLogin] = useState(false)
  const [message, setMessage] = useState('')
  const [partial, setPartial] = useState(false)
  const [lastListId, setLastListId] = useState('')
  const [importedAlbumsReady, setImportedAlbumsReady] = useState(false)
  const [activeAccountId, setActiveAccountId] = useState('')
  const session = useRef<PlaylistSession>()
  const playlistRequest = useRef<AbortController>()
  const albumRequest = useRef<AbortController>()
  const syncRequest = useRef<AbortController>()
  const running = useRef(false)
  const mounted = useRef(true)
  const errorText = useCallback((reason: unknown, album = false) => {
    const code = reason instanceof Error ? reason.message : ''
    const message = t(album ? favoriteAlbumsErrorKey(code) : code == 'verification_required' ? 'list_sync_verification_required' : code == 'login_required' || code == 'account_changed' ? 'account_lists_login_expired' : code == 'incomplete' ? 'account_lists_incomplete' : code == 'network' ? 'account_lists_network' : code == 'restricted' ? 'account_lists_restricted' : 'account_lists_failed')
    return reason instanceof Error && 'platformCode' in reason && typeof reason.platformCode == 'number' && Number.isFinite(reason.platformCode)
      ? message + t('qq_favorite_error_code', { code: reason.platformCode })
      : message
  }, [t])
  const showError = useCallback((reason: unknown) => {
    setError(errorText(reason))
    setNeedsLogin(isLoginError(reason))
  }, [errorText])
  const showAlbumsError = useCallback((reason: unknown) => {
    setAlbumsError(errorText(reason, true))
    setAlbumsNeedsLogin(isLoginError(reason))
  }, [errorText])

  const load = useCallback(async(album = false) => {
    const request = album ? albumRequest : playlistRequest
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setMessage('')
    if (album) {
      setAlbumsLoading(true)
      setAlbumsError('')
      setAlbumsNeedsLogin(false)
      setAlbums([])
      setSelectedAlbums(new Set())
    } else {
      setLoading(true)
      setError('')
      setNeedsLogin(false)
      setPartial(false)
      setLists([])
      setSelected(new Set())
    }
    try {
      const account = await openPlaylistSession(provider, controller.signal)
      if (controller.signal.aborted || !mounted.current) return
      if (provider == 'tx') {
        if (session.current && getQQSyncIdentity(session.current.cookies) != getQQSyncIdentity(account.cookies)) {
          void hydrateQQFavoriteAlbums()
          return
        }
        setActiveAccountId(getQQSyncIdentity(account.cookies))
        void hydrateQQFavoriteAlbums()
      }
      session.current = account
      if (album) {
        const result = await getQQFavoriteAlbums(account, controller.signal)
        if (controller.signal.aborted || !mounted.current) return
        setAlbums(result)
      } else {
        const result = await getAccountPlaylists(account, controller.signal)
        if (controller.signal.aborted || !mounted.current) return
        setLists(result)
        setPartial(!!account.catalogPartial)
      }
    } catch (reason) {
      if (!controller.signal.aborted && mounted.current) {
        if (album) showAlbumsError(reason)
        else showError(reason)
      }
    } finally {
      if (!controller.signal.aborted && mounted.current) {
        if (album) setAlbumsLoading(false)
        else setLoading(false)
      }
    }
  }, [provider, showAlbumsError, showError])

  const cancelRequests = useCallback(() => {
    playlistRequest.current?.abort()
    albumRequest.current?.abort()
    syncRequest.current?.abort()
  }, [])

  useEffect(() => {
    mounted.current = true
    void load()
    return () => {
      mounted.current = false
      cancelRequests()
    }
  }, [load, cancelRequests])

  useEffect(() => {
    if (provider != 'tx' || !activeAccountId || !favoriteAlbumState.hydrated || favoriteAlbumState.accountId == activeAccountId) return
    session.current = undefined
    cancelRequests()
    albumRequest.current = undefined
    setActiveAccountId('')
    setFilter('all')
    setLastListId('')
    setImportedAlbumsReady(false)
    setAlbums([])
    setAlbumsLoading(false)
    setSelectedAlbums(new Set())
    void load()
  }, [provider, activeAccountId, favoriteAlbumState.hydrated, favoriteAlbumState.accountId, load, cancelRequests])

  const importedAlbumIds = useMemo(() => {
    if (provider != 'tx' || !activeAccountId || favoriteAlbumState.accountId != activeAccountId) return new Set<string>()
    return new Set(favoriteAlbumState.albums.map(item => item.albumId))
  }, [activeAccountId, favoriteAlbumState.accountId, favoriteAlbumState.albums, provider])

  const sync = async() => {
    const account = session.current
    const totalSelected = selected.size + selectedAlbums.size
    if (!account || running.current || busy || !totalSelected) return
    running.current = true
    setBusy(true)
    onBusyChange(true)
    const controller = new AbortController()
    syncRequest.current = controller
    try {
      const targets = lists.filter(item => selected.has(item.id))
      const albumTargets = provider == 'tx' ? albums.filter(item => selectedAlbums.has(item.albumId)) : []
      if (targets.some(item => findAccountList(account, item.id))) {
        const confirmed = await confirmDialog({ message: t('account_lists_replace_confirm') })
        if (!confirmed || !mounted.current || controller.signal.aborted) return
      }
      setMessage('')
      setLastListId('')
      setImportedAlbumsReady(false)
      if (targets.length) {
        setError('')
        setNeedsLogin(false)
      }
      if (albumTargets.length) {
        setAlbumsError('')
        setAlbumsNeedsLogin(false)
      }
      let success = 0
      let failed = 0
      let failure: unknown = null
      for (const [index, playlist] of targets.entries()) {
        if (controller.signal.aborted || !mounted.current) break
        setMessage(t('account_lists_progress', { current: index + 1, total: targets.length, name: playlist.name }))
        try {
          const result = await syncAccountPlaylist(account, playlist, controller.signal)
          success++
          if (mounted.current && !controller.signal.aborted) {
            setLastListId(result.id)
            setSelected(current => { const next = new Set(current); next.delete(playlist.id); return next })
          }
        } catch (reason) {
          if (controller.signal.aborted) break
          failed++
          failure = reason
          // 安全验证和掉登录不会因重试下一张歌单恢复，停止本批，保留未同步选项。
          if (reason instanceof Error && ['verification_required', 'login_required', 'account_changed'].includes(reason.message)) break
        }
      }
      let albumsImported = 0
      let albumFailure: unknown = null
      if (albumTargets.length && !controller.signal.aborted && mounted.current && !(failure instanceof Error && ['verification_required', 'login_required', 'account_changed'].includes(failure.message))) {
        try {
          const result = await importQQFavoriteAlbums(account, albumTargets)
          albumsImported = result.count
          if (mounted.current && !controller.signal.aborted) {
            setImportedAlbumsReady(true)
            setSelectedAlbums(new Set())
          }
        } catch (reason) {
          albumFailure = reason
        }
      }
      if (mounted.current && !controller.signal.aborted) {
        const feedback = []
        if (targets.length) feedback.push(t('account_lists_result', { success, failed }))
        if (albumsImported > 0) feedback.push(t('account_lists_albums_result', { count: albumsImported }))
        if (failure) {
          showError(failure)
          if (filter == 'albums') feedback.push(errorText(failure))
        }
        if (albumFailure) {
          showAlbumsError(albumFailure)
          if (filter != 'albums') feedback.push(errorText(albumFailure, true))
        }
        setMessage(feedback.join(' '))
      }
    } catch (reason) {
      if (mounted.current && !controller.signal.aborted) {
        if (filter == 'albums') showAlbumsError(reason)
        else showError(reason)
      }
    } finally {
      running.current = false
      if (mounted.current) { setBusy(false); onBusyChange(false) }
    }
  }

  const filterKinds: readonly FilterKind[] = provider == 'tx' ? ['all', 'created', 'favorite', 'albums'] : ['all', 'created', 'favorite']
  const isAlbumTab = provider == 'tx' && filter == 'albums'
  const viewAlbums = importedAlbumsReady && (isAlbumTab || !lastListId)
  const visible = lists.filter(item => filter == 'all' || item.kind == filter)
  const allSelected = isAlbumTab
    ? albums.length > 0 && albums.every(item => selectedAlbums.has(item.albumId))
    : visible.length > 0 && visible.every(item => selected.has(item.id))
  const totalSelected = selected.size + selectedAlbums.size
  const activeLoading = isAlbumTab ? albumsLoading : loading
  const activeError = isAlbumTab ? albumsError : error
  const activeNeedsLogin = isAlbumTab ? albumsNeedsLogin : needsLogin
  const canSelectAll = isAlbumTab
    ? !busy && !albumsLoading && !albumsError && albums.length > 0
    : !busy && !loading && !error && visible.length > 0

  const toggleSelectAll = () => {
    if (isAlbumTab) {
      setSelectedAlbums(current => {
        const next = new Set(current)
        albums.forEach(item => {
          if (allSelected) next.delete(item.albumId)
          else next.add(item.albumId)
        })
        return next
      })
      return
    }
    setSelected(current => {
      const next = new Set(current)
      visible.forEach(item => {
        if (allSelected) next.delete(item.id)
        else next.add(item.id)
      })
      return next
    })
  }

  return <View style={styles.container}>
    <View style={styles.heading}>
      <View style={styles.copy}>
        <Text size={23} style={styles.title}>{t('account_lists_title')}</Text>
        <Text size={12} color={theme['q-text-secondary']} style={styles.subtitle}>{t(provider == 'tx' ? 'list_sync_import_tip' : 'account_lists_tip')}</Text>
      </View>
      <Button disabled={busy || activeLoading} accessibilityLabel={t(isAlbumTab ? 'favorite_albums_refresh' : 'account_lists_refresh')} onPress={() => { void load(isAlbumTab) }} style={styles.iconButton}>
        <Icon name="available_updates" size={20} color={theme['q-accent-text']} />
      </Button>
    </View>
    <View style={styles.filters}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll} contentContainerStyle={styles.filterChips}>
        {filterKinds.map(kind => <Button key={kind} disabled={busy} accessibilityRole="tab" accessibilityState={{ selected: filter == kind }} onPress={() => {
          setFilter(kind)
          if (kind == 'albums' && !albumRequest.current) void load(true)
        }} style={[styles.chip, { backgroundColor: filter == kind ? theme['q-surface-tint'] : 'transparent' }]}>
          <Text size={12} color={filter == kind ? theme['q-accent-text'] : theme['q-text-secondary']}>{t(`account_lists_${kind}`)}</Text>
        </Button>)}
      </ScrollView>
      <Button disabled={!canSelectAll} style={styles.selectAll} onPress={toggleSelectAll}>
        <Text size={12} color={theme['q-accent-text']}>{t(allSelected ? 'account_lists_deselect' : 'account_lists_select_all')}</Text>
      </Button>
    </View>
    {activeLoading ? (
      <View style={styles.empty}>
        <ActivityIndicator color={theme['q-accent']} />
        <Text size={13} style={styles.subtitle}>{t(isAlbumTab ? 'account_lists_albums_loading' : 'account_lists_loading')}</Text>
      </View>
    ) : isAlbumTab ? (
      <FlatList
        data={albums}
        keyExtractor={item => item.key}
        extraData={{ selectedAlbums, busy, importedAlbumIds }}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<View style={styles.empty}><Icon name="album" size={36} color={theme['q-text-secondary']} /><Text size={13} style={styles.emptyText}>{albumsError ? t('account_lists_albums_unavailable') : t('account_lists_albums_empty')}</Text></View>}
        renderItem={({ item }) => {
          const checked = selectedAlbums.has(item.albumId)
          const imported = importedAlbumIds.has(item.albumId)
          const meta = [
            item.singer,
            item.count > 0 ? t('album_track_count', { count: item.count }) : '',
            imported ? t('account_lists_imported') : '',
          ].filter(Boolean).join(' · ')
          return <Button
            disabled={busy}
            ripple={null}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
            accessibilityLabel={[item.name, item.singer].filter(Boolean).join('，')}
            onPress={() => {
              setSelectedAlbums(current => {
                const next = new Set(current)
                if (next.has(item.albumId)) next.delete(item.albumId)
                else next.add(item.albumId)
                return next
              })
            }}
            style={[styles.row, { backgroundColor: checked ? theme['q-surface-tint'] : theme['q-surface-raised'], borderColor: checked ? theme['q-accent'] : theme['q-outline'] }]}
          >
            <Image url={item.pic} style={styles.cover} />
            <View style={styles.copy}>
              <Text size={14} numberOfLines={2} style={styles.rowTitle}>{item.name}</Text>
              {meta ? <Text size={11} color={theme['q-text-secondary']} style={styles.subtitle} numberOfLines={1}>{meta}</Text> : null}
            </View>
            <View style={[styles.checkbox, { backgroundColor: checked ? theme['q-accent'] : 'transparent', borderColor: checked ? theme['q-accent'] : theme['q-outline'] }]}>{checked ? <Icon name="check" size={14} color={theme['q-on-accent']} /> : null}</View>
          </Button>
        }}
      />
    ) : (
      <FlatList
        data={visible}
        keyExtractor={item => item.id}
        extraData={{ selected, busy, lastListId }}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<View style={styles.empty}><Icon name="album" size={36} color={theme['q-text-secondary']} /><Text size={13} style={styles.emptyText}>{error ? t('account_lists_unavailable') : t('account_lists_empty')}</Text></View>}
        renderItem={({ item }) => {
          const checked = selected.has(item.id)
          const imported = session.current && findAccountList(session.current, item.id)
          return <Button disabled={busy} ripple={null} accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={`${item.name}，${item.count}`} onPress={() => { setSelected(current => { const next = new Set(current); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next }) }} style={[styles.row, { backgroundColor: checked ? theme['q-surface-tint'] : theme['q-surface-raised'], borderColor: checked ? theme['q-accent'] : theme['q-outline'] }]}>
            <Image url={item.cover} style={styles.cover} />
            <View style={styles.copy}>
              <Text size={14} numberOfLines={2} style={styles.rowTitle}>{item.name}</Text>
              <Text size={11} color={theme['q-text-secondary']} style={styles.subtitle}>{t(`account_lists_${item.kind}`)} · {t('account_lists_count', { count: item.count })}{imported ? ` · ${t('account_lists_imported')}` : ''}</Text>
            </View>
            <View style={[styles.checkbox, { backgroundColor: checked ? theme['q-accent'] : 'transparent', borderColor: checked ? theme['q-accent'] : theme['q-outline'] }]}>{checked ? <Icon name="check" size={14} color={theme['q-on-accent']} /> : null}</View>
          </Button>
        }}
      />
    )}
    <View style={[styles.footer, { borderColor: theme['q-outline'], backgroundColor: theme['c-main-background'] }]}>
      {provider == 'kg' ? <KugouVerifyButton disabled={busy || loading} onBusy={value => { setVerifying(value); onBusyChange(value) }} onVerified={() => { void load() }} /> : null}
      {!isAlbumTab && partial && !error ? <View><Text accessibilityLiveRegion="polite" size={12} color={theme['q-text-secondary']} style={styles.feedback}>{t('account_lists_partial')}</Text><Button disabled={busy || loading} onPress={() => { void load() }} style={styles.smallButton}><Text size={12} color={theme['q-accent-text']}>{t('list_retry')}</Text></Button></View> : null}
      {message ? <Text accessibilityLiveRegion="polite" size={12} style={styles.feedback}>{message}</Text> : null}
      {activeError ? <View><Text accessibilityLiveRegion="polite" size={12} color={theme['q-text-secondary']} style={styles.feedback}>{activeError}</Text><View style={styles.actions}><Button disabled={busy} onPress={() => { void load(isAlbumTab) }} style={styles.smallButton}><Text size={12} color={theme['q-accent-text']}>{t('list_retry')}</Text></Button>{activeNeedsLogin ? <Button disabled={busy} onPress={onLogin} style={styles.smallButton}><Text size={12} color={theme['q-accent-text']}>{t('account_lists_relogin')}</Text></Button> : null}</View></View> : null}
      <View style={styles.actions}>
        {lastListId || importedAlbumsReady ? <Button disabled={busy} style={styles.library} onPress={() => {
          if (viewAlbums) openFavoriteAlbumsInTab()
          else openPlaylistInTab(lastListId)
          onOpenLibrary()
        }}><Text size={13} color={theme['q-accent-text']}>{t(viewAlbums ? 'account_lists_albums_view' : 'account_lists_view')}</Text></Button> : null}
        <Button disabled={busy || activeLoading || !totalSelected} onPress={() => { void sync() }} style={[styles.submit, { backgroundColor: theme['q-accent'] }]}>
          {busy ? <ActivityIndicator size="small" color={theme['q-on-accent']} /> : null}<Text size={14} color={theme['q-on-accent']} style={styles.rowTitle}>{t(busy ? 'account_lists_syncing' : 'account_lists_submit', { count: totalSelected })}</Text>
        </Button>
      </View>
    </View>
  </View>
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  heading: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 14, paddingBottom: 12, gap: 8 },
  copy: { flex: 1, minWidth: 0 },
  title: { fontWeight: '700' },
  subtitle: { marginTop: 5, lineHeight: 18 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  filters: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 12, gap: 4 },
  filterScroll: { flex: 1, minWidth: 0 },
  filterChips: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  chip: { minHeight: 40, paddingHorizontal: 12, borderRadius: 20, justifyContent: 'center' },
  selectAll: { minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' },
  list: { paddingHorizontal: 16, paddingBottom: 16, flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, marginBottom: 10, overflow: 'hidden' },
  rowTitle: { fontWeight: '600' },
  cover: { width: 52, height: 52, borderRadius: 12 },
  checkbox: { width: 22, height: 22, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 },
  emptyText: { textAlign: 'center', lineHeight: 21, marginTop: 8 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, padding: 16, gap: 10 },
  feedback: { lineHeight: 18 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  smallButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  library: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
  submit: { flex: 1, minHeight: 48, paddingHorizontal: 12, borderRadius: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
})
