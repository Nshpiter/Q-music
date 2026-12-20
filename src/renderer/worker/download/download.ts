import { createDownload, type DownloaderType, type Options as DownloadOptions } from '@common/utils/download'
// import music from '@renderer/utils/musicSdk'
import { createDownloadInfo } from './utils'
// import {
//   filterFileName,
// } from '@common/utils/common'
// import {
//   assertApiSupport,
//   getExt,
// } from '..'
import { checkAndCreateDir, checkPath, removeFile } from '@common/utils/nodejs'
import { DOWNLOAD_STATUS } from '@common/constants'
// import { download as eventDownloadNames } from '@renderer/event/names'

// window.downloadList = []
// window.downloadListFull = []
// window.downloadListFullMap = new Map()

const dls = new Map<string, DownloaderType>()
const tryNum = new Map<string, number>()
const taskActions = new Map<string, (action: LX.Download.DownloadTaskActions) => void>()
const tasks = new Map<string, LX.Download.ListItem>()
const fileKey = (file: string) => process.platform == 'win32' ? file.toLowerCase() : file
const closingFiles = new Map<string, { task: LX.Download.ListItem, done: Promise<{ downloaded: number, total: number } | undefined> }>()

export const checkList = (list: LX.Download.ListItem[], musicInfo: LX.Music.MusicInfo, quality: LX.Quality, ext: string): boolean => {
  return list.some(s => s.id === musicInfo.id && (s.metadata.quality === quality || s.metadata.ext === ext))
}

// const removeTask = (id: string) => {
//   dls.delete(id)
//   tryNum.delete(id)
//   taskActions.delete(id)
//   tasks.delete(id)
// }
const sendAction = (id: string, action: LX.Download.DownloadTaskActions) => {
  const callback = taskActions.get(id)
  if (!callback) return
  callback(action)
}

export const createDownloadTasks = (
  list: LX.Music.MusicInfoOnline[],
  quality: LX.Quality,
  fileNameFormat: string,
  qualityList: LX.QualityList,
  listId?: string,
): LX.Download.ListItem[] => {
  return list.map(musicInfo => {
    return createDownloadInfo(musicInfo, quality, fileNameFormat, qualityList, listId)
  }).filter(task => task)
  // commit('addTasks', { list: taskList, addMusicLocationType: rootState.setting.list.addMusicLocationType })
  // let result = getStartTask(downloadList, DOWNLOAD_STATUS, rootState.setting.download.maxDownloadNum)
  // while (result) {
  //   dispatch('startTask', result)
  //   result = getStartTask(downloadList, DOWNLOAD_STATUS, rootState.setting.download.maxDownloadNum)
  // }
}

