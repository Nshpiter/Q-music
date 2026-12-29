import { getData, saveData, getAllKeys, removeDataMultiple, saveDataMultiple, removeData, getDataMultiple, saveUserApiData, writeAtomicData } from '@/plugins/storage'
import { DEFAULT_SETTING, LIST_IDS, NAV_MENUS, storageDataPrefix, type NAV_ID_Type } from '@/config/constant'
import { throttle } from './common'
import { normalizeUserApiUrl, parseUserApiScriptMeta, validateUserApiScriptSyntax } from './userApiImport'
// import { gzip, ungzip } from '@/utils/nativeModules/gzip'
// import { readFile, writeFile, temporaryDirectoryPath, unlink } from '@/utils/fs'
// import { isNotificationsEnabled, openNotificationPermissionActivity, shareText } from '@/utils/nativeModules/utils'
// import { i18n } from '@/plugins/i18n'
// import musicSdk from '@/utils/musicSdk'

const fontSizeKey = storageDataPrefix.fontSize
const themeKey = storageDataPrefix.theme
const playInfoStorageKey = storageDataPrefix.playInfo
const userListKey = storageDataPrefix.userList
const viewPrevStateKey = storageDataPrefix.viewPrevState
const listScrollPositionKey = storageDataPrefix.listScrollPosition
const listUpdateInfoKey = storageDataPrefix.listUpdateInfo
const accountFavoriteAlbumsKey = storageDataPrefix.accountFavoriteAlbums
const ignoreVersionKey = storageDataPrefix.ignoreVersion
const ignoreVersionFailTipTimeKey = storageDataPrefix.ignoreVersionFailTipTimeKey
const searchSettingKey = storageDataPrefix.searchSetting
const searchHistoryListKey = storageDataPrefix.searchHistoryList
const songListSettingKey = storageDataPrefix.songListSetting
const leaderboardSettingKey = storageDataPrefix.leaderboardSetting
const listPrevSelectIdKey = storageDataPrefix.listPrevSelectId
const syncAuthKeyPrefix = storageDataPrefix.syncAuthKey
const syncHostPrefix = storageDataPrefix.syncHost
const syncHostHistoryPrefix = storageDataPrefix.syncHostHistory
const listPrefix = storageDataPrefix.list
const dislikeListPrefix = storageDataPrefix.dislikeList
const userApiPrefix = storageDataPrefix.userApi
const openStoragePathPrefix = storageDataPrefix.openStoragePath
const selectedManagedFolderPrefix = storageDataPrefix.selectedManagedFolder

// const defaultListKey = listPrefix + 'default'
// const loveListKey = listPrefix + 'love'

let listPosition: LX.List.ListPositionInfo
let listPrevSelectId: string
let listUpdateInfo: LX.List.ListUpdateInfo

type SearchSetting = typeof DEFAULT_SETTING['search'] & { musicSource?: LX.OnlineSource | 'all' }
let searchSetting: SearchSetting
let songListSetting: typeof DEFAULT_SETTING['songList']
let leaderboardSetting: typeof DEFAULT_SETTING['leaderboard']
let searchHistoryList: string[]

const saveListPositionThrottle = throttle(() => {
  void saveData(listScrollPositionKey, listPosition)
}, 1000)
const saveSearchSettingThrottle = throttle(() => {
  void saveData(searchSettingKey, searchSetting)
}, 1000)
const saveSearchHistoryThrottle = throttle(() => {
  void saveData(searchHistoryListKey, searchHistoryList)
}, 1000)
const saveSongListSettingThrottle = throttle(() => {
  void saveData(songListSettingKey, songListSetting)
}, 1000)
const saveLeaderboardSettingThrottle = throttle(() => {
  void saveData(leaderboardSettingKey, leaderboardSetting)
}, 1000)
const saveViewPrevStateThrottle = throttle((state) => {
  void saveData(viewPrevStateKey, state)
}, 1000)

export const getFontSize = async() => (await getData<number>(fontSizeKey) ?? 1)
export const saveFontSize = async(size: number) => {
  await saveData(fontSizeKey, size)
}

