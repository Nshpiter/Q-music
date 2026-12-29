import { extname } from 'node:path'
import { buildSavePath } from '@renderer/store/download/utils'
import { getDownloadFilePath, isOfflineFile } from '@renderer/utils/music'
import type { HistoryEntry } from '@common/utils/playHistory'

// 与本地优先播放一致，只匹配同平台的曲目 ID 或 songId，不按歌名猜版本。
const downloadKeys = (track: LX.Music.MusicInfoOnline) => {
  const keys = [`${track.source}:id:${track.id}`]
  if (track.meta.songId != null && track.meta.songId !== '') keys.push(`${track.source}:song:${track.meta.songId}`)
  return keys
}

export const findOfflineTracks = async(
  entries: Array<HistoryEntry<LX.Music.MusicInfo>>,
  tasks: LX.Download.ListItem[],
  quality: LX.Quality,
  signal: AbortSignal,
) => {
  const downloads = new Map<string, LX.Download.ListItem[]>()
  for (const task of tasks) {
    if (!task.isComplate || task.status != 'completed') continue
    for (const key of downloadKeys(task.metadata.musicInfo)) {
      const list = downloads.get(key) ?? []
      list.push(task)
      downloads.set(key, list)
    }
  }
  const candidates = entries.filter(({ track, playCount }) => playCount > 0 &&
    (track.source == 'local' || downloadKeys(track).some(key => downloads.has(key))))
  const findFile = async(track: LX.Music.MusicInfo) => {
    if (track.source == 'local') return await isOfflineFile(track.meta.filePath) ? track.meta.filePath : ''
    const matches = new Set(downloadKeys(track).flatMap(key => downloads.get(key) ?? []))
    const ordered = [...matches].sort((a, b) => Number(b.metadata.quality == quality) - Number(a.metadata.quality == quality))
    for (const task of ordered) {
      if (signal.aborted) break
      const file = await getDownloadFilePath(task, buildSavePath(task), isOfflineFile)
      if (file) return file
    }
    return ''
  }

  const tracks = new Map<string, LX.Music.MusicInfoLocal>()
  // 限制同时访问磁盘的数量；离开筛选页后停止后续检查。
  let next = 0
  const scan = async() => {
    while (!signal.aborted && next < candidates.length) {
      const { track } = candidates[next++]
      const file = await findFile(track).catch(() => '')
      if (!file || signal.aborted) continue
      tracks.set(`${track.source}:${track.id}`, {
        id: file,
        source: 'local',
        name: track.name,
        singer: track.singer,
        interval: track.interval,
        meta: { filePath: file, songId: file, albumName: track.meta.albumName, ext: extname(file).slice(1) },
        offlineOrigin: track,
      })
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, candidates.length) }, scan))
  return tracks
}
