import { useEffect, useRef, useState } from 'react'

import MusicList, { type MusicListType } from './MusicList'
import PageContent from '@/components/PageContent'
import StatusBar from '@/components/common/StatusBar'
import { setComponentId } from '@/core/common'
import { COMPONENT_IDS } from '@/config/constant'
import { type ListInfoItem } from '@/store/songlist/state'
import FloatingPlayerDock from '@/components/player/FloatingPlayerDock'
import { ListInfoContext } from './state'
import { FixedHeader } from './Header'


export default ({ componentId, info }: { componentId: string, info: ListInfoItem }) => {
  const musicListRef = useRef<MusicListType>(null)
  const isUnmountedRef = useRef(false)
  const [titleCollapsed, setTitleCollapsed] = useState(false)

  useEffect(() => {
    setComponentId(COMPONENT_IDS.songlistDetail, componentId)

    isUnmountedRef.current = false

    musicListRef.current?.loadList(info.source, info.id)


    return () => {
      isUnmountedRef.current = true
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])


  return (
    <PageContent>
      <StatusBar />
      <FloatingPlayerDock>
        <ListInfoContext.Provider value={info}>
          <FixedHeader titleCollapsed={titleCollapsed} />
          <MusicList ref={musicListRef} componentId={componentId} onTitleCollapse={setTitleCollapsed} />
        </ListInfoContext.Provider>
      </FloatingPlayerDock>
    </PageContent>
  )
}

// const styles = createStyle({
//   container: {
//     width: '100%',
//     flex: 1,
//     flexDirection: 'row',
//     borderTopWidth: BorderWidths.normal,
//   },
//   content: {
//     flex: 1,
//   },
// })
