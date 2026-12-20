/** 自定义脚本之间的备用切换；不修改用户选中的主源，也不负责跨平台找歌。 */
const QUALITY_ORDER: LX.Quality[] = ['flac24bit', 'flac', 'wav', 'ape', '320k', '192k', '128k']
export const USER_API_CANCELLED = 'Cancel request'
const asApiError = (error: unknown) => error instanceof Error ? error : new Error(String((error as Error | null)?.message ?? error))
export type UserApiProviderScope = 'all' | 'primary' | 'backup'

const qualityRank = (quality: LX.Quality) => {
  const index = QUALITY_ORDER.indexOf(quality)
  return index < 0 ? QUALITY_ORDER.length : index
}

export const isQualityDowngraded = (actual: LX.Quality, requested: LX.Quality) => qualityRank(actual) > qualityRank(requested)

const parseUrlParts = (url: string): { path: string, query: string } | null => {
  const match = /^https?:\/\/[^/?#]+([^?#]*)(?:\?([^#]*))?/i.exec(url.trim())
  if (!match) return null
  return { path: match[1] ?? '', query: match[2] ?? '' }
}

const getQueryParams = (query: string): Map<string, string> => {
  const map = new Map<string, string>()
  if (!query) return map
  for (const part of query.split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const rawKey = eq < 0 ? part : part.slice(0, eq)
    const rawVal = eq < 0 ? '' : part.slice(eq + 1)
    let key = rawKey
    let val = rawVal
    try { key = decodeURIComponent(rawKey) } catch {}
    try { val = decodeURIComponent(rawVal) } catch {}
    map.set(key.toLowerCase(), val)
  }
  return map
}

/**
 * 从真实音频直链的 CDN 文件名前缀、查询参数和扩展名识别实际返回音质，
 * 防止脚本请求无损却静默返回 128k/320k MP3 时虚标音质或跳过可用无损备用源。
 */
export const inferUrlAudioQuality = (url: string, requested: LX.Quality, strictExtension = false): LX.Quality => {
  const parts = parseUrlParts(url)
  if (!parts) return requested
  const fileName = parts.path.split('/').pop() ?? ''
  const ext = /\.([a-z0-9]{2,5})$/i.exec(fileName)?.[1].toLowerCase() ?? ''
  const lossy = ['mp3', 'aac', 'ogg', 'opus', 'wma'].includes(ext)
  const params = getQueryParams(parts.query)
  const rate = Number(params.get('br') ?? params.get('bitrate'))
  const kbps = rate > 10_000 ? rate / 1000 : rate
  const bitrateTier = kbps > 0 && kbps <= 320 ? (kbps >= 256 ? '320k' : kbps >= 160 ? '192k' : '128k') : null

  // QQ 音乐流媒体标准前缀
  if (!lossy && /^(?:RS01|AI00)[0-9A-Za-z]+/i.test(fileName)) return 'flac24bit'
  if (/^F000[0-9A-Za-z]+\.flac$/i.test(fileName)) return 'flac'
  if (/^A000[0-9A-Za-z]+\.ape$/i.test(fileName)) return 'ape'
  if (/^(?:M800|O600|C600)[0-9A-Za-z]+\./i.test(fileName)) return '320k'
  if (/^(?:O400|C400)[0-9A-Za-z]+\./i.test(fileName)) return '192k'
  if (/^(?:M500|C200|C100)[0-9A-Za-z]+\./i.test(fileName)) return '128k'

  // 格式优先于请求参数。普通 FLAC 的压缩码率不能证明位深。
  if (ext === 'wav' || ext === 'ape') return ext
  if (ext === 'flac') return /(?:^|[_.-])(?:24bit|hires)(?:[_.-]|$)/i.test(fileName) ? 'flac24bit' : 'flac'
  const level = (params.get('level') ?? params.get('quality') ?? '').toLowerCase()
  if (lossy) {
    const namedRate = /(?:^|[/_.-])(128|192|320)k?(?:[/_.-]|$)/i.exec(parts.path)?.[1]
    if (namedRate) return `${namedRate}k` as LX.Quality
    if (bitrateTier) return bitrateTier
    if (['standard', '128k', '128'].includes(level)) return '128k'
    if (['higher', '192k', '192'].includes(level)) return '192k'
    if (['exhigh', '320k', '320', 'hq'].includes(level)) return '320k'
    if (strictExtension && qualityRank(requested) < qualityRank('320k')) return '320k'
    return requested
  }
  if (level) {
    if (['hires', 'flac24bit', 'jymaster', 'sky', 'master', '24bit'].includes(level)) return 'flac24bit'
    if (['lossless', 'flac', 'sq'].includes(level)) return 'flac'
    if (['wav'].includes(level)) return 'wav'
    if (['ape'].includes(level)) return 'ape'
    if (['exhigh', '320k', '320', 'hq'].includes(level)) return '320k'
    if (['higher', '192k', '192'].includes(level)) return '192k'
    if (['standard', '128k', '128'].includes(level)) return '128k'
  }

  return bitrateTier ?? requested
}

/**
 * 识别音频 CDN 签名链接中的过期时间戳（支持十进制秒/毫秒、网宿 16 进制 wsTime/txTime、S3 X-Amz-Expires），
 * 在读取缓存阶段直接跳过已过期链接，避免先播失败 403 再重试的卡顿。
 */
export const isMusicUrlExpired = (url: string, now = Date.now(), skewMs = 15_000): boolean => {
  const parts = parseUrlParts(url)
  if (!parts?.query) return false
  const params = getQueryParams(parts.query)

  const amzDate = params.get('x-amz-date')
  const amzExpires = params.get('x-amz-expires')
  if (amzDate && amzExpires && /^\d{8}T\d{6}Z$/i.test(amzDate) && /^\d+$/.test(amzExpires)) {
    const iso = `${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`
    const startMs = Date.parse(iso)
    if (Number.isFinite(startMs)) return startMs + Number(amzExpires) * 1000 <= now + skewMs
  }

  for (const key of ['expire', 'expires', 'x-expires', 'e', 'wstime', 'txtime']) {
    const raw = params.get(key)?.trim()
    if (!raw) continue
    let epochMs = NaN
    if (/^\d{10}$/.test(raw)) epochMs = Number(raw) * 1000
    else if (/^\d{13}$/.test(raw)) epochMs = Number(raw)
    else if ((key === 'wstime' || key === 'txtime') && /^[0-9a-f]{8}$/i.test(raw)) epochMs = Number.parseInt(raw, 16) * 1000
    if (Number.isFinite(epochMs) && epochMs > 946_684_800_000 && epochMs < 4_102_444_800_000) {
      return epochMs <= now + skewMs
    }
  }
  return false
}

export const isTransportFailureError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error)
  return /timeout|timed?\s*out|network|ECONN|ETIMEDOUT|ENOTFOUND|socket hang up|fetch failed|too many requests|429|HTTP 5\d\d|502|503|504|source init|超时|无法连接|服务器繁忙/i.test(message)
}

