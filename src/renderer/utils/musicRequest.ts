import { requestMsg } from './message'

export const withMusicRequestTimeout = async<T>(promise: Promise<T>, timeoutMs: number, message: string, options: {
  signal?: AbortSignal
  onCancel?: () => void
} = {}): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      // 先记录结果，再通知底层释放请求；释放时也可能立即返回取消错误。
      const stop = (reason: string) => {
        reject(new Error(reason))
        try { options.onCancel?.() } catch {}
      }
      void promise.then(resolve, reject)
      abort = () => { stop(requestMsg.cancelRequest) }
      if (options.signal?.aborted) { abort(); return }
      options.signal?.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => { stop(message) }, timeoutMs)
    })
  } finally {
    if (timer) clearTimeout(timer)
    if (abort) options.signal?.removeEventListener('abort', abort)
  }
}

export const getPlaybackFilePath = async(lookup: () => Promise<string>, signal?: AbortSignal) => {
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  const path = await withMusicRequestTimeout(lookup(), 3_500, 'local music lookup timeout', { signal }).catch(() => '')
  if (signal?.aborted) throw new Error(requestMsg.cancelRequest)
  return path
}
