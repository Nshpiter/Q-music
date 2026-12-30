import { forwardRef, useImperativeHandle, useRef, useState, useSyncExternalStore, useEffect } from 'react'
import { ScrollView, StyleSheet, Switch, View } from 'react-native'
import Dialog, { type DialogType } from '@/components/common/Dialog'
import Text from '@/components/common/Text'
import Button from '@/components/common/Button'
import SourceLogo from '@/components/SourceLogo'
import PlaylistIdentity, { getPlaylistLabel } from '@/components/PlaylistIdentity'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { useMyList } from '@/store/list/hook'
import { getListUpdateInfo, setListAutoUpdate } from '@/utils/data'
import { dateFormat } from '@/utils/common'
import { isQQSyncList, refreshQQList } from '@/core/musicAccount/autoSync'
import syncSourceList from '@/core/syncSourceList'
import { getPlaylistSyncState, subscribePlaylistSync, playlistSyncErrorKey } from '@/core/musicAccount/syncState'
import { pushMusicAccountScreen } from '@/navigation/navigation'
import commonState from '@/store/common/state'
import { logoutMusicAccount } from '@/core/musicAccount'
import { toast } from '@/utils/tools'
import { getPlatformGroupLabel } from './MyList/GroupTabs'

type SyncList = LX.List.UserListInfo
type SyncState = ReturnType<typeof getPlaylistSyncState>[string]
type UpdateInfo = LX.List.ListUpdateInfo[string]
type Translate = ReturnType<typeof useI18n>

// 平台分组顺序与歌单页分组栏一致，未知平台排在最后。
const PLATFORM_ORDER = ['tx', 'wy', 'kg', 'kw', 'bi']
const LOGIN_PROVIDERS = ['tx', 'wy', 'kg', 'kw']

const isSyncList = (list: LX.List.MyListInfo): list is SyncList => 'source' in list && !!list.source && !!list.sourceListId

const groupByPlatform = (lists: SyncList[]) => {
  const groups = new Map<string, SyncList[]>()
  for (const list of lists) groups.set(list.source!, [...(groups.get(list.source!) ?? []), list])
  const rank = (source: string) => { const index = PLATFORM_ORDER.indexOf(source); return index < 0 ? PLATFORM_ORDER.length : index }
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b))
}

/** 每个歌单只显示一行状态：进行中/出错 > 本次结果 > 需要绑定 > 上次同步时间。 */
const getStatusText = (t: Translate, list: SyncList, state: SyncState | undefined, info: UpdateInfo | undefined) => {
  if (state?.phase == 'error') return t(playlistSyncErrorKey(state.error))
  if (state?.phase == 'success') return t(state.total ? 'list_sync_success' : 'list_sync_empty', { total: state.total })
  if (state) return t(state.phase == 'save' ? 'list_sync_save' : state.total ? 'list_sync_fetch' : 'list_sync_working', { current: state.current, total: state.total })
  if (isQQSyncList(list) && !info?.sourceAccountId) return t('list_sync_binding_required')
  return info?.updateTime ? t('list_sync_last', { time: dateFormat(info.updateTime, 'M-D h:m') }) : t('list_sync_never')
}

