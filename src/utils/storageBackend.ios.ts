import RNFS from 'react-native-fs'
import { NativeModules } from 'react-native'
import { Buffer } from '@craftzdog/react-native-buffer'
import type { FileType, Encoding, OpenDocumentOptions } from 'react-native-file-system'

const { gzip, ungzip } = require('pako') as {
  gzip: (input: Uint8Array) => Uint8Array
  ungzip: (input: Uint8Array) => Uint8Array
}

export const Dirs = { DocumentDir: RNFS.DocumentDirectoryPath, SDCardDir: RNFS.DocumentDirectoryPath, CacheDir: RNFS.CachesDirectoryPath }
export const getExternalStoragePaths = async() => [Dirs.DocumentDir]

const fileInfo = (entry: RNFS.StatResult | RNFS.ReadDirItem, path: string): FileType => ({
  name: path.split('/').pop() ?? '',
  path,
  data: path,
  isDirectory: entry.isDirectory(),
  isFile: entry.isFile(),
  canRead: true,
  size: Number(entry.size),
  lastModified: Number(entry.mtime ?? 0),
  mimeType: /\.(mp3|aac|m4a|alac|flac|wav|aiff?|aifc|caf|ogg)$/i.test(path) ? 'audio/*' : '',
})

const stat = async(path: string) => fileInfo(await RNFS.stat(path), path)
const move = async(from: string, to: string) => {
  await RNFS.moveFile(from, to)
  return true
}
const gzipString = async(data: string, encoding: Encoding = 'utf8') => Buffer.from(gzip(Buffer.from(data, encoding))).toString('base64')
const unGzipString = async(data: string, encoding: Encoding = 'utf8') => Buffer.from(ungzip(Buffer.from(data, 'base64'))).toString(encoding)

export const FileSystem = {
  stat,
  ls: async(path: string) => (await RNFS.readDir(path)).map(entry => fileInfo(entry, entry.path)),
  exists: RNFS.exists,
  unlink: async(path: string) => {
    if (await RNFS.exists(path)) await RNFS.unlink(path)
    return true
  },
  mkdir: async(path: string) => {
    await RNFS.mkdir(path)
    return stat(path)
  },
  mv: move,
  rename: async(path: string, name: string) => move(path, path.slice(0, path.lastIndexOf('/') + 1) + name),
  hash: RNFS.hash,
  readFile: RNFS.readFile,
  writeFile: RNFS.writeFile,
  appendFile: RNFS.appendFile,
  gzipFile: async(source: string, dest: string) => RNFS.writeFile(dest, await gzipString(await RNFS.readFile(source, 'base64'), 'base64'), 'base64'),
  unGzipFile: async(source: string, dest: string) => RNFS.writeFile(dest, await unGzipString(await RNFS.readFile(source, 'base64'), 'base64'), 'base64'),
  gzipString,
  unGzipString,
}

const picker = NativeModules.QMFiles as {
  pickDocument: (extensions: string[], directory: string) => Promise<string | null>
}
export const AndroidScoped = {
  getPersistedUriPermissions: getExternalStoragePaths,
  releasePersistableUriPermission: async() => {},
  openDocumentTree: async() => stat(Dirs.DocumentDir),
  openDocument: async(options: OpenDocumentOptions) => {
    const path = await picker.pickDocument(options.extTypes ?? [], options.toPath ?? Dirs.CacheDir)
    return path ? stat(path) : null
  },
}
