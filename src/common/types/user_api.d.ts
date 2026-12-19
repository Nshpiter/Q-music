import type { UserApiImportEntry, UserApiImportSummary } from '../utils/userApiImport'

declare global {
  namespace LX.UserApi {
    type UserApiSourceInfoType = 'music'
    type UserApiSourceInfoActions = 'musicUrl' | 'lyric' | 'pic'

    interface UserApiSourceInfo {
      name: string
      type: UserApiSourceInfoType
      actions: UserApiSourceInfoActions[]
      qualitys: LX.Quality[]
    }

    type UserApiSources = Record<LX.Source, UserApiSourceInfo>


    interface UserApiInfoFull {
      id: string
      name: string
      description: string
      script: string
      rollbackScript?: string
      allowShowUpdateAlert: boolean
      sourceUrl?: string
      autoUpdate?: boolean
      hasRollback?: boolean
      previousVersion?: string
      updateLog?: string
      author?: string
      homepage?: string
      version?: string
      sources?: UserApiSources
    }

    type UserApiInfo = Omit<UserApiInfoFull, 'script' | 'rollbackScript'>

    interface UserApiStatus {
      status: boolean
      message?: string
      apiInfo?: UserApiInfo
    }

    interface UserApiUpdateInfo {
      id: string
      name: string
      description: string
      log: string
      updateUrl?: string
    }

    interface UserApiRequestParams {
      apiId?: string
      requestKey: string
      data: any
    }
    type UserApiRequestCancelParams = string
    type UserApiSetApiParams = string

    interface UserApiSetAllowUpdateAlertParams {
      id: string
      enable: boolean
    }

    type ImportUserApiParams = UserApiImportEntry
    type ImportUserApiInput = string | ImportUserApiParams | ImportUserApiParams[]

    interface ImportUserApiResult {
      summary: UserApiImportSummary
      updatedIds: string[]
      apiList: UserApiInfo[]
    }

    interface UserApiReplaceScriptParams {
      id: string
      script: string
      sourceUrl?: string
    }

    interface UserApiReplaceScriptResult {
      changed: boolean
      apiInfo: UserApiInfo
      apiList: UserApiInfo[]
    }

    interface UserApiRollbackScriptResult {
      restored: boolean
      apiInfo: UserApiInfo
      apiList: UserApiInfo[]
    }

    interface UserApiSetSourceUrlParams {
      id: string
      sourceUrl: string
    }

    interface UserApiSetAutoUpdateParams {
      id: string
      enable: boolean
    }

    interface ImportUserApi {
      apiInfo: UserApiInfo
      apiList: UserApiInfo[]
    }

  }
}
