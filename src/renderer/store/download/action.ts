import {
  downloadTasksGet,
  // downloadListClear,
  downloadTasksCreate,
  downloadTasksRemove,
  downloadTasksUpdate,
} from '@renderer/utils/ipc'
import {
  downloadList,
} from './state'
import { markRaw, toRaw } from '@common/utils/vueTools'
import { getMusicUrl, getPicUrl, getLyricInfo } from '@renderer/core/music/online'
import { appSetting } from '../setting'
import { qualityList } from '..'
import { proxyCallback } from '@renderer/worker/utils'
import { arrPush, arrUnshift, joinPath } from '@renderer/utils'
import { DOWNLOAD_STATUS } from '@common/constants'
import { proxy } from '../index'
import { buildSavePath } from './utils'
import { getDownloadExt } from '@common/utils/download/format'
import { dirname } from 'node:path'

const waitingUpdateTasks = new Map<string, LX.Download.ListItem>()
let timer: NodeJS.Timeout | null = null
const throttleUpdateTask = (tasks: LX.Download.ListItem[]) => {
  for (const task of tasks) waitingUpdateTasks.set(task.id, toRaw(task))
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    void downloadTasksUpdate(Array.from(waitingUpdateTasks.values()))
    waitingUpdateTasks.clear()
  }, 100)
}

const runingTask = new Map<string, AbortController>()
const cancelTask = (id: string) => {
  runingTask.get(id)?.abort()
  runingTask.delete(id)
}

const initDownloadList = async(): Promise<LX.Download.ListItem[]> => {
  if (!downloadList.length) {
    const list = await downloadTasksGet()
    for (const downloadInfo of list) {
      markRaw(downloadInfo.metadata)
      switch (downloadInfo.status) {
        case DOWNLOAD_STATUS.RUN:
        case DOWNLOAD_STATUS.WAITING:
          downloadInfo.status = DOWNLOAD_STATUS.PAUSE
          downloadInfo.statusText = window.i18n.t('download___status_paused')
        default:
          break
      }
    }
    arrPush(downloadList, list)
  }
  return downloadList
}

// 播放、本地预取和下载页共用一次初始化；空列表也是有效结果。
let downloadListReady: Promise<LX.Download.ListItem[]> | undefined
export const getDownloadList = async() => {
  downloadListReady ??= initDownloadList().catch(error => {
    downloadListReady = undefined
    throw error
  })
  return downloadListReady
}

const addTasks = async(list: LX.Download.ListItem[]) => {
  const addMusicLocationType = appSetting['list.addMusicLocationType']

  await downloadTasksCreate(list.map(i => toRaw(i)), addMusicLocationType)

  if (addMusicLocationType === 'top') {
    arrUnshift(downloadList, list)
  } else {
    arrPush(downloadList, list)
  }
  window.app_event.downloadListUpdate()
}

const setStatusText = (downloadInfo: LX.Download.ListItem, text: string) => { // 设置状态文本
  downloadInfo.statusText = text
  throttleUpdateTask([downloadInfo])
}

const setUrl = (downloadInfo: LX.Download.ListItem, url: string) => {
  downloadInfo.metadata.url = url
  throttleUpdateTask([downloadInfo])
}

const updateFilePath = (downloadInfo: LX.Download.ListItem, filePath: string) => {
  downloadInfo.metadata.filePath = filePath
  throttleUpdateTask([downloadInfo])
}

const setProgress = (downloadInfo: LX.Download.ListItem, progress: LX.Download.ProgressInfo) => {
  downloadInfo.total = progress.total
  downloadInfo.downloaded = progress.downloaded
  downloadInfo.writeQueue = progress.writeQueue
  if (progress.progress == 100) {
    downloadInfo.speed = ''
    downloadInfo.progress = 99.99
    setStatusText(downloadInfo, window.i18n.t('download_status_write_queue', { num: progress.writeQueue }))
  } else {
    downloadInfo.speed = progress.speed
    downloadInfo.progress = progress.progress
  }
  throttleUpdateTask([downloadInfo])
}

