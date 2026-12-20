/** 换源策略只调整候选顺序，不改变脚本授权或歌曲匹配规则。 */
export const FALLBACK_PLATFORMS = ['wy', 'tx', 'kg', 'kw', 'mg'] as const
export const fallbackPlatformOrder = (value: string): string[] => [...new Set([
  ...value.split(',').filter(source => FALLBACK_PLATFORMS.some(item => item == source)),
  ...FALLBACK_PLATFORMS,
])]
export const orderFallbackCandidates = <T extends { source: string }>(items: T[], order: string, connectedSources?: Iterable<string>): T[] => {
  const platforms = fallbackPlatformOrder(order)
  const connected = connectedSources ? new Set(connectedSources) : null
  const rank = (source: string) => {
    const index = platforms.indexOf(source)
    const base = index < 0 ? platforms.length : index
    return connected?.has(source) ? base - platforms.length - 1 : base
  }
  return [...items].sort((a, b) => rank(a.source) - rank(b.source))
}
export const playbackQualitySteps = (quality: LX.Quality, downgrade: boolean): LX.Quality[] => {
  if (!downgrade) return [quality]
  const levels: LX.Quality[] = ['flac24bit', 'flac', 'wav', 'ape', '320k', '192k', '128k']
  const index = levels.indexOf(quality)
  return index < 0 ? [quality] : levels.slice(index)
}

export const resolveWithSlowBackup = async<T>(options: {
  primary: (signal: AbortSignal) => Promise<T>
  official: (signal: AbortSignal) => Promise<T | null>
  backup?: (signal: AbortSignal) => Promise<T>
  backupDelayMs?: number
  acceptEarlyOfficial?: (result: T) => boolean
  cachedBackup?: (signal: AbortSignal) => Promise<T>
  onBackup?: () => void
  signal?: AbortSignal
  cancelledMessage: string
}): Promise<T> => {
  const controller = new AbortController()
  const { signal } = controller
  const cancel = () => { controller.abort() }
  const check = (error?: unknown) => {
    if (signal.aborted || (error as Error | undefined)?.message === options.cancelledMessage) throw new Error(options.cancelledMessage)
  }
  let backup: Promise<T> | undefined
  const startBackup = async(load: (signal: AbortSignal) => Promise<T>) => {
    check()
    if (!backup) {
      options.onBackup?.()
      backup = load(signal)
    }
    return backup
  }
  let official: Promise<T | null> | undefined
  const startOfficial = async() => {
    official ??= options.official(signal)
    return official
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let cacheTimer: ReturnType<typeof setTimeout> | undefined
  let officialTimer: ReturnType<typeof setTimeout> | undefined
  let rejectOnAbort: (() => void) | undefined
  options.signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (options.signal?.aborted) cancel()
    check()
    const delayedRoutes = new Promise<T>((resolve, reject) => {
      rejectOnAbort = () => { reject(new Error(options.cancelledMessage)) }
      signal.addEventListener('abort', rejectOnAbort, { once: true })
      // 备用脚本已经启动时，排在它后面的同档缓存也能接手。读请求由调用方去重。
      const readCache = options.cachedBackup
      if (readCache) {
        cacheTimer = setTimeout(() => {
          if (signal.aborted) return
          void readCache(signal).then(result => {
            if (!signal.aborted) resolve(result)
          }, () => {})
        }, 180)
      }
      // 原平台同档官方地址可在主备脚本等待期间接手。低档结果保留到脚本用尽再用。
      const accept = options.acceptEarlyOfficial
      if (accept) {
        officialTimer = setTimeout(() => {
          if (signal.aborted || official) return
          void startOfficial().then(result => {
            if (!signal.aborted && result != null && accept(result)) resolve(result)
          }, () => {})
        }, 260)
      }
      const loadBackup = options.backup
      if (loadBackup) {
        timer = setTimeout(() => {
          if (signal.aborted) return
          void startBackup(loadBackup).then(resolve, error => {
            if (signal.aborted || (error as Error)?.message === options.cancelledMessage) reject(error)
            // 提前启动的备用失败时仍等主源，不让失败抢先结束竞速。
          })
        }, options.backupDelayMs ?? 1100)
      }
    })
    const preferred = async() => {
      let failure: unknown
      try {
        const result = await options.primary(signal)
        check()
        return result
      } catch (error) {
        check(error)
        clearTimeout(timer)
        failure = error
      }
      if (options.backup) {
        try {
          return await startBackup(options.backup)
        } catch (error) {
          check(error)
          failure = error
        }
      }
      const result = await startOfficial()
      check()
      if (result != null) return result
      throw failure
    }
    const result = await Promise.race([preferred(), delayedRoutes])
    check()
    return result
  } finally {
    clearTimeout(timer)
    clearTimeout(cacheTimer)
    clearTimeout(officialTimer)
    if (rejectOnAbort) signal.removeEventListener('abort', rejectOnAbort)
    cancel()
    options.signal?.removeEventListener('abort', cancel)
  }
}

