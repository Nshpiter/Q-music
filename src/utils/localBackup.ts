import { parseCloudSnapshot, portableSettings } from './cloudSnapshot'
import type { HistoryEntry } from './playHistory'

export const backupParts = ['settings', 'theme', 'lists', 'history'] as const
export type BackupPart = typeof backupParts[number]
export type BackupList = LX.List.MyListInfo & { list: LX.Music.MusicInfo[] }
export interface LocalBackup {
  format: 'qmusic-local'
  version: 1
  createdAt: number
  settings?: Record<string, unknown>
  lists?: BackupList[]
  history?: Array<HistoryEntry<LX.Music.MusicInfo>>
}
export const localBackupLimit = 32 * 1024 * 1024
const record = (v: unknown): v is Record<string, unknown> => v != null && typeof v == 'object' && !Array.isArray(v)
const sources = new Set(['local', 'tx', 'wy', 'kg', 'kw', 'mg', 'bi'])
const invalid = (): never => { throw Error('invalid_local_backup') }
const track = (v: unknown): v is LX.Music.MusicInfo => record(v) && typeof v.id == 'string' && !!v.id &&
  typeof v.name == 'string' && typeof v.singer == 'string' && typeof v.source == 'string' && sources.has(v.source) && record(v.meta) &&
  (v.source != 'local' || typeof v.meta.filePath == 'string')
const list = (v: unknown): v is BackupList => record(v) && typeof v.id == 'string' && !!v.id &&
  !['temp', 'download', '__proto__', 'prototype', 'constructor'].includes(v.id) && typeof v.name == 'string' &&
  Array.isArray(v.list) && v.list.every(track) &&
  (v.source == null || (typeof v.source == 'string' && sources.has(v.source))) &&
  (v.sourceListId == null || typeof v.sourceListId == 'string')
const historyEntry = (v: unknown): v is HistoryEntry<LX.Music.MusicInfo> => record(v) && track(v.track) &&
  (v.failedAt == null || (typeof v.failedAt == 'number' && Number.isSafeInteger(v.failedAt) && v.failedAt >= 0 && v.failedAt <= 8.64e15)) &&
  typeof v.playCount == 'number' && Number.isSafeInteger(v.playCount) && (v.playCount > 0 || (v.playCount === 0 && v.failedAt != null)) &&
  typeof v.playedAt == 'number' && Number.isSafeInteger(v.playedAt) && v.playedAt >= 0

export const settingsForParts = (settings: Record<string, unknown>, parts: readonly BackupPart[]) =>
  Object.fromEntries(Object.entries(settings).filter(([key]) => parts.includes(key.startsWith('theme.') ? 'theme' : 'settings')))

export const backupCounts = (data: LocalBackup): Record<BackupPart, number> => ({
  settings: Object.keys(settingsForParts(data.settings ?? {}, ['settings'])).length,
  theme: Object.keys(settingsForParts(data.settings ?? {}, ['theme'])).length,
  lists: data.lists?.length ?? 0,
  history: data.history?.length ?? 0,
})

export const parseLocalBackup = (raw: string, defaults: Record<string, unknown>): LocalBackup => {
  if (raw.length > localBackupLimit) return invalid()
  const data: unknown = JSON.parse(raw)
  if (!record(data)) return invalid()
  if (data.format == 'qmusic-config') {
    const old = parseCloudSnapshot(raw)
    return { format: 'qmusic-local', version: 1, createdAt: old.createdAt, settings: portableSettings(old.settings ?? {}, defaults) }
  }
  if (data.format != 'qmusic-local' || data.version !== 1 || typeof data.createdAt != 'number' || !Number.isSafeInteger(data.createdAt)) return invalid()
  const result: LocalBackup = { format: 'qmusic-local', version: 1, createdAt: data.createdAt }
  if (data.settings !== undefined) {
    if (!record(data.settings)) return invalid()
    result.settings = portableSettings(data.settings, defaults)
  }
  if (data.lists !== undefined) {
    if (!Array.isArray(data.lists) || !data.lists.every(list) || new Set(data.lists.map(l => l.id)).size != data.lists.length) return invalid()
    result.lists = data.lists
  }
  if (data.history !== undefined) {
    if (!Array.isArray(data.history) || !data.history.every(historyEntry)) return invalid()
    result.history = data.history
  }
  return result
}
