import { downloadMusics } from './worker'
import settingState from '@/store/setting/state'
import { toast } from '@/utils/tools'

const pending = new Map<string, Promise<boolean>>()
let queue = Promise.resolve(false)

export const downloadSelection = async(musics: LX.Music.MusicInfo[]): Promise<boolean> => {
  const targets = [...new Map(musics.filter((music): music is LX.Music.MusicInfoOnline => music.source != 'local').map(music => [`${music.source}:${music.id}`, music])).values()]
  if (!targets.length) { toast(global.i18n.t('download_selection_local')); return false }
  // 2026-12-04: 下载音质独立于播放音质，未设置过时回退到播放音质。
  const preference = settingState.setting['download.quality']
  const quality = !preference || preference == 'follow' ? settingState.setting['player.playQuality'] : preference
  const key = `${quality}:${targets.map(music => `${music.source}:${music.id}`).sort().join('|')}`
  const running = pending.get(key)
  if (running) return running
  // 权限请求串行处理，重复点击同一批歌曲共用任务。
  const task = queue.catch(() => false).then(async() => {
    try {
      const result = await downloadMusics(targets, quality)
      if (!result) return false
      if (result === 'duplicate') { toast(global.i18n.t('download_already_added')); return false }
      toast(global.i18n.t('download_selection_added'))
      return true
    } catch {
      toast(global.i18n.t('download_selection_failed'))
      return false
    }
  }).finally(() => { pending.delete(key) })
  pending.set(key, task)
  queue = task
  return task
}
