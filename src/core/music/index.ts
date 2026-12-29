// if (targetSong.key) { // 如果是已下载的歌曲
//   const filePath = path.join(appSetting['download.savePath'], targetSong.metadata.fileName)
//   // console.log(filePath)

import {
  getMusicPlayUrlInfo as getOnlineMusicPlayUrlInfo,
  getPicUrl as getOnlinePicUrl,
  getLyricInfo as getOnlineLyricInfo,
} from './online'
import {
  getMusicUrl as getDownloadMusicUrl,
  getPicUrl as getDownloadPicUrl,
  getLyricInfo as getDownloadLyricInfo,
} from './download'
import {
  getMusicUrl as getLocalMusicUrl,
  getPicUrl as getLocalPicUrl,
  getLyricInfo as getLocalLyricInfo,
} from './local'
import { withMusicRequestTimeout } from '@/utils/musicRequest'
import { requestMsg } from '@/utils/message'
import { findLocalPlayback } from './preferLocal'
import { resolveOfflinePlayback } from './offlinePlayback'
import { buildLyricInfo, getCachedLyricInfo } from './utils'
import settingState from '@/store/setting/state'

export { getRememberedSource } from './utils'


/**
 * 获取播放 URL 并附带实际音质（音源降级后可能与请求档位不同）
 * 本地/下载源无音质概念，固定返回 128k 标记
 */
export interface MusicPlayUrlResult {
  url: string
  quality: LX.Quality
  requestedQuality?: LX.Quality
  providerId?: string
  resolvedSource?: LX.Source
  resolvedSongName?: string
  resolvedSinger?: string
  isOfficial?: boolean
  isFromCache?: boolean
}

export const getMusicPlayUrlInfo = async({
  musicInfo,
  originalMusicInfo,
  quality,
  isRefresh = false,
  onToggleSource,
  onSwitchBackup,
  allowToggleSource,
  signal,
}: {
  musicInfo: LX.Music.MusicInfo | LX.Download.ListItem
  originalMusicInfo?: LX.Music.MusicInfoOnline
  isRefresh?: boolean
  quality?: LX.Quality
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
  onSwitchBackup?: () => void
  allowToggleSource?: boolean
  signal?: AbortSignal
}): Promise<MusicPlayUrlResult> => {
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  if ('progress' in musicInfo) {
    return getDownloadMusicUrl({ musicInfo, isRefresh, onToggleSource, allowToggleSource, signal }).then(url => ({ url, quality: '128k' as const }))
  } else if (musicInfo.offlinePlayback) {
    const missing = global.i18n.t('play_history_offline_missing')
    const files = await withMusicRequestTimeout(resolveOfflinePlayback([musicInfo], signal), 3500, missing, { signal })
    const audio = files.get(musicInfo)
    if (!audio) throw new Error(missing)
    return audio
  } else if (musicInfo.source == 'local') {
    return getLocalMusicUrl({ musicInfo, isRefresh, onToggleSource, allowToggleSource, signal }).then(url => ({ url, quality: '128k' as const }))
  } else {
    if (settingState.setting['player.preferLocal'] && !isRefresh) {
      const probe = new AbortController()
      const lookup = findLocalPlayback(musicInfo, quality ?? settingState.setting['player.playQuality'], probe.signal)
      const local = await withMusicRequestTimeout(lookup, 3_500, 'local music lookup timeout', {
        signal,
        onCancel: () => { probe.abort() },
      }).catch(() => null)
      if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
      if (local) return local
    }
    return getOnlineMusicPlayUrlInfo({ musicInfo, originalMusicInfo, isRefresh, quality, onToggleSource, onSwitchBackup, allowToggleSource, signal })
  }
}

export const getMusicUrl = async(options: Parameters<typeof getMusicPlayUrlInfo>[0]): Promise<string> => (await getMusicPlayUrlInfo(options)).url

export const getPicPath = async({
  musicInfo,
  isRefresh = false,
  listId,
  onToggleSource,
}: {
  musicInfo: LX.Music.MusicInfo | LX.Download.ListItem
  listId?: string | null
  isRefresh?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<string> => {
  if ('progress' in musicInfo) {
    return getDownloadPicUrl({ musicInfo, isRefresh, listId, onToggleSource })
  } else if (musicInfo.source == 'local') {
    return getLocalPicUrl({ musicInfo, isRefresh, listId, onToggleSource })
  } else if (musicInfo.offlinePlayback) {
    return musicInfo.meta.picUrl ?? ''
  } else {
    return getOnlinePicUrl({ musicInfo, isRefresh, listId, onToggleSource })
  }
}

export const getLyricInfo = async({
  musicInfo,
  isRefresh = false,
  onToggleSource,
}: {
  musicInfo: LX.Music.MusicInfo | LX.Download.ListItem
  isRefresh?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<LX.Player.LyricInfo> => {
  if ('progress' in musicInfo) {
    return getDownloadLyricInfo({ musicInfo, isRefresh, onToggleSource })
  } else if (musicInfo.source == 'local') {
    return getLocalLyricInfo({ musicInfo, isRefresh, onToggleSource })
  } else if (musicInfo.offlinePlayback) {
    return buildLyricInfo(await getCachedLyricInfo(musicInfo) ?? { lyric: '' })
  } else {
    return getOnlineLyricInfo({ musicInfo, isRefresh, onToggleSource })
  }
}