export const getUserTheme = async() => (await getData<LX.Theme[]>(themeKey) ?? [])
export const saveUserTheme = async(themes: LX.Theme[]) => {
  await saveData(themeKey, themes)
}


const initPosition = async() => {
  // eslint-disable-next-line require-atomic-updates
  listPosition ??= await getData(listScrollPositionKey) ?? {}
}
export const getListPosition = async(id: string): Promise<number> => {
  await initPosition()
  return listPosition[id] ?? 0
}
export const saveListPosition = async(id: string, position?: number) => {
  await initPosition()
  listPosition[id] = position ?? 0
  saveListPositionThrottle()
}
export const removeListPosition = async(id: string) => {
  await initPosition()
  delete listPosition[id]
  saveListPositionThrottle()
}
export const overwriteListPosition = async(ids: string[]) => {
  await initPosition()
  const removedIds = []
  for (const id of Object.keys(listPosition)) {
    if (ids.includes(id)) continue
    removedIds.push(id)
  }
  for (const id of removedIds) delete listPosition[id]
  saveListPositionThrottle()
}

const saveListPrevSelectIdThrottle = throttle(() => {
  void saveData(listPrevSelectIdKey, listPrevSelectId)
}, 200)
export const getListPrevSelectId = async() => {
  // eslint-disable-next-line require-atomic-updates
  listPrevSelectId ??= await getData(listPrevSelectIdKey) ?? LIST_IDS.LOVE
  return listPrevSelectId || LIST_IDS.LOVE
}
export const saveListPrevSelectId = (id: string) => {
  listPrevSelectId = id
  saveListPrevSelectIdThrottle()
}

const saveListUpdateInfoThrottle = throttle(() => {
  void saveData(listUpdateInfoKey, listUpdateInfo)
}, 1000)

let listUpdateInfoInit: Promise<void> | undefined
const initListUpdateInfo = async() => {
  if (listUpdateInfo != null) return
  listUpdateInfoInit ??= getData<LX.List.ListUpdateInfo>(listUpdateInfoKey).then(info => { listUpdateInfo = info ?? {} }).finally(() => { listUpdateInfoInit = undefined })
  await listUpdateInfoInit
}
export const setListSourceAccount = async(id: string, accountId: string) => {
  await initListUpdateInfo()
  const info = listUpdateInfo[id] ?? { updateTime: 0, isAutoUpdate: false }
  listUpdateInfo[id] = { ...info, sourceAccountId: accountId }
  saveListUpdateInfoThrottle()
}
export const setListSourceSnapshot = async(id: string, sourceSnapshot: NonNullable<LX.List.ListUpdateInfo[string]['sourceSnapshot']>) => {
  await initListUpdateInfo()
  const info = listUpdateInfo[id] ?? { updateTime: 0, isAutoUpdate: false }
  listUpdateInfo[id] = { ...info, sourceSnapshot }
  saveListUpdateInfoThrottle()
}
export const getListUpdateInfo = async() => {
  await initListUpdateInfo()
  return listUpdateInfo
}
export const saveListUpdateInfo = async(info: LX.List.ListUpdateInfo) => {
  await initListUpdateInfo()
  listUpdateInfo = info
  saveListUpdateInfoThrottle()
}
export const setListAutoUpdate = async(id: string, enable: boolean) => {
  await initListUpdateInfo()
  const targetInfo = listUpdateInfo[id] ?? { updateTime: 0, isAutoUpdate: false }
  targetInfo.isAutoUpdate = enable
  listUpdateInfo[id] = targetInfo
  saveListUpdateInfoThrottle()
}
export const setListUpdateTime = async(id: string, time: number) => {
  await initListUpdateInfo()
  const targetInfo = listUpdateInfo[id] ?? { updateTime: 0, isAutoUpdate: false }
  targetInfo.updateTime = time
  listUpdateInfo[id] = targetInfo
  saveListUpdateInfoThrottle()
}
// export const setListUpdateInfo = (id, { updateTime, isAutoUpdate }) => {
//   listUpdateInfo[id] = { updateTime, isAutoUpdate }
//   saveListUpdateInfo()
// }
export const removeListUpdateInfo = async(id: string) => {
  await initListUpdateInfo()
  delete listUpdateInfo[id]
  saveListUpdateInfoThrottle()
}
export const overwriteListUpdateInfo = async(ids: string[]) => {
  await initListUpdateInfo()
  const removedIds = []
  for (const id of Object.keys(listUpdateInfo)) {
    if (ids.includes(id)) continue
    removedIds.push(id)
  }
  for (const id of removedIds) delete listUpdateInfo[id]
  saveListUpdateInfoThrottle()
}

