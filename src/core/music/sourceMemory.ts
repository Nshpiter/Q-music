/**
 * 换源会话记忆：只存在内存里，重启即清空。
 * 用字符串 key（而不是对象引用）定位歌曲，同一首歌的不同对象副本共享同一条记忆；
 * 超出容量时只淘汰最久未用的一条，避免整表清空后重新搜索。
 */
export interface SourceMemory<T> {
  get: (key: string) => T | undefined
  set: (key: string, value: T) => void
  delete: (key: string) => void
}

export const createSourceMemory = <T>(limit: number): SourceMemory<T> => {
  const store = new Map<string, T>()
  return {
    get(key) {
      if (!store.has(key)) return undefined
      // Map 保持插入顺序：读取时重新插入，标记为最近使用
      const value = store.get(key)!
      store.delete(key)
      store.set(key, value)
      return value
    },
    set(key, value) {
      store.delete(key)
      store.set(key, value)
      if (store.size > limit) store.delete(store.keys().next().value!)
    },
    delete(key) {
      store.delete(key)
    },
  }
}

type MemoryTrack = { id: string, source?: string } | { id: string, progress: number, metadata: { musicInfo: { id: string, source: string } } }

/** 下载列表条目按其原始歌曲计算 key，与列表中的同一首歌命中同一条记忆。 */
export const getSourceMemoryKey = (track: MemoryTrack): string => {
  const info = 'progress' in track ? track.metadata.musicInfo : track
  return `${info.source ?? ''}_${info.id}`
}
