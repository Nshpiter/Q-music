import { createContext, useContext, useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { Navigation } from 'react-native-navigation'

export const DetailVisibility = createContext(true)
export const useDetailVisible = () => useContext(DetailVisibility)

export const useDetailScreenVisibility = (componentId: string) => {
  const [onScreen, setOnScreen] = useState(true)
  const [foreground, setForeground] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const show = () => { setOnScreen(true) }
    const nativePage = Navigation.events().registerComponentListener({
      componentWillAppear: show,
      componentDidAppear: show,
      componentDidDisappear: () => { setOnScreen(false) },
    }, componentId)
    const update = (state: string) => { setForeground(state === 'active') }
    const app = AppState.addEventListener('change', update)
    update(AppState.currentState)
    return () => { nativePage.remove(); app.remove() }
  }, [componentId])
  return foreground && onScreen
}
