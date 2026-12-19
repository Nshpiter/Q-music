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
  backup: (signal: AbortSignal) => Promise<T>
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
  const startBackup = async() => {
    check()
    if (!backup) {
      options.onBackup?.()
      backup = options.backup(signal)
    }
    return backup
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let rejectOnAbort: (() => void) | undefined
  options.signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (options.signal?.aborted) cancel()
    check()
    // 主源慢时提前启动备用；主源明确失败时立即复用或启动备用，二者都失败才查官方。
    const delayedBackup = new Promise<T>((resolve, reject) => {
      rejectOnAbort = () => { reject(new Error(options.cancelledMessage)) }
      signal.addEventListener('abort', rejectOnAbort, { once: true })
      timer = setTimeout(() => {
        if (signal.aborted) return
        void startBackup().then(resolve, error => {
          if (signal.aborted || (error as Error)?.message === options.cancelledMessage) reject(error)
          // 提前启动的备用失败时仍等主源，不让失败抢先结束竞速。
        })
      }, 3500)
    })
    const preferred = async() => {
      try {
        const result = await options.primary(signal)
        check()
        return result
      } catch (error) {
        check(error)
        clearTimeout(timer)
      }
      try {
        return await startBackup()
      } catch (backupError) {
        check(backupError)
        const result = await options.official(signal)
        check()
        if (result) return result
        throw backupError
      }
    }
    const result = await Promise.race([preferred(), delayedBackup])
    check()
    return result
  } finally {
    clearTimeout(timer)
    if (rejectOnAbort) signal.removeEventListener('abort', rejectOnAbort)
    cancel()
    options.signal?.removeEventListener('abort', cancel)
  }
}

// 对慢平台错峰取址，最多同时尝试两个平台。完整搜索结束前仍接收分批返回的候选。
export const resolvePlaybackRoutes = async<C extends { id: string, source: string }, T>(options: {
  initial: C[]
  quality: LX.Quality
  downgrade: boolean
  signal?: AbortSignal
  cancelledMessage: string
  rateLimitMessage: string
  firstDelayMs: number
  nextDelayMs?: number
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
    let active = 0
    let searching = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
      controller.abort()
    }
    const abort = () => { stop(); reject(cancelled()) }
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
      for (const item of items) {
        const key = `${item.source}:${item.id}`
        if (seen.has(key)) continue
        seen.add(key)
        queue.push(item)
      }
    }
    const advance = () => {
      if (signal.aborted || timer != null || active >= 2) return
      const item = queue.shift()
      if (item) {
        active++
        const delay = item === options.initial[0] ? options.firstDelayMs : options.nextDelayMs ?? 1200
        timer = setTimeout(() => { timer = undefined; advance() }, delay)
        void options.request(item, quality, signal).then(result => {
          if (signal.aborted) return
          stop()
          resolve(result)
        }, error => { active--; failed(error) })
        return
      }
      if (searching) return
      if (options.search && !candidates) {
        searching = true
        const emit = (items: C[]) => {
          if (signal.aborted) return
          enqueue(items)
          advance()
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
      } else if (!active) {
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
