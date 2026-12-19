import defaultSetting from '@/config/defaultSetting'

export const IMMERSIVE_BG_BLUR_DEFAULT = defaultSetting['playDetail.immersiveBgBlur']

export const getImmersiveBlurRadius = (percent: number) => {
  const value = Number.isFinite(percent) ? percent : IMMERSIVE_BG_BLUR_DEFAULT
  return Math.round(Math.max(0, Math.min(100, value)) * 0.5)
}

export const getCoverUri = (pic?: string | null) => pic?.startsWith('/') ? `file://${pic}` : pic
