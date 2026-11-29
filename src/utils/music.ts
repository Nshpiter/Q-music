import { Platform } from 'react-native'
import { existsFile, resolveDocumentPath } from './fs'


export const getLocalFilePath = async(musicInfo: LX.Music.MusicInfoLocal): Promise<string> => {
  const path = resolveDocumentPath(musicInfo.meta.filePath)
  if (await existsFile(path)) {
    return Platform.OS == 'ios' ? 'file://' + path.split('/').map(encodeURIComponent).join('/') : path
  }
  // 直接从应用外 intent 调用打开的文件，ogg等类型无法判断文件是否存在，但这类文件路径为纯数字
  return /\/\d+$/.test(musicInfo.meta.filePath) ? musicInfo.meta.filePath : ''
}
