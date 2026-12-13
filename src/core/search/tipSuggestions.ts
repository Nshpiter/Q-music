import musicSdk from '@/utils/musicSdk'

export type TipSource = LX.OnlineSource | 'all'

export interface TipSuggestion {
  /** 点击后提交搜索的完整文本 */
  text: string
  /** 主标题：歌名或联想词 */
  title: string
  /** 副标题：歌手，没有则为空 */
  subtitle: string
  kind: 'history' | 'remote'
}

// 聚合搜索按优先级取第一个有结果的平台：QQ 给出“歌名 - 歌手”便于猜歌，酷我兜底。
// 只列出 musicSdk 中注册了 tipSearch 的平台。
const AGGREGATE_PROVIDERS: readonly LX.OnlineSource[] = ['tx', 'kw']
const CACHE_LIMIT = 60
const MAX_HISTORY_MATCHES = 3
const MAX_REMOTE_ITEMS = 8
const TITLE_SINGER_SEPARATOR = ' - '

const cache = new Map<string, string[]>()

const cacheKey = (source: TipSource, keyword: string) => `${source}\u0000${keyword.toLowerCase()}`

export const readCachedTips = (source: TipSource, keyword: string): string[] | undefined => {
  const key = cacheKey(source, keyword)
  const hit = cache.get(key)
  if (!hit) return undefined
  // 命中后移到末尾，按最近使用淘汰。
  cache.delete(key)
  cache.set(key, hit)
  return hit
}

const writeCachedTips = (source: TipSource, keyword: string, items: string[]) => {
  const key = cacheKey(source, keyword)
  cache.delete(key)
  cache.set(key, items)
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest == null) break
    cache.delete(oldest)
  }
}

const normalizeTips = (value: unknown): string[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const items: string[] = []
  for (const item of value) {
    if (typeof item != 'string') continue
    const text = item.trim()
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    items.push(text)
  }
  return items
}

const requestProvider = async(provider: LX.OnlineSource, keyword: string): Promise<string[]> => {
  const api = musicSdk[provider]?.tipSearch
  if (!api) return []
  try {
    return normalizeTips(await api.search(keyword))
  } catch {
    // 单个平台失败按无结果处理，由调用方决定是否回退到下一个平台。
    return []
  }
}

/**
 * 获取远端联想词。聚合模式下各平台并行请求，按优先级取第一个非空结果，
 * 这样高优先级平台没有结果时不用再串行等待下一个平台。
 */
export const fetchRemoteTips = async(source: TipSource, keyword: string): Promise<string[]> => {
  const cached = readCachedTips(source, keyword)
  if (cached) return cached
  const providers = source == 'all' ? AGGREGATE_PROVIDERS : [source]
  const pending = providers.map(async provider => requestProvider(provider, keyword))
  let items: string[] = []
  for (const request of pending) {
    items = await request
    if (items.length) break
  }
  // 平台接口是单例，新请求会取消旧请求，被取消的请求同样返回空，所以只缓存非空结果。
  if (items.length) writeCachedTips(source, keyword, items)
  return items
}

export const matchHistoryWords = (history: readonly string[], keyword: string): string[] => {
  const needle = keyword.trim().toLowerCase()
  if (!needle) return []
  return history
    .filter(word => word.toLowerCase().includes(needle) && word.toLowerCase() != needle)
    .slice(0, MAX_HISTORY_MATCHES)
}

const splitTitle = (text: string): Pick<TipSuggestion, 'title' | 'subtitle'> => {
  const index = text.lastIndexOf(TITLE_SINGER_SEPARATOR)
  if (index <= 0) return { title: text, subtitle: '' }
  return { title: text.slice(0, index), subtitle: text.slice(index + TITLE_SINGER_SEPARATOR.length) }
}

/** 历史匹配在前，远端结果去重后在后。 */
export const buildSuggestions = (historyMatches: readonly string[], remote: readonly string[]): TipSuggestion[] => {
  const seen = new Set(historyMatches.map(word => word.toLowerCase()))
  const history = historyMatches.map<TipSuggestion>(text => ({ text, title: text, subtitle: '', kind: 'history' }))
  const remoteItems = remote
    .filter(text => !seen.has(text.toLowerCase()))
    .slice(0, MAX_REMOTE_ITEMS)
    .map<TipSuggestion>(text => ({ text, ...splitTitle(text), kind: 'remote' }))
  return [...history, ...remoteItems]
}

export interface HighlightPart {
  text: string
  match: boolean
}

/** 按关键词（忽略大小写）切分文本，用于高亮显示。 */
export const splitHighlight = (text: string, keyword: string): HighlightPart[] => {
  const needle = keyword.trim().toLowerCase()
  if (!needle) return [{ text, match: false }]
  const lower = text.toLowerCase()
  const parts: HighlightPart[] = []
  let cursor = 0
  let index = lower.indexOf(needle)
  while (index >= 0) {
    if (index > cursor) parts.push({ text: text.slice(cursor, index), match: false })
    parts.push({ text: text.slice(index, index + needle.length), match: true })
    cursor = index + needle.length
    index = lower.indexOf(needle, cursor)
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false })
  return parts
}

export const clearTipCache = () => { cache.clear() }
