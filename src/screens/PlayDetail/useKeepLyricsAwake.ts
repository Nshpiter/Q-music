import { useEffect } from 'react'
import { useDetailVisible } from './detailVisibility'
import { screenkeepAwake, screenUnkeepAwake } from '@/utils/nativeModules/utils'

export default (active = true) => {
  const visible = useDetailVisible()
  useEffect(() => {
    if (!active || !visible) return
    screenkeepAwake()
    return () => { screenUnkeepAwake() }
  }, [active, visible])
}