// 对慢平台错峰取址，默认最多同时尝试两个平台。完整搜索结束前仍接收分批返回的候选。
export const resolvePlaybackRoutes = async<C extends { id: string, source: string }, T>(options: {
  initial: C[]
  quality: LX.Quality
  downgrade: boolean
  signal?: AbortSignal
  cancelledMessage: string
  rateLimitMessage: string
  firstDelayMs: number
  nextDelayMs?: number
  recoveryDelayMs?: number
  maxActive?: number
  cached?: (item: C, quality: LX.Quality, signal: AbortSignal) => Promise<T>
  search?: (emit: (items: C[]) => void, signal: AbortSignal) => Promise<C[]>
  request: (item: C, quality: LX.Quality, signal: AbortSignal) => Promise<T>
}): Promise<T> => {
  let candidates: C[] | undefined
  let lastError: unknown = new Error('music routes exhausted')
  const cancelled = () => new Error(options.cancelledMessage)

  // 只有这一档的所有候选都失败才会降档。后续档位复用完整搜索结果。
  const resolveTier = async(quality: LX.Quality) => new Promise<T>((resolve, reject) => {
    const controller = new AbortController()
    const signal = controller.signal
    const queue: C[] = []
    const seen = new Set<string>()
    const active = new Map<C, number>()
    let searching = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
      controller.abort()
    }
    const abort = () => { stop(); reject(cancelled()) }
    const complete = (result: T) => {
      if (signal.aborted) return
      stop()
      resolve(result)
    }
    const failed = (error: unknown) => {
      if (signal.aborted) return
      const message = (error as Error | null)?.message
      if (message === options.cancelledMessage || message === options.rateLimitMessage) {
        stop()
        reject(error)
        return
      }
      lastError = error
      clearTimeout(timer)
      timer = undefined
      advance()
    }
    const enqueue = (items: C[]) => {
      const added: C[] = []
      for (const item of items) {
        const key = `${item.source}:${item.id}`
        if (seen.has(key)) continue
        seen.add(key)
        queue.push(item)
        added.push(item)
      }
      return added
    }
    const wake = () => { timer = undefined; advance() }
    const advance = () => {
      if (signal.aborted || timer != null || active.size >= (options.maxActive ?? 3)) return
      if (active.size >= 2) {
        if (options.recoveryDelayMs == null) return
        // 已启动的全部都慢才放行下一个。快速失败时按剩余请求计时，不重排平台。
        const remaining = Math.max(...active.values()) + options.recoveryDelayMs - Date.now()
        if (remaining > 0) {
          timer = setTimeout(wake, remaining)
          return
        }
      }
      const item = queue.shift()
      if (item) {
        active.set(item, Date.now())
        const delay = item === options.initial[0] ? options.firstDelayMs : options.nextDelayMs ?? 1200
        timer = setTimeout(wake, delay)
        void options.request(item, quality, signal).then(complete, error => { active.delete(item); failed(error) })
        return
      }
      if (searching) return
      if (options.search && !candidates) {
        searching = true
        const emit = (items: C[]) => {
          if (signal.aborted) return
          const added = enqueue(items)
          advance()
          // 排队中的平台只读本地缓存，不占网络并发名额。未命中仍按原顺序取址。
          if (options.cached) {
            for (const item of added) {
              if (!active.has(item)) void options.cached(item, quality, signal).then(complete, () => {})
            }
          }
        }
        void options.search(emit, signal).then(items => {
          searching = false
          candidates = items
          emit(items)
        }, error => {
          searching = false
          candidates = []
          failed(error)
        })
      } else if (!active.size) {
        stop()
        reject(lastError)
      }
    }
    if (options.signal?.aborted) { abort(); return }
    options.signal?.addEventListener('abort', abort, { once: true })
    enqueue(options.initial)
    if (candidates) enqueue(candidates)
    advance()
  })

  for (const quality of playbackQualitySteps(options.quality, options.downgrade)) {
    try {
      return await resolveTier(quality)
    } catch (error: any) {
      if (options.signal?.aborted === true || error?.message == options.cancelledMessage || error?.message == options.rateLimitMessage) throw error
      lastError = error
    }
  }
  throw lastError
}

// 网易云可能静默降低请求音质，使用响应档位/码率识别实际结果。
export const neteasePlaybackQuality = (level: unknown, bitrate: unknown): LX.Quality | null => {
  const levels: Record<string, LX.Quality> = { standard: '128k', higher: '192k', exhigh: '320k', lossless: 'flac', hires: 'flac24bit' }
  if (typeof level == 'string' && levels[level]) return levels[level]
  const rate = Number(bitrate)
  if (!Number.isFinite(rate) || rate <= 0) return null
  return rate > 320_000 ? 'flac' : rate >= 320_000 ? '320k' : rate >= 192_000 ? '192k' : '128k'
}
