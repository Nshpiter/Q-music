import { useCallback, useEffect, useRef, useState } from 'react'
import DragRow from '@/components/player/PlayQueue/DragRow'
import Text from '@/components/common/Text'
import { View, ScrollView, StyleSheet } from 'react-native'
import { confirmDialog, createStyle, toast } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { useUserApiList, state as userApiState } from '@/store/userApi'
import { useSettingValue } from '@/store/setting/hook'
import {
  removeUserApi,
  rollbackUserApiScriptContent,
  setUserApiAllowShowUpdateAlert,
  setUserApiAutoUpdate,
  updateUserApiSourceUrl,
  updateUserApisFromUrls,
} from '@/core/userApi'
import { userApiHealth } from '@/core/music/userApiFallback'
import type { UserApiHealthSnapshot } from '@/utils/userApiFallback'
import { normalizeUserApiUrl, type UserApiBatchUpdateResult, type UserApiUpdateItemResult } from '@/utils/userApiImport'
import { BorderRadius } from '@/theme'
import CheckBox from '@/components/common/CheckBox'
import { Icon } from '@/components/common/Icon'
import ConfirmAlert, { type ConfirmAlertType } from '@/components/common/ConfirmAlert'
import Input, { type InputType } from '@/components/common/Input'
import settingState from '@/store/setting/state'
import apiSourceInfo from '@/utils/musicSdk/api-source-info'
import { setApiSource } from '@/core/apiSource'
import Button from '@/components/common/Button'
import { updateSetting } from '@/core/common'

const formatVersionName = (version: string) => {
  return /^\d/.test(version) ? `v${version}` : version
}

type ExtendedStatusResult = Omit<UserApiUpdateItemResult<LX.UserApi.UserApiInfo>, 'status'> & {
  status: UserApiUpdateItemResult<LX.UserApi.UserApiInfo>['status'] | 'rolled_back'
}

const getStatusText = (t: ReturnType<typeof useI18n>, status: ExtendedStatusResult) => {
  switch (status.status) {
    case 'updated':
      if (status.previousVersion && status.nextVersion && status.previousVersion !== status.nextVersion) {
        return t('user_api_status_updated_version', {
          from: formatVersionName(status.previousVersion),
          to: formatVersionName(status.nextVersion),
        })
      }
      return t('user_api_status_updated')
    case 'rolled_back': return t('user_api_status_rolled_back')
    case 'unchanged': return t('user_api_status_unchanged')
    case 'skipped': return t('user_api_status_skipped')
    case 'failed': return t('user_api_status_failed', { message: status.message ?? '' })
  }
}

