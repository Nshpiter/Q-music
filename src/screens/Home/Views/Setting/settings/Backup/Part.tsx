import { memo, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

// import { gzip, ungzip } from 'pako'

import SubTitle from '../../components/SubTitle'
import Button from '../../components/Button'
import { useI18n } from '@/lang'
import LocalBackupPanel from './LocalBackupPanel'
import ListImportExport, { type ListImportExportType } from './ListImportExport'


export default memo(() => {
  const t = useI18n()
  const listImportExportRef = useRef<ListImportExportType>(null)

  return (
    <>
      <LocalBackupPanel />
      <SubTitle title={t('backup_legacy_lists')}>
        <View style={styles.list}>
          <Button onPress={() => listImportExportRef.current?.open('import')}>{t('setting_backup_part_import_list')}</Button>
          <Button onPress={() => listImportExportRef.current?.open('export')}>{t('setting_backup_part_export_list')}</Button>
        </View>
      </SubTitle>
      <ListImportExport ref={listImportExportRef} />
    </>
  )
})

const styles = StyleSheet.create({
  list: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
})
