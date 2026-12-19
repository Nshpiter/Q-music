import { apiSource, qualityList, userApi } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import { setUserApi as setUserApiAction } from '@renderer/utils/ipc'
import musicSdk from '@renderer/utils/musicSdk'
import { userApiHealth } from './music/userApiFallback'

let prevId: string | undefined
let selectionRevision = 0
export const setUserApi = async(apiId: string) => {
  if (prevId == apiId) return
  prevId = apiId
  const revision = ++selectionRevision
  if (window.lx.apiInitPromise[1]) {
    window.lx.apiInitPromise[0] = new Promise<boolean>(resolve => {
      window.lx.apiInitPromise[1] = false
      window.lx.apiInitPromise[2] = (result: boolean) => {
        window.lx.apiInitPromise[1] = true
        resolve(result)
      }
    })
  }

  userApi.apis = {}
  apiSource.value = apiId
  if (/^user_api/.test(apiId)) {
    userApiHealth.reset(apiId)
    qualityList.value = {}
    userApi.status = false
    userApi.message = 'initing'

    try {
      await setUserApiAction(apiId)
    } catch (err) {
      // 旧请求即使经历 A -> B -> A 也不能改写新选择，初始化失败仍保留用户配置的备用源。
      if (revision !== selectionRevision || appSetting['common.apiSource'] !== apiId) return
      userApi.status = false
      userApi.message = err instanceof Error ? err.message : 'source init failed'
      if (!window.lx.apiInitPromise[1]) window.lx.apiInitPromise[2](false)
    }
  } else {
    // @ts-expect-error
    qualityList.value = musicSdk.supportQuality[apiId] ?? {}
    void setUserApiAction(apiId)
    if (!window.lx.apiInitPromise[1]) window.lx.apiInitPromise[2](true)
  }
}
