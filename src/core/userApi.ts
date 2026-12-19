import { action, state as userApiState } from '@/store/userApi'
import {
  addUserApi,
  getUserApiScript,
  removeUserApi as removeUserApiFromStore,
  replaceUserApiScript,
  rollbackUserApiScript,
  setUserApiAllowShowUpdateAlert as setUserApiAllowShowUpdateAlertFromStore,
  updateUserApiMeta,
} from '@/utils/data'
import { hasUserApiRuntime, loadUserApiRuntime, resetUserApiRuntimes } from './userApiRuntime'
import { userApiHealth } from './music/userApiFallback'
import { log as writeLog } from '@/utils/log'
import settingState from '@/store/setting/state'
import { httpFetch } from '@/utils/request'
import { fetchUserApiScript, runUserApiImports, runUserApiUpdates, type UserApiBatchUpdateResult, type UserApiImportEntry } from '@/utils/userApiImport'


export const setUserApi = async(apiId: string) => {
  global.lx.qualityList = {}
  setUserApiStatus(false, 'initing')
  userApiHealth.reset(apiId)

  resetUserApiRuntimes()
  await loadUserApiRuntime(apiId, true)
}

export const destroyUserApi = () => {
  resetUserApiRuntimes()
}


export const setUserApiStatus: typeof action['setStatus'] = (status, message) => {
  action.setStatus(status, message)
}

export const setUserApiList: typeof action['setUserApiList'] = (list) => {
  action.setUserApiList(list)
}

export const importUserApis = async(entries: UserApiImportEntry[]) => runUserApiImports({
  entries,
  getInstalled: () => userApiState.list,
  readScript: getUserApiScript,
  add: async(script, sourceUrl) => {
    action.addUserApi(await addUserApi(script, sourceUrl))
  },
  replace: replaceUserApiScriptContent,
})

export const updateUserApiSourceUrl = async(id: string, sourceUrl: string) => {
  const list = await updateUserApiMeta(id, { sourceUrl })
  action.setUserApiList(list)
  return list
}

export const setUserApiAutoUpdate = async(id: string, enable: boolean) => {
  const list = await updateUserApiMeta(id, { autoUpdate: enable })
  action.setUserApiList(list)
  return list
}

export const replaceUserApiScriptContent = async(id: string, script: string, sourceUrl?: string): Promise<{ changed: boolean, apiInfo: LX.UserApi.UserApiInfo, apiList: LX.UserApi.UserApiInfo[] }> => {
  const result = await replaceUserApiScript(id, script, sourceUrl)
  action.setUserApiList(result.apiList)
  if (result.changed) {
    userApiHealth.reset(id)
    const isPrimary = settingState.setting['common.apiSource'] === id
    if (isPrimary || hasUserApiRuntime(id)) {
      resetUserApiRuntimes([id])
      await loadUserApiRuntime(id, isPrimary)
    }
  }
  return result
}

export const rollbackUserApiScriptContent = async(id: string): Promise<{ restored: boolean, apiInfo: LX.UserApi.UserApiInfo, apiList: LX.UserApi.UserApiInfo[] }> => {
  const result = await rollbackUserApiScript(id)
  action.setUserApiList(result.apiList)
  if (result.restored) {
    userApiHealth.reset(id)
    const isPrimary = settingState.setting['common.apiSource'] === id
    if (isPrimary || hasUserApiRuntime(id)) {
      resetUserApiRuntimes([id])
      await loadUserApiRuntime(id, isPrimary)
    }
  }
  return result
}

export const applyUserApiUpdateAlert = async(id: string, sourceUrl: string) => {
  const script = await fetchUserApiScript(url => httpFetch(url), sourceUrl)
  return replaceUserApiScriptContent(id, script, sourceUrl)
}

export const updateUserApisFromUrls = async(targetIds?: string[]): Promise<UserApiBatchUpdateResult<LX.UserApi.UserApiInfo>> => {
  const targets = targetIds?.length
    ? userApiState.list.filter(api => targetIds.includes(api.id))
    : userApiState.list
  return runUserApiUpdates<LX.UserApi.UserApiInfo>({
    apis: targets,
    fetchScript: url => httpFetch(url),
    replaceScript: async(id, script) => {
      const result = await replaceUserApiScriptContent(id, script)
      return { changed: result.changed, apiInfo: result.apiInfo }
    },
  })
}

export const removeUserApi = async(ids: string[]) => {
  for (const id of ids) userApiHealth.reset(id)
  resetUserApiRuntimes(ids)
  const list = await removeUserApiFromStore(ids)
  action.setUserApiList(list)
}

export const setUserApiAllowShowUpdateAlert = async(id: string, enable: boolean) => {
  await setUserApiAllowShowUpdateAlertFromStore(id, enable)
  action.setUserApiAllowShowUpdateAlert(id, enable)
}

export const log = {
  r_info(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    writeLog.info(...params)
  },
  r_warn(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    writeLog.warn(...params)
  },
  r_error(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    writeLog.error(...params)
  },
  log(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    if (global.lx.isEnableUserApiLog) writeLog.info(...params)
  },
  info(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    if (global.lx.isEnableUserApiLog) writeLog.info(...params)
  },
  warn(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    if (global.lx.isEnableUserApiLog) writeLog.warn(...params)
  },
  error(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    if (global.lx.isEnableUserApiLog) writeLog.error(...params)
  },
}
