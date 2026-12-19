import {
  createUserApiHealthTracker,
  getUserApiProviderIds,
  isMusicUrlExpired,
  resolveUserApiFallback,
  USER_API_CANCELLED,
  type UserApiProviderScope,
} from '@common/utils/userApiFallback'
import { getUserApiList, getUserApiStatus, sendUserApiRequest, userApiRequestCancel } from '@renderer/utils/ipc'
import { appSetting } from '@renderer/store/setting'
import { watch } from '@common/utils/vueTools'
import { toOldMusicInfo } from '@renderer/utils'
import { withMusicRequestTimeout } from '@renderer/utils/musicRequest'
import { requestMsg } from '@renderer/utils/message'

export const userApiHealth = createUserApiHealthTracker()

export const resolveCustomMusicUrl = async(musicInfo: LX.Music.MusicInfo, quality: LX.Quality, options: Pick<Parameters<typeof resolveUserApiFallback>[0], 'allowQualityFallback' | 'readCache' | 'isExcluded' | 'excludedUrls' | 'isProviderBlocked' | 'onFailure' | 'signal'> & { providerScope?: UserApiProviderScope } = {}) => {
  const controller = new AbortController()
  const cancel = () => { controller.abort() }
  if (options.signal?.aborted) cancel()
  options.signal?.addEventListener('abort', cancel, { once: true })
  const stop = watch(() => [appSetting['common.apiSource'], appSetting['common.apiPreferQuality'], ...appSetting['common.apiBackupSources']], cancel, { flush: 'sync' })
  try {
    if (controller.signal.aborted) throw new Error(USER_API_CANCELLED)
    const list = await withMusicRequestTimeout(getUserApiList(), 3_500, 'music API list timeout', { signal: controller.signal })
    const allConfigured = getUserApiProviderIds(appSetting['common.apiSource'], appSetting['common.apiBackupSources'], list, 'all')
    const providers = getUserApiProviderIds(appSetting['common.apiSource'], appSetting['common.apiBackupSources'], list, options.providerScope)
    const hasFallbacks = allConfigured.length > 1 || musicInfo.source === 'tx' || musicInfo.source === 'wy'
    return await resolveUserApiFallback({
      ...options,
      preferQuality: appSetting['common.apiPreferQuality'],
      verifyActualQuality: true,
      hedgeDelayMs: providers.length > 1 ? 3_500 : 0,
      timeoutMs: hasFallbacks ? 8_500 : 18_000,
      providers,
      source: musicInfo.source,
      quality,
      metadataQualitys: 'progress' in musicInfo || musicInfo.source === 'local' ? undefined : musicInfo.meta?._qualitys,
      signal: controller.signal,
      isProviderBlocked: id => Boolean(options.isProviderBlocked?.(id)) || userApiHealth.isCoolingDown(id, allConfigured, Date.now(), musicInfo.source),
      readCache: options.readCache
        ? async(id, type) => {
          const cached = await options.readCache!(id, type)
          if (!cached || isMusicUrlExpired(cached)) return null
          return cached
        }
        : undefined,
      onSuccess(id, _actualQuality, latencyMs, isFromCache) {
        if (!isFromCache) userApiHealth.recordSuccess(id, latencyMs, musicInfo.source)
      },
      onFailure(id, targetQuality, error, url) {
        userApiHealth.recordFailure(id, error, 0, false, musicInfo.source)
        options.onFailure?.(id, targetQuality, error, url)
      },
      async getInfo(id) {
        const status = await getUserApiStatus(id)
        if (!status.status || !status.apiInfo) throw new Error(status.message || 'source init failed')
        return status.apiInfo
      },
      request(id, type) {
        const requestKey = `fallback_${id}_${Math.random().toString(36).slice(2)}`
        return {
          promise: sendUserApiRequest({ apiId: id, requestKey, data: { source: musicInfo.source, action: 'musicUrl', info: { type: musicInfo.source === 'local' ? null : type, musicInfo: toOldMusicInfo(musicInfo) } } }).then(result => result?.data?.url as string),
          cancel() { userApiRequestCancel(requestKey) },
        }
      },
    })
  } catch (error) {
    if ((error as Error).message === USER_API_CANCELLED) throw new Error(requestMsg.cancelRequest)
    throw error
  } finally {
    stop()
    options.signal?.removeEventListener('abort', cancel)
  }
}
