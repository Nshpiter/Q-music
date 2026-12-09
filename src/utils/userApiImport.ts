/** 在线导入与更新仅接受有效 HTTP(S) 链接与成功响应的脚本文本。 */
export interface ImportResponse { statusCode: number, body: unknown }
export interface ImportRequest { promise: Promise<ImportResponse>, cancelHttp?: (() => void) | null }
interface ImportOperation { cancel?: (() => void) | null }
export type FetchUserApiScript = (url: string) => ImportRequest

export interface UserApiUpdateTarget {
  id: string
  name: string
  version?: string
  sourceUrl?: string
  autoUpdate?: boolean
}

export interface UserApiScriptMeta {
  name: string
  version: string
  author: string
  description: string
  homepage: string
  lastUpdate: string
  updateLog: string
}

export interface UserApiUpdateItemResult<TInfo = unknown> {
  id: string
  name: string
  status: 'updated' | 'unchanged' | 'failed' | 'skipped'
  apiInfo?: TInfo
  message?: string
  previousVersion?: string
  nextVersion?: string
  updateLog?: string
  canRollback?: boolean
}

export interface UserApiBatchUpdateResult<TInfo = unknown> {
  results: Array<UserApiUpdateItemResult<TInfo>>
  summary: {
    updated: number
    unchanged: number
    failed: number
    skipped: number
  }
}

export const normalizeUserApiUrl = (input: string): string => {
  const url = input.trim()
  if (!/^https?:\/\/[^\s/]+(?:[/?#]|$)/i.test(url)) throw new Error('Invalid HTTP(S) URL')
  return url
}

export const isDirectUserApiScriptUrl = (input?: string | null): boolean => {
  if (!input) return false
  try {
    const url = normalizeUserApiUrl(input)
    const path = /^https?:\/\/[^/?#]+([^?#]*)/i.exec(url)?.[1] ?? ''
    return /\.m?js$/i.test(path)
  } catch {
    return false
  }
}

export const parseUserApiScriptMeta = (script: string): UserApiScriptMeta | null => {
  const header = /^\s*\/\*[\S\s]+?\*\//.exec(script)?.[0]
  if (!header) return null
  const fields: Record<string, string> = {}
  for (const line of header.split(/\r?\n/)) {
    const match = /^\s*\*?\s*@(\w+)\s+(.+)$/.exec(line)
    if (!match) continue
    const key = match[1].toLowerCase()
    const val = match[2].trim()
    if (val && !fields[key]) fields[key] = val
  }
  return {
    name: fields.name ?? '',
    version: fields.version ?? '',
    author: fields.author ?? '',
    description: fields.description ?? '',
    homepage: fields.homepage ?? '',
    lastUpdate: fields.lastupdate ?? '',
    updateLog: fields.update ?? fields.changelog ?? '',
  }
}

/**
 * 写入存储前对脚本做语法级预检（不执行脚本代码），
 * 拦截下载截断、网关报错文本或合并冲突标记，避免覆盖原本可用的旧版音源。
 */
export const validateUserApiScriptSyntax = (script: string): void => {
  if (/^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(script)) {
    throw new Error('无效的自定义源文件：返回了 HTML 网页而非脚本')
  }
  if (/^(?:<{7}|={7}|>{7})\s/m.test(script)) {
    throw new Error('无效的自定义源文件：包含未解决的冲突标记')
  }
  try {
    const Fn = (({}).constructor as unknown as { constructor: FunctionConstructor }).constructor
    // 仅编译检查语法，不调用生成的函数；包一层 async 以兼容顶层 await 语法。
    void new Fn(`return (async function() {\n${script}\n})`)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`无效的自定义源文件：脚本语法错误 (${detail})`)
  }
}

export const validateUserApiScriptResponse = (response: ImportResponse): string => {
  if (response.statusCode < 200 || response.statusCode >= 300) throw new Error(`HTTP ${response.statusCode}`)
  if (typeof response.body !== 'string' || !response.body.trim()) throw new Error('Invalid script response')
  if (response.body.length > 9_000_000) throw new Error('Too large script')
  if (/^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(response.body)) {
    throw new Error('Invalid script response: HTML page received')
  }
  return response.body
}

export const fetchUserApiScript = async(fetchScript: FetchUserApiScript, input: string): Promise<string> => {
  const url = normalizeUserApiUrl(input)
  const response = await fetchScript(url).promise
  return validateUserApiScriptResponse(response)
}

export const createUserApiImporter = (fetchScript: FetchUserApiScript) => {
  let active: ImportOperation | null = null
  return {
    cancel() {
      const previous = active
      active = null
      previous?.cancel?.()
    },
    async load(input: string): Promise<string | null> {
      if (active) return null
      const url = normalizeUserApiUrl(input)
      const operation: ImportOperation = {}
      active = operation
      try {
        const request = fetchScript(url)
        operation.cancel = () => { request.cancelHttp?.() }
        const response = await request.promise
        if (active !== operation) return null
        return validateUserApiScriptResponse(response)
      } catch (error) {
        // 网络层取消不一定及时生效；过期请求也不能提示失败或关闭新窗口。
        if (active !== operation) return null
        throw error
      } finally {
        if (active === operation) active = null
      }
    },
  }
}

export const runUserApiUpdates = async<TInfo>({
  apis,
  fetchScript,
  replaceScript,
}: {
  apis: readonly UserApiUpdateTarget[]
  fetchScript: FetchUserApiScript
  replaceScript: (id: string, script: string) => Promise<{ changed: boolean, apiInfo: TInfo }>
}): Promise<UserApiBatchUpdateResult<TInfo>> => {
  const summary = { updated: 0, unchanged: 0, failed: 0, skipped: 0 }
  const results = await Promise.all(apis.map(async(api): Promise<UserApiUpdateItemResult<TInfo>> => {
    const rawUrl = api.sourceUrl?.trim()
    if (!rawUrl) {
      summary.skipped++
      return { id: api.id, name: api.name, status: 'skipped' }
    }
    try {
      const previousVersion = api.version ?? ''
      const script = await fetchUserApiScript(fetchScript, rawUrl)
      const meta = parseUserApiScriptMeta(script)
      const { changed, apiInfo } = await replaceScript(api.id, script)
      const nextVersion = (apiInfo as { version?: string })?.version ?? meta?.version ?? ''
      if (changed) {
        summary.updated++
        return {
          id: api.id,
          name: (apiInfo as { name?: string })?.name ?? api.name,
          status: 'updated',
          apiInfo,
          previousVersion,
          nextVersion,
          updateLog: meta?.updateLog ?? '',
          canRollback: true,
        }
      }
      summary.unchanged++
      return {
        id: api.id,
        name: (apiInfo as { name?: string })?.name ?? api.name,
        status: 'unchanged',
        apiInfo,
        previousVersion,
        nextVersion,
      }
    } catch (error) {
      summary.failed++
      return {
        id: api.id,
        name: api.name,
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }))
  return { results, summary }
}