const setStatus = (downloadInfo: LX.Download.ListItem, status: LX.Download.DownloadTaskStatus, statusText?: string) => { // 设置状态及状态文本
  if (statusText == null) {
    switch (status) {
      case DOWNLOAD_STATUS.RUN:
        statusText = window.i18n.t('download___status_running')
        break
      case DOWNLOAD_STATUS.WAITING:
        statusText = window.i18n.t('download___status_waiting')
        break
      case DOWNLOAD_STATUS.PAUSE:
        statusText = window.i18n.t('download___status_paused')
        break
      case DOWNLOAD_STATUS.ERROR:
        statusText = window.i18n.t('download___status_error')
        break
      case DOWNLOAD_STATUS.COMPLETED:
        statusText = window.i18n.t('download___status_completed')
        break
      default:
        statusText = ''
        break
    }
  }

  if (downloadInfo.statusText == statusText && downloadInfo.status == status) return

  if (status == DOWNLOAD_STATUS.COMPLETED) downloadInfo.isComplate = true
  downloadInfo.statusText = statusText
  downloadInfo.status = status
  throttleUpdateTask([downloadInfo])
}

// 修复 1.1.x版本 酷狗源歌词格式
const fixKgLyric = (lrc: string) => /\[00:\d\d:\d\d.\d+\]/.test(lrc) ? lrc.replace(/(?:\[00:(\d\d:\d\d.\d+\]))/gm, '[$1') : lrc

const getProxy = () => {
  return proxy.enable && proxy.host ? {
    host: proxy.host,
    port: parseInt(proxy.port || '80'),
  } : proxy.envProxy ? {
    host: proxy.envProxy.host,
    port: parseInt(proxy.envProxy.port || '80'),
  } : undefined
}
/**
 * 设置歌曲meta信息
 * @param downloadInfo 下载任务信息
 */
const saveMeta = (downloadInfo: LX.Download.ListItem) => {
  if (downloadInfo.metadata.quality === 'ape') return
  const isUseOtherSource = appSetting['download.isUseOtherSource']
  const tasks: [Promise<string | null>, Promise<LX.Player.LyricInfo | null>] = [
    appSetting['download.isEmbedPic']
      ? downloadInfo.metadata.musicInfo.meta.picUrl
        ? Promise.resolve(downloadInfo.metadata.musicInfo.meta.picUrl)
        : getPicUrl({ musicInfo: downloadInfo.metadata.musicInfo, isRefresh: false, allowToggleSource: isUseOtherSource }).catch(err => {
          console.log(err)
          return null
        })
      : Promise.resolve(null),
    appSetting['download.isEmbedLyric']
      ? getLyricInfo({ musicInfo: downloadInfo.metadata.musicInfo, isRefresh: false, allowToggleSource: isUseOtherSource }).catch(err => {
        console.log(err)
        return null
      })
      : Promise.resolve(null),
  ]
  void Promise.all(tasks).then(([imgUrl, lyrics]) => {
    const info = {
      filePath: downloadInfo.metadata.filePath,
      isEmbedLyricLx: appSetting['download.isEmbedLyricLx'],
      isEmbedLyricT: appSetting['download.isEmbedLyricT'],
      isEmbedLyricR: appSetting['download.isEmbedLyricR'],
      title: downloadInfo.metadata.musicInfo.name,
      artist: downloadInfo.metadata.musicInfo.singer?.replaceAll('、', ';'),
      album: downloadInfo.metadata.musicInfo.meta.albumName,
      APIC: imgUrl,
    }
    void window.lx.worker.download.writeMeta(info, lyrics ?? { lyric: '' }, getProxy())
  })
}

/**
 * 保存歌词文件
 * @param downloadInfo 下载任务信息
 */
const downloadLyric = (downloadInfo: LX.Download.ListItem) => {
  if (!appSetting['download.isDownloadLrc']) return
  void getLyricInfo({
    musicInfo: downloadInfo.metadata.musicInfo,
    isRefresh: false,
    allowToggleSource: appSetting['download.isUseOtherSource'],
  }).then(lrcs => {
    if (lrcs.lyric) {
      lrcs.lyric = fixKgLyric(lrcs.lyric)
      const info = {
        filePath: downloadInfo.metadata.filePath.substring(0, downloadInfo.metadata.filePath.lastIndexOf('.')) + '.lrc',
        format: appSetting['download.lrcFormat'],
        downloadLxlrc: appSetting['download.isDownloadLxLrc'],
        downloadTlrc: appSetting['download.isDownloadTLrc'],
        downloadRlrc: appSetting['download.isDownloadRLrc'],
      }
      void window.lx.worker.download.saveLrc(lrcs, info)
    }
  })
}

