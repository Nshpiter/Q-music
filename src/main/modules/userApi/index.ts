import { closeApis, reloadLoadedApi, setAllowShowUpdateAlert as setRendererEventAllowShowUpdateAlert, init } from './runtime'
import { runUserApiImports, type UserApiImportEntry } from '@common/utils/userApiImport'
import {
  getScript,
  getUserApis,
  importApi as handleImportApi,
  removeApi as handleRemoveApi,
  replaceApiScript as handleReplaceApiScript,
  rollbackApiScript as handleRollbackApiScript,
  setAllowShowUpdateAlert as saveAllowShowUpdateAlert,
  setAutoUpdate as saveAutoUpdate,
  setSourceUrl as saveSourceUrl,
} from './utils'


export const getApiList = getUserApis

export const importApi = async(script: string, sourceUrl?: string): Promise<LX.UserApi.ImportUserApi> => {
  return {
    apiInfo: await handleImportApi(script, sourceUrl),
    apiList: getUserApis(),
  }
}

export const replaceApiScript = async(id: string, script: string, sourceUrl?: string): Promise<LX.UserApi.UserApiReplaceScriptResult> => {
  const result = await handleReplaceApiScript(id, script, sourceUrl)
  if (result.changed) await reloadLoadedApi(id)
  return result
}

// 手动导入按版本去重。备份恢复仍使用 importApi，还原快照指定的脚本。
export const importApis = async(entries: UserApiImportEntry[]) => {
  const updatedIds: string[] = []
  const summary = await runUserApiImports({
    entries,
    getInstalled: getUserApis,
    readScript: getScript,
    add: handleImportApi,
    replace: async(id, script, sourceUrl) => {
      const result = await replaceApiScript(id, script, sourceUrl)
      if (result.changed) updatedIds.push(id)
      return result
    },
  })
  return { summary, updatedIds, apiList: getUserApis() }
}

export const rollbackApiScript = async(id: string): Promise<LX.UserApi.UserApiRollbackScriptResult> => {
  const result = await handleRollbackApiScript(id)
  if (result.restored) await reloadLoadedApi(id)
  return result
}

export const setSourceUrl = (id: string, sourceUrl: string): LX.UserApi.UserApiInfo[] => {
  return saveSourceUrl(id, sourceUrl)
}

export const setAutoUpdate = (id: string, enable: boolean): LX.UserApi.UserApiInfo[] => {
  return saveAutoUpdate(id, enable)
}

export const removeApi = async(ids: string[]): Promise<LX.UserApi.UserApiInfo[]> => {
  // 同步撤销实例和清单项，否则清理窗口期间的状态查询可能重新启动被删除的脚本。
  const closing = closeApis(ids)
  try {
    handleRemoveApi(ids)
  } finally {
    await closing
  }
  return getUserApis()
}

export const setAllowShowUpdateAlert = (id: string, enable: boolean) => {
  saveAllowShowUpdateAlert(id, enable)
  setRendererEventAllowShowUpdateAlert(id, enable)
}


export * from './runtime'

export default () => {
  init()

  global.lx.event_app.on('main_window_close', () => {
    void closeApis()
  })
}
