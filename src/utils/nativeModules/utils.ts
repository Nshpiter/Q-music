import { createSettingsRequest } from './permissionSettings'
import { NativeEventEmitter, NativeModules } from 'react-native'

const { UtilsModule } = NativeModules

export const exitApp = UtilsModule.exitApp
export const pickDocuments = UtilsModule.pickDocuments as () => Promise<string[]>
export const getSongInitials = async(chars: string): Promise<string> => UtilsModule.getSongInitials(chars)

interface AudioHeader {
  bytes: number[]
  status: number
  type?: string
  length?: string
  range?: string
}
let probeId = 0
export const readAudioHeader = async(url: string, signal?: AbortSignal): Promise<AudioHeader | null> => {
  if (signal?.aborted) return null
  const id = ++probeId
  const cancel = () => { UtilsModule.cancelAudioHeader(id) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    return await UtilsModule.readAudioHeader(id, url) as AudioHeader | null
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

let gestureBarTimer: ReturnType<typeof setTimeout> | undefined
export const refreshGestureBarColor = () => {
  clearTimeout(gestureBarTimer)
  gestureBarTimer = setTimeout(() => { UtilsModule.refreshGestureBarColor?.() }, 120)
}

export const configureSystemNavigationBar = (lightBars: boolean, hideNavigationBar: boolean) => {
  UtilsModule.configureSystemNavigationBar?.(lightBars, hideNavigationBar)
}

export const clearImageMemoryCache = async(): Promise<boolean> => {
  if (!UtilsModule.clearImageMemoryCache) return false
  return UtilsModule.clearImageMemoryCache()
}

export const generateQrCodeDataUrl = async(content: string, size = 420): Promise<string> => {
  if (!UtilsModule.generateQrCodeDataUrl) throw new Error('QR generator unavailable')
  return UtilsModule.generateQrCodeDataUrl(content, size)
}

export const getSupportedAbis = UtilsModule.getSupportedAbis

export const installApk = (filePath: string, fileProviderAuthority: string) => UtilsModule.installApk(filePath, fileProviderAuthority)


export const screenkeepAwake = () => {
  if (global.lx.isScreenKeepAwake) return
  global.lx.isScreenKeepAwake = true
  UtilsModule.screenkeepAwake()
}
export const screenUnkeepAwake = () => {
  // console.log('screenUnkeepAwake')
  if (!global.lx.isScreenKeepAwake) return
  global.lx.isScreenKeepAwake = false
  UtilsModule.screenUnkeepAwake()
}

export const getWIFIIPV4Address = UtilsModule.getWIFIIPV4Address as () => Promise<string>

export const getDeviceName = async(): Promise<string> => {
  return UtilsModule.getDeviceName().then((deviceName: string) => deviceName || 'Unknown')
}

export const isNotificationsEnabled = UtilsModule.isNotificationsEnabled as () => Promise<boolean>

export const isExternalStorageManager = async(): Promise<boolean> => UtilsModule.isExternalStorageManager()
export const needsSharedFileAccess = async(path: string): Promise<boolean> => UtilsModule.needsSharedFileAccess(path)
export const requestExternalStorageAccess = createSettingsRequest(
  isExternalStorageManager,
  async() => UtilsModule.openExternalStorageSettings(),
)

export const requestNotificationPermission = createSettingsRequest(
  isNotificationsEnabled,
  async() => UtilsModule.openNotificationPermissionActivity(),
)

export const shareText = async(shareTitle: string, title: string, text: string): Promise<void> => {
  UtilsModule.shareText(shareTitle, title, text)
}

export const getSystemLocales = async(): Promise<string> => {
  return UtilsModule.getSystemLocales()
}

export const onScreenStateChange = (handler: (state: 'ON' | 'OFF') => void): () => void => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  const eventEmitter = new NativeEventEmitter(UtilsModule)
  const eventListener = eventEmitter.addListener('screen-state', event => {
    handler(event.state as 'ON' | 'OFF')
  })

  return () => {
    eventListener.remove()
  }
}

export const getWindowSize = async(): Promise<{ width: number, height: number, navigationBarHeight?: number }> => {
  return UtilsModule.getWindowSize()
}

export const onWindowSizeChange = (handler: (size: { width: number, height: number }) => void): () => void => {
  UtilsModule.listenWindowSizeChanged()
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
  const eventEmitter = new NativeEventEmitter(UtilsModule)
  const eventListener = eventEmitter.addListener('screen-size-changed', event => {
    handler(event as { width: number, height: number })
  })

  return () => {
    eventListener.remove()
  }
}

export const isIgnoringBatteryOptimization = async(): Promise<boolean> => {
  return UtilsModule.isIgnoringBatteryOptimization()
}

export const requestIgnoreBatteryOptimization = createSettingsRequest(
  isIgnoringBatteryOptimization,
  async() => UtilsModule.requestIgnoreBatteryOptimization(),
)
