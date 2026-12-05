import defaultSetting from '@/config/defaultSetting'
import { persistSetting, updateSetting } from '@/core/common'
import settingState from '@/store/setting/state'
import { parseCloudSnapshot, portableSettings, type CloudSnapshot } from '@/utils/cloudSnapshot'
import { readFile, writeFile } from '@/utils/fs'
import { confirmDialog, toast } from '@/utils/tools'

export const localSettingsFile = async(action: 'import' | 'export', path: string) => {
  const t = global.i18n.t.bind(global.i18n)
  const defaults = { ...defaultSetting }
  try {
    if (action == 'export') {
      const createdAt = Date.now()
      const snapshot: CloudSnapshot = {
        format: 'qmusic-config',
        version: 1,
        platform: 'android',
        createdAt,
        settings: portableSettings({ ...settingState.setting }, defaults),
      }
      await writeFile(path + '/Q-music-settings-' + createdAt + '.json', JSON.stringify(snapshot, null, 2))
      toast(t('setting_backup_part_export_list_tip_success'))
      return
    }
    const snapshot = parseCloudSnapshot(await readFile(path))
    const updates = portableSettings(snapshot.settings ?? {}, defaults)
    const count = Object.keys(updates).length
    if (!count) throw new Error('empty settings')
    if (!await confirmDialog({ message: t('local_settings_restore', { count }), bgClose: false })) return
    updateSetting(updates)
    await persistSetting()
    toast(t('setting_backup_part_import_list_tip_success'))
  } catch {
    toast(t('local_settings_error'), 'long')
  }
}
