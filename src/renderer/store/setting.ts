import { reactive, computed } from '@common/utils/vueTools'
import defaultSetting from '@common/defaultSetting'
import { updateSetting as saveSetting } from '@renderer/utils/ipc'

export const playModeLabels = {
  listLoop: 'player__play_toggle_mode_list_loop',
  random: 'player__play_toggle_mode_random',
  list: 'player__play_toggle_mode_list',
  singleLoop: 'player__play_toggle_mode_single_loop',
  none: 'player__play_toggle_mode_off',
} as const satisfies Record<LX.AppSetting['player.togglePlayMethod'], string>

export const appSetting = window.lxData.appSetting = reactive<LX.AppSetting>({ ...defaultSetting })

export const isShowAnimation = computed(() => {
  return appSetting['common.isShowAnimation']
})


export const initSetting = (newSetting: LX.AppSetting) => {
  mergeSetting(newSetting)
}

export const mergeSetting = (newSetting: Partial<LX.AppSetting>) => {
  for (const [key, value] of Object.entries(newSetting)) {
    if (key == 'player.togglePlayMethod' && (typeof value != 'string' || !Object.hasOwn(playModeLabels, value))) {
      appSetting[key] = defaultSetting[key]
      continue
    }
    // @ts-expect-error
    appSetting[key] = value
  }
}

export const updateSetting = window.lxData.updateSetting = (setting: Partial<LX.AppSetting>) => {
  // console.warn(setting)
  void saveSetting(setting)
}

/**
 * 保存是否同意协议
 * @param isAgreePact 是否同意协议
 */
export const saveAgreePact = (isAgreePact: boolean) => {
  updateSetting({ 'common.isAgreePact': isAgreePact })
}

/**
 * 保存音频输出id
 * @param id 媒体驱动id
 */
export const saveMediaDeviceId = (id: string) => {
  updateSetting({ 'player.mediaDeviceId': id })
}

/**
 * 保存音量大小
 * @param volume 音量
 */
export const saveVolume = (volume: number) => {
  updateSetting({ 'player.volume': volume })
}

/**
 * 设置是否静音
 * @param isMute 是否静音
 */
export const saveVolumeIsMute = (isMute: boolean) => {
  updateSetting({ 'player.isMute': isMute })
}

/**
 * 设置播放速率
 * @param rate 播放速率
 */
export const savePlaybackRate = (rate: number) => {
  updateSetting({ 'player.playbackRate': rate })
}


/**
 * 设置是否开启桌面歌词
 * @param enabled
 */
export const setVisibleDesktopLyric = (enabled: boolean) => {
  updateSetting({ 'desktopLyric.enable': enabled })
}

/**
 * 设置是否锁定桌面歌词
 * @param isLock
 */
export const setLockDesktopLyric = (isLock: boolean) => {
  updateSetting({ 'desktopLyric.isLock': isLock })
}

/**
 * 设置切歌模式
 * @param mode
 */
export const setTogglePlayMode = (mode: LX.AppSetting['player.togglePlayMethod']) => {
  if (!Object.hasOwn(playModeLabels, mode)) return
  updateSetting({ 'player.togglePlayMethod': mode })
}

/**
 * 设置API id
 * @param sourceId
 */
export const setApiSource = (sourceId: string) => {
  // 主备一次提交，等配置同步后由 useSettingSync 启动新脚本。
  const current = appSetting['common.apiSource']
  const backups = appSetting['common.apiBackupSources']
  const next = backups.filter(id => id !== current && id !== sourceId)
  updateSetting({
    'common.apiSource': sourceId,
    ...(next.length !== backups.length ? { 'common.apiBackupSources': next } : {}),
  })
}

/**
 * 设置播放详情页歌词字体大小
 * @param size 字体大小
 */
export const setPlayDetailLyricFont = (size: number) => {
  updateSetting({ 'playDetail.style.fontSize': size })
}

/**
 * 设置播放详情页歌词对齐方式
 * @param align 对齐方式
 */
export const setPlayDetailLyricAlign = (align: LX.AppSetting['playDetail.style.align']) => {
  updateSetting({ 'playDetail.style.align': align })
}

/**
 * 设置播放详情页音频可视化
 * @param enable 是否启用
 */
export const setEnableAudioVisualization = (enable: boolean) => {
  updateSetting({ 'player.audioVisualization': enable })
}
