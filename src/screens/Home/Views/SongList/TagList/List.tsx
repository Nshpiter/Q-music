import { useCallback, useEffect, useState, useRef, forwardRef, useImperativeHandle } from 'react'
import { ScrollView } from 'react-native'

import { createStyle } from '@/utils/tools'
import TagGroup, { type TagGroupProps } from './TagGroup'
import { useI18n } from '@/lang'
import { type TagInfo, type Source } from '@/store/songlist/state'
import { getTags } from '@/core/songlist'
import ContentState, { type ContentStatus } from '@/components/common/ContentState'

export interface ListProps {
  source?: Source
  activeId?: string
  visible?: boolean
  onTagChange: TagGroupProps['onTagChange']
}

export interface ListType {
  loadTag: (source: Source, activeId: string) => void
}

export default forwardRef<ListType, ListProps>(({ source: propSource, activeId: propActiveId, visible = true, onTagChange }, ref) => {
  const [activeId, setActiveId] = useState(propActiveId ?? '')
  const [list, setList] = useState<TagInfo['tags']>([])
  const t = useI18n()
  const prevSource = useRef('')
  const sourceRef = useRef<Source>(propSource ?? 'kw')
  const requestIdRef = useRef(0)
  const [status, setStatus] = useState<ContentStatus | 'idle'>('idle')

  const isUnmountedRef = useRef(false)
  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  const loadTag = useCallback((source: Source, id: string, force = false) => {
    sourceRef.current = source
    setActiveId(id)
    if (!force && source == prevSource.current) return
    const requestId = ++requestIdRef.current
    setStatus('loading')
    setList([])
    void getTags(source).then(tagInfo => {
      if (isUnmountedRef.current || requestId != requestIdRef.current || sourceRef.current != source) return
      prevSource.current = source
      setList([
        { name: '', list: [{ name: t('songlist_tag_default'), id: '', parent_id: '', parent_name: '', source }] },
        { name: t('songlist_tag_hot'), list: [...tagInfo.hotTag] },
        ...tagInfo.tags,
      ].filter(item => item.list.length))
      setStatus('idle')
    }).catch((error) => {
      if (isUnmountedRef.current || requestId != requestIdRef.current) return
      console.warn('[songlist] tag load failed', source, error)
      setStatus('error')
    })
  }, [t])

  useEffect(() => {
    if (visible && propSource) {
      loadTag(propSource, propActiveId ?? '')
    }
  }, [visible, propSource, propActiveId, loadTag])

  useImperativeHandle(ref, () => ({
    loadTag(source, id) {
      loadTag(source, id)
    },
  }), [loadTag])


  return (
    <ScrollView style={styles.scrollView} contentContainerStyle={styles.tagContainer} keyboardShouldPersistTaps="always">
        {status == 'loading' ? <ContentState status="loading" /> : null}
        {status == 'error' ? <ContentState status="error" onRetry={() => { loadTag(sourceRef.current, activeId, true) }} /> : null}
        {
          status == 'idle' ? list.map((type, index) => (
            <TagGroup
              key={index}
              name={type.name}
              list={type.list}
              activeId={activeId}
              onTagChange={onTagChange}
            />
          )) : null
        }
    </ScrollView>
  )
})


const styles = createStyle({
  scrollView: {
    flexGrow: 0,
    flexShrink: 1,
  },
  tagContainer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
    minHeight: 140,
  },
})