const createTask = async(downloadInfo: LX.Download.ListItem, savePath: string, skipExistFile: boolean, proxy?: { host: string, port: number }) => {
  // console.log('createTask', downloadInfo, savePath)
  // 开始任务
  /* commit('onStart', downloadInfo)
  commit('setStatusText', { downloadInfo, text: '任务初始化中' }) */
  // 暂停后可能立刻重试同一 id，旧异步检查及下载回调不能再操作新任务。
  const active = () => tasks.get(downloadInfo.id) === downloadInfo
  const ready = await checkAndCreateDir(savePath)
  if (!active()) return
  if (!ready) {
    sendAction(downloadInfo.id, {
      action: 'error',
      data: {
        error: 'download_status_error_check_path',
      },
    })
    return
  }
  if (downloadInfo.downloaded == 0 && await checkPath(downloadInfo.metadata.filePath)) {
    if (!active()) return
    if (skipExistFile) {
      sendAction(downloadInfo.id, { action: 'error', data: { error: 'download_status_error_check_path_exist' } })
      return
    }
    try {
      await removeFile(downloadInfo.metadata.filePath)
    } catch {
      if (active()) sendAction(downloadInfo.id, { action: 'error', data: { error: 'download_status_error_check_path' } })
      return
    }
  }
  if (!active()) return

  const restart = () => {
    if (!active()) return
    void dls.get(downloadInfo.id)?.start().catch((error: Error) => {
      if (active()) sendAction(downloadInfo.id, { action: 'error', data: { message: error.message } })
    })
  }

  const downloadOptions: DownloadOptions = {
    url: downloadInfo.metadata.url ?? '',
    path: savePath,
    fileName: downloadInfo.metadata.fileName,
    resume: downloadInfo.downloaded > 0 ? { downloaded: downloadInfo.downloaded, total: downloadInfo.total } : undefined,
    method: 'get',
    proxy,
    onCompleted() {
      if (!active()) return
      // if (downloadInfo.progress.progress != '100.00') {
      //   delete.get(downloadInfo.id)?
      //   return dispatch('startTask', downloadInfo)
      // }
      downloadInfo.isComplate = true
      downloadInfo.status = DOWNLOAD_STATUS.COMPLETED
      sendAction(downloadInfo.id, { action: 'complete' })
      console.log('on complate')
    },
    onError(err: any) {
      if (!active()) return
      console.error(err)
      if (err.code == 'ERESUME' || err.code == 'EEXIST') {
        sendAction(downloadInfo.id, {
          action: 'error',
          data: { error: err.code == 'ERESUME' ? 'download_status_error_resume' : 'download_status_error_check_path_exist' },
        })
        return
      }
      if (err.code == 'EPERM' || err.code == 'EWRITE') {
        sendAction(downloadInfo.id, {
          action: 'error',
          data: {
            error: 'download_status_error_write',
            message: err.message,
          },
          // data: `歌曲保存位置被占用或没有写入权限，请尝试更改歌曲保存目录或重启软件或重启电脑，错误详情：${err.message as string}`,
        })
        return
      }
      // console.log(tryNum[downloadInfo.id])
      let retryNum = tryNum.get(downloadInfo.id) ?? 0
      tryNum.set(downloadInfo.id, ++retryNum)
      if (retryNum > 2) {
        sendAction(downloadInfo.id, {
          action: 'error',
          data: {
            message: err.message,
          },
        })
        // dispatch('startTask')
        return
      }
      if (err.code == 'ENOTFOUND') {
        sendAction(downloadInfo.id, { action: 'refreshUrl' })
      } else {
        console.log('Download failed, Attempting Retry')
        setTimeout(restart, 1000)
      }
    },
    onFail(response) {
      if (!active()) return
      let retryNum = tryNum.get(downloadInfo.id) ?? 0
      tryNum.set(downloadInfo.id, ++retryNum)
      if (retryNum > 2) {
        if (response.statusCode) {
          sendAction(downloadInfo.id, {
            action: 'error',
            data: {
              error: 'download_status_error_response',
              message: String(response.statusCode),
            },
          })
        } else {
          sendAction(downloadInfo.id, {
            action: 'error',
            data: {},
          })
        }
        return
      }
      switch (response.statusCode) {
        case 401:
        case 403:
        case 410:
          sendAction(downloadInfo.id, { action: 'refreshUrl' })
          // commit('onError', { downloadInfo, errorMsg: '链接失效' })
          // refreshUrl.call(_this, commit, downloadInfo, rootState.setting.download.isUseOtherSource)
          break
        default:
          setTimeout(restart, 1000)
          console.log('正在重试')
          // commit('setStatusText', { downloadInfo, text: '正在重试' })
          break
      }
    },
    onStart() {
      if (!active()) return
      sendAction(downloadInfo.id, { action: 'start' })
      console.log('on start')
    },
    onProgress(status) {
      if (!active()) return
      downloadInfo.total = status.total
      downloadInfo.downloaded = status.downloaded
      downloadInfo.progress = status.progress
      downloadInfo.speed = status.speed
      downloadInfo.writeQueue = status.writeQueue
      sendAction(downloadInfo.id, { action: 'progress', data: status })
      // console.log(status)
    },
    onStop() {
      if (active()) sendAction(downloadInfo.id, { action: 'error', data: {} })
    },
  }
  // commit('setStatusText', { downloadInfo, text: '获取URL中...' })

  tryNum.set(downloadInfo.id, 0)
  dls.set(downloadInfo.id, createDownload(downloadOptions))
}

export const updateUrl = (id: string, url: string) => {
  const task = tasks.get(id)
  if (!task) return
  task.metadata.url = url
  // commit('setStatusText', { downloadInfo, text: '链接刷新成功' })
  const dl = dls.get(id)
  if (!dl) return
  dl.refreshUrl(url)
  dl.start().catch(err => {
    if (tasks.get(id) !== task) return
    sendAction(id, {
      action: 'error',
      data: {
        message: err.message,
      },
    })
  })
}

export const startTask = async(downloadInfo: LX.Download.ListItem, savePath: string, skipExistFile: boolean, callback: (action: LX.Download.DownloadTaskActions) => void, proxy?: { host: string, port: number }) => {
  const stopping = pauseTask(downloadInfo.id)
  // 同一首歌的多个档位可能降到同一个文件名，不能并发写同一路径。
  const target = fileKey(downloadInfo.metadata.filePath)
  for (const other of tasks.values()) {
    if (fileKey(other.metadata.filePath) == target) {
      callback({ action: 'error', data: { error: 'download_status_error_check_path_exist' } })
      return
    }
  }
  tasks.set(downloadInfo.id, downloadInfo)
  taskActions.set(downloadInfo.id, callback)
  const closing = closingFiles.get(target)
  await stopping
  if (closing) {
    const progress = await closing.done
    if (tasks.get(downloadInfo.id) !== downloadInfo) return
    if (closing.task.id !== downloadInfo.id || closing.task.metadata.quality !== downloadInfo.metadata.quality) {
      sendAction(downloadInfo.id, { action: 'error', data: { error: 'download_status_error_check_path_exist' } })
      return
    }
    if (progress && progress.downloaded > downloadInfo.downloaded) Object.assign(downloadInfo, progress)
  }
  if (tasks.get(downloadInfo.id) === downloadInfo) await createTask(downloadInfo, savePath, skipExistFile, proxy)
}

export const pauseTask = async(id: string) => {
  const dl = dls.get(id)
  const task = tasks.get(id)
  dls.delete(id)
  tasks.delete(id)
  taskActions.delete(id)
  tryNum.delete(id)
  if (!dl || !task) return
  // 即刻恢复时也必须先等旧句柄关闭，再按最后实际写入的字节数续传。
  const key = fileKey(task.metadata.filePath)
  const done = dl.stop().then(() => {
    const progress = dl.progress
    if (progress?.downloaded > 0 && progress.total >= progress.downloaded) return progress
  })
  closingFiles.set(key, { task, done })
  try { return await done } finally { closingFiles.delete(key) }
}

export const removeTask = pauseTask
