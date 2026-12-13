// if (targetSong.key) { // 如果是已下载的歌曲
//   const filePath = path.join(appSetting['download.savePath'], targetSong.metadata.fileName)
//   // console.log(filePath)

import {
  getMusicUrl as getOnlineMusicUrl,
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
import { findLocalPlayback } from './preferLocal'
import settingState from '@/store/setting/state'

export { getRememberedSource } from './utils'


export const getMusicUrl = async({
  musicInfo,
  quality,
  isRefresh = false,
  onToggleSource,
  allowToggleSource,
}: {
  musicInfo: LX.Music.MusicInfo | LX.Download.ListItem
  isRefresh?: boolean
  quality?: LX.Quality
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
  allowToggleSource?: boolean
}): Promise<string> => {
  if ('progress' in musicInfo) {
    return getDownloadMusicUrl({ musicInfo, isRefresh, onToggleSource, allowToggleSource })
  } else if (musicInfo.source == 'local') {
    return getLocalMusicUrl({ musicInfo, isRefresh, onToggleSource, allowToggleSource })
  } else {
    if (settingState.setting['player.preferLocal'] && !isRefresh) {
      const local = await findLocalPlayback(musicInfo, quality ?? settingState.setting['player.playQuality']).catch(() => null)
      if (local) return local.url
    }
    return getOnlineMusicUrl({ musicInfo, isRefresh, quality, onToggleSource, allowToggleSource })
  }
}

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
  quality,
  isRefresh = false,
  onToggleSource,
  onSwitchBackup,
  allowToggleSource,
  signal,
}: {
  musicInfo: LX.Music.MusicInfo | LX.Download.ListItem
  isRefresh?: boolean
  quality?: LX.Quality
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
  onSwitchBackup?: () => void
  allowToggleSource?: boolean
  signal?: AbortSignal
}): Promise<MusicPlayUrlResult> => {
  if ('progress' in musicInfo) {
    return getDownloadMusicUrl({ musicInfo, isRefresh, onToggleSource, allowToggleSource }).then(url => ({ url, quality: '128k' as const }))
  } else if (musicInfo.source == 'local') {
    return getLocalMusicUrl({ musicInfo, isRefresh, onToggleSource, allowToggleSource }).then(url => ({ url, quality: '128k' as const }))
  } else {
    if (settingState.setting['player.preferLocal'] && !isRefresh) {
      const local = await findLocalPlayback(musicInfo, quality ?? settingState.setting['player.playQuality']).catch(() => null)
      if (local) return local
    }
    return getOnlineMusicPlayUrlInfo({ musicInfo, isRefresh, quality, onToggleSource, onSwitchBackup, allowToggleSource, signal })
  }
}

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
  } else {
    return getOnlineLyricInfo({ musicInfo, isRefresh, onToggleSource })
  }
}
