import { useSyncExternalStore } from 'react'
import type { NAV_ID_Type } from '@/config/constant'
import type { SettingScreenIds } from '@/screens/Home/Views/Setting/Main'

// 页头、系统返回键和横屏分类共享一份位置，避免内容切换后导航仍停在旧分类。
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const getSnapshot = () => global.lx.settingActiveId
let targetId = ''
let searchQuery = ''
let transitioning = false
let standaloneReturnNavId: NAV_ID_Type | null = null

export const setSettingTransitioning = (value: boolean) => { transitioning = value }
export const getSettingSearchQuery = () => searchQuery
export const setSettingSearchQuery = (query: string) => { searchQuery = query }
export const useSettingTarget = () => useSyncExternalStore(subscribe, () => targetId)
export const getStandaloneSettingReturn = () => standaloneReturnNavId
export const useStandaloneSettingReturn = () => useSyncExternalStore(subscribe, () => standaloneReturnNavId)

export const selectSettingSection = (
  id: SettingScreenIds,
  target = '',
  standaloneFrom?: NAV_ID_Type | null,
) => {
  const nextStandalone = id == 'overview'
    ? null
    : standaloneFrom !== undefined
      ? standaloneFrom
      : standaloneReturnNavId
  if (global.lx.settingActiveId == id && targetId == target && standaloneReturnNavId == nextStandalone) return
  targetId = target
  standaloneReturnNavId = nextStandalone
  global.lx.settingActiveId = id
  for (const listener of listeners) listener()
}

export const consumeStandaloneSettingReturn = (): NAV_ID_Type | null => {
  if (!standaloneReturnNavId) return null
  const origin = standaloneReturnNavId
  standaloneReturnNavId = null
  return origin
}

export const backToSettingOverview = () => {
  // 快速重复返回先完成当前退场，不能越过设置总览直接退出。
  if (transitioning && global.lx.settingActiveId == 'overview') return true
  if (global.lx.settingActiveId == 'overview') return false
  selectSettingSection('overview')
  return true
}

export const useSettingSection = () => useSyncExternalStore(subscribe, getSnapshot)