let ignoreVersion: string | null
export const saveIgnoreVersion = (version: string | null) => {
  ignoreVersion = version
  if (version == null) {
    void removeData(ignoreVersionKey)
  } else {
    void saveData(ignoreVersionKey, version)
  }
}
// 获取忽略更新的版本号
export const getIgnoreVersion = async() => {
  // eslint-disable-next-line require-atomic-updates
  if (ignoreVersion === undefined) ignoreVersion = (await getData<string | null>(ignoreVersionKey)) ?? null
  return ignoreVersion
}

let ignoreVersionFailTipTime: number | null
export const saveIgnoreVersionFailTipTime = (time: number | null) => {
  ignoreVersionFailTipTime = time
  if (time == null) {
    void removeData(ignoreVersionFailTipTimeKey)
  } else {
    void saveData(ignoreVersionFailTipTimeKey, time)
  }
}
// 获取忽略更新的版本号
export const getIgnoreVersionFailTipTime = async() => {
  // eslint-disable-next-line require-atomic-updates
  if (ignoreVersionFailTipTime === undefined) ignoreVersionFailTipTime = (await getData<number | null>(ignoreVersionFailTipTimeKey))
  return ignoreVersionFailTipTime ?? 0
}

let openStoragePath: string | null = ''
export const saveOpenStoragePath = async(path: string) => {
  if (path) {
    openStoragePath = path
    await saveData(openStoragePathPrefix, path)
  } else {
    if (!openStoragePath) return
    openStoragePath = null
    await removeData(openStoragePathPrefix)
  }
}
// 获取上次打开的存储路径
export const getOpenStoragePath = async() => {
  if (openStoragePath === '') {
    // eslint-disable-next-line require-atomic-updates
    openStoragePath = await getData<string | null>(openStoragePathPrefix)
  }
  return openStoragePath
}

export const getSearchSetting = async() => {
  if (!searchSetting) {
    const stored = await getData<SearchSetting>(searchSettingKey)
    // 专辑和歌单可选平台较少，切换分类时的自动回退不能覆盖手选的音乐源。
    searchSetting ??= { ...DEFAULT_SETTING.search, ...stored, musicSource: stored?.musicSource ?? stored?.source ?? DEFAULT_SETTING.search.source }
  }
  return { ...searchSetting }
}
export const saveSearchSetting = async(setting: Partial<SearchSetting>) => {
  if (!searchSetting) await getSearchSetting()
  let requiredSave = false
  if (setting.source && searchSetting.source != setting.source) requiredSave = true
  if (setting.musicSource && searchSetting.musicSource != setting.musicSource) requiredSave = true
  if (setting.type && searchSetting.type != setting.type) requiredSave = true
  if (setting.temp_source && searchSetting.temp_source != setting.temp_source) requiredSave = true

  if (!requiredSave) return
  searchSetting = Object.assign(searchSetting, setting)
  saveSearchSettingThrottle()
}

export const getSearchHistory = async() => {
  // eslint-disable-next-line require-atomic-updates
  searchHistoryList ??= await getData(searchHistoryListKey) ?? []
  return [...searchHistoryList]
}
export const saveSearchHistory = async(historyList: typeof searchHistoryList) => {
  // if (!searchHistoryList) await getSearchHistory()
  searchHistoryList = historyList
  saveSearchHistoryThrottle()
}

