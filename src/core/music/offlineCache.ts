import { NativeModules } from 'react-native'
import { initialForSettings, isInitialized } from '@/plugins/player'
import settingState from '@/store/setting/state'
import { withMusicRequestTimeout } from '@/utils/musicRequest'
import { requestMsg } from '@/utils/message'

// 只交换曲目 ID。临时播放地址和缓存文件均不出原生播放器。
export const getCachedMusicIds = async(): Promise<Set<string>> => {
  const player: { getCachedMusicIds?: () => Promise<string[]> } | undefined = NativeModules.TrackPlayerModule
  if (!player?.getCachedMusicIds || !Number(settingState.setting['player.cacheSize'])) return new Set()
  if (!isInitialized()) await withMusicRequestTimeout(initialForSettings(settingState.setting), 3500, requestMsg.timeout)
  const ids = await withMusicRequestTimeout(player.getCachedMusicIds(), 3000, requestMsg.timeout)
  return new Set(ids)
}

export const getOfflineCacheUrl = (id: string) => `qmusic-cache://track/${encodeURIComponent(id)}`
