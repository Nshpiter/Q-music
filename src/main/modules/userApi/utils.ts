import { userApis as defaultUserApis } from './config'
import { STORE_NAMES } from '@common/constants'
import { normalizeUserApiUrl, parseUserApiScriptMeta, validateUserApiScriptSyntax } from '@common/utils/userApiImport'
import getStore from '@main/utils/store'
import zlib from 'node:zlib'

let userApis: LX.UserApi.UserApiInfo[] | null
let scripts = new Map<string, string>()
let rollbackScripts = new Map<string, string>()

const saveData = () => {
  getStore(STORE_NAMES.USER_API).set('userApis', userApis!.map(api => {
    const rollbackScript = rollbackScripts.get(api.id)
    return {
      ...api,
      script: scripts.get(api.id),
      ...(rollbackScript ? { rollbackScript } : {}),
    }
  }))
}

export const getUserApis = (): LX.UserApi.UserApiInfo[] => {
  if (userApis) return userApis

  const electronStore_userApi = getStore(STORE_NAMES.USER_API)
  let infoFull = electronStore_userApi.get('userApis') as LX.UserApi.UserApiInfoFull[]
  let requiredUpdate = false
  if (infoFull) {
    for (let i = 0; i < infoFull.length; i++) {
      const api = infoFull[i]
      if (api.version != null) continue
      requiredUpdate ||= true
      try {
        infoFull.splice(i, 1, {
          ...parseScriptInfo(api.script),
          ...api,
        })
      } catch (e) {
        infoFull.splice(i, 1)
        i--
      }
    }
  } else {
    infoFull = defaultUserApis
    electronStore_userApi.set('userApis', infoFull)
  }
  userApis = infoFull.map(api => {
    if (api.allowShowUpdateAlert == null) api.allowShowUpdateAlert = false
    const { script, rollbackScript, ...info } = api
    scripts.set(api.id, script)
    if (rollbackScript) {
      rollbackScripts.set(api.id, rollbackScript)
      info.hasRollback = true
    } else {
      delete info.hasRollback
    }
    return info
  })
  if (requiredUpdate) saveData()
  return userApis
}

const parseScriptInfo = (script: string) => {
  const meta = parseUserApiScriptMeta(script)
  if (!meta) throw new Error('无效的自定义源文件')
  validateUserApiScriptSyntax(script)
  const limit = (value: string, length: number) => value.length > length ? value.slice(0, length) + '...' : value
  return {
    name: limit(meta.name, 24) || `user_api_${new Date().toLocaleString()}`,
    description: limit(meta.description, 36),
    author: limit(meta.author, 56),
    homepage: limit(meta.homepage, 1024),
    version: limit(meta.version, 36),
    updateLog: meta.updateLog ? meta.updateLog.slice(0, 160) : undefined,
  }
}
const deflateScript = async(script: string) => new Promise<string>((resolve, reject) => {
  zlib.deflate(Buffer.from(script, 'utf8'), (err, buf) => {
    if (err) {
      reject(err)
      return
    }
    resolve('gz_' + buf.toString('base64'))
  })
})
const inflateScript = async(script: string) => new Promise<string>((resolve, reject) => {
  if (script.startsWith('gz_')) {
    zlib.inflate(Buffer.from(script.substring(3), 'base64'), (err, buf) => {
      if (err) {
        reject(err)
        return
      }
      resolve(buf.toString('utf8'))
    })
  } else resolve(script)
})
export const importApi = async(scriptRaw: string, sourceUrl?: string): Promise<LX.UserApi.UserApiInfo> => {
  const scriptInfo = parseScriptInfo(scriptRaw)
  const script = await deflateScript(scriptRaw)
  userApis ??= getUserApis()
  for (const api of userApis) {
    const existingScript = scripts.get(api.id)
    if (existingScript === script) {
      throw new Error(`导入失败，脚本内容与已有的源「${api.name}」相同`)
    }
  }
  const normalizedUrl = sourceUrl?.trim() ? normalizeUserApiUrl(sourceUrl) : undefined
  const apiInfo: LX.UserApi.UserApiInfo = {
    id: `user_api_${Math.random().toString().substring(2, 5)}_${Date.now()}`,
    ...scriptInfo,
    allowShowUpdateAlert: true,
    ...(normalizedUrl ? { sourceUrl: normalizedUrl } : {}),
  }
  userApis.push(apiInfo)
  scripts.set(apiInfo.id, script)
  try {
    saveData()
  } catch (error) {
    userApis.pop()
    scripts.delete(apiInfo.id)
    throw error
  }
  return apiInfo
}

