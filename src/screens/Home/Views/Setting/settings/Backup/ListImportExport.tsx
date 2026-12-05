import ChoosePath, { type ChoosePathType } from '@/components/common/ChoosePath'
import { LXM_FILE_EXT_RXP } from '@/config/constant'
import { forwardRef, useImperativeHandle, useRef } from 'react'
import { handleExportList, handleImportList } from './actions'

type Action = 'import' | 'export'
export interface ListImportExportType {
  open: (action: Action) => void
}

export default forwardRef<ListImportExportType>((_, ref) => {
  const picker = useRef<ChoosePathType>(null)
  const selection = useRef<Action>('import')
  useImperativeHandle(ref, () => ({
    open(action) {
      selection.current = action
      const title = action == 'export' ? 'list_export_part_desc' : 'list_import_part_desc'
      picker.current?.show({ title: global.i18n.t(title), dirOnly: action == 'export', filter: LXM_FILE_EXT_RXP })
    },
  }))
  const onConfirm = (path: string) => {
    if (selection.current == 'export') handleExportList(path)
    else handleImportList(path)
  }
  return <ChoosePath ref={picker} onConfirm={onConfirm} />
})