export const getSongListSetting = async() => {
  // eslint-disable-next-line require-atomic-updates
  songListSetting ??= await getData(songListSettingKey) ?? { ...DEFAULT_SETTING.songList }
  return { ...songListSetting }
}
export const saveSongListSetting = async(setting: Partial<typeof DEFAULT_SETTING['songList']>) => {
  if (!songListSetting) await getSongListSetting()
  songListSetting = Object.assign(songListSetting, setting)
  saveSongListSettingThrottle()
}

export const getLeaderboardSetting = async() => {
  // eslint-disable-next-line require-atomic-updates
  leaderboardSetting ??= await getData(leaderboardSettingKey) ?? { ...DEFAULT_SETTING.leaderboard }
  return { ...leaderboardSetting }
}
export const saveLeaderboardSetting = async(setting: Partial<typeof DEFAULT_SETTING['leaderboard']>) => {
  if (!leaderboardSetting) await getLeaderboardSetting()
  leaderboardSetting = Object.assign(leaderboardSetting, setting)
  saveLeaderboardSettingThrottle()
}

const validPrevNavIds = new Set<string>(NAV_MENUS.map(item => item.id).filter(id => id != 'nav_setting'))
export const getViewPrevState = async(): Promise<{ id: NAV_ID_Type }> => {
  const saved = await getData<{ id?: string }>(viewPrevStateKey)
  if (saved?.id && validPrevNavIds.has(saved.id)) {
    return { id: saved.id as NAV_ID_Type }
  }
  return { ...DEFAULT_SETTING.viewPrevState }
}
export const saveViewPrevState = (state: { id: NAV_ID_Type }) => {
  saveViewPrevStateThrottle(state)
}


const idFixRxp = /\.0$/
/**
 * 获取用户列表
 */
export const getUserLists = async(): Promise<LX.List.UserListInfo[]> => {
  const list = await getData<LX.List.UserListInfo[]>(userListKey) ?? []
  for (const info of list) {
    // 兼容v2.3.0之前版本PC端插入数字类型的ID导致其意外在末尾追加 .0 的问题
    if (info.sourceListId?.endsWith?.('.0')) {
      info.sourceListId = info.sourceListId.replace(idFixRxp, '')
    }
  }
  return list
}

/**
 * 保存用户列表
 * @param listInfo
 */
export const saveUserList = async(listInfo: LX.List.UserListInfo[]) => {
  await saveData(userListKey, listInfo)
}

/**
 * 获取列表内歌曲
 * @param listId 列表id
 * @returns
 */
export const getListMusics = async(listId: string): Promise<LX.Music.MusicInfo[]> => {
  const list = await getData<LX.Music.MusicInfo[]>(listPrefix + listId)
  return list ?? []
}

/**
 * 保存列表内歌曲
 * @param listData 列表数据
 */
export const saveListMusics = async(listData: Array<{ id: string, musics: LX.Music.MusicInfo[] }>) => {
  if (listData.length > 1) {
    await saveDataMultiple(listData.map(list => ([listPrefix + list.id, list.musics])))
  } else {
    const list = listData[0]
    await saveData(listPrefix + list.id, list.musics)
  }
}

/**
 * 移除歌曲列表
 * @param ids
 */
export const removeListMusics = async(ids: string[]): Promise<void> => {
  if (ids.length > 1) {
    await removeDataMultiple(ids.map(id => {
      // delete global.lx.listScrollPosition[id]
      // delete global.lx.listSort[id]
      return listPrefix + id
    }))
  } else {
    await removeData(listPrefix + ids[0])
  }
  // await saveData(listSortPrefix, global.lx.listSort)
  // delaySaveListScrollPosition(global.lx.listScrollPosition)
}


