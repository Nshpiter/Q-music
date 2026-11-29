import { AppState, Dimensions, Linking, NativeModules, Share } from 'react-native'

const system = NativeModules.QMSystem as {
  setKeepAwake: (enabled: boolean) => void
  getWIFIIPV4Address: () => Promise<string>
  getSystemLocales: () => Promise<string>
  getDeviceName: () => Promise<string>
}

// iOS 的前后台生命周期及手势区域均由系统管理。
export const exitApp = () => {}
export const refreshGestureBarColor = () => {}
export const getSupportedAbis = async(): Promise<string[]> => []
export const installApk = async() => { throw new Error('iOS 需要安装签名后的 IPA') }
export const screenkeepAwake = () => { system.setKeepAwake(true) }
export const screenUnkeepAwake = () => { system.setKeepAwake(false) }
export const getWIFIIPV4Address = async() => system.getWIFIIPV4Address()
export const getDeviceName = async() => system.getDeviceName()
export const getSystemLocales = async() => system.getSystemLocales()
export const shareText = async(shareTitle: string, title: string, text: string) => { await Share.share({ title, message: text }) }
export const isExternalStorageManager = async() => false
export const needsSharedFileAccess = async() => false
export const requestExternalStorageAccess = async() => 'unavailable' as const
export const isNotificationsEnabled = async() => false
export const requestNotificationPermission = async() => { await Linking.openSettings(); return 'unavailable' as const }
export const isIgnoringBatteryOptimization = async() => false
export const requestIgnoreBatteryOptimization = async() => 'unavailable' as const

const windowSize = () => {
  const { width, height, scale } = Dimensions.get('window')
  return { width: width * scale, height: height * scale }
}
export const getWindowSize = async() => windowSize()
export const onWindowSizeChange = (handler: (size: { width: number, height: number }) => void) => {
  const sub = Dimensions.addEventListener('change', () => { handler(windowSize()) })
  return () => { sub.remove() }
}
export const onScreenStateChange = (handler: (state: 'ON' | 'OFF') => void) => {
  const sub = AppState.addEventListener('change', next => { handler(next == 'active' ? 'ON' : 'OFF') })
  return () => { sub.remove() }
}