const resolveDownload = async(task: LX.Download.ListItem, signal: AbortSignal, isRefresh: boolean) => {
  const { musicInfo, quality } = task.metadata
  const preferred = musicInfo.meta.toggleMusicInfo
  const request = async(track: LX.Music.MusicInfoOnline, allowToggleSource: boolean) => {
    let actualQuality = quality
    let source: LX.Source = track.source
    const url = await getMusicUrl({
      musicInfo: track,
      quality,
      isRefresh,
      allowToggleSource,
      requestOptions: { signal },
      onResolved(info) {
        actualQuality = info.quality ?? quality
        source = info.resolvedSource
      },
    })
    return { url, quality: actualQuality, ext: getDownloadExt(source, actualQuality) }
  }
  if (preferred) {
    const result = await request(preferred, false).catch(() => null)
    if (signal.aborted || result?.url) return result
  }
  return request(musicInfo, appSetting['download.isUseOtherSource']).catch(() => null)
}

const handleError = (downloadInfo: LX.Download.ListItem, message?: string) => {
  cancelTask(downloadInfo.id)
  downloadInfo.metadata.url = null
  setStatus(downloadInfo, DOWNLOAD_STATUS.ERROR, message)
  // 失败时保留已下载的分段，避免把同名文件或可续传的内容当成废弃文件删除。
  void window.lx.worker.download.pauseTask(downloadInfo.id).catch(() => {})
  void checkStartTask()
}

const updateDownloadUrl = async(task: LX.Download.ListItem, signal: AbortSignal, refreshing: boolean) => {
  setStatusText(task, window.i18n.t(refreshing ? 'download_status_error_refresh_url' : 'download_status_url_getting'))
  const resolved = await resolveDownload(task, signal, refreshing || !!task.metadata.filePath)
  if (signal.aborted) return false
  if (!resolved?.url) {
    handleError(task, window.i18n.t('download_status_error_url_failed'))
    return false
  }
  const meta = task.metadata
  if (meta.quality != resolved.quality || meta.ext != resolved.ext) {
    // worker 一旦开始，进度上报可能滞后；即使进度仍显示 0 也不能在原文件上换格式。
    if (refreshing || task.downloaded > 0) {
      handleError(task, window.i18n.t('download_status_error_quality_changed'))
      return false
    }
    meta.quality = resolved.quality
    meta.ext = resolved.ext
    meta.fileName = meta.fileName.replace(/\.[^.]+$/, '.' + resolved.ext)
  }
  setUrl(task, resolved.url)
  if (refreshing) await window.lx.worker.download.updateUrl(task.id, resolved.url)
  return true
}

const handleStartTask = async(downloadInfo: LX.Download.ListItem, signal: AbortSignal) => {
  if (!downloadInfo.metadata.url && !await updateDownloadUrl(downloadInfo, signal, false)) return
  if (signal.aborted) return
  const savePath = downloadInfo.downloaded && downloadInfo.metadata.filePath
    ? dirname(downloadInfo.metadata.filePath)
    : buildSavePath(downloadInfo)
  const filePath = joinPath(savePath, downloadInfo.metadata.fileName)
  if (downloadInfo.metadata.filePath != filePath) updateFilePath(downloadInfo, filePath)

  setStatusText(downloadInfo, window.i18n.t('download_status_start'))

  await window.lx.worker.download.startTask(toRaw(downloadInfo), savePath, appSetting['download.skipExistFile'], proxyCallback((event: LX.Download.DownloadTaskActions) => {
    if (signal.aborted) return
    // console.log(event)
    switch (event.action) {
      case 'start':
        setStatus(downloadInfo, DOWNLOAD_STATUS.RUN)
        break
      case 'complete':
        downloadInfo.progress = 100
        saveMeta(downloadInfo)
        downloadLyric(downloadInfo)
        void window.lx.worker.download.removeTask(downloadInfo.id).catch(() => {})
        cancelTask(downloadInfo.id)
        setStatus(downloadInfo, DOWNLOAD_STATUS.COMPLETED)
        void checkStartTask()
        break
      case 'refreshUrl':
        void updateDownloadUrl(downloadInfo, signal, true).catch(() => {
          if (!signal.aborted) handleError(downloadInfo, window.i18n.t('download_status_error_url_failed'))
        })
        break
      case 'statusText':
        setStatusText(downloadInfo, event.data)
        break
      case 'progress':
        setProgress(downloadInfo, event.data)
        break
      case 'error':
        handleError(downloadInfo, event.data.error
          ? window.i18n.t(event.data.error) + (event.data.message ?? '')
          : event.data.message,
        )
        break
      default:
        break
    }
  }), getProxy())
}
const startTask = async(downloadInfo: LX.Download.ListItem) => {
  const controller = new AbortController()
  setStatus(downloadInfo, DOWNLOAD_STATUS.RUN)
  runingTask.set(downloadInfo.id, controller)
  void handleStartTask(downloadInfo, controller.signal).catch(() => {
    if (!controller.signal.aborted) handleError(downloadInfo)
  })
}

