import { addListMusics, createList, getListMusics, removeUserList, setFetchingListStatus } from '@/core/list'
import { confirmDialog, handleReadFile, handleSaveFile, showImportTip, toast, toMD5 } from '@/utils/tools'
import syncSourceList from '@/core/syncSourceList'
import { playlistSyncErrorKey } from '@/core/musicAccount/syncState'
import { log } from '@/utils/log'
import { filterFileName, filterMusicList, formatPlayTime2, toNewMusicInfo } from '@/utils'
import { handleImportListPart } from '@/screens/Home/Views/Setting/settings/Backup/actions'
import { readMetadata, scanAudioFiles, type MusicMetadataFull } from '@/utils/localMediaMetadata'
import settingState from '@/store/setting/state'
import listState from '@/store/list/state'
import { type FileType } from '@/utils/fs'

export const handleRemove = (listInfo: LX.List.UserListInfo) => {
  void confirmDialog({
    message: global.i18n.t('list_remove_tip', { name: listInfo.name }),
    confirmButtonText: global.i18n.t('list_remove_tip_button'),
  }).then(isRemove => {
    if (!isRemove) return
    void removeUserList([listInfo.id])
  })
}

const readListData = async(path: string) => {
  let configData: any
  try {
    configData = await handleReadFile(path)
  } catch (error: any) {
    log.error(error.stack)
    throw error
  }
  let listData: LX.ConfigFile.MyListInfoPart['data']
  switch (configData.type) {
    case 'playListPart':
      listData = configData.data
      listData.list = filterMusicList(listData.list.map(m => toNewMusicInfo(m)))
      break
    case 'playListPart_v2':
      listData = configData.data
      break
    default:
      showImportTip(configData.type as string)
      return null
  }
  return listData
}

export const handleImport = (path: string, position: number) => {
  toast(global.i18n.t('setting_backup_part_import_list_tip_unzip'))
  void readListData(path).then(async listData => {
    if (listData == null) return
    void handleImportListPart(listData, position)
  }).catch((err) => {
    log.error(err)
    toast(global.i18n.t('setting_backup_part_import_list_tip_error'))
  })
}

const exportList = async(listInfo: LX.List.MyListInfo, path: string) => {
  const data = JSON.parse(JSON.stringify({
    type: 'playListPart_v2',
    data: {
      ...listInfo,
      list: await getListMusics(listInfo.id),
    },
  }))
  try {
    await handleSaveFile(`${path}/lx_list_part_${filterFileName(listInfo.name)}.lxmc`, data)
  } catch (error: any) {
    log.error(error.stack)
  }
}
export const handleExport = (listInfo: LX.List.MyListInfo, path: string) => {
  toast(global.i18n.t('setting_backup_part_export_list_tip_zip'))
  exportList(listInfo, path).then(() => {
    toast(global.i18n.t('setting_backup_part_export_list_tip_success'))
  }).catch((err: any) => {
    log.error(err.message)
    toast(global.i18n.t('setting_backup_part_export_list_tip_failed') + ': ' + (err.message as string))
  })
}

export const handleSync = (listInfo: LX.List.UserListInfo) => {
  void confirmDialog({
    message: global.i18n.t('list_sync_confirm_tip', { name: listInfo.name }),
    confirmButtonText: global.i18n.t('list_update_modal__update'),
  }).then(isSync => {
    if (!isSync) return
    void syncSourceList(listInfo).then(() => {
      toast(global.i18n.t('list_update_success', { name: listInfo.name }))
    }).catch((error: unknown) => {
      if (listInfo.sourceListId?.startsWith('account:')) {
        toast(global.i18n.t(playlistSyncErrorKey(error instanceof Error ? error.message : '')))
        return
      }
      toast(global.i18n.t('list_update_error', { name: listInfo.name }))
    })
  })
}

export const buildLocalMusicInfoByFilePath = (file: FileType): LX.Music.MusicInfoLocal => {
  const index = file.name.lastIndexOf('.')
  return {
    id: file.path,
    name: file.name.substring(0, index),
    singer: '',
    source: 'local',
    interval: null,
    meta: {
      albumName: '',
      filePath: file.path,
      songId: file.path,
      picUrl: '',
      ext: file.name.substring(index + 1),
    },
  }
}
export const buildLocalMusicInfo = (filePath: string, metadata: MusicMetadataFull): LX.Music.MusicInfoLocal => {
  return {
    id: filePath,
    name: metadata.name,
    singer: metadata.singer,
    source: 'local',
    interval: formatPlayTime2(metadata.interval),
    meta: {
      albumName: metadata.albumName,
      filePath,
      songId: filePath,
      picUrl: '',
      ext: metadata.ext,
    },
  }
}
// 不同时向同一个专辑歌单写入两次扫描的结果。
let scanning = false
export const handleImportMediaFile = async(listInfo: LX.List.MyListInfo, path: string, byAlbum = false) => {
  const t = global.i18n.t.bind(global.i18n)
  if (scanning) {
    toast(t('list_local_scanning'), 'long')
    return
  }
  scanning = true
  setFetchingListStatus(listInfo.id, true)
  try {
    toast(t('list_local_scanning'))
    const { files, unreadable } = await scanAudioFiles(path)
    const groups = new Map<string, { name: string, songs: LX.Music.MusicInfoLocal[] }>()
    let skipped = 0
    for (let start = 0; start < files.length; start += 5) {
      const songs = await Promise.all(files.slice(start, start + 5).map(async file => {
        try {
          const info = await readMetadata(file.path)
          if (info) return buildLocalMusicInfo(file.path, info)
        } catch { /* 单个损坏文件不影响同批次歌曲。 */ }
        return null
      }))
      for (const song of songs) {
        if (!song) { skipped++; continue }
        const name = byAlbum ? song.meta.albumName?.trim() : ''
        const id = name ? 'localalbum_' + toMD5(name.normalize('NFC').toLowerCase()) : listInfo.id
        let group = groups.get(id)
        if (!group) groups.set(id, group = { name: name || listInfo.name, songs: [] })
        group.songs.push(song)
      }
    }
    let added = 0
    let duplicates = 0
    for (const [id, { name, songs }] of groups) {
      if (!listState.allList.some(list => list.id == id)) {
        if (id == listInfo.id) throw Error('Target playlist removed')
        await createList({ id, name, list: songs })
        added += songs.length
        continue
      }
      const existing = new Set((await getListMusics(id)).map(song => song.id))
      const fresh = songs.filter(song => !existing.has(song.id))
      if (fresh.length) await addListMusics(id, fresh, settingState.setting['list.addMusicLocationType'])
      added += fresh.length
      duplicates += songs.length - fresh.length
    }
    let message = files.length ? t('list_local_result', { added, duplicates, skipped }) : t('list_select_local_file_empty_tip')
    if (unreadable) message += ' ' + t('list_local_unreadable', { count: unreadable })
    toast(message, 'long')
  } catch (error) {
    log.warn(String(error))
    toast(t('list_local_import_failed'), 'long')
  } finally {
    // 只有持有扫描锁的任务会进入 finally。
    // eslint-disable-next-line require-atomic-updates
    scanning = false
    setFetchingListStatus(listInfo.id, false)
  }
}
