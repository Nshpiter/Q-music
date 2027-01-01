import { BILIBILI_HEADERS, isBilibiliMediaUrl } from '@/utils/bilibili'
import RNFS from 'react-native-fs'
import settingState from '@/store/setting/state'

// 下载只解析在线地址，不能复用播放器的本地文件优先策略。
import { getMusicPlayUrlInfo } from '@/core/music/online'
import { requestStoragePermission } from '@/utils/tools'
import { NativeModules } from 'react-native'
import {
  getDownloadTask,
  getDownloadTasks,
  removeDownloadTask,
  requeueFailedDownloads,
  restoreDownloadTasks,
  upsertDownloadTask,
} from './store'
import type { DownloadStatus, DownloadTaskInfo } from './types'
import { getDownloadDirectory } from './location'

const { UtilsModule } = NativeModules

const PROGRESS_THROTTLE = 300
const MAX_CONCURRENT = 2

const QUALITY_EXT: Record<LX.Quality, LX.Download.FileExt> = {
  '128k': 'mp3',
  '192k': 'mp3',
  '320k': 'mp3',
  flac: 'flac',
  flac24bit: 'flac',
  ape: 'ape',
  wav: 'wav',
}

interface RunningTask { controller: AbortController, jobId?: number }
const runningTasks = new Map<string, RunningTask>()
const deletingTasks = new Set<string>()
const waitingQueue: string[] = []
let clearingCache = false
let lastCreatedAt = 0

const formatSpeed = (bytesPerSecond: number) => {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '--'
  const mb = bytesPerSecond / 1024 / 1024
  return mb >= 1 ? `${mb.toFixed(1)}M/s` : `${Math.max(bytesPerSecond / 1024, 1).toFixed(0)}K/s`
}

const buildFileName = (musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality) => {
  const ext = musicInfo.source == 'bi' ? 'm4a' : QUALITY_EXT[quality]
  switch (settingState.setting['download.fileName']) {
    case '歌手 - 歌名': return `${musicInfo.singer} - ${musicInfo.name}.${ext}`
    case '歌名': return `${musicInfo.name}.${ext}`
    default: return `${musicInfo.name} - ${musicInfo.singer}.${ext}`
  }
}

const buildTask = (musicInfo: LX.Music.MusicInfoOnline, quality: LX.Quality): DownloadTaskInfo => {
  const fileName = buildFileName(musicInfo, quality)
  return {
    id: `${musicInfo.source}:${musicInfo.id}_${quality}`,
    createdAt: (lastCreatedAt = Math.max(lastCreatedAt + 1, Date.now())),
    requestedQuality: quality,
    status: 'waiting',
    statusText: '',
    progress: 0,
    downloaded: 0,
    total: 0,
    speed: '',
    musicInfo,
    quality,
    fileName,
    filePath: null,
  }
}

const patchTask = (id: string, patch: Partial<DownloadTaskInfo>) => {
  const task = getDownloadTask(id)
  if (!task) return
  upsertDownloadTask({ ...task, ...patch })
}

const scanMediaFile = async(filePath: string) => {
  try {
    await UtilsModule.scanMediaFile(filePath)
  } catch (err) {
    console.log('scan media file failed', err)
  }
}

// 下载可并行，落盘串行检查重名，保留同名歌曲及用户原有文件。
let pendingSave = Promise.resolve()
const saveDownload = async(directory: string, fileName: string, temporaryFile: string) => {
  const save = pendingSave.then(async() => {
    const cleanName = fileName.replace(/[\\/]/g, '_')
    const extension = cleanName.lastIndexOf('.')
    let target = directory + '/' + cleanName
    for (let suffix = 2; await RNFS.exists(target); suffix++) {
      target = directory + '/' + cleanName.slice(0, extension) + ' (' + suffix + ')' + cleanName.slice(extension)
    }
    await RNFS.moveFile(temporaryFile, target)
    return target
  })
  pendingSave = save.then(() => {}, () => {})
  return save
}

type FailureReason = NonNullable<DownloadTaskInfo['reason']>
type DownloadStage = 'resolve' | 'transfer' | 'save'

const failureReason = (stage: DownloadStage, error: unknown): FailureReason => {
  // 只保留可翻译的原因，不把带临时签名的错误原文带到任务记录。
  const err = error as { code?: string, message?: string } | null
  const message = `${err?.code ?? ''} ${err?.message ?? ''}`
  if (/ENOSPC|no space left|disk full/i.test(message)) return 'download_no_space'
  if (stage == 'save' || /EACCES|EPERM|EROFS|permission denied/i.test(message)) return 'download_save_error'
  if (/\b(?:401|403)\b|unauthorized|forbidden|未登录|登录失效|登录过期|需要登录/i.test(message)) return 'download_access_denied'
  if (/\b429\b|too many requests|服务器繁忙/i.test(message)) return 'download_busy'
  if (/timed?\s*out|ETIMEDOUT|ECONN|UnknownHost|Unable to resolve host|超时|无法连接到服务器/i.test(message)) return 'download_network_error'
  if (stage == 'transfer') return 'download_network_error'
  if (/quality (?:unavailable|not supported)|unsupported quality|音质不可用/i.test(message)) return 'download_quality_unavailable'
  return 'download_no_url'
}

