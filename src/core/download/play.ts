import RNFS from 'react-native-fs'

import { LIST_IDS } from '@/config/constant'
import { playNext, togglePlay } from '@/core/player/player'
import playerActions from '@/store/player/action'
import playerState from '@/store/player/state'
import { needsSharedFileAccess } from '@/utils/nativeModules/utils'
import { requestStoragePermission } from '@/utils/tools'
import { playAllFromLoader } from '@/core/player/selection'
import { getDownloadTasks, getDownloadTask } from './store'

const downloadedTrack = (task: NonNullable<ReturnType<typeof getDownloadTask>>): LX.Music.MusicInfoLocal => ({
  id: task.filePath!,
  source: 'local',
  name: task.musicInfo.name,
  singer: task.musicInfo.singer,
  interval: task.musicInfo.interval,
  meta: { songId: task.filePath!, filePath: task.filePath!, ext: task.fileName.split('.').pop()?.toLowerCase() ?? '', albumName: task.musicInfo.meta.albumName, picUrl: task.musicInfo.meta.picUrl },
})
// 按点击时的可见任务顺序加载，不把稍后完成的下载或其他筛选结果塞进队列。
export const playAllDownloads = async(selection = getDownloadTasks()) => playAllFromLoader('download-completed', async() => {
  const selected = selection.filter(task => task.status == 'completed' && task.filePath)
  const playable: typeof selection = []
  let granted: boolean | undefined
  let restricted = 0
  // 分批检查，只申请一次权限。拒绝共享目录权限时，应用目录中的歌曲仍可播放。
  for (let offset = 0; offset < selected.length; offset += 8) {
    let batch = selected.slice(offset, offset + 8)
    if (!granted) {
      const shared = await Promise.all(batch.map(async task => needsSharedFileAccess(task.filePath!)))
      if (granted === undefined && shared.some(Boolean)) granted = !!await requestStoragePermission()
      if (granted === false) {
        const accessible = batch.filter((_, index) => !shared[index])
        restricted += batch.length - accessible.length
        batch = accessible
      }
    }
    const exists = await Promise.all(batch.map(async task => RNFS.exists(task.filePath!).catch(() => false)))
    batch.forEach((task, index) => { if (exists[index]) playable.push(task) })
  }
  if (restricted && restricted == selected.length) throw new Error('storage_all_files_unconfirmed')
  const current = new Set(getDownloadTasks())
  const tracks = playable.filter(task => current.has(task)).map(downloadedTrack)
  if (!tracks.length) throw new Error('download_play_missing')
  return tracks
})

export const playDownloadTask = async(id: string) => {
  const task = getDownloadTask(id)
  if (task?.status != 'completed' || !task.filePath) throw new Error('download_play_missing')
  const filePath = task.filePath
  const current = playerState.playMusicInfo.musicInfo
  if (current && !('progress' in current) && current.source == 'local' && current.meta.filePath == filePath && playerState.isPlay) {
    togglePlay()
    return
  }
  if (await needsSharedFileAccess(filePath) && !await requestStoragePermission()) throw new Error('storage_all_files_unconfirmed')
  if (!await RNFS.exists(filePath) || getDownloadTask(id) !== task) throw new Error('download_play_missing')
  if (current === playerState.playMusicInfo.musicInfo && current && !('progress' in current) && current.source == 'local' && current.meta.filePath == filePath) {
    togglePlay()
    return
  }
  // 只传本地文件信息，避免在线歌曲的换源信息使离线播放重新请求音源。
  const musicInfo = downloadedTrack(task)
  playerActions.addTempPlayList([{ listId: LIST_IDS.PLAY_LATER, musicInfo, isTop: true }])
  await playNext()
}
