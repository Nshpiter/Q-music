import ChoosePath, { type ChoosePathType } from '@/components/common/ChoosePath'
import { LXM_FILE_EXT_RXP } from '@/config/constant'
import { forwardRef, useImperativeHandle, useRef } from 'react'
import { handleExportList, handleImportList } from './actions'
import { localSettingsFile } from './localSettingsFile'

type Action = 'import' | 'export'
type Part = 'list' | 'settings'
export interface ListImportExportType {
  open: (action: Action, part: Part) => void
}

export default forwardRef<ListImportExportType>((_, ref) => {
  const picker = useRef<ChoosePathType>(null)
  const selection = useRef<{ action: Action, part: Part }>({ action: 'import', part: 'list' })
  useImperativeHandle(ref, () => ({
    open(action, part) {
      selection.current = { action, part }
      const title = part == 'settings'
        ? (action == 'export' ? 'setting_backup_part_export_setting_desc' : 'setting_backup_part_import_setting_desc')
        : (action == 'export' ? 'list_export_part_desc' : 'list_import_part_desc')
      picker.current?.show({ title: global.i18n.t(title), dirOnly: action == 'export', filter: part == 'settings' ? ['json'] : LXM_FILE_EXT_RXP })
    },
  }))
  const onConfirm = (path: string) => {
    const { action, part } = selection.current
    if (part == 'settings') void localSettingsFile(action, path)
    else if (action == 'export') handleExportList(path)
    else handleImportList(path)
  }
  return <ChoosePath ref={picker} onConfirm={onConfirm} />
})
