import BackgroundTimer from 'react-native-background-timer'
import { requestMsg } from './message'

export const withMusicRequestTimeout = async<T>(promise: Promise<T>, timeoutMs: number, message: string, options: {
  signal?: AbortSignal
  onCancel?: () => void
} = {}): Promise<T> => {
  let timer: number | undefined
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
      timer = BackgroundTimer.setTimeout(() => { stop(message) }, timeoutMs)
    })
  } finally {
    if (timer != null) BackgroundTimer.clearTimeout(timer)
    if (abort) options.signal?.removeEventListener('abort', abort)
  }
}