const musicUrlKey = (musicInfo: LX.Music.MusicInfo, type: LX.Quality, providerId?: string) => `${storageDataPrefix.musicUrl}${providerId ? `${encodeURIComponent(providerId)}@` : ''}${musicInfo.id}_${type}`
export const getMusicUrl = async(musicInfo: LX.Music.MusicInfo, type: LX.Quality, providerId?: string) => getData<string>(musicUrlKey(musicInfo, type, providerId)).then((url) => url ?? '')
export const saveMusicUrl = async(musicInfo: LX.Music.MusicInfo, type: LX.Quality, url: string, providerId?: string) => saveData(musicUrlKey(musicInfo, type, providerId), url)
export const removeMusicUrl = async(musicInfo: LX.Music.MusicInfo, type: LX.Quality, providerId?: string) => removeData(musicUrlKey(musicInfo, type, providerId))
export const clearMusicUrl = async(keys?: string[]) => {
  if (!keys) keys = (await getAllKeys()).filter(key => key.startsWith(storageDataPrefix.musicUrl))
  await removeDataMultiple(keys)
}

export const getLyric = async(musicInfo: LX.Music.MusicInfo) => getData<LX.Music.LyricInfo>(`${storageDataPrefix.lyric}${musicInfo.id}`).then(lrcInfo => lrcInfo ?? { lyric: '' })
export const saveLyric = async(musicInfo: LX.Music.MusicInfo, lyricInfo: LX.Music.LyricInfo) => saveData(`${storageDataPrefix.lyric}${musicInfo.id}`, lyricInfo)
export const clearLyric = async(keys?: string[]) => {
  if (!keys) keys = (await getAllKeys()).filter(key => key.startsWith(storageDataPrefix.lyric))
  await removeDataMultiple(keys)
}
export const saveEditedLyric = async(musicInfo: LX.Music.MusicInfo, lyricInfo: LX.Music.LyricInfo) => saveData(`${storageDataPrefix.lyric}${musicInfo.id}_edited`, lyricInfo)
export const clearEditedLyric = async() => {
  let keys = (await getAllKeys()).filter(key => key.startsWith(storageDataPrefix.lyric) && key.endsWith('_edited'))
  await removeDataMultiple(keys)
}
export const getPlayerLyric = async(musicInfo: LX.Music.MusicInfo): Promise<LX.Player.LyricInfo> => {
  return getDataMultiple([
    `${storageDataPrefix.lyric}${musicInfo.id}`,
    `${storageDataPrefix.lyric}${musicInfo.id}_edited`,
  ]).then(([lrcInfo, lrcInfo_edited]) => {
    const lyricInfo: LX.Music.LyricInfo = lrcInfo_edited[1] as LX.Music.LyricInfo | null ?? {
      lyric: '',
    }
    let rawLyricInfo: LX.Music.LyricInfo = lrcInfo[1] as LX.Music.LyricInfo | null ?? {
      lyric: '',
    }
    return lyricInfo.lyric ? {
      ...lyricInfo,
      rawlrcInfo: rawLyricInfo,
    } : {
      ...rawLyricInfo,
      rawlrcInfo: rawLyricInfo,
    }
  })
}

export const getOtherSource = async(id: string) => getData<LX.Music.MusicInfoOnline[]>(`${storageDataPrefix.musicOtherSource}${id}`).then((url) => url ?? [])
export const saveOtherSource = async(id: string, sourceInfo: LX.Music.MusicInfoOnline[]) => saveData(`${storageDataPrefix.musicOtherSource}${id}`, sourceInfo)
export const clearOtherSource = async(keys?: string[]) => {
  if (!keys) keys = (await getAllKeys()).filter(key => key.startsWith(storageDataPrefix.musicOtherSource))
  await removeDataMultiple(keys)
}

/**
 * 获取不喜欢列表信息
 * @returns 不喜欢列表信息
 */
export const getDislikeListRules = async() => {
  return await getData<string>(dislikeListPrefix) ?? ''
}
/**
 * 保存列表信息
 * @param rules 规则信息
 */
export const saveDislikeListRules = async(rules: string) => {
  await saveData(dislikeListPrefix, rules)
}

// export const clearMusicUrlAndLyric = async() => {
//   let keys = (await getAllKeys()).filter(key => key.startsWith(storageDataPrefix.musicUrl) || key.startsWith(storageDataPrefix.lyric))
//   await removeDataMultiple(keys)
// }

