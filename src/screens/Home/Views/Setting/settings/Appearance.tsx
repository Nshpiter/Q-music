import Section from '../components/Section'
import FontSize from './Basic/FontSize'
import PredictiveBack from './Basic/PredictiveBack'
import DisplayMode from './Basic/DisplayMode'
import LargeScreenNavigation from './Basic/LargeScreenNavigation'
import StylePresets from './Theme/StylePresets'
import IsAutoTheme from './Theme/IsAutoTheme'
import Theme from './Theme/Theme'
import IsHideBgDark from './Theme/IsHideBgDark'
import IsDynamicBg from './Theme/IsDynamicBg'
import LiquidGlass from './Theme/LiquidGlass'
import BlurLevel from './Theme/BlurLevel'
import PerformanceMode from './Theme/PerformanceMode'
import HideNavigationBar from './Theme/HideNavigationBar'
import IsFontShadow from './Theme/IsFontShadow'
import { useI18n } from '@/lang'

// 按“先选风格 → 再调配色 → 效果 → 布局 → 文字”的决策顺序分组，常用项在前。
export default () => {
  const t = useI18n()
  return <>
    <Section title={t('setting_group_presets')} description={t('setting_group_presets_tip')}><StylePresets /></Section>
    <Section title={t('setting_group_color')}><IsAutoTheme /><Theme /><IsHideBgDark /><IsDynamicBg /></Section>
    <Section title={t('setting_group_effects')}><LiquidGlass /><BlurLevel /><PerformanceMode /><PredictiveBack /></Section>
    <Section title={t('setting_group_layout')}><DisplayMode /><LargeScreenNavigation /><HideNavigationBar /></Section>
    <Section title={t('setting_group_text')}><FontSize /><IsFontShadow /></Section>
  </>
}