export interface UserApiHealthSnapshot {
  total: number
  successes: number
  successRate: number
  avgLatencyMs: number
  consecutiveTransportFailures: number
  cooldownUntil: number
  coolingDown: boolean
  lastError: string
}

export const createUserApiHealthTracker = ({
  windowSize = 20,
  failureThreshold = 2,
  cooldownMs = 180_000,
}: {
  windowSize?: number
  failureThreshold?: number
  cooldownMs?: number
} = {}) => {
  interface Entry {
    samples: Array<{ ok: boolean, latencyMs: number }>
    // 同一个脚本可能连接多个不同的服务，不能因某个平台超时就跳过整个脚本。
    failures: Map<string, { count: number, until: number }>
    lastError: string
  }
  const records = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  const notify = () => { for (const fn of listeners) fn() }
  const ensure = (id: string): Entry => {
    let entry = records.get(id)
    if (!entry) {
      entry = { samples: [], failures: new Map(), lastError: '' }
      records.set(id, entry)
    }
    return entry
  }

  return {
    recordSuccess(id: string, latencyMs: number, platform = '') {
      if (!id) return
      const entry = ensure(id)
      entry.samples.push({ ok: true, latencyMs: Math.max(1, Math.round(latencyMs)) })
      if (entry.samples.length > windowSize) entry.samples.shift()
      entry.failures.delete(platform)
      entry.lastError = ''
      notify()
    },
    recordFailure(id: string, error: unknown, latencyMs = 0, forceTransport = false, platform = '') {
      if (!id) return
      const message = error instanceof Error ? error.message : String(error)
      if (message === USER_API_CANCELLED) return
      const transport = forceTransport || isTransportFailureError(error)
      const entry = ensure(id)
      entry.samples.push({ ok: false, latencyMs: Math.max(1, Math.round(latencyMs)) })
      if (entry.samples.length > windowSize) entry.samples.shift()
      entry.lastError = message
      if (transport) {
        const count = (entry.failures.get(platform)?.count ?? 0) + 1
        entry.failures.set(platform, { count, until: count >= failureThreshold ? Date.now() + cooldownMs : 0 })
      } else if (platform) entry.failures.delete(platform)
      notify()
    },
    isCoolingDown(id: string, candidateIds?: readonly string[], now = Date.now(), platform = ''): boolean {
      const until = (key: string) => records.get(key)?.failures.get(platform)?.until ?? 0
      if (until(id) <= now) return false
      // 兜底保护：如果所有候选源都在冷却中（例如刚恢复联网），自动放行最早恢复的源探测，绝不锁死播放。
      if (candidateIds?.length && candidateIds.every(cid => until(cid) > now)) {
        const earliest = [...candidateIds].sort((a, b) => until(a) - until(b))[0]
        if (earliest === id) return false
      }
      return true
    },
    getSnapshot(id: string, now = Date.now()): UserApiHealthSnapshot | null {
      const entry = records.get(id)
      if (!entry?.samples.length) return null
      const total = entry.samples.length
      const okSamples = entry.samples.filter(s => s.ok)
      const successes = okSamples.length
      const latencyPool = okSamples.length ? okSamples : entry.samples
      const avgLatencyMs = Math.round(latencyPool.reduce((sum, s) => sum + s.latencyMs, 0) / latencyPool.length)
      const failures = [...entry.failures.values()]
      const cooldownUntil = Math.max(0, ...failures.map(failure => failure.until))
      return {
        total,
        successes,
        successRate: Math.round((successes / total) * 100),
        avgLatencyMs,
        consecutiveTransportFailures: Math.max(0, ...failures.map(failure => failure.count)),
        cooldownUntil,
        coolingDown: cooldownUntil > now,
        lastError: entry.lastError,
      }
    },
    reset(id?: string) {
      if (id) records.delete(id)
      else records.clear()
      notify()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export const getUserApiProviderIds = (primary: string, backups: readonly string[], imported: ReadonlyArray<{ id: string }>, scope: UserApiProviderScope = 'all') => {
  if (!/^user_api/.test(primary)) return []
  const known = new Set(imported.map(api => api.id))
  return [...new Set([primary, ...backups])].filter(id => known.has(id) && (scope === 'all' || (scope === 'primary' ? id === primary : id !== primary)))
}

export interface UserApiUrlResult {
  url: string
  quality: LX.Quality
  requestedQuality?: LX.Quality
  providerId: string
  providerName: string
  isFromCache: boolean
}

interface Cancelable<T> { promise: Promise<T>, cancel?: () => void }
interface FallbackOptions {
  providers: string[]
  unavailableProviders?: Set<string>
  source: LX.Source
  quality: LX.Quality
  metadataQualitys?: LX.Music._MusicQualityType
  preferQuality?: boolean
  allowQualityFallback?: boolean
  verifyActualQuality?: boolean
  hedgeDelayMs?: number
  signal?: AbortSignal
  isCurrent?: () => boolean
  getInfo: (id: string) => Promise<LX.UserApi.UserApiInfo>
  request: (id: string, quality: LX.Quality) => Cancelable<string>
  readCache?: (id: string, quality: LX.Quality) => Promise<string | null | undefined>
  isExcluded?: (id: string, quality: LX.Quality, cached: boolean) => boolean
  isProviderBlocked?: (id: string) => boolean
  excludedUrls?: ReadonlySet<string>
  onFailure?: (id: string, quality: LX.Quality | null, error: Error, url?: string) => void
  onSuccess?: (id: string, quality: LX.Quality, latencyMs: number, isFromCache: boolean) => void
  timeoutMs?: number
  budgetMs?: number
}

export const resolveUserApiFallback = async(options: FallbackOptions): Promise<UserApiUrlResult> => {
  const deadline = Date.now() + (options.budgetMs ?? 40_000)
  // 取址沿用宿主的 20 秒上限，启用多源时可由调用方传入更紧凑的单源超时与阶梯竞速。
  const timeoutMs = options.timeoutMs ?? 20_000
  const assertCurrent = (branch?: AbortSignal) => {
    if (branch?.aborted === true || options.signal?.aborted === true || options.isCurrent?.() === false) throw new Error(USER_API_CANCELLED)
  }
  const wait = async<T>(operation: Cancelable<T>, branch?: AbortSignal, limit = timeoutMs): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let abort: (() => void) | undefined
    try {
      assertCurrent(branch)
      return await Promise.race([
        operation.promise,
        new Promise<T>((resolve, reject) => {
          timer = setTimeout(() => {
            // 先确定超时结果，再清理请求；取消回调也可能拒绝 Promise，不能被误判为用户取消。
            reject(new Error('music API request timeout'))
            operation.cancel?.()
          }, Math.max(1, Math.min(limit, deadline - Date.now())))
          abort = () => {
            reject(new Error(USER_API_CANCELLED))
            operation.cancel?.()
          }
          options.signal?.addEventListener('abort', abort, { once: true })
          branch?.addEventListener('abort', abort, { once: true })
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
      if (abort) options.signal?.removeEventListener('abort', abort)
      if (abort) branch?.removeEventListener('abort', abort)
    }
  }
  const normalize = (value: string) => {
    const url = typeof value === 'string' ? value.trim() : ''
    if (!/^https?:\/\/[^\s/]+(?:[/?#]|$)/i.test(url)) throw new Error('invalid music URL')
    if (options.excludedUrls?.has(url)) throw new Error('music URL already failed')
    if (isMusicUrlExpired(url)) throw new Error('music URL expired')
    return url
  }
  const trackQualitys = options.metadataQualitys && Object.keys(options.metadataQualitys).length
    ? QUALITY_ORDER.filter(q => q === '128k' || (q === 'flac' && !!(options.metadataQualitys!.flac ?? options.metadataQualitys!.ape ?? options.metadataQualitys!.wav)) || !!options.metadataQualitys![q])
    : null
  const qualityIndex = QUALITY_ORDER.indexOf(options.quality)
  let qualitys: LX.Quality[]
  if (options.allowQualityFallback === false) {
    if (trackQualitys && !trackQualitys.includes(options.quality)) throw new Error('requested quality unavailable')
    qualitys = [options.quality]
  } else {
    const sliced = QUALITY_ORDER.slice(qualityIndex < 0 ? -1 : qualityIndex)
    const filtered = trackQualitys ? sliced.filter(q => trackQualitys.includes(q)) : sliced
    qualitys = filtered.length ? filtered : ['128k']
  }
  let lastError = new Error('no enabled music API supports this song')
  const providers = [...new Set(options.providers)]
  const byQuality = Boolean(options.preferQuality && options.source !== 'local')
  const attempts = byQuality
    ? qualitys.flatMap(quality => providers.map(id => ({ id, tiers: [quality] })))
    : providers.map(id => ({ id, tiers: qualitys }))
  const infos = new Map<string, LX.UserApi.UserApiInfo>()
  const unavailable = options.unavailableProviders ?? new Set<string>()
  const fallbackBox: { best: UserApiUrlResult | null } = { best: null }
  const rememberDowngraded = (candidate: UserApiUrlResult) => {
    if (!fallbackBox.best || qualityRank(candidate.quality) < qualityRank(fallbackBox.best.quality)) {
      fallbackBox.best = candidate
    }
  }

  const getSourceInfo = async(id: string, branch?: AbortSignal): Promise<LX.UserApi.UserApiInfo | null> => {
    const cached = infos.get(id)
    if (cached) return cached
    const startedAt = Date.now()
    try {
      const loaded = await wait({ promise: options.getInfo(id) }, branch)
      assertCurrent(branch)
      infos.set(id, loaded)
      return loaded
    } catch (error) {
      assertCurrent(branch)
      const failure = asApiError(error)
      lastError = failure.message === USER_API_CANCELLED ? new Error('source init interrupted') : failure
      unavailable.add(id)
      options.onFailure?.(id, null, lastError)
      void startedAt
      return null
    }
  }

  const runSingleAttempt = async(id: string, tiers: LX.Quality[], branch?: AbortSignal): Promise<UserApiUrlResult | null> => {
    assertCurrent(branch)
    if (Date.now() >= deadline) return null
    if (unavailable.has(id) || options.isProviderBlocked?.(id)) return null
    let info: LX.UserApi.UserApiInfo | undefined = infos.get(id)
    if (!info && byQuality) {
      // 音质优先开启时先确认脚本当前声明的能力，避免主源只剩 HQ 却误用旧 SQ 缓存。
      const loaded = await getSourceInfo(id, branch)
      assertCurrent(branch)
      if (!loaded) return null
      info = loaded
    }
    if (info) {
      const declared = info.sources?.[options.source]
      if (declared?.type !== 'music' || !declared.actions.includes('musicUrl')) return null
    }
    const knownSource = options.source === 'local' ? null : info?.sources?.[options.source]
    const cacheTiers = knownSource ? tiers.filter(quality => knownSource.qualitys.includes(quality)) : tiers
    if (options.readCache && cacheTiers.length) {
      for (const quality of cacheTiers) {
        if (options.isExcluded?.(id, quality, true)) continue
        try {
          const cached = await wait({ promise: options.readCache(id, quality) }, branch, Math.min(1000, timeoutMs))
          assertCurrent(branch)
          if (!cached) continue
          const url = normalize(cached)
          const actualQuality = inferUrlAudioQuality(url, quality, options.verifyActualQuality)
          if (isQualityDowngraded(actualQuality, quality)) {
            if (options.allowQualityFallback === false) {
              lastError = new Error('requested quality unavailable')
              continue
            }
            if (byQuality) {
              rememberDowngraded({ url, quality: actualQuality, requestedQuality: quality, providerId: id, providerName: info?.name ?? '', isFromCache: true })
              continue
            }
          }
          options.onSuccess?.(id, actualQuality, 0, true)
          return {
            url,
            quality: actualQuality,
            ...(actualQuality !== quality ? { requestedQuality: quality } : {}),
            providerId: id,
            providerName: info?.name ?? '',
            isFromCache: true,
          }
        } catch (error) {
          assertCurrent(branch)
          if ((error as Error)?.message === 'music API request timeout') break
          // 无效或已过期的缓存不能阻止向同一脚本重新取址。
        }
      }
    }
    if (!info) {
      const loaded = await getSourceInfo(id, branch)
      assertCurrent(branch)
      if (!loaded) return null
      info = loaded
    }
    const source = info.sources?.[options.source]
    if (source?.type !== 'music' || !source.actions.includes('musicUrl')) return null
    for (const quality of (options.source === 'local' ? [options.quality] : tiers.filter(quality => source.qualitys.includes(quality)))) {
      assertCurrent(branch)
      if (Date.now() >= deadline) break
      if (options.isExcluded?.(id, quality, false)) continue
      let url: string | undefined
      const startedAt = Date.now()
      try {
        url = await wait(options.request(id, quality), branch)
        assertCurrent(branch)
        const normalizedUrl = normalize(url)
        const latencyMs = Math.max(1, Date.now() - startedAt)
        const actualQuality = inferUrlAudioQuality(normalizedUrl, quality, options.verifyActualQuality)
        if (isQualityDowngraded(actualQuality, quality)) {
          if (options.allowQualityFallback === false) {
            lastError = new Error('requested quality unavailable')
            options.onFailure?.(id, quality, lastError, normalizedUrl)
            continue
          }
          if (byQuality) {
            options.onSuccess?.(id, actualQuality, latencyMs, false)
            rememberDowngraded({
              url: normalizedUrl,
              quality: actualQuality,
              requestedQuality: quality,
              providerId: id,
              providerName: info.name,
              isFromCache: false,
            })
            continue
          }
        }
        options.onSuccess?.(id, actualQuality, latencyMs, false)
        return {
          url: normalizedUrl,
          quality: actualQuality,
          ...(actualQuality !== quality ? { requestedQuality: quality } : {}),
          providerId: id,
          providerName: info.name,
          isFromCache: false,
        }
      } catch (error) {
        assertCurrent(branch)
        // 切歌、设置变化和竞速取消已由 assertCurrent 处理。脚本自行取消只淘汰当前线路。
        const failure = asApiError(error)
        const interrupted = failure.message === USER_API_CANCELLED
        lastError = interrupted ? new Error('music API request interrupted') : failure
        options.onFailure?.(id, quality, lastError, url)
        // 连接失败/超时不逐档重复等待，直接尝试下一个脚本。
        if (interrupted || isTransportFailureError(lastError)) {
          unavailable.add(id)
          break
        }
      }
    }
    return null
  }

  let startIndex = 0
  const hedgeDelayMs = options.hedgeDelayMs ?? 0
  if (
    hedgeDelayMs > 0 &&
    attempts.length >= 2 &&
    attempts[0].id !== attempts[1].id &&
    !options.isProviderBlocked?.(attempts[0].id) &&
    !options.isProviderBlocked?.(attempts[1].id)
  ) {
    startIndex = 2
    const race = new AbortController()
    const hedgedResult = await new Promise<UserApiUrlResult | null>((resolve, reject) => {
      let settled = false
      let firstDone = false
      let secondStarted = false
      let secondDone = false
      let hedgeTimer: ReturnType<typeof setTimeout> | undefined

      const finish = (winner: UserApiUrlResult | null, err?: unknown) => {
        if (settled) return
        settled = true
        if (hedgeTimer) clearTimeout(hedgeTimer)
        race.abort()
        if (err) reject(err)
        else resolve(winner)
      }

      const startSecond = () => {
        if (settled || secondStarted) return
        secondStarted = true
        void runSingleAttempt(attempts[1].id, attempts[1].tiers, race.signal).then(res => {
          secondDone = true
          if (res) finish(res)
          else if (firstDone) finish(null)
        }).catch(err => {
          secondDone = true
          if ((err as Error)?.message === USER_API_CANCELLED || firstDone) finish(null, err)
        })
      }

      hedgeTimer = setTimeout(() => {
        if (!firstDone && !settled) startSecond()
      }, hedgeDelayMs)

      void runSingleAttempt(attempts[0].id, attempts[0].tiers, race.signal).then(res => {
        firstDone = true
        if (hedgeTimer) clearTimeout(hedgeTimer)
        if (res) {
          finish(res)
        } else if (!secondStarted) {
          startSecond()
        } else if (secondDone) {
          finish(null)
        }
      }).catch(err => {
        firstDone = true
        if (hedgeTimer) clearTimeout(hedgeTimer)
        if ((err as Error)?.message === USER_API_CANCELLED) {
          finish(null, err)
        } else if (!secondStarted) {
          startSecond()
        } else if (secondDone) {
          finish(null)
        }
      })
    })
    if (hedgedResult) return hedgedResult
  }

  for (let i = startIndex; i < attempts.length; i++) {
    const { id, tiers } = attempts[i]
    const held = fallbackBox.best
    if (byQuality && held && tiers.length === 1 && qualityRank(held.quality) <= qualityRank(tiers[0])) {
      return held
    }
    const result = await runSingleAttempt(id, tiers)
    if (result) return result
  }
  assertCurrent()
  if (fallbackBox.best) return fallbackBox.best
  throw lastError
}