export const getMetaCache = async() => {
  const keys = await getAllKeys()
  const info = {
    otherSourceKeys: [] as string[],
    // musicUrlKeys: [] as string[],
    lyricKeys: [] as string[],
  }

  for (const key of keys) {
    if (key.startsWith(storageDataPrefix.musicOtherSource)) info.otherSourceKeys.push(key)
    else if (key.startsWith(storageDataPrefix.lyric)) info.lyricKeys.push(key)
  }

  return info
}

export const savePlayInfo = async(playInfo: LX.Player.SavedPlayInfo) => {
  return saveData(playInfoStorageKey, playInfo)
}
// 获取上次关闭时的当前歌曲播放信息
export const getPlayInfo = async() => {
  return getData<LX.Player.SavedPlayInfo | null>(playInfoStorageKey)
}

let selectedManagedFolder: string | null = ''
export const setSelectedManagedFolder = async(uri: string) => {
  selectedManagedFolder = uri
  return saveData(selectedManagedFolderPrefix, uri)
}
export const getSelectedManagedFolder = async() => {
  if (selectedManagedFolder != '') return selectedManagedFolder
  let uri = await getData<string>(selectedManagedFolderPrefix)
  if (selectedManagedFolder != uri) selectedManagedFolder = uri
  return selectedManagedFolder
}

export const getSyncAuthKey = async(serverId: string) => {
  const keys = await getData<Record<string, LX.Sync.KeyInfo>>(syncAuthKeyPrefix)
  if (!keys) return null
  return keys[serverId] ?? null
}
export const setSyncAuthKey = async(serverId: string, info: LX.Sync.KeyInfo) => {
  let keys = await getData<Record<string, LX.Sync.KeyInfo>>(syncAuthKeyPrefix) ?? {}
  keys[serverId] = info
  await saveData(syncAuthKeyPrefix, keys)
}

let syncHostInfo: string
export const getSyncHost = async() => {
  if (syncHostInfo === undefined) {
    // eslint-disable-next-line require-atomic-updates
    syncHostInfo = await getData(syncHostPrefix) ?? ''

    // 清空1.0.0之前版本的同步主机
    if (typeof syncHostInfo == 'object') syncHostInfo = ''
  }
  return syncHostInfo
}
export const setSyncHost = async(host: string) => {
  // let hostInfo = await getData(syncHostPrefix) || {}
  // hostInfo.host = host
  // hostInfo.port = port
  syncHostInfo = host
  await saveData(syncHostPrefix, syncHostInfo)
}
let syncHostHistory: string[]
export const getSyncHostHistory = async() => {
  if (syncHostHistory === undefined) {
    // eslint-disable-next-line require-atomic-updates
    syncHostHistory = await getData(syncHostHistoryPrefix) ?? []

    // 清空1.0.0之前版本的同步历史
    if (syncHostHistory.length && typeof syncHostHistory[0] !== 'string') syncHostHistory = []
  }
  return syncHostHistory
}
export const addSyncHostHistory = async(host: string) => {
  let syncHostHistory = await getSyncHostHistory()
  if (syncHostHistory.some(h => h == host)) return
  syncHostHistory.unshift(host)
  if (syncHostHistory.length > 20) syncHostHistory = syncHostHistory.slice(0, 20) // 最多存储20个
  await saveData(syncHostHistoryPrefix, syncHostHistory)
}
export const removeSyncHostHistory = async(index: number) => {
  syncHostHistory.splice(index, 1)
  await saveData(syncHostHistoryPrefix, syncHostHistory)
}

let userApis: LX.UserApi.UserApiInfo[] = []
export const getUserApiList = async(): Promise<LX.UserApi.UserApiInfo[]> => {
  userApis = await getData<LX.UserApi.UserApiInfo[]>(userApiPrefix) ?? []

  // 移除 1.7.1 及之前版本的脚本数据被意外存储到列表中的问题
  let updated = false
  for (const info of userApis) {
    if ((info as LX.UserApi.UserApiInfo & { script?: string }).script != null) {
      delete (info as LX.UserApi.UserApiInfo & { script?: string }).script
      updated = true
    }
  }
  if (updated) void saveData(userApiPrefix, userApis)

  return [...userApis]
}
export const getUserApiScript = async(id: string): Promise<string> => {
  const script = await getData<string>(`${userApiPrefix}${id}`) ?? ''
  return script
}

