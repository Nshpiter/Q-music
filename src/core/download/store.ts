import type { DownloadTaskInfo } from './types'
import { getAllKeys, getDataMultiple, removeDataMultiple, writeAtomicData } from '@/plugins/storage'
import { toast } from '@/utils/tools'

type Listener = (tasks: DownloadTaskInfo[]) => void

const listeners = new Set<Listener>()
let tasks: DownloadTaskInfo[] = []
const prefix = '@download_task_v1:'
const taskKey = (id: string) => prefix + encodeURIComponent(id)
let restoring: Promise<void> | undefined
let pending = Promise.resolve()
let scheduled = false
let warned = false
const dirty = new Map<string, DownloadTaskInfo | null>()

const reportStorageError = () => {
  if (!warned) toast(global.i18n.t('download_storage_error'))
  warned = true
}

// 只存重新取址所需的歌曲字段，不落盘音频地址、脚本响应、鉴权参数及原始错误。
const serialize = (task: DownloadTaskInfo) => {
  const { id, status, reason, createdAt, requestedQuality, quality, filePath, fileName, musicInfo } = task
  const { meta, name, singer, source, interval } = musicInfo
  const qualitys = (meta.qualitys ?? []).map(item => ({
    type: item.type, size: item.size, ...('hash' in item ? { hash: item.hash } : {}),
  }))
  const _qualitys = Object.fromEntries(Object.entries(meta._qualitys ?? {}).map(([key, item]) => [
    key, { size: item.size, ...('hash' in item ? { hash: item.hash } : {}) },
  ]))
  return {
    id,
    status,
    reason,
    createdAt,
    requestedQuality,
    quality,
    filePath,
    fileName,
    downloaded: status == 'completed' ? task.downloaded : 0,
    musicInfo: {
      id: musicInfo.id,
      name,
      singer,
      source,
      interval,
      meta: {
        songId: meta.songId,
        albumId: meta.albumId,
        albumName: meta.albumName,
        qualitys,
        _qualitys,
        picUrl: meta.picUrl && /^https?:\/\/[^?#@]+$/i.test(meta.picUrl) ? meta.picUrl : null,
        ...(source == 'tx' ? { id: meta.id, strMediaMid: meta.strMediaMid, albumMid: meta.albumMid } : {}),
        ...(source == 'kg' ? { hash: meta.hash } : {}),
        ...(source == 'mg' ? { copyrightId: meta.copyrightId } : {}),
      },
    },
  }
}

const restoreTask = (key: string, value: unknown): DownloadTaskInfo | null => {
  const row = value as DownloadTaskInfo
  const validQuality = (q: LX.Quality) => ['128k', '192k', '320k', 'flac', 'flac24bit', 'ape', 'wav'].includes(q)
  if (!row?.musicInfo?.meta || typeof row.id != 'string' || taskKey(row.id) != key ||
    !['tx', 'wy', 'kw', 'kg', 'mg', 'bi'].includes(row.musicInfo.source) || !validQuality(row.quality) ||
    !validQuality(row.requestedQuality) || typeof row.fileName != 'string' || !['completed', 'error', 'run', 'waiting'].includes(row.status)) return null
  const completed = row.status == 'completed'
  if (completed && (typeof row.filePath != 'string' || !row.filePath.startsWith('/') || !row.filePath.endsWith('/' + row.fileName) ||
    row.filePath.split('/').some(part => part == '..' || part == '.') || /[\\/]/.test(row.fileName) || !/\.(?:mp3|flac|m4a|ape|wav)$/i.test(row.fileName))) return null
  const size = completed && Number.isFinite(row.downloaded) ? row.downloaded : 0
  return {
    ...row,
    status: completed ? 'completed' : 'error',
    statusText: '',
    saving: false,
    speed: '',
    reason: row.status == 'run' || row.status == 'waiting' ? 'download_interrupted' : row.reason,
    progress: completed ? 100 : 0,
    downloaded: size,
    total: size,
    filePath: completed ? row.filePath : null,
  }
}

// 批量添加合并为一次写入，进度、速度和排队转运行不触发持久化。只写变更任务。
const persist = (id: string, task: DownloadTaskInfo | null) => {
  dirty.set(taskKey(id), task)
  if (scheduled) return
  scheduled = true
  pending = pending.then(async() => {
    scheduled = false
    const batch = [...dirty]
    dirty.clear()
    try {
      const writes: Array<[string, unknown]> = []
      const removed: string[] = []
      for (const [key, item] of batch) {
        if (item) writes.push([key, serialize(item)])
        else removed.push(key)
      }
      if (writes.length) await writeAtomicData(writes)
      if (removed.length) await removeDataMultiple(removed)
      warned = false
    } catch {
      for (const [key, item] of batch) if (!dirty.has(key)) dirty.set(key, item)
      reportStorageError()
    }
  })
}

const emit = () => {
  const snapshot = [...tasks]
  for (const listener of listeners) listener(snapshot)
}

export const restoreDownloadTasks = async() => {
  restoring ??= getAllKeys().then(async keys => {
    const ids = keys.filter(key => key.startsWith(prefix))
    if (!ids.length) return
    const rows = await getDataMultiple(ids)
    const restored = rows.map(([key, value]) => restoreTask(key, value)).filter((item): item is DownloadTaskInfo => !!item)
    const current = new Set(tasks.map(item => item.id))
    tasks = [...tasks, ...restored.filter(item => !current.has(item.id)).sort((a, b) => b.createdAt - a.createdAt)]
    emit()
  }).catch(() => {
    restoring = undefined
    reportStorageError()
  })
  return restoring
}

export const getDownloadTasks = (): DownloadTaskInfo[] => {
  return [...tasks]
}

export const getDownloadTask = (id: string): DownloadTaskInfo | undefined => {
  return tasks.find(task => task.id === id)
}

export const subscribeDownloadTasks = (listener: Listener): (() => void) => {
  listeners.add(listener)
  listener(getDownloadTasks())
  return () => {
    listeners.delete(listener)
  }
}

export const upsertDownloadTask = (task: DownloadTaskInfo) => {
  const index = tasks.findIndex(t => t.id === task.id)
  if (index < 0 || (task.status != 'run' && tasks[index].status != task.status)) persist(task.id, task)
  if (index < 0) {
    tasks = [task, ...tasks]
  } else {
    tasks = [...tasks.slice(0, index), task, ...tasks.slice(index + 1)]
  }
  emit()
}

// 授权期间任务可能已被删除或替换。按点击时的顺序去重，只发布一次完整快照。
export const requeueFailedDownloads = (snapshot: DownloadTaskInfo[]) => {
  const current = new Set(tasks)
  const updates = new Map<DownloadTaskInfo, DownloadTaskInfo>()
  for (const task of snapshot) {
    if (task.status != 'error' || !current.has(task)) continue
    updates.set(task, { ...task, status: 'waiting', statusText: '', reason: undefined, progress: 0, downloaded: 0, total: 0, speed: '' })
  }
  if (!updates.size) return []
  tasks = tasks.map(task => updates.get(task) ?? task)
  for (const task of updates.values()) persist(task.id, task)
  emit()
  return Array.from(updates.keys(), task => task.id)
}

export const removeDownloadTask = (id: string) => {
  persist(id, null)
  tasks = tasks.filter(task => task.id !== id)
  emit()
}
