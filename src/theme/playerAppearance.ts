import { buildActiveThemeColors } from './themes'
import themes from './themes/themes'

export type PlayerLayout = LX.AppSetting['playDetail.style.layout']

// 播放详情使用局部主题，切换风格不改变首页、用户配色或自动深浅色设置。
export const getPlayerTheme = (base: LX.ActiveTheme, layout: PlayerLayout): LX.ActiveTheme => {
  if (layout != 'immersive') return base
  const dark = buildActiveThemeColors(themes.find(theme => theme.id == 'black')!)
  return {
    ...dark,
    'bg-image': undefined,
    'c-content-background': '#1b1e22',
    'c-font': '#ffffff',
    'c-font-label': 'rgba(255,255,255,0.74)',
    'c-primary-alpha-700': 'rgba(255,255,255,0.24)',
    'c-primary-input-background': 'rgba(255,255,255,0.08)',
    'c-button-background': 'rgba(255,255,255,0.08)',
    'c-button-background-selected': 'rgba(255,255,255,0.18)',
    'c-badge-primary': 'rgba(255,255,255,0.92)',
    'c-badge-secondary': 'rgba(255,255,255,0.78)',
    'q-text-primary': '#ffffff',
    'q-text-secondary': 'rgba(255,255,255,0.74)',
    'q-accent': '#ffffff',
    'q-accent-text': '#ffffff',
    'q-lyric-sung': '#ffffff',
    'q-lyric-pending': 'rgba(255,255,255,0.62)',
    'q-on-accent': '#1b1e22',
    'q-surface-base': 'rgba(27,30,34,0.88)',
    'q-surface-raised': 'rgba(35,39,45,0.92)',
    'q-surface-tint': 'rgba(255,255,255,0.15)',
    'q-outline': 'rgba(255,255,255,0.18)',
    'q-playdetail-bg': '#1b1e22',
  }
}