const INFO_NAMES = {
  name: 24,
  description: 36,
  author: 56,
  homepage: 1024,
  version: 36,
} as const
const getScriptInfo = (script: string, fallbackName?: string) => {
  const meta = parseUserApiScriptMeta(script)
  if (!meta) throw new Error(global.i18n.t('user_api_add_failed_tip'))
  validateUserApiScriptSyntax(script)
  const { name, author, version, description, homepage } = meta
  const info = { name, author, version, description, homepage }
  for (const key of Object.keys(INFO_NAMES) as Array<keyof typeof INFO_NAMES>) {
    if (info[key].length > INFO_NAMES[key]) info[key] = info[key].slice(0, INFO_NAMES[key]) + '...'
  }
  info.name ||= fallbackName ?? `user_api_${new Date().toLocaleString()}`
  return { ...info, updateLog: meta.updateLog.slice(0, 160) || undefined }
}
export const addUserApi = async(script: string, sourceUrl?: string): Promise<LX.UserApi.UserApiInfo> => {
  const apiInfo: LX.UserApi.UserApiInfo = {
    id: `user_api_${Math.random().toString().substring(2, 5)}_${Date.now()}`,
    ...getScriptInfo(script),
    allowShowUpdateAlert: true,
    ...(sourceUrl?.trim() ? { sourceUrl: normalizeUserApiUrl(sourceUrl) } : {}),
  }
  await saveUserApiData([
    [userApiPrefix, [...userApis, apiInfo]],
    [`${userApiPrefix}${apiInfo.id}`, script],
  ])
  userApis.push(apiInfo)
  return apiInfo
}
export const replaceUserApiScript = async(id: string, script: string, sourceUrl?: string): Promise<{ changed: boolean, apiInfo: LX.UserApi.UserApiInfo, apiList: LX.UserApi.UserApiInfo[] }> => {
  const targetApi = userApis.find(api => api.id == id)
  if (!targetApi) throw new Error('API not found')
  const scriptInfo = getScriptInfo(script, targetApi.name)
  const currentScript = await getUserApiScript(id)
  const nextUrl = sourceUrl && normalizeUserApiUrl(sourceUrl)
  if (currentScript === script) {
    if (nextUrl && nextUrl !== targetApi.sourceUrl) await updateUserApiMeta(id, { sourceUrl: nextUrl })
    return { changed: false, apiInfo: { ...targetApi }, apiList: [...userApis] }
  }

  const updated = {
    ...targetApi,
    ...scriptInfo,
    hasRollback: Boolean(currentScript),
    ...(nextUrl ? { sourceUrl: nextUrl } : {}),
    previousVersion: targetApi.version || '',
  }
  const pairs: Array<[string, any]> = [
    [userApiPrefix, userApis.map(api => api.id == id ? updated : api)],
    [`${userApiPrefix}${id}`, script],
  ]
  if (currentScript) pairs.push([`${userApiPrefix}${id}_bak`, currentScript])
  await saveUserApiData(pairs)
  Object.assign(targetApi, updated)
  return { changed: true, apiInfo: { ...targetApi }, apiList: [...userApis] }
}
export const rollbackUserApiScript = async(id: string): Promise<{ restored: boolean, apiInfo: LX.UserApi.UserApiInfo, apiList: LX.UserApi.UserApiInfo[] }> => {
  const targetApi = userApis.find(api => api.id == id)
  if (!targetApi) throw new Error('API not found')
  const backupScript = await getData<string>(`${userApiPrefix}${id}_bak`) ?? ''
  if (!backupScript) return { restored: false, apiInfo: { ...targetApi }, apiList: [...userApis] }
  const restored = { ...targetApi, ...getScriptInfo(backupScript, targetApi.name) }
  delete restored.hasRollback
  delete restored.previousVersion
  await saveUserApiData([
    [userApiPrefix, userApis.map(api => api.id == id ? restored : api)],
    [`${userApiPrefix}${id}`, backupScript],
  ])
  Object.assign(targetApi, restored)
  delete targetApi.hasRollback
  delete targetApi.previousVersion
  await removeData(`${userApiPrefix}${id}_bak`)
  return { restored: true, apiInfo: { ...targetApi }, apiList: [...userApis] }
}
export const updateUserApiMeta = async(id: string, patch: { sourceUrl?: string, autoUpdate?: boolean }): Promise<LX.UserApi.UserApiInfo[]> => {
  const targetApi = userApis?.find(api => api.id == id)
  if (!targetApi) return [...(userApis ?? [])]
  if (patch.sourceUrl !== undefined) {
    const trimmed = patch.sourceUrl.trim()
    if (!trimmed) delete targetApi.sourceUrl
    else targetApi.sourceUrl = normalizeUserApiUrl(trimmed)
  }
  if (patch.autoUpdate !== undefined) targetApi.autoUpdate = patch.autoUpdate
  await saveData(userApiPrefix, userApis)
  return [...userApis]
}
export const removeUserApi = async(ids: string[]) => {
  if (!userApis) return []
  const _ids: string[] = []
  for (let index = userApis.length - 1; index > -1; index--) {
    if (ids.includes(userApis[index].id)) {
      _ids.push(`${userApiPrefix}${userApis[index].id}`, `${userApiPrefix}${userApis[index].id}_bak`)
      userApis.splice(index, 1)
      ids.splice(index, 1)
    }
  }
  await saveData(userApiPrefix, userApis)
  if (_ids.length) await removeDataMultiple(_ids)
  return [...userApis]
}
export const setUserApiAllowShowUpdateAlert = async(id: string, enable: boolean) => {
  const targetApi = userApis?.find(api => api.id == id)
  if (!targetApi) return
  targetApi.allowShowUpdateAlert = enable
  await saveData(userApiPrefix, userApis)
}

