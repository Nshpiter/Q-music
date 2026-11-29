import { temporaryDirectoryPath, readDir, unlink, extname, resolveDocumentPath } from '@/utils/fs'
import * as media from 'react-native-local-media-metadata'
export type { MusicMetadata, MusicMetadataFull } from 'react-native-local-media-metadata'

export const readMetadata = async(path: string) => media.readMetadata(resolveDocumentPath(path))
export const readLyric = async(path: string, sidecar = true) => media.readLyric(resolveDocumentPath(path), sidecar)
export const writeMetadata = async(path: string, info: media.MusicMetadata, overwrite = false) => media.writeMetadata(resolveDocumentPath(path), info, overwrite)
export const writePic = async(path: string, picture: string) => media.writePic(resolveDocumentPath(path), picture)
export const writeLyric = async(path: string, lyric: string) => media.writeLyric(resolveDocumentPath(path), lyric)

let clearingCache: Promise<void> | undefined
const picCachePath = temporaryDirectoryPath + '/local-media-metadata'

export const scanAudioFiles = async(dirPath: string) => {
  const files = await readDir(dirPath)
  return files.filter(file => {
    if (file.mimeType?.startsWith('audio/')) return true
    if (extname(file?.name ?? '') === 'ogg') return true
    return false
  }).map(file => file)
}

const clearPicCache = async() => {
  await unlink(picCachePath)
}

export const readPic = async(dirPath: string): Promise<string> => {
  clearingCache ??= clearPicCache().catch(error => { clearingCache = undefined; throw error })
  await clearingCache
  return media.readPic(resolveDocumentPath(dirPath), picCachePath)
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


