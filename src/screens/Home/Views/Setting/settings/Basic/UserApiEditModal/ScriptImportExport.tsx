import ChoosePath, { type ChoosePathType } from '@/components/common/ChoosePath'
import { USER_API_SOURCE_FILE_EXT_RXP } from '@/config/constant'
import { forwardRef, useImperativeHandle, useRef } from 'react'
import { handleImportLocalFiles } from './action'

export interface ScriptImportExportType {
  import: () => void
}

export default forwardRef<ScriptImportExportType>((props, ref) => {
  const choosePathRef = useRef<ChoosePathType>(null)

  useImperativeHandle(ref, () => ({
    import() {
      choosePathRef.current?.show({
        title: global.i18n.t('user_api_import_desc'),
        filter: USER_API_SOURCE_FILE_EXT_RXP,
      })
    },
  }))

  return <ChoosePath ref={choosePathRef} onConfirmMultiple={paths => { void handleImportLocalFiles(paths) }} />
})