export const replaceApiScript = async(id: string, scriptRaw: string, sourceUrl?: string): Promise<{ changed: boolean, apiInfo: LX.UserApi.UserApiInfo, apiList: LX.UserApi.UserApiInfo[] }> => {
  userApis ??= getUserApis()
  const targetApi = userApis.find(api => api.id == id)
  if (!targetApi) throw new Error('API not found')
  const scriptInfo = parseScriptInfo(scriptRaw)
  const script = await deflateScript(scriptRaw)
  if (!userApis.includes(targetApi)) throw new Error('API not found')
  const currentCompressed = scripts.get(id)
  const nextUrl = sourceUrl && normalizeUserApiUrl(sourceUrl)
  if (currentCompressed === script) {
    if (nextUrl && nextUrl !== targetApi.sourceUrl) setSourceUrl(id, nextUrl)
    return {
      changed: false,
      apiInfo: targetApi,
      apiList: [...userApis],
    }
  }
  for (const api of userApis) {
    if (api.id === id) continue
    if (scripts.get(api.id) === script) {
      throw new Error(`更新失败，脚本内容与已有的源「${api.name}」相同`)
    }
  }
  const previousVersion = targetApi.version ?? ''
  const previousInfo = { ...targetApi }
  const previousBackup = rollbackScripts.get(id)
  if (currentCompressed) rollbackScripts.set(id, currentCompressed)
  Object.assign(targetApi, {
    ...scriptInfo,
    name: scriptInfo.name || targetApi.name,
    hasRollback: Boolean(currentCompressed),
    ...(nextUrl ? { sourceUrl: nextUrl } : {}),
    previousVersion,
  })
  scripts.set(id, script)
  try {
    saveData()
  } catch (error) {
    userApis[userApis.indexOf(targetApi)] = previousInfo
    if (currentCompressed != null) scripts.set(id, currentCompressed)
    else scripts.delete(id)
    if (previousBackup) rollbackScripts.set(id, previousBackup)
    else rollbackScripts.delete(id)
    throw error
  }
  return {
    changed: true,
    apiInfo: targetApi,
    apiList: [...userApis],
  }
}

export const rollbackApiScript = async(id: string): Promise<LX.UserApi.UserApiRollbackScriptResult> => {
  userApis ??= getUserApis()
  const targetApi = userApis.find(api => api.id == id)
  if (!targetApi) throw new Error('API not found')
  const backupCompressed = rollbackScripts.get(id)
  if (!backupCompressed) {
    return {
      restored: false,
      apiInfo: targetApi,
      apiList: [...userApis],
    }
  }
  const backupRaw = await inflateScript(backupCompressed)
  const scriptInfo = parseScriptInfo(backupRaw)
  Object.assign(targetApi, {
    ...scriptInfo,
    name: scriptInfo.name || targetApi.name,
  })
  delete targetApi.hasRollback
  delete targetApi.previousVersion
  scripts.set(id, backupCompressed)
  rollbackScripts.delete(id)
  saveData()
  return {
    restored: true,
    apiInfo: targetApi,
    apiList: [...userApis],
  }
}

export const setSourceUrl = (id: string, sourceUrl: string): LX.UserApi.UserApiInfo[] => {
  userApis ??= getUserApis()
  const targetApi = userApis.find(api => api.id == id)
  if (!targetApi) return [...userApis]
  const trimmed = sourceUrl.trim()
  if (!trimmed) delete targetApi.sourceUrl
  else targetApi.sourceUrl = normalizeUserApiUrl(trimmed)
  saveData()
  return [...userApis]
}

export const setAutoUpdate = (id: string, enable: boolean): LX.UserApi.UserApiInfo[] => {
  userApis ??= getUserApis()
  const targetApi = userApis.find(api => api.id == id)
  if (!targetApi) return [...userApis]
  targetApi.autoUpdate = enable
  saveData()
  return [...userApis]
}

export const removeApi = (ids: string[]) => {
  if (!userApis) return
  for (let index = userApis.length - 1; index > -1; index--) {
    if (ids.includes(userApis[index].id)) {
      scripts.delete(userApis[index].id)
      rollbackScripts.delete(userApis[index].id)
      userApis.splice(index, 1)
      ids.splice(index, 1)
    }
  }
  saveData()
}

export const setAllowShowUpdateAlert = (id: string, enable: boolean) => {
  const targetApi = userApis?.find(api => api.id == id)
  if (!targetApi) return
  targetApi.allowShowUpdateAlert = enable
  saveData()
}

export const getScript = async(id: string) => {
  return inflateScript(scripts.get(id) ?? '')
}
