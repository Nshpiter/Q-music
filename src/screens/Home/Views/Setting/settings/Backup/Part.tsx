import { memo, useRef } from 'react'
import { StyleSheet, View } from 'react-native'

// import { gzip, ungzip } from 'pako'

import SubTitle from '../../components/SubTitle'
import Button from '../../components/Button'
import { useI18n } from '@/lang'
import ListImportExport, { type ListImportExportType } from './ListImportExport'


export default memo(() => {
  const t = useI18n()
  const listImportExportRef = useRef<ListImportExportType>(null)

  return (
    <>
      <SubTitle title={t('setting_backup_part')}>
        <View style={styles.list}>
          <Button onPress={() => listImportExportRef.current?.open('import', 'list')}>{t('setting_backup_part_import_list')}</Button>
          <Button onPress={() => listImportExportRef.current?.open('export', 'list')}>{t('setting_backup_part_export_list')}</Button>
          <Button onPress={() => listImportExportRef.current?.open('import', 'settings')}>{t('setting_backup_part_import_setting')}</Button>
          <Button onPress={() => listImportExportRef.current?.open('export', 'settings')}>{t('setting_backup_part_export_setting')}</Button>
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
