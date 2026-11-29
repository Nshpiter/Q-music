import RNFS from 'react-native-fs'

const items = async(path: string) => RNFS.readDir(path)
const size = async(path: string): Promise<number> => {
  const sizes = await Promise.all((await items(path)).map(async entry => entry.isDirectory() ? size(entry.path) : Number(entry.size)))
  return sizes.reduce((a, b) => a + b, 0)
}
export const getAppCacheSize = async() => size(RNFS.CachesDirectoryPath)
export const clearAppCache = async() => {
  const files = await items(RNFS.CachesDirectoryPath)
  for (const file of files) await RNFS.unlink(file.path)
}