const SyncRow = ({ list, state, info, busy, onUpdate, onRelogin, onToggleAuto }: {
  list: SyncList
  state?: SyncState
  info?: UpdateInfo
  busy: boolean
  onUpdate: (list: SyncList) => void
  onRelogin: (list: SyncList) => void
  onToggleAuto: (list: SyncList, enable: boolean) => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const fetching = state?.phase == 'fetch' || state?.phase == 'save'
  const failed = state?.phase == 'error'
  const needRelogin = failed && state.error == 'login_required' && LOGIN_PROVIDERS.includes(list.source!)
  const autoUpdate = !!info?.isAutoUpdate
  return <View style={[styles.row, { borderColor: theme['q-outline'] }]}>
    <View style={styles.heading}>
      <PlaylistIdentity list={list} />
      <Button disabled={fetching || busy} accessibilityLabel={`${t('list_update_modal__update')} ${getPlaylistLabel(list)}`} style={[styles.refresh, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => { onUpdate(list) }}>
        <Icon name="available_updates" size={17} color={theme['q-accent-text']} />
      </Button>
    </View>
    <View style={styles.statusLine}>
      <Text size={11} numberOfLines={2} accessibilityLiveRegion="polite" style={styles.status} color={theme[failed ? 'q-text-primary' : 'q-text-secondary']}>
        {getStatusText(t, list, state, info)}
      </Text>
      {needRelogin ? <Button disabled={busy} onPress={() => { onRelogin(list) }} style={styles.inlineAction}>
        <Text size={12} color={theme['q-accent-text']} style={styles.inlineActionText}>{t('list_sync_relogin')}</Text>
      </Button> : null}
      {isQQSyncList(list) ? <View style={styles.autoSwitch}>
        <Text size={11} color={theme['q-text-secondary']}>{t('list_update_modal__auto_update')}</Text>
        <Switch
          accessibilityLabel={`${list.name} ${t('list_update_modal__auto_update')}`}
          value={autoUpdate}
          onValueChange={enable => { onToggleAuto(list, enable) }}
          trackColor={{ false: theme['q-outline'], true: theme['q-accent'] }}
          thumbColor={autoUpdate ? '#ffffff' : theme['q-text-secondary']}
        />
      </View> : null}
    </View>
  </View>
}

export interface PlaylistSyncModalType { show: (source?: string) => void }
export default forwardRef<PlaylistSyncModalType>((props, ref) => {
  const dialog = useRef<DialogType>(null)
  const theme = useTheme()
  const t = useI18n()
  const allLists = useMyList()
  const [sourceFilter, setSourceFilter] = useState<string>()
  const lists = allLists.filter(isSyncList).filter(list => !sourceFilter || list.source == sourceFilter)
  const groups = groupByPlatform(lists)
  const hasQQList = lists.some(isQQSyncList)
  const states = useSyncExternalStore(subscribePlaylistSync, getPlaylistSyncState)
  const [settings, setSettings] = useState<LX.List.ListUpdateInfo>({})
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const running = useRef(false)
  const loadSettings = async() => { setSettings({ ...await getListUpdateInfo() }) }
  useImperativeHandle(ref, () => ({ show(source) { if (running.current) return; setSourceFilter(source); setResult(''); setVisible(true); dialog.current?.setVisible(true); void loadSettings().catch(() => {}) } }))
  useEffect(() => { if (visible) void loadSettings().catch(() => {}) }, [states, visible])
  const update = async(list: SyncList) => {
    try {
      if (list.source == 'tx') await refreshQQList(list)
      else await syncSourceList(list)
      await loadSettings()
      return true
    } catch { return false }
  }
  const updateOne = (list: SyncList) => {
    void update(list).then(ok => { if (!ok) toast(t(playlistSyncErrorKey(getPlaylistSyncState()[list.id]?.error))) })
  }
  const syncAll = async() => {
    if (running.current) return
    running.current = true
    setBusy(true)
    const targets = [...lists]
    let failed = 0
    try {
      for (const [index, list] of targets.entries()) {
        setResult(t('list_sync_batch_progress', { current: index + 1, total: targets.length }))
        if (!await update(list)) failed++
      }
      setResult(t('list_sync_batch_done', { current: targets.length, total: targets.length, failed }))
    } finally { running.current = false; setBusy(false) }
  }
  const relogin = async(list: SyncList) => {
    const provider = list.source
    if (busy || !commonState.componentIds.home || (provider != 'tx' && provider != 'wy' && provider != 'kg' && provider != 'kw')) return
    setBusy(true)
    try {
      // 用户明确点击重新登录后清除失效会话，避免账号页仅凭旧 Cookie 又显示已登录。
      await logoutMusicAccount(provider)
      dialog.current?.setVisible(false)
      pushMusicAccountScreen(commonState.componentIds.home, provider)
    } catch { toast(t('list_sync_login_required')) } finally { setBusy(false) }
  }
  const toggleAuto = (list: SyncList, enable: boolean) => {
    void setListAutoUpdate(list.id, enable).then(loadSettings).catch(() => { toast(t('list_sync_failed')) })
  }
  const title = sourceFilter ? `${t('list_update_modal__title')} · ${getPlatformGroupLabel(t, sourceFilter)}` : t('list_update_modal__title')

  return <Dialog ref={dialog} title={title} closeBtn keyHide bgHide onHide={() => { setVisible(false) }}>
    <ScrollView contentContainerStyle={styles.content}>
      <Text size={12} color={theme['q-text-secondary']} style={styles.tip}>{t('list_sync_preserve_local_tip')}</Text>
      {lists.length ? <>
        <Button disabled={busy} style={[styles.batch, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => { void syncAll() }}>
          <Icon name="available_updates" size={18} color={theme['q-accent-text']} />
          <Text size={13} color={theme['q-accent-text']} style={styles.batchText}>{busy ? t('list_sync_working') : t('list_sync_all_count', { count: lists.length })}</Text>
        </Button>
        {result ? <Text size={12} accessibilityLiveRegion="polite" color={theme['q-text-secondary']} style={styles.tip}>{result}</Text> : null}
        {groups.map(([source, items]) => <View key={source} style={styles.group}>
          {sourceFilter ? null : <View style={styles.groupHeader}>
            <SourceLogo source={source} size={16} />
            <Text size={12} color={theme['q-text-secondary']} style={styles.groupTitle}>{getPlatformGroupLabel(t, source)} · {items.length}</Text>
          </View>}
          {items.map(list => <SyncRow key={list.id} list={list} state={states[list.id]} info={settings[list.id]} busy={busy} onUpdate={updateOne} onRelogin={list => { void relogin(list) }} onToggleAuto={toggleAuto} />)}
        </View>)}
        {hasQQList ? <Text size={11} color={theme['q-text-secondary']} style={styles.tip}>{t('list_update_modal__tips')}</Text> : null}
      </> : <Text size={13} color={theme['q-text-secondary']} style={styles.empty}>{t('list_sync_no_lists')}</Text>}
    </ScrollView>
  </Dialog>
})

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  tip: { lineHeight: 18 },
  batch: { minHeight: 46, borderRadius: 14, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  batchText: { fontWeight: '600' },
  group: { gap: 2 },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 4, paddingBottom: 2 },
  groupTitle: { fontWeight: '600' },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 10, gap: 4 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  refresh: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 34, minHeight: 28 },
  status: { flex: 1, minWidth: 0, lineHeight: 16 },
  inlineAction: { minHeight: 32, paddingHorizontal: 8, justifyContent: 'center', borderRadius: 10 },
  inlineActionText: { fontWeight: '600' },
  autoSwitch: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  empty: { lineHeight: 20, paddingVertical: 12, textAlign: 'center' },
})