const getStartTask = (list: LX.Download.ListItem[]): LX.Download.ListItem | null => {
  let downloadCount = 0
  const waitList = list.filter(item => {
    if (item.status == DOWNLOAD_STATUS.WAITING) return true
    if (item.status == DOWNLOAD_STATUS.RUN) ++downloadCount
    return false
  })
  // console.log(downloadCount, waitList)
  return downloadCount < appSetting['download.maxDownloadNum'] ? waitList.shift() ?? null : null
}

const checkStartTask = async() => {
  if (runingTask.size >= appSetting['download.maxDownloadNum']) return
  let result = getStartTask(downloadList)
  // console.log(result)
  while (result) {
    await startTask(result)
    result = getStartTask(downloadList)
  }
}

/**
 * 过滤重复任务
 * @param list
 */
const filterTask = (list: LX.Download.ListItem[]) => {
  const set = new Set<string>()
  for (const item of downloadList) set.add(item.id)
  return list.filter(item => {
    if (set.has(item.id)) return false
    markRaw(item.metadata)
    set.add(item.id)
    return true
  })
}
/**
 * 创建下载任务
 * @param list 要下载的歌曲
 * @param quality 下载音质
 */
export const createDownloadTasks = async(list: LX.Music.MusicInfoOnline[], quality: LX.Quality, listId?: string) => {
  if (!list.length) return
  // 歌曲可能来自 ref/reactive，嵌套元数据也可能是 Proxy；在线程边界创建纯数据快照。
  const musicInfos: LX.Music.MusicInfoOnline[] = JSON.parse(JSON.stringify(list))
  await getDownloadList()
  const tasks = filterTask(await window.lx.worker.download.createDownloadTasks(musicInfos, quality,
    appSetting['download.fileName'],
    toRaw(qualityList.value), listId),
  )

  if (tasks.length) await addTasks(tasks)
  void checkStartTask()
}

/**
 * 开始下载任务
 * @param list
 */
export const startDownloadTasks = async(list: LX.Download.ListItem[]) => {
  for (const downloadInfo of list) {
    switch (downloadInfo.status) {
      case DOWNLOAD_STATUS.ERROR:
        downloadInfo.metadata.url = null
        // falls through
      case DOWNLOAD_STATUS.PAUSE:
        if (runingTask.size < appSetting['download.maxDownloadNum']) void startTask(downloadInfo)
        else setStatus(downloadInfo, DOWNLOAD_STATUS.WAITING)
      default:
        break
    }
  }
  void checkStartTask()
}

const pauseRunningTask = async(downloadInfo: LX.Download.ListItem) => {
  cancelTask(downloadInfo.id)
  setStatus(downloadInfo, DOWNLOAD_STATUS.PAUSE)
  const progress = await window.lx.worker.download.pauseTask(downloadInfo.id)
  if (!progress || downloadInfo.status != DOWNLOAD_STATUS.PAUSE || progress.downloaded <= downloadInfo.downloaded) return
  downloadInfo.downloaded = progress.downloaded
  downloadInfo.total = progress.total
  downloadInfo.progress = Math.min(99.99, 100 * progress.downloaded / progress.total)
  downloadInfo.writeQueue = 0
  downloadInfo.speed = ''
  throttleUpdateTask([downloadInfo])
}

export const pauseDownloadTasks = async(list: LX.Download.ListItem[]) => {
  for (const downloadInfo of list) {
    switch (downloadInfo.status) {
      case DOWNLOAD_STATUS.RUN:
        await pauseRunningTask(downloadInfo)
        break
      case DOWNLOAD_STATUS.WAITING:
        setStatus(downloadInfo, DOWNLOAD_STATUS.PAUSE)
      default:
        break
    }
  }
  void checkStartTask()
}

/**
 * 移除下载任务
 * @param ids 要移除的任务Id
 */
export const removeDownloadTasks = async(ids: string[]) => {
  await pauseDownloadTasks(downloadList.filter(task => ids.includes(task.id)))
  for (const id of ids) waitingUpdateTasks.delete(id)
  await downloadTasksRemove(ids)

  const idsSet = new Set<string>(ids)
  const newList = downloadList.filter(task => !idsSet.has(task.id))
  downloadList.splice(0, downloadList.length)
  arrPush(downloadList, newList)


  void checkStartTask()
  window.app_event.downloadListUpdate()
}
