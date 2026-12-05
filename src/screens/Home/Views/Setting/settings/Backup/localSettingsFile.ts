import defaultSetting from '@/config/defaultSetting'
import { persistSetting, updateSetting } from '@/core/common'
import { createList, getListMusics, addListMusics } from '@/core/list'
import { playHistory } from '@/core/playHistory'
import listState from '@/store/list/state'
import settingState from '@/store/setting/state'
import { portableSettings } from '@/utils/cloudSnapshot'
import { backupCounts, localBackupLimit, parseLocalBackup, settingsForParts, type BackupPart, type LocalBackup } from '@/utils/localBackup'
import { readFile, writeFile } from '@/utils/fs'
import { getAllLists } from './actions'

export const exportLocalBackup = async(directory: string, parts: readonly BackupPart[]) => {
  const createdAt = Date.now()
  const data: LocalBackup = { format: 'qmusic-local', version: 1, createdAt }
  const settings = settingsForParts(portableSettings({ ...settingState.setting }, { ...defaultSetting }), parts)
  if (Object.keys(settings).length) data.settings = settings
  if (parts.includes('lists')) data.lists = await getAllLists()
  if (parts.includes('history')) {
    await playHistory.load()
    data.history = playHistory.snapshot().entries
  }
  if (!Object.values(backupCounts(data)).some(Boolean)) throw Error('backup_empty')
  const raw = JSON.stringify(data)
  if (raw.length > localBackupLimit) throw Error('backup_too_large')
  await writeFile(directory + '/Q-music-' + createdAt + '.json', raw)
}

export const readLocalBackup = async(path: string) => {
  const data = parseLocalBackup(await readFile(path), { ...defaultSetting })
  if (!Object.values(backupCounts(data)).some(Boolean)) throw Error('backup_empty')
  return data
}

export const restoreLocalBackup = async(data: LocalBackup, parts: readonly BackupPart[]) => {
  if (parts.includes('lists')) {
    for (const item of data.lists ?? []) {
      if (!listState.allList.some(list => list.id == item.id)) {
        await createList({
          id: item.id,
          name: item.name,
          list: item.list,
          source: 'source' in item ? item.source : undefined,
          sourceListId: 'sourceListId' in item ? item.sourceListId : undefined,
        })
        continue
      }
      const ids = new Set((await getListMusics(item.id)).map(song => song.id))
      const missing = item.list.filter(song => {
        if (ids.has(song.id)) return false
        ids.add(song.id)
        return true
      })
      if (missing.length) await addListMusics(item.id, missing, 'bottom')
    }
  }
  if (parts.includes('history') && data.history?.length) await playHistory.merge(data.history)
  const settings = settingsForParts(data.settings ?? {}, parts)
  if (Object.keys(settings).length) {
    updateSetting(settings)
    await persistSetting()
  }
}
