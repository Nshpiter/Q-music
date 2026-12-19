import { httpFetch } from '../../request'
import { BILIBILI_HEADERS, createBilibiliClient } from '@/utils/bilibili'
import { getBilibiliAuthCookie } from '@/core/musicAccount/bilibili'

const resolveBilibiliShortUrl = async(shortUrl: string, signal?: AbortSignal): Promise<string> => {
  if (!/^https?:\/\/(?:b23\.tv|bili2233\.cn)\/[0-9A-Za-z]+$/i.test(shortUrl)) return shortUrl
  const response = await fetch(shortUrl, {
    method: 'GET',
    headers: BILIBILI_HEADERS,
    credentials: 'omit',
    redirect: 'follow',
    signal,
  })
  return response.url || shortUrl
}

export const bilibiliClient = createBilibiliClient(async(url, headers, signal, onSetCookie) => {
  // 只使用当前请求显式提供的会话，不混用 WebView 的全局 Cookie。
  // RN fetch 的 cache: 'no-store' 会为 GET 追加时间戳。轮询改用请求头禁用缓存，
  // 保持地址不变，才能严格检查返回的登录凭据是否来自原请求。
  const request = httpFetch(url, {
    headers: onSetCookie ? { ...headers, 'Cache-Control': 'no-cache, no-store' } : headers,
    cache: onSetCookie ? 'default' : undefined,
    timeout: 15000,
    credentials: 'omit',
  })
  const cancel = () => { request.cancelHttp() }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (signal?.aborted) { cancel(); throw new Error('cancelled') }
    const response = await request.promise
    if (response.statusCode && response.statusCode != 200) throw new Error(`Bilibili HTTP ${response.statusCode}`)
    if (onSetCookie) {
      if (response.url && response.url !== url) throw new Error('Bilibili: qr_status_unavailable')
      const cookies: unknown = response.headers?.['set-cookie'] ?? response.headers?.['Set-Cookie']
      if (typeof cookies == 'string') onSetCookie(cookies)
    }
    return typeof response.body == 'string' ? JSON.parse(response.body) : response.body
  } finally { signal?.removeEventListener('abort', cancel) }
}, {
  getAuthCookie: getBilibiliAuthCookie,
  resolveRedirect: resolveBilibiliShortUrl,
})

// 能力为空时不进入榜单/歌单等选择器。
const sdk: any = {
  musicSearch: { search: bilibiliClient.search },
  songList: null,
  leaderboard: null,
  tipSearch: { search: bilibiliClient.suggest },
  hotSearch: null,
  comment: null,
  getMusicUrl: (song: { songmid: string }, type?: string) => ({ promise: bilibiliClient.playback(String(song.songmid), undefined, type) }),
  getPic: (song: { img?: string }) => ({ promise: Promise.resolve(song.img ?? '') }),
  getLyric: () => ({ promise: Promise.resolve({ lyric: '' }) }),
  getMusicDetailPageUrl: (song: { songmid: string }) => `https://www.bilibili.com/video/${String(song.songmid).split(':')[0]}`,
}
export default sdk
