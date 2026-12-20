import { alignTranslation, needsTranslationSupplement } from '@renderer/utils/musicSdk/alignLyricExtras'
import { bilibiliClient } from '@renderer/utils/musicSdk/bi'
import { updateListMusics } from '@renderer/store/list/action'
import { appSetting } from '@renderer/store/setting'
import {
  saveLyric,
  saveMusicUrl,
} from '@renderer/utils/ipc'
import {
  buildLyricInfo,
  handleGetOnlineLyricInfo,
  handleGetOnlineMusicUrl,
  handleGetOnlinePicUrl,
  getCachedLyricInfo,
} from './utils'
import type { MusicUrlRequestOptions, MusicUrlResolvedInfo } from './index'

/* export const setMusicUrl = ({ musicInfo, type, url }: {
  musicInfo: LX.Music.MusicInfo
  type: LX.Quality
  url: string
}) => {
  saveMusicUrl(musicInfo, type, url)
}

export const setPic = (datas: {
  listId: string
  musicInfo: LX.Music.MusicInfo
  url: string
}) => {
  datas.musicInfo.img = datas.url
  updateMusicInfo({
    listId: datas.listId,
    id: datas.musicInfo.songmid,
    data: { img: datas.url },
    musicInfo: datas.musicInfo,
  })
}
 */


export const getMusicUrl = async({ musicInfo, quality, isRefresh, allowToggleSource = true, onToggleSource = () => {}, onResolved, requestOptions }: {
  musicInfo: LX.Music.MusicInfoOnline
  quality?: LX.Quality
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
  onResolved?: (info: MusicUrlResolvedInfo) => void
  requestOptions?: MusicUrlRequestOptions
}): Promise<string> => {
  const targetQuality = quality ?? appSetting['player.playQuality']
  if (musicInfo.source == 'bi') {
    const result = await bilibiliClient.playback(String(musicInfo.meta.songId), requestOptions?.signal, targetQuality)
    const rejected = (url: string, route: string) => requestOptions?.excludedUrls?.has(url) === true || requestOptions?.excludedRouteKeys?.has(route) === true
    const fallback = result.quality != '192k' && rejected(result.url, 'bilibili:account')
    const url = fallback ? result.fallbackUrl : result.url
    const resolvedQuality = fallback ? '192k' : result.quality
    const routeKey = resolvedQuality == '192k' ? 'bilibili:public' : 'bilibili:account'
    if (!url || rejected(url, routeKey)) throw new Error('Bilibili: audio_unavailable')
    onResolved?.({
      requestedSource: 'bi',
      resolvedSource: 'bi',
      quality: resolvedQuality,
      mode: 'official',
      routeKey,
      isFallback: fallback,
      resolvedMusicInfo: musicInfo,
    })
    return url
  }
  // if (!musicInfo._types[type]) {
  //   // 兼容旧版酷我源搜索列表过滤128k音质的bug
  //   if (!(musicInfo.source == 'kw' && type == '128k')) throw new Error('该歌曲没有可播放的音频')

  //   // return Promise.reject(new Error('该歌曲没有可播放的音频'))
  // }
  return handleGetOnlineMusicUrl({ musicInfo, quality: targetQuality, onToggleSource, isRefresh, allowToggleSource, requestOptions }).then(({ url, quality: resolvedQuality, musicInfo: targetMusicInfo, isFromCache, isOfficial, routeKey, transportMode, cacheProviderId, officialReportSongId }) => {
    onResolved?.({
      requestedSource: musicInfo.source,
      resolvedSource: targetMusicInfo.source,
      quality: resolvedQuality,
      mode: transportMode,
      isFallback: targetMusicInfo.source != musicInfo.source,
      routeKey,
      resolvedMusicInfo: targetMusicInfo,
      cacheProviderId,
      officialReportSongId,
    })
    if (isOfficial || isFromCache) return url
    const save = () => { void saveMusicUrl(targetMusicInfo, resolvedQuality, url, cacheProviderId) }
    if (requestOptions?.deferCacheWrite) requestOptions.deferCacheWrite(save)
    else save()
    return url
  })
}

export const getPicUrl = async({ musicInfo, listId, isRefresh, allowToggleSource = true, onToggleSource = () => {} }: {
  musicInfo: LX.Music.MusicInfoOnline
  listId?: string | null
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<string> => {
  if (musicInfo.meta.picUrl && !isRefresh) return musicInfo.meta.picUrl
  return handleGetOnlinePicUrl({ musicInfo, onToggleSource, isRefresh, allowToggleSource }).then(({ url, musicInfo: targetMusicInfo, isFromCache }) => {
    // picRequest = null
    if (listId) {
      musicInfo.meta.picUrl = url
      void updateListMusics([{ id: listId, musicInfo }])
    }
    // savePic({ musicInfo, url, listId })
    return url
  })
}
export const getLyricInfo = async({ musicInfo, isRefresh, allowToggleSource = true, onToggleSource = () => {} }: {
  musicInfo: LX.Music.MusicInfoOnline
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<LX.Player.LyricInfo> => {
  if (musicInfo.source == 'bi') return buildLyricInfo({ lyric: '' })
  if (!isRefresh) {
    const stored = await getCachedLyricInfo(musicInfo)
    if (stored) {
      const lyricInfo = stored.tlyric && ['tx', 'wy', 'kg'].includes(musicInfo.source)
        ? { ...stored, tlyric: alignTranslation(stored.lyric, stored.tlyric) }
        : stored
      const cached = await buildLyricInfo(lyricInfo)
      return { ...cached, retrySourceTranslation: needsTranslationSupplement(cached.lyric, cached.tlyric) }
    }
  }

  // lrcRequest = music[musicInfo.source].getLyric(musicInfo)
  return handleGetOnlineLyricInfo({ musicInfo, onToggleSource, isRefresh, allowToggleSource }).then(async({ lyricInfo, musicInfo: targetMusicInfo, isFromCache }) => {
    // lrcRequest = null
    if (isFromCache) return buildLyricInfo(lyricInfo)
    if (targetMusicInfo.id == musicInfo.id) void saveLyric(musicInfo, lyricInfo)
    else void saveLyric(targetMusicInfo, lyricInfo)

    return buildLyricInfo(lyricInfo)
  })
}
