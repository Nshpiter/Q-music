import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { createStyle, toast } from '@/utils/tools'

import MusicList, { type MusicListType } from '../MusicList'
import { getLeaderboardSetting, saveLeaderboardSetting } from '@/utils/data'
import AnchoredDropdown, { type DropdownAnchor } from '@/components/common/AnchoredDropdown'
import Text from '@/components/common/Text'
import HeaderBar, { type HeaderBarType, type HeaderBarProps } from './HeaderBar'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import BoardsList, { type BoardsListType, type BoardsListProps } from '../BoardsList'
import { getBoardsList } from '@/core/leaderboard'
import { handleCollect, handlePlay } from '../listAction'
import boardState, { type BoardItem } from '@/store/leaderboard/state'

export default ({ active: _active = true }: { active?: boolean }) => {
  const theme = useTheme()
  const t = useI18n()
  const musicListRef = useRef<MusicListType>(null)
  const isUnmountedRef = useRef(false)
  const boardsListRef = useRef<BoardsListType>(null)
  const headerBarRef = useRef<HeaderBarType>(null)
  const boundInfo = useRef<{ source: LX.OnlineSource, id: string, name: string }>({ source: 'kw', id: '', name: '' })
  const boardsRequestIdRef = useRef(0)
  const [boardDropdown, setBoardDropdown] = useState<{ visible: boolean, anchor: DropdownAnchor | null }>({
    visible: false,
    anchor: null,
  })
  const [boardSnapshot, setBoardSnapshot] = useState<{ list: BoardItem[], activeId: string }>({
    list: [],
    activeId: '',
  })

  const closeBoardDropdown = useCallback(() => {
    setBoardDropdown(prev => (prev.visible ? { ...prev, visible: false } : prev))
  }, [])

  const syncBoardsSnapshot = useCallback((list: BoardItem[], activeId: string) => {
    setBoardSnapshot({ list, activeId })
    boardsListRef.current?.setList(list, activeId)
  }, [])

  const handleBoundChange = (source: LX.OnlineSource, id: string) => {
    musicListRef.current?.loadList(source, id)
    void saveLeaderboardSetting({
      source,
      boardId: id,
    })
  }
  const onBoundChange: BoardsListProps['onBoundChange'] = (id) => {
    boundInfo.current.id = id
    setBoardSnapshot(prev => ({ ...prev, activeId: id }))
    closeBoardDropdown()
    const source = boundInfo.current.source
    const requestId = ++boardsRequestIdRef.current
    void getBoardsList(source).then(list => {
      if (isUnmountedRef.current || requestId != boardsRequestIdRef.current || boundInfo.current.source != source || boundInfo.current.id != id) return
      const bound = list.find(l => l.id == id)
      boundInfo.current.name = bound?.name ?? id
      syncBoardsSnapshot(list, id)
      headerBarRef.current?.setBound(source, id, boundInfo.current.name)
    }).catch((error) => {
      if (isUnmountedRef.current || requestId != boardsRequestIdRef.current || boundInfo.current.source != source || boundInfo.current.id != id) return
      console.warn('[leaderboard] board name load failed', source, id, error)
      boundInfo.current.name = id
      headerBarRef.current?.setBound(source, id, id)
    })
    handleBoundChange(source, id)
  }
  const onPlay: BoardsListProps['onPlay'] = (id) => {
    const currentList = boardState.listDetailInfo.id == id ? boardState.listDetailInfo.list : undefined
    void handlePlay(id, currentList)
  }
  const onCollect: BoardsListProps['onCollect'] = (id, name) => {
    const [source] = id.split('__') as [LX.OnlineSource, string]
    void handleCollect(id, name, source).catch(() => { toast(global.i18n.t('load_failed')) })
  }
  const onShowBound = (anchor: DropdownAnchor) => {
    setBoardDropdown({ visible: true, anchor })
  }
  const onSourceChange: HeaderBarProps['onSourceChange'] = (source) => {
    const previous = { ...boundInfo.current }
    const requestId = ++boardsRequestIdRef.current
    if (source == previous.source && previous.id) {
      headerBarRef.current?.setBound(source, previous.id, previous.name)
      musicListRef.current?.loadList(source, previous.id)
      return
    }
    musicListRef.current?.showLoading()
    void getBoardsList(source).then(list => {
      if (isUnmountedRef.current || requestId != boardsRequestIdRef.current) return
      const firstBoard = list[0]
      if (!firstBoard) throw new Error('empty leaderboard list')
      const { id, name } = firstBoard
      boundInfo.current = { source, id, name: name ?? 'Unknown' }
      syncBoardsSnapshot(list, id)
      headerBarRef.current?.setBound(source, id, boundInfo.current.name)
      handleBoundChange(source, id)
    }).catch((error) => {
      if (isUnmountedRef.current || requestId != boardsRequestIdRef.current) return
      console.warn('[leaderboard] source switch failed', source, error)
      boundInfo.current = previous
      if (previous.id) {
        headerBarRef.current?.setBound(previous.source, previous.id, previous.name)
        musicListRef.current?.loadList(previous.source, previous.id)
      } else {
        musicListRef.current?.showError(() => { onSourceChange(source) })
      }
      toast(global.i18n.t('load_failed'))
    })
  }

  useEffect(() => {
    isUnmountedRef.current = false
    const restore = () => {
      const requestId = ++boardsRequestIdRef.current
      musicListRef.current?.showLoading()
      void getLeaderboardSetting().then(async({ source, boardId }) => {
        if (isUnmountedRef.current || requestId != boardsRequestIdRef.current) return
        const list = await getBoardsList(source)
        if (isUnmountedRef.current || requestId != boardsRequestIdRef.current) return
        const bound = list.find(l => l.id == boardId) ?? list[0]
        if (!bound) throw new Error('empty leaderboard list')
        boundInfo.current = { source, id: bound.id, name: bound.name ?? 'Unknown' }
        syncBoardsSnapshot(list, bound.id)
        headerBarRef.current?.setBound(source, bound.id, boundInfo.current.name)
        musicListRef.current?.loadList(source, bound.id)
      }).catch((error) => {
        if (isUnmountedRef.current || requestId != boardsRequestIdRef.current) return
        console.warn('[leaderboard] initial load failed', error)
        musicListRef.current?.showError(restore)
      })
    }
    restore()

    return () => {
      isUnmountedRef.current = true
    }
  }, [syncBoardsSnapshot])

  return (
    <View style={styles.container}>
      <HeaderBar
        ref={headerBarRef}
        boardOpen={boardDropdown.visible}
        onShowBound={onShowBound}
        onSourceChange={onSourceChange}
        onPlayCurrent={() => { if (boundInfo.current.id) onPlay(boundInfo.current.id) }}
      />
      <MusicList ref={musicListRef} />
      <AnchoredDropdown
        visible={boardDropdown.visible}
        anchor={boardDropdown.anchor}
        onClose={closeBoardDropdown}
        width={Math.max((boardDropdown.anchor?.w ?? 180) + 46, 228)}
        maxHeight={460}
        testID="leaderboard-dropdown"
      >
        <View style={[styles.dropdownHeader, { borderBottomColor: theme['q-outline'] }]}>
          <Text size={13} style={styles.dropdownTitle} color={theme['q-text-secondary']}>
            {t('nav_top')}
          </Text>
          {boardSnapshot.list.length ? (
            <Text size={11.5} style={styles.countText} color={theme['q-accent-text']}>
              {`${boardSnapshot.list.length}`}
            </Text>
          ) : null}
        </View>
        <BoardsList
          ref={boardsListRef}
          inSheet
          initialList={boardSnapshot.list}
          initialActiveId={boardSnapshot.activeId}
          onBoundChange={onBoundChange}
          onCollect={onCollect}
          onPlay={onPlay}
        />
      </AnchoredDropdown>
    </View>
  )
}

const styles = createStyle({
  container: {
    width: '100%',
    flex: 1,
    flexDirection: 'column',
  },
  dropdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dropdownTitle: {
    fontWeight: '600',
  },
  countText: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
})
