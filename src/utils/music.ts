import { existsFile } from './fs'

// 离线只约束本次队列；历史、收藏及普通歌单仍保留原始歌曲。
export const withoutOfflinePlayback = (track: LX.Music.MusicInfo) => {
  if (!track.offlinePlayback) return track
  const copy = { ...track }
  delete copy.offlinePlayback
  return copy
}

export const getLocalFilePath = async(musicInfo: LX.Music.MusicInfoLocal): Promise<string> => {
  if (await existsFile(musicInfo.meta.filePath)) return musicInfo.meta.filePath
  // 直接从应用外 intent 调用打开的文件，ogg等类型无法判断文件是否存在，但这类文件路径为纯数字
  return /\/\d+$/.test(musicInfo.meta.filePath) ? musicInfo.meta.filePath : ''
}
