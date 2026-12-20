import { useRouter } from '@common/utils/vueRouter'
import musicSdk from '@renderer/utils/musicSdk'
import { openUrl } from '@common/utils/electron'
import { checkPath, joinPath } from '@common/utils/nodejs'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'
import { appSetting } from '@renderer/store/setting'
import { ref } from '@common/utils/vueTools'
import { toOldMusicInfo } from '@renderer/utils/index'
import { startDownloadTasks, pauseDownloadTasks, removeDownloadTasks } from '@renderer/store/download/action'
import { openDirInExplorer } from '@renderer/utils/ipc'
import { trashLocalMusicFile, removeLocalMusicReferences } from '@renderer/utils/removeLocalMusic'

export default ({ list, selectedList, removeAllSelect }) => {
  const router = useRouter()
  const t = useI18n()
  const isBusy = ref(false)

  const handleSearch = index => {
    const info = list.value[index].metadata.musicInfo
    router.push({
      path: '/search',
      query: {
        text: `${info.name} ${info.singer}`,
      },
    })
  }

  const handleOpenMusicDetail = index => {
    const task = list.value[index]
    const mInfo = toOldMusicInfo(task.metadata.musicInfo)
    const url = musicSdk[mInfo.source]?.getMusicDetailPageUrl?.(mInfo)
    if (!url) return
    openUrl(url)
  }

  const runTaskAction = async(index, single, action, batch = selectedList.value) => {
    if (isBusy.value) return
    const multiple = batch.length && !single
    const tasks = multiple ? [...batch] : [list.value[index]].filter(Boolean)
    if (!tasks.length) return
    isBusy.value = true
    try {
      const completed = await action(tasks)
      if (multiple && completed !== false) removeAllSelect()
    } catch {
      await dialog({ message: t('download__action_failed') })
    } finally {
      isBusy.value = false
    }
  }
  const handleStartTask = (index, single) => runTaskAction(index, single, startDownloadTasks)
  const handleRetryFailed = () => runTaskAction(-1, false, startDownloadTasks, list.value.filter(task => task.status == 'error'))
  const handlePauseTask = (index, single) => runTaskAction(index, single, pauseDownloadTasks)
  const handleRemoveTask = (index, single) => runTaskAction(index, single, async(tasks) => {
    // 等待、失败（包括跳过同名文件）的任务不拥有目标文件。仅允许删除确认前已经完成的文件。
    const files = new Map(tasks.filter(task => task.isComplate && task.status == 'completed' && task.metadata.filePath)
      .map(task => [task.id, task.metadata.filePath]))
    let deleteFiles = false
    if (!await dialog.confirm({
      message: t(files.size ? 'download__remove_tip' : 'download__remove_records_only_tip', { count: tasks.length }),
      checkboxLabel: files.size ? t('local_remove_files') : undefined,
      onCheckboxChange: checked => { deleteFiles = checked },
      confirmButtonText: t('lists__remove_tip_button'),
    })) return false
    if (!deleteFiles || !files.size) {
      await removeDownloadTasks(tasks.map(task => task.id))
      return true
    }
    // 等待下载停止写入，使用任务记录的实际路径，避免误删新目录中的同名文件。
    await pauseDownloadTasks(tasks)
    const removed = []
    let failed = 0
    for (const task of tasks) {
      const file = files.get(task.id)
      if (!file || file != task.metadata.filePath) {
        removed.push(task.id)
        continue
      }
      try {
        await trashLocalMusicFile(file)
        await removeLocalMusicReferences([file])
        removed.push(task.id)
      } catch { failed++ }
    }
    if (removed.length) await removeDownloadTasks(removed)
    if (failed) await dialog({ message: t('local_remove_failed', { count: failed }) })
    return !failed
  })

  const handleOpenFile = async(index) => {
    const task = list.value[index]
    if (!task) return
    try {
      const savedPath = task.metadata.filePath
      const fallbackPath = joinPath(appSetting['download.savePath'], task.metadata.fileName)
      const path = savedPath && await checkPath(savedPath) ? savedPath : await checkPath(fallbackPath) ? fallbackPath : ''
      if (!path) {
        await dialog({ message: t('download__file_missing') })
        return
      }
      await openDirInExplorer(path)
    } catch {
      await dialog({ message: t('download__file_missing') })
    }
  }

  return {
    isBusy,
    handleSearch,
    handleOpenMusicDetail,
    handleStartTask,
    handleRetryFailed,
    handlePauseTask,
    handleRemoveTask,
    handleOpenFile,
  }
}
