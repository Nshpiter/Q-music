import { type InitParams, onScriptAction, type UpdateInfoParams } from '@/utils/nativeModules/userApi'
import { applyUserApiUpdateAlert, log, setUserApiList, setUserApiStatus, updateUserApisFromUrls } from '@/core/userApi'
import settingState from '@/store/setting/state'
import { requestUserApi, cancelUserApiRequest, handleUserApiRuntimeEvent, pruneUserApiRuntimes } from '@/core/userApiRuntime'
import { getUserApiList } from '@/utils/data'
import { isDirectUserApiScriptUrl } from '@/utils/userApiImport'
import { confirmDialog, openUrl, tipDialog, toast } from '@/utils/tools'


export default async(setting: LX.AppSetting) => {
  const sendUserApiRequest = async(data: LX.UserApi.UserApiRequestParams) => requestUserApi(settingState.setting['common.apiSource'], data).promise
  const handleStateChange = ({ status, errorMessage, info }: InitParams) => {
    // console.log(status, message, info)
    if (!info || info.id !== settingState.setting['common.apiSource']) return
    setUserApiStatus(status, errorMessage)
    if (status) {
      if (info.sources) {
        let apis: any = {}
        let qualitys: LX.QualityList = {}
        for (const [source, { actions, type, qualitys: sourceQualitys }] of Object.entries(info.sources)) {
          if (type != 'music') continue
          apis[source as LX.Source] = {}
          for (const action of actions) {
            switch (action) {
              case 'musicUrl':
                apis[source].getMusicUrl = (songInfo: LX.Music.MusicInfo, type: LX.Quality) => {
                  const requestKey = `request__${Math.random().toString().substring(2)}`
                  return {
                    canceleFn() {
                      cancelUserApiRequest(requestKey)
                    },
                    promise: sendUserApiRequest({
                      requestKey,
                      data: {
                        source,
                        action: 'musicUrl',
                        info: {
                          type,
                          musicInfo: songInfo,
                        },
                      },
                      // eslint-disable-next-line @typescript-eslint/promise-function-async
                    }).then(res => {
                      // console.log(res)
                      return { type, url: res.data.url }
                    }).catch(err => {
                      console.log(err.message)
                      throw err
                    }),
                  }
                }
                break
              case 'lyric':
                apis[source].getLyric = (songInfo: LX.Music.MusicInfo) => {
                  const requestKey = `request__${Math.random().toString().substring(2)}`
                  return {
                    canceleFn() {
                      cancelUserApiRequest(requestKey)
                    },
                    promise: sendUserApiRequest({
                      requestKey,
                      data: {
                        source,
                        action: 'lyric',
                        info: {
                          type,
                          musicInfo: songInfo,
                        },
                      },
                      // eslint-disable-next-line @typescript-eslint/promise-function-async
                    }).then(res => {
                      // console.log(res)
                      return res.data
                    }).catch(async err => {
                      console.log(err.message)
                      return Promise.reject(err)
                    }),
                  }
                }
                break
              case 'pic':
                apis[source].getPic = (songInfo: LX.Music.MusicInfo) => {
                  const requestKey = `request__${Math.random().toString().substring(2)}`
                  return {
                    canceleFn() {
                      cancelUserApiRequest(requestKey)
                    },
                    promise: sendUserApiRequest({
                      requestKey,
                      data: {
                        source,
                        action: 'pic',
                        info: {
                          type,
                          musicInfo: songInfo,
                        },
                      },
                      // eslint-disable-next-line @typescript-eslint/promise-function-async
                    }).then(res => {
                      // console.log(res)
                      return res.data
                    }).catch(async err => {
                      console.log(err.message)
                      return Promise.reject(err)
                    }),
                  }
                }
                break
              default:
                break
            }
          }
          qualitys[source as LX.Source] = sourceQualitys
        }
        global.lx.qualityList = qualitys
        global.lx.apis = apis
        global.state_event.apiSourceUpdated(settingState.setting['common.apiSource'])
      }
    } else {
      global.lx.qualityList = {}
      global.lx.apis = {}
      global.state_event.apiSourceUpdated(info.id)
      if (errorMessage && !settingState.setting['common.apiBackupSources'].length) {
        void tipDialog({
          message: `${global.i18n.t('user_api__init_failed_alert', { name: info.name })}\n${errorMessage}`,
          // selection: true,
          btnText: global.i18n.t('ok'),
        })
      }
    }
    if (!global.lx.apiInitPromise[1]) global.lx.apiInitPromise[2](status)
    else global.lx.apiInitPromise[0] = Promise.resolve(status)
  }
  const showUpdateAlert = ({ id, name, log, updateUrl }: UpdateInfoParams) => {
    if (updateUrl) {
      const canDirectUpdate = isDirectUserApiScriptUrl(updateUrl)
      void confirmDialog({
        message: `${global.i18n.t('user_api_update_alert', { name })}\n${log}`,
        confirmButtonText: global.i18n.t(canDirectUpdate ? 'user_api_btn_update' : 'user_api_update_alert_open_url'),
        cancelButtonText: global.i18n.t('close'),
      }).then(async confirm => {
        if (!confirm) return
        if (canDirectUpdate) {
          try {
            const result = await applyUserApiUpdateAlert(id, updateUrl)
            toast(global.i18n.t(result.changed ? 'user_api_status_updated' : 'user_api_status_unchanged'))
          } catch (error) {
            toast(global.i18n.t('user_api_status_failed', { message: error instanceof Error ? error.message : String(error) }), 'long')
          }
          return
        }
        setTimeout(() => {
          void openUrl(updateUrl)
        }, 300)
      })
    } else {
      void tipDialog({
        message: `${global.i18n.t('user_api_update_alert', { name })}\n${log}`,
        // selection: true,
        btnText: global.i18n.t('ok'),
      })
    }
  }

  onScriptAction((event) => {
    if (!handleUserApiRuntimeEvent(event)) return
    switch (event.action) {
      case 'init':
        if ((event as unknown as { errorMessage?: string }).errorMessage) event.data.errorMessage = (event as unknown as { errorMessage: string }).errorMessage
        handleStateChange(event.data)
        break
      case 'showUpdateAlert':
        showUpdateAlert(event.data)
        break
      case 'log':
        switch ((event as unknown as { type: keyof typeof log }).type) {
          case 'log':
          case 'info':
            log.info((event as unknown as { log: string }).log)
            break
          case 'error':
            log.error((event as unknown as { log: string }).log)
            break
          case 'warn':
            log.warn((event as unknown as { log: string }).log)
            break
          default:
            break
        }
        break
      default:
        break
    }
  })

  global.state_event.on('configUpdated', keys => {
    if (keys.includes('common.apiBackupSources')) pruneUserApiRuntimes()
  })
  const list = await getUserApiList()
  setUserApiList(list)
  const autoIds = list.filter(api => api.autoUpdate && api.sourceUrl).map(api => api.id)
  if (autoIds.length) {
    void updateUserApisFromUrls(autoIds).catch(() => {})
  }
}
