import { temporaryDirectoryPath, readDir, unlink, extname, type FileType } from '@/utils/fs'
import { readPic as _readPic } from 'react-native-local-media-metadata'
export {
  type MusicMetadata,
  type MusicMetadataFull,
  readMetadata,
  writeMetadata,
  writePic,
  readLyric,
  writeLyric,
} from 'react-native-local-media-metadata'

let cleared = false
const picCachePath = temporaryDirectoryPath + '/local-media-metadata'

export const scanAudioFiles = async(dirPath: string) => {
  const pending = [dirPath]
  const visited = new Set<string>()
  const files = new Map<string, FileType>()
  let unreadable = 0
  while (pending.length) {
    const dir = pending.pop()!
    if (visited.has(dir)) continue
    visited.add(dir)
    let entries: Array<FileType & { isSymbolicLink?: boolean }>
    try { entries = await readDir(dir) } catch (error) {
      if (dir == dirPath) throw error
      unreadable++
      continue
    }
    for (const file of entries) {
      if (file.isDirectory) {
        if (!file.isSymbolicLink) pending.push(file.path)
      } else if (file.isFile && (file.mimeType?.startsWith('audio/') || /^(mp3|flac|ogg|oga|opus|wav|m4a|aac)$/i.test(extname(file.name)))) {
        files.set(file.path, file)
      }
    }
  }
  return { files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)), unreadable }
}

const clearPicCache = async() => {
  await unlink(picCachePath)
  cleared = true
}

export const readPic = async(dirPath: string): Promise<string> => {
  if (!cleared) await clearPicCache()
  return _readPic(dirPath, picCachePath)
}

// export interface MusicMetadata {
//   type: 'mp3' | 'flac' | 'ogg' | 'wav'
//   bitrate: string
//   interval: number
//   size: number
//   ext: 'mp3' | 'flac' | 'ogg' | 'wav'
//   albumName: string
//   singer: string
//   name: string
// }
// export const readMetadata = async(filePath: string): Promise<MusicMetadata | null> => {
//   return LocalMediaModule.readMetadata(filePath)
// }

// export const readPic = async(filePath: string): Promise<string> => {
//   return LocalMediaModule.readPic(filePath)
// }

// export const readLyric = async(filePath: string): Promise<string> => {
//   return LocalMediaModule.readLyric(filePath)
// }


