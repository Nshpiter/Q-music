import { useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import ChoosePath, { type ChoosePathType } from '@/components/common/ChoosePath'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import DownloadEntry from '@/components/DownloadEntry'
import { updateSetting } from '@/core/common'
import { useTheme } from '@/store/theme/hook'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { toast } from '@/utils/tools'
import { DEFAULT_DOWNLOAD_DIRECTORY, getDownloadDirectory, saveDownloadDirectory } from '@/core/download/location'
import Section from '../components/Section'

const qualityOptions = [
  ['follow', 'download_quality_follow'],
  ['128k', 'play_detail_quality_standard'],
  ['320k', 'play_detail_quality_high'],
  ['flac', 'play_detail_quality_lossless'],
  ['flac24bit', 'play_detail_quality_hires'],
] as const
const fileNameOptions = [
  ['歌名 - 歌手', 'download_file_name_1'], ['歌手 - 歌名', 'download_file_name_2'], ['歌名', 'download_file_name_3'],
] as const

export default () => {
  const theme = useTheme()
  const t = useI18n()
  const selected = useSettingValue('download.directory')
  const downloadQuality = useSettingValue('download.quality')
  const fileName = useSettingValue('download.fileName')
  const picker = useRef<ChoosePathType>(null)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const save = async(path: string) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await saveDownloadDirectory(path)
      toast(t('download_directory_saved'))
    } catch (error) {
      toast(t(error instanceof Error && error.message == 'storage_all_files_unconfirmed' ? 'storage_all_files_unconfirmed' : 'download_directory_failed'), 'long')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return <>
    <Section title={t('download_directory')}>
      <View style={styles.content}>
        <Text selectable size={13} style={styles.path} color={theme['q-text-primary']}>{getDownloadDirectory()}</Text>
        <Text size={12} style={styles.hint} color={theme['q-text-secondary']}>{t('download_directory_hint')}</Text>
        <View style={styles.actions}>
          <Button disabled={busy} onPress={() => { picker.current?.show({ title: t('download_directory_choose'), dirOnly: true }) }} style={[styles.button, { backgroundColor: theme['q-surface-tint'] }]}><Text size={13} color={theme['q-accent-text']}>{t(busy ? 'loading' : 'download_directory_choose')}</Text></Button>
          {selected ? <Button disabled={busy} onPress={() => { void save(DEFAULT_DOWNLOAD_DIRECTORY) }} style={styles.button}><Text size={13} color={theme['q-text-secondary']}>{t('download_directory_reset')}</Text></Button> : null}
        </View>
      </View>
    </Section>
    <Section title={t('download_quality')}>
      <View style={styles.content}>
        <View style={styles.options}>
          {qualityOptions.map(([id, label]) => (
            <Button
              key={id}
              onPress={() => { updateSetting({ 'download.quality': id }) }}
              style={[styles.button, {
                backgroundColor: downloadQuality == id ? theme['q-surface-tint'] : theme['q-surface-base'],
                borderColor: downloadQuality == id ? theme['q-accent'] : theme['q-outline'],
              }]}
            >
              <Text size={13} color={downloadQuality == id ? theme['q-accent-text'] : theme['q-text-secondary']}>
                {t(label)}
              </Text>
            </Button>
          ))}
        </View>
        <Text size={12} color={theme['q-text-secondary']}>{t('download_settings_hint')}</Text>
      </View>
    </Section>
    <Section title={t('download_file_name')}>
      <View style={styles.content}>
        <View style={styles.options}>
          {fileNameOptions.map(([id, label]) => (
            <Button
              key={id}
              onPress={() => { updateSetting({ 'download.fileName': id }) }}
              style={[styles.button, {
                backgroundColor: fileName == id ? theme['q-surface-tint'] : theme['q-surface-base'],
                borderColor: fileName == id ? theme['q-accent'] : theme['q-outline'],
              }]}
            >
              <Text size={13} color={fileName == id ? theme['q-accent-text'] : theme['q-text-secondary']}>
                {t(label)}
              </Text>
            </Button>
          ))}
        </View>
      </View>
    </Section>
    <DownloadEntry />
    <ChoosePath ref={picker} onConfirm={path => { void save(path) }} />
  </>
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 16, gap: 14 },
  path: { lineHeight: 21 },
  hint: { lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
})