const checkResponse = (status: number, size: number, expected: number, headers: Record<string, string>): FailureReason | undefined => {
  if (status == 401 || status == 403) return 'download_access_denied'
  if (status == 429) return 'download_busy'
  if (status == 404 || status == 410) return 'download_no_url'
  if (status < 200 || status >= 300) return 'download_network_error'
  const type = headers['content-type'] ?? ''
  if (/^(?:text\/(?:html|xml)|application\/(?:[\w.-]+\+)?(?:json|xml))/i.test(type)) return 'download_invalid_response'
  // 分段响应的 Content-Length 仅表示该段字节数，不能当作完整文件大小。
  if (status == 206 || headers['content-range']) {
    const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(headers['content-range'] ?? '')
    if (!range || Number(range[1]) + 1 != size || Number(range[2]) != size) return 'download_incomplete'
  }
  if (!(size > 0) || (expected > 0 && size != expected)) return 'download_incomplete'
}

const runTask = async(taskId: string, run: RunningTask) => {
  const task = getDownloadTask(taskId)
  if (!task) return

  patchTask(taskId, { status: 'run', statusText: '' })
  const { signal } = run.controller
  let temporary: string | undefined
  let stage: DownloadStage = 'resolve'
  let failure: FailureReason | undefined
  try {
    // 开始任务时固定目录，解析地址或下载期间修改设置不影响当前任务。
    const directory = getDownloadDirectory()
    const { url, quality: actualQuality } = await getMusicPlayUrlInfo({
      musicInfo: task.musicInfo,
      quality: task.requestedQuality,
      // 下载任务（含重试）不能复用可能已失效的播放器临时地址。
      isRefresh: true,
      allowToggleSource: false,
      signal,
    })
    if (signal.aborted) throw new Error('cancelled')
    if (!/^https?:\/\//i.test(url)) throw new Error('invalid download URL')
    stage = 'save'
    const dirExists = await RNFS.exists(directory)
    if (!dirExists) await RNFS.mkdir(directory)
    if (signal.aborted) throw new Error('cancelled')
    const toFile = `${RNFS.CachesDirectoryPath}/download_${Date.now()}_${Math.random().toString(36).slice(2)}.tmp`
    temporary = toFile
    let expected = 0
    const headers: Record<string, string> = {}

    let lastEmit = 0
    let lastBytes = 0
    let lastTime = 0
    stage = 'transfer'
    const downloadPromise = RNFS.downloadFile({
      fromUrl: url,
      headers: isBilibiliMediaUrl(url) ? BILIBILI_HEADERS : undefined,
      toFile,
      background: false,
      connectionTimeout: 15000,
      readTimeout: 30000,
      progressInterval: PROGRESS_THROTTLE,
      begin: res => {
        expected = res.contentLength
        for (const [name, value] of Object.entries(res.headers ?? {})) headers[name.toLowerCase()] = String(value)
      },
      progress: (res) => {
        if (signal.aborted || runningTasks.get(taskId) !== run || run.jobId == null) return
        const now = Date.now()
        if (now - lastEmit < PROGRESS_THROTTLE) return
        const elapsed = lastTime ? (now - lastTime) / 1000 : 0
        const speed = elapsed > 0 ? formatSpeed((res.bytesWritten - lastBytes) / elapsed) : ''
        lastEmit = now
        lastBytes = res.bytesWritten
        lastTime = now
        patchTask(taskId, {
          progress: res.contentLength > 0 ? Math.min(Math.round((res.bytesWritten / res.contentLength) * 100), 99) : 0,
          downloaded: res.bytesWritten,
          total: Math.max(0, res.contentLength),
          speed,
        })
      },
    })

    run.jobId = downloadPromise.jobId
    const result = await downloadPromise.promise
    run.jobId = undefined
    if (signal.aborted) throw new Error('cancelled')
    failure = checkResponse(result.statusCode, result.bytesWritten, expected, headers)
    if (failure) throw new Error(failure)

    stage = 'save'
    const extension = task.musicInfo.source == 'bi' ? 'm4a' : QUALITY_EXT[actualQuality]
    const fileName = task.fileName.slice(0, task.fileName.lastIndexOf('.') + 1) + extension
    patchTask(taskId, { saving: true, speed: '' })
    const filePath = await saveDownload(directory, fileName, toFile)
    temporary = undefined
    patchTask(taskId, {
      status: 'completed',
      saving: false,
      progress: 100,
      downloaded: result.bytesWritten,
      total: result.bytesWritten,
      quality: actualQuality,
      statusText: '',
      filePath,
      fileName: filePath.slice(filePath.lastIndexOf('/') + 1),
    })
    void scanMediaFile(filePath)
  } catch (err) {
    run.jobId = undefined
    patchTask(taskId, {
      status: 'error',
      saving: false,
      speed: '',
      reason: signal.aborted ? 'download_cancelled' : failure ?? failureReason(stage, err),
      statusText: '',
    })
  } finally {
    if (temporary) await RNFS.unlink(temporary).catch(() => {})
  }
}

const scheduleNext = () => {
  if (clearingCache) return
  while (runningTasks.size < MAX_CONCURRENT && waitingQueue.length) {
    const taskId = waitingQueue.shift()!
    if (runningTasks.has(taskId) || deletingTasks.has(taskId) || getDownloadTask(taskId)?.status != 'waiting') continue
    const run = { controller: new AbortController() }
    runningTasks.set(taskId, run)
    void runTask(taskId, run).finally(() => {
      runningTasks.delete(taskId)
      scheduleNext()
    })
  }
}

// 缓存目录也是 RNFS 的下载暂存目录。清理期间可以入队，但要等清理结束再创建临时文件。
export const withIdleDownloadCache = async(clean: () => Promise<void>) => {
  if (runningTasks.size || clearingCache) return false
  clearingCache = true
  try {
    await clean()
    return true
  } finally {
    // 同步独占后才进入 try；其他清理请求在入口直接返回。
    // eslint-disable-next-line require-atomic-updates
    clearingCache = false
    scheduleNext()
  }
}

export const cancelDownload = (taskId: string) => {
  const run = runningTasks.get(taskId)
  if (!run || run.controller.signal.aborted || getDownloadTask(taskId)?.saving) return
  run.controller.abort()
  if (run.jobId != null) RNFS.stopDownload(run.jobId)
}

/**
 * 添加下载任务：自动请求存储权限，去重后进入下载队列
 */
export const downloadMusics = async(musicInfos: LX.Music.MusicInfoOnline[], quality: LX.Quality) => {
  await restoreDownloadTasks()
  const isGranted = await requestStoragePermission()
  if (!isGranted) return false
  return enqueueDownloads(musicInfos, quality)
}

const enqueueDownloads = async(musicInfos: LX.Music.MusicInfoOnline[], quality: LX.Quality) => {
  let added = false
  for (const musicInfo of musicInfos) {
    const task = buildTask(musicInfo, quality)
    let existing = getDownloadTask(task.id)
    if (existing?.status == 'completed' && existing.filePath) {
      const available = await RNFS.exists(existing.filePath).catch(() => true)
      if (available || existing !== getDownloadTask(task.id)) continue
      existing = undefined
    }
    if (deletingTasks.has(task.id) || runningTasks.has(task.id) || (existing && existing.status != 'error')) continue
    upsertDownloadTask({ ...task, status: 'waiting' })
    waitingQueue.push(task.id)
    added = true
  }
  scheduleNext()
  return added ? true : 'duplicate'
}

export const retryDownload = async(target?: string | DownloadTaskInfo[], quality?: LX.Quality) => {
  const taskId = typeof target == 'string' ? target : undefined
  const tasks = Array.isArray(target) ? target : getDownloadTasks()
  const failed = tasks.filter(task => task.status == 'error' && (taskId == null || task.id === taskId))
  if (!failed.length || !await requestStoragePermission()) return
  const ready = failed.filter(task => !runningTasks.has(task.id) && !deletingTasks.has(task.id))
  if (!ready.length) return
  // 单首改档沿用正常入队去重规则，入队成功才替换失败记录。批量重试始终保留原档位。
  if (taskId && quality && quality != ready[0].requestedQuality) {
    const task = ready[0]
    if (getDownloadTask(task.id) !== task) return
    const result = await enqueueDownloads([task.musicInfo], quality)
    if (result === true && getDownloadTask(task.id) === task) removeDownloadTask(task.id)
    return result
  }
  for (const id of requeueFailedDownloads(ready)) waitingQueue.push(id)
  scheduleNext()
}

export const deleteDownloadTask = async(taskId: string, deleteFile = false) => {
  const task = getDownloadTask(taskId)
  if (!task || runningTasks.has(taskId) || deletingTasks.has(taskId)) return
  deletingTasks.add(taskId)
  try {
    if (deleteFile && task.filePath) {
      if (await RNFS.exists(task.filePath)) await RNFS.unlink(task.filePath)
    }
    // 成功后再移除记录；失败时保留任务，用户可以重试。
    for (let index = waitingQueue.length - 1; index >= 0; index--) {
      if (waitingQueue[index] == taskId) waitingQueue.splice(index, 1)
    }
    removeDownloadTask(taskId)
  } finally {
    deletingTasks.delete(taskId)
  }
}

export type { DownloadStatus, DownloadTaskInfo }
