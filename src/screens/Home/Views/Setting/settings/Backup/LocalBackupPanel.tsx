import { useRef, useState } from 'react'
import { View } from 'react-native'
import ChoosePath, { type ChoosePathType } from '@/components/common/ChoosePath'
import CheckBox from '@/components/common/CheckBox'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { confirmDialog } from '@/utils/tools'
import { selectManagedFolder } from '@/utils/fs'
import { useSettingValue } from '@/store/setting/hook'
import { backupCounts, backupParts, type BackupPart, type LocalBackup } from '@/utils/localBackup'
import SubTitle from '../../components/SubTitle'
import Button from '../../components/Button'
import { exportLocalBackup, readLocalBackup, restoreLocalBackup } from './localSettingsFile'

const labels = { settings: 'backup_settings', theme: 'backup_theme', lists: 'backup_lists', history: 'backup_history' } as const

export default () => {
  const t = useI18n()
  const systemPicker = useSettingValue('common.useSystemFileSelector')
  const picker = useRef<ChoosePathType>(null)
  const picking = useRef<'export' | 'import'>('export')
  const locked = useRef(false)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'export' | 'import' | null>(null)
  const [preview, setPreview] = useState<LocalBackup | null>(null)
  const [selected, setSelected] = useState<BackupPart[]>([])
  const [status, setStatus] = useState('')
  const counts = preview ? backupCounts(preview) : null
  const choose = (action: 'export' | 'import') => {
    picking.current = action
    if (action == 'export' && systemPicker) {
      void run(async() => {
        const folder = await selectManagedFolder(false)
        if (folder?.isDirectory) await saveSelection(folder.path)
      })
      return
    }
    picker.current?.show({
      title: t(action == 'export' ? 'setting_backup_part_export_setting_desc' : 'setting_backup_part_import_setting_desc'),
      dirOnly: action == 'export',
      filter: ['json'],
    })
  }
  const run = async(work: () => Promise<void>, restoring = false) => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    try { await work() } catch {
      setStatus(t(restoring ? 'backup_restore_retry' : 'local_settings_error'))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const saveSelection = async(path: string) => {
    await exportLocalBackup(path, selected)
    setMode(null)
    setStatus(t('setting_backup_part_export_list_tip_success'))
  }
  const onFile = (path: string) => {
    void run(async() => {
      if (picking.current == 'export') {
        await saveSelection(path)
      } else {
        const data = await readLocalBackup(path)
        const totals = backupCounts(data)
        setSelected(backupParts.filter(key => totals[key] > 0))
        setPreview(data)
        setMode('import')
        setStatus('')
      }
    })
  }
  const apply = () => {
    if (mode == 'export') {
      choose('export')
      return
    }
    if (!preview) return
    void run(async() => {
      const names = selected.map(key => t(labels[key]) + ' (' + counts![key] + ')').join('、')
      if (!await confirmDialog({ message: t('backup_restore_confirm', { names }), bgClose: false })) return
      await restoreLocalBackup(preview, selected)
      setPreview(null)
      setMode(null)
      setStatus(t('setting_backup_part_import_list_tip_success'))
    }, true)
  }

  return <SubTitle title={t('backup_device')}>
    {mode ? <>
      <Text>{t(mode == 'export' ? 'backup_choose_export' : 'backup_choose_restore')}</Text>
      {backupParts.filter(key => !counts || counts[key] > 0).map(key => <CheckBox key={key}
        label={t(labels[key]) + (counts ? ' (' + counts[key] + ')' : '')}
        check={selected.includes(key)} disabled={busy}
        onChange={checked => { setSelected(value => checked ? [...new Set([...value, key])] : value.filter(part => part != key)) }} />)}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Button disabled={busy || !selected.length} onPress={apply}>{t(mode == 'export' ? 'backup_save_selected' : 'backup_restore_selected')}</Button>
        <Button disabled={busy} onPress={() => { setMode(null); setPreview(null); setStatus('') }}>{t('dialog_cancel')}</Button>
      </View>
    </> : <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      <Button disabled={busy} onPress={() => { setStatus(''); setSelected([...backupParts]); setMode('export') }}>{t('backup_new')}</Button>
      <Button disabled={busy} onPress={() => { setStatus(''); choose('import') }}>{t('backup_open')}</Button>
    </View>}
    {status ? <Text accessibilityLiveRegion="polite" size={13}>{status}</Text> : null}
    <ChoosePath ref={picker} onConfirm={onFile} />
  </SubTitle>
}