const ListItem = ({
  item,
  activeId,
  updating,
  disableUpdate,
  statusResult,
  health,
  onSetPrimary,
  onResetHealth,
  onRemove,
  onChangeAllowShowUpdateAlert,
  onChangeAutoUpdate,
  onEditUrl,
  onUpdateOne,
  onRollbackOne,
}: {
  item: LX.UserApi.UserApiInfo
  activeId: string
  updating: boolean
  disableUpdate: boolean
  statusResult?: ExtendedStatusResult
  health?: UserApiHealthSnapshot | null
  onSetPrimary: (id: string) => void
  onResetHealth: (id: string) => void
  onRemove: (id: string, name: string) => void
  onChangeAllowShowUpdateAlert: (id: string, enabled: boolean) => void
  onChangeAutoUpdate: (id: string, enabled: boolean) => void
  onEditUrl: (item: LX.UserApi.UserApiInfo) => void
  onUpdateOne: (item: LX.UserApi.UserApiInfo) => void
  onRollbackOne: (item: LX.UserApi.UserApiInfo) => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const [expanded, setExpanded] = useState(false)
  const backupSetting = useSettingValue('common.apiBackupSources')
  const backupIds = backupSetting.filter(id => id !== activeId && userApiState.list.some(api => api.id === id))
  const order = backupIds.indexOf(item.id)
  const isPrimary = activeId === item.id

  const changeBackup = (enabled: boolean) => {
    updateSetting({ 'common.apiBackupSources': enabled ? [...new Set([...backupIds, item.id])] : backupIds.filter(id => id !== item.id) })
  }
  const moveBackup = (offset: number) => {
    const next = order + offset
    if (order < 0 || next < 0 || next >= backupIds.length) return
    const ids = [...backupIds]
    ;[ids[order], ids[next]] = [ids[next], ids[order]]
    updateSetting({ 'common.apiBackupSources': ids })
  }
  const changeAllowShowUpdateAlert = (check: boolean) => {
    onChangeAllowShowUpdateAlert(item.id, check)
  }
  const changeAutoUpdate = (check: boolean) => {
    onChangeAutoUpdate(item.id, check)
  }
  const handleRemove = () => {
    onRemove(item.id, item.name)
  }
  const statusColor = statusResult?.status === 'updated' || statusResult?.status === 'rolled_back'
    ? theme['q-accent-text']
    : statusResult?.status === 'failed'
      ? '#C94A4A'
      : theme['c-font-label']
  const healthColor = health?.coolingDown
    ? (theme.isDark ? '#f87171' : '#b42318')
    : health && health.successRate < 60
      ? theme['q-warning-text']
      : theme['q-accent-text']
  const healthBg = health?.coolingDown
    ? (theme.isDark ? 'rgba(248, 113, 113, 0.14)' : 'rgba(180, 35, 24, 0.08)')
    : health && health.successRate < 60
      ? (theme.isDark ? 'rgba(251, 191, 36, 0.14)' : 'rgba(180, 83, 9, 0.09)')
      : theme['q-surface-tint']
  const changelog = statusResult?.updateLog ?? item.updateLog

  return (
    <View style={[
      styles.listItem,
      {
        backgroundColor: isPrimary ? theme['c-primary-background-active'] : theme['q-surface-raised'],
        borderColor: isPrimary ? theme['q-accent'] : theme['q-outline'],
        borderWidth: isPrimary ? 1 : StyleSheet.hairlineWidth,
      },
    ]}>
      <View style={styles.itemHeading}>
        <View style={styles.titleBlock}>
          <Text size={14} style={styles.sourceName}>
            {item.name}
            {
              item.version ? (
                <Text size={12} color={theme['c-font-label']}>{'  ' + formatVersionName(item.version)}</Text>
              ) : null
            }
            {
              item.author ? (
                <Text size={12} color={theme['c-font-label']}>{'  ' + item.author}</Text>
              ) : null
            }
          </Text>
        </View>
        {isPrimary ? (
          <View style={[styles.primaryPill, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-accent'] }]}>
            <Text size={11} color={theme['q-accent-text']} style={{ fontWeight: '700' }}>{t('user_api_primary')}</Text>
          </View>
        ) : (
          <Button
            pressScale={0.96}
            accessibilityLabel={`${t('user_api_set_primary')}: ${item.name}`}
            style={[styles.compactBtn, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}
            onPress={() => { onSetPrimary(item.id) }}
          >
            <Text size={12} color={theme['c-primary-font']}>{t('user_api_set_primary')}</Text>
          </Button>
        )}
        <Button pressScale={0.92} accessibilityLabel={`${t('delete')}: ${item.name}`} style={styles.btn} onPress={handleRemove}>
          <Icon accessible={false} name="close" color={theme['c-button-font']} rawSize={18} />
        </Button>
      </View>

      <View style={styles.itemDetails}>
        {health ? (
          health.coolingDown
            ? <Button pressScale={0.96} hitSlop={4} style={[styles.healthPill, { backgroundColor: healthBg }]} onPress={() => { onResetHealth(item.id) }}>
                <View style={[styles.healthDot, { backgroundColor: healthColor }]} />
                <Text size={11} style={styles.healthText} color={healthColor}>{t('user_api_health_cooldown')}</Text>
              </Button>
            : <View style={[styles.healthPill, { backgroundColor: healthBg }]}>
                <View style={[styles.healthDot, { backgroundColor: healthColor }]} />
                <Text size={11} style={styles.healthText} color={healthColor}>{t('user_api_health_ok', { latency: health.avgLatencyMs, rate: health.successRate })}</Text>
              </View>
        ) : null}
        {item.description ? (
          <Text size={12} color={theme['c-font-label']} numberOfLines={2}>{item.description}</Text>
        ) : null}

        {!isPrimary ? (
          <View style={styles.backupOrder}>
            <CheckBox check={order >= 0} label={t('user_api_backup')} onChange={changeBackup} size={0.86} />
            {order >= 0 ? (
              <>
                <Text size={11} color={theme['c-font-label']}>{`#${order + 1}`}</Text>
                <Button disabled={order === 0} accessibilityLabel={t('user_api_backup_up')} style={[styles.orderBtn, { opacity: order === 0 ? 0.35 : 1 }]} onPress={() => { moveBackup(-1) }}>
                  <Text size={12} color={theme['c-primary-font']}>{t('user_api_backup_up')}</Text>
                </Button>
                <Button disabled={order === backupIds.length - 1} accessibilityLabel={t('user_api_backup_down')} style={[styles.orderBtn, { opacity: order === backupIds.length - 1 ? 0.35 : 1 }]} onPress={() => { moveBackup(1) }}>
                  <Text size={12} color={theme['c-primary-font']}>{t('user_api_backup_down')}</Text>
                </Button>
              </>
            ) : null}
          </View>
        ) : null}

        <View style={styles.actionRow}>
          <Button
            disabled={updating || disableUpdate}
            accessibilityLabel={t('user_api_btn_update')}
            style={{ ...styles.compactBtn, backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'], opacity: updating || disableUpdate ? 0.55 : 1 }}
            onPress={() => { onUpdateOne(item) }}
          >
            <Text size={12} color={theme['c-font']}>{updating ? t('user_api_btn_updating') : t('user_api_btn_update')}</Text>
          </Button>
          {item.hasRollback ? (
            <Button
              disabled={updating || disableUpdate}
              accessibilityLabel={t('user_api_btn_rollback')}
              style={{ ...styles.compactBtn, backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'], opacity: updating || disableUpdate ? 0.55 : 1 }}
              onPress={() => { onRollbackOne(item) }}
            >
              <Text size={12} color={theme['c-font']}>{t('user_api_btn_rollback')}</Text>
            </Button>
          ) : null}
          <Button
            accessibilityLabel={expanded ? t('user_api_less_options') : t('user_api_more_options')}
            style={{ ...styles.compactBtn, backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }}
            onPress={() => { setExpanded(prev => !prev) }}
          >
            <Text size={12} color={theme['c-font-label']}>{expanded ? t('user_api_less_options') : t('user_api_more_options')}</Text>
          </Button>
        </View>

        {statusResult ? (
          <Text size={11} color={statusColor}>{getStatusText(t, statusResult)}</Text>
        ) : null}
        {changelog ? (
          <Text size={11} color={theme['c-font-label']} numberOfLines={2}>{changelog}</Text>
        ) : null}

        {expanded ? (
          <View style={[styles.moreDrawer, { backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }]}>
            <View style={styles.urlRow}>
              <Text size={11} color={theme['c-font-label']} style={{ flex: 1 }} numberOfLines={2}>
                {item.sourceUrl ? t('user_api_source_url_label', { url: item.sourceUrl }) : t('user_api_source_url_empty')}
              </Text>
              <Button
                accessibilityLabel={t('user_api_source_url_edit')}
                style={{ ...styles.compactBtn, backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }}
                onPress={() => { onEditUrl(item) }}
              >
                <Text size={12} color={theme['c-font']}>{t('user_api_source_url_edit')}</Text>
              </Button>
            </View>
            <CheckBox check={item.allowShowUpdateAlert} label={t('user_api_allow_show_update_alert')} onChange={changeAllowShowUpdateAlert} size={0.86} />
            <CheckBox check={Boolean(item.autoUpdate)} label={t('user_api_auto_update')} onChange={changeAutoUpdate} size={0.86} />
          </View>
        ) : null}
      </View>
    </View>
  )
}

export interface UserApiEditModalProps {
  onSave: (rules: string) => void
}
export interface UserApiEditModalType {
  show: (rules: string) => void
}


export default ({ children }: { children: React.ReactNode }) => {
  const userApiList = useUserApiList()
  const apiSource = useSettingValue('common.apiSource')
  const backupSources = useSettingValue('common.apiBackupSources')
  const displayOrder = useSettingValue('common.apiDisplayOrder')
  const sourceOrder = [...new Set([...displayOrder, apiSource, ...backupSources])]
  const [sorting, setSorting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const rank = (id: string) => sourceOrder.includes(id) ? sourceOrder.indexOf(id) : sourceOrder.length
  const orderedList = [...userApiList].sort((a, b) => rank(a.id) - rank(b.id))
  const moveSource = (id: string, steps: number) => {
    const ids = orderedList.map(item => item.id)
    const from = ids.indexOf(id)
    const to = Math.min(ids.length - 1, Math.max(0, from + steps))
    if (from < 0 || from == to) return
    ids.splice(from, 1)
    ids.splice(to, 0, id)
    updateSetting({ 'common.apiDisplayOrder': ids })
  }
  const theme = useTheme()
  const t = useI18n()

  const preferQuality = useSettingValue('common.apiPreferQuality')
  const [updatingIds, setUpdatingIds] = useState<Record<string, boolean>>({})
  const [updatingAll, setUpdatingAll] = useState(false)
  const [statusMap, setStatusMap] = useState<Record<string, ExtendedStatusResult>>({})
  const [batchSummary, setBatchSummary] = useState<UserApiBatchUpdateResult<LX.UserApi.UserApiInfo>['summary'] | null>(null)
  const [, setHealthTick] = useState(0)
  useEffect(() => userApiHealth.subscribe(() => { setHealthTick(v => v + 1) }), [])
  const handleResetHealth = useCallback((id: string) => { userApiHealth.reset(id) }, [])

  const handleSetPrimary = useCallback((id: string) => {
    if (settingState.setting['common.apiSource'] === id) return
    setApiSource(id)
  }, [])

  const urlAlertRef = useRef<ConfirmAlertType>(null)
  const urlInputRef = useRef<InputType>(null)
  const [urlModalVisible, setUrlModalVisible] = useState(false)
  const [editingItem, setEditingItem] = useState<LX.UserApi.UserApiInfo | null>(null)
  const [editingUrl, setEditingUrl] = useState('')

  const handleRemove = useCallback(async(id: string, name: string) => {
    const confirm = await confirmDialog({
      message: global.i18n.t('user_api_remove_tip', { name }),
      cancelButtonText: global.i18n.t('cancel_button_text_2'),
      confirmButtonText: global.i18n.t('confirm_button_text'),
      bgClose: false,
    })
    if (!confirm) return
    void removeUserApi([id]).then(() => {
      const isPrimary = settingState.setting['common.apiSource'] === id
      const backups = settingState.setting['common.apiBackupSources'].filter(value => value !== id)
      updateSetting({
        ...(!isPrimary && settingState.setting['common.apiBackupSources'].includes(id) ? { 'common.apiBackupSources': backups } : {}),
        'common.apiDisplayOrder': settingState.setting['common.apiDisplayOrder'].filter(value => value !== id),
      })
      if (isPrimary) {
        let backApiId = backups.find(value => userApiState.list.some(api => api.id === value)) ?? apiSourceInfo.find(api => !api.disabled)?.id
        if (!backApiId) backApiId = userApiState.list[0]?.id
        setApiSource(backApiId ?? '')
      }
    })
  }, [])
  const handleChangeAllowShowUpdateAlert = useCallback((id: string, enabled: boolean) => {
    void setUserApiAllowShowUpdateAlert(id, enabled)
  }, [])
  const handleChangeAutoUpdate = useCallback((id: string, enabled: boolean) => {
    void setUserApiAutoUpdate(id, enabled).catch((error: unknown) => {
      toast(error instanceof Error ? error.message : String(error), 'long')
    })
  }, [])

  const openUrlEditor = useCallback((item: LX.UserApi.UserApiInfo) => {
    setEditingItem(item)
    setEditingUrl(item.sourceUrl ?? '')
    const showAlert = () => {
      urlAlertRef.current?.setVisible(true)
      setTimeout(() => {
        urlInputRef.current?.focus()
      }, 250)
    }
    if (urlModalVisible) showAlert()
    else {
      setUrlModalVisible(true)
      requestAnimationFrame(showAlert)
    }
  }, [urlModalVisible])

  const handleConfirmUrl = useCallback(async() => {
    if (!editingItem) return
    const trimmed = editingUrl.trim()
    try {
      const normalized = trimmed ? normalizeUserApiUrl(trimmed) : ''
      await updateUserApiSourceUrl(editingItem.id, normalized)
      setStatusMap(prev => {
        const current = prev[editingItem.id]
        if (!current || (current.status !== 'skipped' && current.status !== 'failed')) return prev
        const { [editingItem.id]: _removed, ...rest } = prev
        return rest
      })
      urlAlertRef.current?.setVisible(false)
    } catch (error: unknown) {
      toast(error instanceof Error ? error.message : String(error), 'long')
    }
  }, [editingItem, editingUrl])

  const handleUpdateOne = useCallback(async(item: LX.UserApi.UserApiInfo) => {
    if (updatingIds[item.id] || updatingAll) return
    if (!item.sourceUrl?.trim()) {
      setStatusMap(prev => ({
        ...prev,
        [item.id]: { id: item.id, name: item.name, status: 'failed', message: t('user_api_update_no_url') },
      }))
      openUrlEditor(item)
      return
    }
    setUpdatingIds(prev => ({ ...prev, [item.id]: true }))
    setBatchSummary(null)
    try {
      const { results } = await updateUserApisFromUrls([item.id])
      if (results[0]) {
        setStatusMap(prev => ({ ...prev, [item.id]: results[0] }))
      }
    } finally {
      setUpdatingIds(prev => {
        const { [item.id]: _done, ...rest } = prev
        return rest
      })
    }
  }, [openUrlEditor, t, updatingAll, updatingIds])

  const handleRollbackOne = useCallback(async(item: LX.UserApi.UserApiInfo) => {
    if (updatingIds[item.id] || updatingAll) return
    setUpdatingIds(prev => ({ ...prev, [item.id]: true }))
    try {
      const { restored, apiInfo } = await rollbackUserApiScriptContent(item.id)
      if (restored) {
        setStatusMap(prev => ({
          ...prev,
          [item.id]: { id: item.id, name: apiInfo.name, status: 'rolled_back', apiInfo },
        }))
      }
    } catch (error: unknown) {
      setStatusMap(prev => ({
        ...prev,
        [item.id]: { id: item.id, name: item.name, status: 'failed', message: error instanceof Error ? error.message : String(error) },
      }))
    } finally {
      setUpdatingIds(prev => {
        const { [item.id]: _done, ...rest } = prev
        return rest
      })
    }
  }, [updatingAll, updatingIds])

  const handleUpdateAll = useCallback(async() => {
    if (updatingAll || !userApiList.length) return
    setUpdatingAll(true)
    const nextUpdating: Record<string, boolean> = {}
    for (const api of userApiList) nextUpdating[api.id] = true
    setUpdatingIds(nextUpdating)
    try {
      const { results, summary } = await updateUserApisFromUrls()
      setStatusMap(prev => {
        const next = { ...prev }
        for (const item of results) next[item.id] = item
        return next
      })
      setBatchSummary(summary)
    } finally {
      setUpdatingIds({})
      setUpdatingAll(false)
    }
  }, [updatingAll, userApiList])

  return (
    <>
      <ScrollView scrollEnabled={!dragging} style={styles.scrollView} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="always">
        {userApiList.length > 0 && (
          <View style={styles.headerActions}>
            <View style={[styles.modeSegment, { backgroundColor: theme.isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(28, 30, 32, 0.04)', borderColor: theme['q-outline'] }]}>
              {[false, true].map(quality => <Button key={String(quality)} pressScale={0.97} accessibilityRole="radio" accessibilityState={{ checked: preferQuality === quality }}
                onPress={() => { updateSetting({ 'common.apiPreferQuality': quality }) }}
                style={[styles.modeOption, quality === preferQuality && { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'], borderWidth: StyleSheet.hairlineWidth }]}>
                <Text size={12.5} style={[styles.modeText, quality === preferQuality && styles.modeActiveText]} color={quality === preferQuality ? theme['q-accent-text'] : theme['q-text-secondary']}>{t(quality ? 'user_api_quality_first' : 'user_api_play_first')}</Text>
              </Button>)}
            </View>
            <View style={styles.updateAllRow}>
              <Button
                disabled={updatingAll}
                accessibilityLabel={t('user_api_btn_update_all')}
                style={{ ...styles.compactBtn, backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'], opacity: updatingAll ? 0.55 : 1 }}
                onPress={handleUpdateAll}
              >
                <Text size={12} color={theme['c-font']}>{updatingAll ? t('user_api_btn_updating') : t('user_api_btn_update_all')}</Text>
              </Button>
              {userApiList.length > 1 && <Button style={[styles.compactBtn, { borderColor: theme['q-outline'] }]} onPress={() => { setSorting(!sorting) }}>
                <Text size={12}>{t(sorting ? 'playlist_order_done' : 'user_api_display_order')}</Text>
              </Button>}
              {batchSummary ? (
                <Text size={11} color={theme['c-font-label']}>{t('user_api_update_all_summary', batchSummary)}</Text>
              ) : null}
            </View>
          </View>
        )}
        <Text size={12} color={theme['c-font-label']}>{t(preferQuality ? 'user_api_quality_hint' : 'user_api_backup_hint')}</Text>
        <View style={styles.list}>
          {
            userApiList.length
              ? orderedList.map((item, index) => {
                if (sorting) {
                  return <DragRow key={item.id} enabled longPress onDragChange={setDragging} index={index} count={orderedList.length} height={52} onMove={steps => { moveSource(item.id, steps) }}>
                  <Text numberOfLines={1} style={{ flex: 1, marginHorizontal: 12 }}>{item.name}</Text>
                </DragRow>
                }
                return (
                  <ListItem
                    key={item.id}
                    item={item}
                    activeId={apiSource}
                    updating={Boolean(updatingIds[item.id])}
                    disableUpdate={updatingAll}
                    statusResult={statusMap[item.id]}
                    health={userApiHealth.getSnapshot(item.id)}
                    onSetPrimary={handleSetPrimary}
                    onResetHealth={handleResetHealth}
                    onRemove={handleRemove}
                    onChangeAllowShowUpdateAlert={handleChangeAllowShowUpdateAlert}
                    onChangeAutoUpdate={handleChangeAutoUpdate}
                    onEditUrl={openUrlEditor}
                    onUpdateOne={handleUpdateOne}
                    onRollbackOne={handleRollbackOne}
                  />
                )
              })
              : <Text style={styles.tipText} color={theme['c-font-label']}>{t('user_api_empty')}</Text>
          }
        </View>
        {children}
      </ScrollView>
      {urlModalVisible ? (
        <ConfirmAlert
          ref={urlAlertRef}
          onConfirm={handleConfirmUrl}
          confirmText={t('confirm_button_text')}
        >
          <View style={styles.urlModalContent}>
            <Text size={13} style={{ marginBottom: 6 }}>{t('user_api_source_url_edit')}</Text>
            <Input
              ref={urlInputRef}
              value={editingUrl}
              onChangeText={setEditingUrl}
              placeholder={t('user_api_source_url_input_tip')}
              style={{ ...styles.urlInput, backgroundColor: theme['c-primary-input-background'] }}
            />
          </View>
        </ConfirmAlert>
      ) : null}
    </>
  )
}


const styles = createStyle({
  headerActions: {
    gap: 10,
  },
  modeSegment: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 440,
    padding: 3,
    gap: 3,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
  },
  modeOption: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 5,
    paddingVertical: 6,
    minHeight: 38,
    justifyContent: 'center',
    borderRadius: 10,
  },
  modeText: {
    textAlign: 'center',
  },
  modeActiveText: {
    fontWeight: '600',
  },
  healthPill: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
    marginTop: 2,
  },
  healthDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  healthText: {
    flexShrink: 1,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  updateAllRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 2,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  compactBtn: {
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryPill: {
    minHeight: 26,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backupOrder: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  orderBtn: {
    minWidth: 38,
    minHeight: 34,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreDrawer: {
    marginTop: 6,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  urlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    gap: 10,
  },
  list: {
    gap: 9,
    flexShrink: 0,
  },
  listItem: {
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderRadius: Math.max(BorderRadius.normal, 14),
    flexShrink: 0,
  },
  itemHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },
  sourceName: {
    fontWeight: '600',
  },
  itemDetails: {
    marginTop: 4,
    gap: 4,
  },
  btn: {
    width: 38,
    minWidth: 38,
    height: 38,
    minHeight: 38,
    padding: 0,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tipText: {
    textAlign: 'center',
    marginTop: 25,
    marginBottom: 15,
  },
  urlModalContent: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'column',
  },
  urlInput: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    borderRadius: 4,
  },
})
