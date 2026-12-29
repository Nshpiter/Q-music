import { getDownloadTasks, restoreDownloadTasks, subscribeDownloadTasks } from '@/core/download/store'
import { stat } from '@/utils/fs'
import { getCachedMusicIds, getOfflineCacheUrl } from './offlineCache'

type Track = LX.Music.MusicInfo
interface OfflineAudio { url: string, quality: LX.Quality, isFromCache?: boolean }

// 下载进度和速度每秒会变化多次，只有已完成的文件变化才需要重新检查历史。
export const subscribeOfflineDownloads = (refresh: () => void) => {
  let previous: ReturnType<typeof getDownloadTasks> | undefined
  return subscribeDownloadTasks(tasks => {
    const completed = tasks.filter(task => task.status == 'completed' && task.filePath)
    const changed = previous && (previous.length != completed.length || previous.some((task, index) => task !== completed[index]))
    previous = completed
    if (changed) refresh()
  })
}

const trackKeys = ({ source, id, meta }: Track) => {
  const keys = [`${source}:id:${id}`]
  if (meta.songId != null && String(meta.songId)) keys.push(`${source}:song:${meta.songId}`)
  return keys
}

// 只在查看离线历史和实际点播时检查，不把文件路径或播放地址写入在线歌曲。
export const resolveOfflinePlayback = async(tracks: Track[], signal?: AbortSignal) => {
  const available = new Map<Track, OfflineAudio>()
  if (!tracks.length || signal?.aborted) return available
  await restoreDownloadTasks()
  if (signal?.aborted) return available
  const downloads = new Map<string, string[]>()
  const files = new Map<string, { size: number, quality: LX.Quality }>()
  for (const task of getDownloadTasks()) {
    if (task.status != 'completed' || !task.filePath) continue
    files.set(task.filePath, { size: task.downloaded, quality: task.quality })
    for (const key of trackKeys(task.musicInfo)) {
      const paths = downloads.get(key) ?? []
      paths.push(task.filePath)
      downloads.set(key, paths)
    }
  }

  const checks = new Map<string, Promise<boolean>>()
  const readable = async(path: string) => {
    let check = checks.get(path)
    if (!check) {
      check = stat(path).then(file => file.isFile && file.canRead && file.size > 0 && file.size >= (files.get(path)?.size ?? 0)).catch(() => false)
      checks.set(path, check)
    }
    return check
  }
  // 只对候选文件过桥，限制大歌单的并发；同一首的下载记录和本地记录共用一次检查。
  const candidates = []
  for (const track of tracks) {
    if (track.source != 'local' && !downloads.size) continue
    const paths = track.source == 'local' ? [track.meta.filePath] : trackKeys(track).flatMap(key => downloads.get(key) ?? [])
    if (paths.length) candidates.push({ track, paths })
  }
  for (let index = 0; index < candidates.length && !signal?.aborted; index += 8) {
    await Promise.all(candidates.slice(index, index + 8).map(async({ track, paths }) => {
      for (const path of new Set(paths)) {
        if (!path || !/^(?:\/|file:\/\/\/|content:\/\/)/.test(path) || !await readable(path)) continue
        available.set(track, { url: path, quality: files.get(path)?.quality ?? '128k' })
        break
      }
    }))
  }
  if (signal?.aborted) return available
  const remaining = tracks.filter(track => track.source != 'local' && !available.has(track))
  if (!remaining.length) return available
  const cachedIds = await getCachedMusicIds().catch(() => new Set<string>())
  for (const track of remaining) {
    if (cachedIds.has(track.id)) {
      available.set(track, { url: getOfflineCacheUrl(track.id), quality: '128k', isFromCache: true })
    }
  }
  return available
}
