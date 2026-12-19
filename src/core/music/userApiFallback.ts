import {
  createUserApiHealthTracker,
  getUserApiProviderIds,
  isMusicUrlExpired,
  resolveUserApiFallback,
  USER_API_CANCELLED,
  type UserApiProviderScope,
} from '@/utils/userApiFallback'
import { loadUserApiRuntime, requestUserApi } from '@/core/userApiRuntime'
import settingState from '@/store/setting/state'
import { state } from '@/store/userApi'
import { toOldMusicInfo } from '@/utils'
import { getMusicUrl, removeMusicUrl, saveMusicUrl } from '@/utils/data'
import { requestMsg } from '@/utils/message'

export const userApiHealth = createUserApiHealthTracker()

const failedUrls = new Map<string, number>()
export const isFailedPlaybackUrl = (url: string) => {
  const expiry = failedUrls.get(url)
  if (expiry == null) return false
  if (expiry > Date.now()) return true
  failedUrls.delete(url)
  return false
}
export const excludeFailedUserApiUrl = (url: string, providerId?: string) => {
  if (url) {
    failedUrls.set(url, Date.now() + 180_000)
    if (failedUrls.size > 80) failedUrls.delete(failedUrls.keys().next().value!)
  }
  if (providerId) {
    userApiHealth.recordFailure(providerId, new Error('stream playback error'), 0, false)
  }
}

export const resolveCustomMusicUrl = async(musicInfo: LX.Music.MusicInfo, quality: LX.Quality, isRefresh: boolean, signal?: AbortSignal, providerScope: UserApiProviderScope = 'all', allowQualityFallback = true, unavailableProviders?: Set<string>) => {
  const controller = new AbortController()
  const cancel = () => { controller.abort() }
  const onConfigChanged = (keys: Array<keyof LX.AppSetting>) => {
    if (keys.includes('common.apiSource') || keys.includes('common.apiBackupSources') || keys.includes('common.apiPreferQuality')) cancel()
  }
  if (signal?.aborted) cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  global.state_event.on('configUpdated', onConfigChanged)
  try {
    for (const [url, expiresAt] of failedUrls) if (expiresAt <= Date.now()) failedUrls.delete(url)
    const allConfigured = getUserApiProviderIds(settingState.setting['common.apiSource'], settingState.setting['common.apiBackupSources'], state.list, 'all')
    const providers = getUserApiProviderIds(settingState.setting['common.apiSource'], settingState.setting['common.apiBackupSources'], state.list, providerScope)
    const hasFallbacks = allConfigured.length > 1 || (musicInfo.source === 'tx' || musicInfo.source === 'wy')
    const result = await resolveUserApiFallback({
      providers,
      unavailableProviders,
      source: musicInfo.source,
      quality,
      metadataQualitys: 'progress' in musicInfo || musicInfo.source === 'local' ? undefined : musicInfo.meta?._qualitys,
      allowQualityFallback,
      preferQuality: settingState.setting['common.apiPreferQuality'],
      verifyActualQuality: true,
      hedgeDelayMs: providers.length > 1 ? 3_500 : 0,
      timeoutMs: hasFallbacks ? 8_500 : 18_000,
      signal: controller.signal,
      excludedUrls: new Set(failedUrls.keys()),
      isProviderBlocked: id => userApiHealth.isCoolingDown(id, allConfigured, Date.now(), musicInfo.source),
      isCurrent: () => providers.every(id => state.list.some(api => api.id === id)),
      getInfo: async id => loadUserApiRuntime(id),
      readCache: isRefresh ? undefined : async(id, type) => {
        const cached = await getMusicUrl(musicInfo, type, id)
        if (!cached) return ''
        if (failedUrls.has(cached) || isMusicUrlExpired(cached)) {
          void removeMusicUrl(musicInfo, type, id)
          return ''
        }
        return cached
      },
      onSuccess(id, _actualQuality, latencyMs, isFromCache) {
        if (!isFromCache) userApiHealth.recordSuccess(id, latencyMs, musicInfo.source)
      },
      onFailure(id, _failedQuality, error) {
        userApiHealth.recordFailure(id, error, 0, false, musicInfo.source)
      },
      request(id, type) {
        const requestKey = `fallback_${id}_${Math.random().toString(36).slice(2)}`
        const request = requestUserApi(id, { requestKey, data: { source: musicInfo.source, action: 'musicUrl', info: { type: musicInfo.source === 'local' ? null : type, musicInfo: toOldMusicInfo(musicInfo) } } })
        return { promise: request.promise.then(result => result?.data?.url as string), cancel: request.canceleFn }
      },
    })
    if (!result.isFromCache) void saveMusicUrl(musicInfo, result.quality, result.url, result.providerId)
    return result
  } catch (error) {
    if ((error as Error).message === USER_API_CANCELLED) throw new Error(requestMsg.cancelRequest)
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
    global.state_event.off('configUpdated', onConfigChanged)
  }
}
