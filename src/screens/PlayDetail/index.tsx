import { useEffect, useMemo, useState } from 'react'
import { Navigation } from 'react-native-navigation'

import Vertical from './Vertical'
import Wide from './Wide'
import Immersive from './Immersive'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
import PageContent from '@/components/PageContent'
import StatusBar from '@/components/common/StatusBar'
import { setComponentId } from '@/core/common'
import { COMPONENT_IDS } from '@/config/constant'
import { useTheme } from '@/store/theme/hook'
import { ThemeContext } from '@/store/theme/state'
import { useSettingValue } from '@/store/setting/hook'
import { getPlayerTheme } from '@/theme/playerAppearance'
import { getStatusBarStyle } from '@/navigation/utils'
import { configureSystemNavigationBar } from '@/utils/nativeModules/utils'
import { SongActionsProvider } from './components/SongActions'
import { DetailVisibility, useDetailScreenVisibility } from './detailVisibility'

export interface PagedPlayerProps {
  componentId: string
  page: number
  onPageChange: (page: number) => void
}

export default ({ componentId }: { componentId: string }) => {
  const [page, setPage] = useState(0)
  const visible = useDetailScreenVisibility(componentId)
  const { wide } = useAdaptiveLayout()
  const baseTheme = useTheme()
  const layout = useSettingValue('playDetail.style.layout')
  const hideNavigationBar = useSettingValue('theme.hideNavigationBar')
  const theme = useMemo(() => getPlayerTheme(baseTheme, layout), [baseTheme, layout])
  useEffect(() => {
    const background = layout == 'immersive' ? theme['q-playdetail-bg'] : theme['c-content-background']
    Navigation.mergeOptions(componentId, {
      statusBar: { style: getStatusBarStyle(theme.isDark) },
      navigationBar: { backgroundColor: 'transparent' },
      layout: { componentBackgroundColor: background },
    })
    configureSystemNavigationBar(!theme.isDark, Boolean(hideNavigationBar))
  }, [componentId, theme, layout, hideNavigationBar])
  useEffect(() => {
    setComponentId(COMPONENT_IDS.playDetail, componentId)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <ThemeContext.Provider value={theme}>
      <DetailVisibility.Provider value={visible}><SongActionsProvider><PageContent>
        <StatusBar />
        {layout == 'immersive' ? <Immersive componentId={componentId} page={page} onPageChange={setPage} /> : wide ? <Wide componentId={componentId} /> : <Vertical componentId={componentId} page={page} onPageChange={setPage} />}
      </PageContent></SongActionsProvider></DetailVisibility.Provider>
    </ThemeContext.Provider>
  )
}