export interface PersistedFavoriteAlbum {
  key: string
  provider: 'tx'
  accountId: string
  albumId: string
  name: string
  singer: string
  pic: string
  count: number
  date: string
}

export interface PersistedFavoriteAlbumBucket {
  provider: 'tx'
  accountId: string
  updatedAt: number
  albums: PersistedFavoriteAlbum[]
}

export type PersistedFavoriteAlbumStore = Record<string, PersistedFavoriteAlbumBucket>

let pendingFavoriteAlbumsWrite = Promise.resolve()

const getAccountFavoriteAlbumsStore = async(): Promise<PersistedFavoriteAlbumStore> => {
  const raw = await getData<PersistedFavoriteAlbumStore>(accountFavoriteAlbumsKey)
  if (raw == null) return {}
  if (typeof raw != 'object' || Array.isArray(raw)) throw new Error('invalid_album_store')
  return raw
}

export const getAccountFavoriteAlbumsBucket = async(bucketKey: string) => {
  await pendingFavoriteAlbumsWrite
  return (await getAccountFavoriteAlbumsStore())[bucketKey]
}

// 同一账号的刷新、导入、移出也必须基于队列内最新的集合计算，不能只串行写入。
export const updateAccountFavoriteAlbumsBucket = async(
  bucketKey: string,
  update: (bucket?: PersistedFavoriteAlbumBucket) => PersistedFavoriteAlbumBucket,
): Promise<PersistedFavoriteAlbumBucket> => {
  const task = pendingFavoriteAlbumsWrite.then(async() => {
    const current = await getAccountFavoriteAlbumsStore()
    const bucket = update(current[bucketKey])
    await writeAtomicData([[accountFavoriteAlbumsKey, { ...current, [bucketKey]: bucket }]])
    return bucket
  })
  pendingFavoriteAlbumsWrite = task.then(() => undefined, () => undefined)
  return task
}
