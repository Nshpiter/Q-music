export interface HistoryTrack { id: string, source: string, name: string, singer: string, meta: object }
export interface HistoryEntry<T> { track: T, playedAt: number, playCount: number, failedAt?: number }
export interface HistorySnapshot<T> { entries: Array<HistoryEntry<T>>, limit: number }

export const historyViews = ['play_history_recent', 'play_history_offline', 'play_history_rank', 'play_history_rediscover', 'play_history_unplayed'] as const
export type HistoryView = typeof historyViews[number]
export const historyTime = <T>(entry: HistoryEntry<T>) => entry.failedAt ?? entry.playedAt
export const historyRows = <T extends HistoryTrack>(entries: Array<HistoryEntry<T>>, view: HistoryView, now = Date.now()) => {
  if (view === 'play_history_offline') return entries.filter(entry => entry.playCount > 0).sort((a, b) => b.playedAt - a.playedAt)
  if (view === 'play_history_unplayed') return entries.filter(entry => entry.failedAt != null)
  if (view === 'play_history_rank') return entries.filter(entry => entry.playCount > 0).sort((a, b) => b.playCount - a.playCount || b.playedAt - a.playedAt)
  if (view === 'play_history_rediscover') {
    const cutoff = now - 30 * 86400000
    const seen = new Set<string>()
    // 历史按最近尝试倒序排列；其他平台刚听过的同一版本也不再推荐。
    return entries.filter(({ track, failedAt, playCount, playedAt }) => {
      if (!playCount || (failedAt != null && playedAt <= cutoff)) return false
      const key = track.singer.trim()
        ? JSON.stringify([track.name.trim().toLowerCase(), track.singer.trim().toLowerCase()])
        : `${track.source}:${track.id}`
      if (seen.has(key)) return false
      seen.add(key)
      return playedAt <= cutoff
    }).sort((a, b) => b.playCount - a.playCount || a.playedAt - b.playedAt).slice(0, 30)
  }
  return entries
}

// 与用于“上一首”的会话栈分开存储；默认不自动删除，只有用户设置上限时裁剪。
export class PlayHistory<T extends HistoryTrack> {
  private state: HistorySnapshot<T> = { entries: [], limit: 0 }
  private ready?: Promise<void>
  private pending = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  constructor(private readonly read: () => Promise<unknown>, private readonly write: (snapshot: HistorySnapshot<T>) => Promise<void>) {}
  snapshot() { return this.state }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private changed() { for (const listener of this.listeners) listener() }
  async load() {
    return this.ready ??= this.read().then(value => {
      const stored = value as Partial<HistorySnapshot<T>> | null
      const limit = Number.isSafeInteger(stored?.limit) && stored!.limit! >= 0 ? stored!.limit! : 0
      const seen = new Set<string>()
      const entries = (Array.isArray(stored?.entries) ? stored.entries : []).filter(entry => {
        const track = entry?.track
        if (!track || typeof track.id != 'string' || typeof track.source != 'string' || typeof track.name != 'string' || typeof track.singer != 'string' || !track.meta || typeof track.meta != 'object' || !Number.isFinite(entry.playedAt)) return false
        return true
      }).map(entry => {
        const { failedAt, playCount, playedAt, track } = entry
        const failed = failedAt != null && Number.isSafeInteger(failedAt) && failedAt >= playedAt && failedAt <= 8.64e15
        return {
          track,
          playedAt,
          playCount: Number.isSafeInteger(playCount) && (playCount > 0 || (failed && playCount === 0)) ? playCount : 1,
          ...(failed ? { failedAt } : {}),
        }
      }).sort((a, b) => historyTime(b) - historyTime(a)).filter(entry => {
        const track = entry.track
        const key = `${track.source}:${track.id}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      this.state = { entries: limit ? entries.slice(0, limit) : entries, limit }
      this.changed()
    }).catch(error => { this.ready = undefined; throw error })
  }

  private async mutate(change: (state: HistorySnapshot<T>) => HistorySnapshot<T>) {
    const task = this.pending.catch(() => {}).then(async() => {
      await this.load()
      const state = change(this.state)
      await this.write(state)
      this.state = state
      this.changed()
    })
    this.pending = task
    return task
  }

  async record(track: T, playedAt = Date.now()) {
    return this.update(track, playedAt, false)
  }

  async recordFailure(track: T, failedAt = Date.now()) {
    return this.update(track, failedAt, true)
  }

  private async update(track: T, time: number, failed: boolean) {
    // 拷贝元数据，避免后续封面/取址更新修改已经落盘的记录。
    const snapshot = JSON.parse(JSON.stringify(track)) as T
    return this.mutate(state => {
      const entries = [...state.entries]
      const index = entries.findIndex(item => item.track.source == snapshot.source && item.track.id == snapshot.id)
      const previous = index < 0 ? undefined : entries.splice(index, 1)[0]
      const count = previous?.playCount ?? 0
      // 未播出不改变上次真正播放的时间和次数；重试成功直接替换同一条记录。
      entries.unshift(failed
        ? { track: snapshot, playedAt: previous?.playedAt ?? 0, playCount: count, failedAt: time }
        : { track: snapshot, playedAt: time, playCount: Math.min(count + 1, Number.MAX_SAFE_INTEGER) })
      return { ...state, entries: state.limit ? entries.slice(0, state.limit) : entries }
    })
  }

  async remove(track: T) { return this.mutate(state => ({ ...state, entries: state.entries.filter(item => item.track.source != track.source || item.track.id != track.id) })) }
  async merge(entries: Array<HistoryEntry<T>>) {
    return this.mutate(state => {
      const merged = new Map(state.entries.map(entry => [entry.track.source + ':' + entry.track.id, entry]))
      for (const entry of entries) {
        const key = entry.track.source + ':' + entry.track.id
        const existing = merged.get(key)
        merged.set(key, existing ? {
          ...(historyTime(existing) >= historyTime(entry) ? existing : entry),
          playedAt: Math.max(existing.playedAt, entry.playedAt),
          playCount: Math.max(existing.playCount, entry.playCount),
        } : entry)
      }
      const sorted = [...merged.values()].sort((a, b) => historyTime(b) - historyTime(a))
      return { ...state, entries: state.limit ? sorted.slice(0, state.limit) : sorted }
    })
  }

  async clear() { return this.mutate(state => ({ ...state, entries: [] })) }
  async setLimit(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > 100000) return Promise.reject(new Error('history_limit_invalid'))
    return this.mutate(state => ({ limit, entries: limit ? state.entries.slice(0, limit) : state.entries }))
  }
}
