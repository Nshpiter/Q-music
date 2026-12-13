import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, FlatList, Pressable, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useDockInset } from '@/components/common/DockInset'
import { getSearchHistory } from '@/core/search/search'
import {
  buildSuggestions,
  fetchRemoteTips,
  matchHistoryWords,
  readCachedTips,
  splitHighlight,
  type TipSource,
  type TipSuggestion,
} from '@/core/search/tipSuggestions'
import { useI18n } from '@/lang'
import searchState from '@/store/search/state'
import { useTheme } from '@/store/theme/hook'
import { useMotion } from '@/utils/useMotion'

// 本地缓存与历史匹配即时显示，网络请求只做很短的防抖，避免连续输入时频繁请求。
const DEBOUNCE_MS = 90
const APPEAR_DURATION = 140
const ROW_MIN_HEIGHT = 52
const SCRIM_OPACITY = 0.1

interface TipListProps {
  source: TipSource
  keyword: string
  onDismiss: () => void
  onSearch: (keyword: string) => void
  /** 把联想词填入搜索框继续编辑，不立即搜索 */
  onFill: (keyword: string) => void
}

interface RemoteState {
  keyword: string
  items: string[]
}

const EMPTY_REMOTE: RemoteState = { keyword: '', items: [] }

// 连续输入时（新词与旧词互为前缀），先保留上一批结果，等新结果回来再替换，避免面板闪烁。
const isRelatedKeyword = (prev: string, next: string) => {
  if (!prev || !next) return false
  const a = prev.toLowerCase()
  const b = next.toLowerCase()
  return a.startsWith(b) || b.startsWith(a)
}

const HighlightTitle = memo(({ suggestion, keyword }: { suggestion: TipSuggestion, keyword: string }) => {
  const theme = useTheme()
  const parts = useMemo(() => splitHighlight(suggestion.title, keyword), [suggestion.title, keyword])
  return (
    <Text size={15} numberOfLines={1} color={theme['q-text-primary']} style={styles.rowTitle}>
      {parts.map((part, index) => (
        <Text
          key={index}
          size={15}
          color={part.match ? theme['q-accent-text'] : theme['q-text-primary']}
          style={part.match ? styles.matchText : null}
        >
          {part.text}
        </Text>
      ))}
      {suggestion.subtitle ? (
        <Text size={13} color={theme['q-text-secondary']}>{`  ${suggestion.subtitle}`}</Text>
      ) : null}
    </Text>
  )
})

const SuggestionRow = memo(({ suggestion, keyword, isLast, onSearch, onFill }: {
  suggestion: TipSuggestion
  keyword: string
  isLast: boolean
  onSearch: (keyword: string) => void
  onFill: (keyword: string) => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  return (
    <View style={[styles.row, !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme['q-outline'] }]}>
      <Button
        pressScale={0.99}
        accessibilityLabel={suggestion.text}
        onPress={() => { onSearch(suggestion.text) }}
        style={styles.rowMain}
      >
        <View style={[styles.rowIcon, { backgroundColor: theme['q-surface-base'] }]}>
          <Icon
            accessible={false}
            name={suggestion.kind == 'history' ? 'music_time' : 'search-2'}
            rawSize={14}
            color={theme['q-text-secondary']}
          />
        </View>
        <HighlightTitle suggestion={suggestion} keyword={keyword} />
      </Button>
      <Button
        pressScale={0.9}
        accessibilityLabel={`${t('search_tip_fill')} ${suggestion.text}`}
        onPress={() => { onFill(suggestion.text) }}
        style={styles.fillButton}
      >
        <Icon accessible={false} name="fill-in" rawSize={17} color={theme['q-text-secondary']} />
      </Button>
    </View>
  )
})

export default function TipList({ source, keyword, onDismiss, onSearch, onFill }: TipListProps) {
  const theme = useTheme()
  const motion = useMotion()
  const dockInset = useDockInset()
  const appear = useRef(new Animated.Value(0)).current
  const [history, setHistory] = useState<readonly string[]>(searchState.historyList)
  const [remote, setRemote] = useState<RemoteState>(EMPTY_REMOTE)
  const hasKeyword = keyword.length > 0

  // 每次开始输入时刷新一次历史，保证刚搜索过的词也能匹配到。
  useEffect(() => {
    if (!hasKeyword) return
    let active = true
    void getSearchHistory().then(list => {
      if (active) setHistory([...list])
    }).catch(() => {
      // 历史读取失败只影响本地匹配，联想词照常显示。
    })
    return () => { active = false }
  }, [hasKeyword])

  useEffect(() => {
    if (!keyword) {
      setRemote(EMPTY_REMOTE)
      return
    }
    const cached = readCachedTips(source, keyword)
    if (cached) {
      setRemote({ keyword, items: cached })
      return
    }
    let current = true
    const timer = setTimeout(() => {
      void fetchRemoteTips(source, keyword).then(items => {
        if (current) setRemote({ keyword, items })
      })
    }, DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [keyword, source])

  const suggestions = useMemo(() => {
    const remoteItems = remote.keyword == keyword || isRelatedKeyword(remote.keyword, keyword) ? remote.items : []
    return buildSuggestions(matchHistoryWords(history, keyword), remoteItems)
  }, [history, keyword, remote])

  const visible = hasKeyword && suggestions.length > 0

  // 淡入在面板挂载后启动，保证原生驱动动画能绑定到视图。
  useEffect(() => {
    if (!visible) {
      appear.setValue(0)
      return
    }
    if (!motion) {
      appear.setValue(1)
      return
    }
    const animation = Animated.timing(appear, {
      toValue: 1,
      duration: APPEAR_DURATION,
      useNativeDriver: true,
    })
    animation.start()
    return () => { animation.stop() }
  }, [appear, motion, visible])

  if (!visible) return null

  return (
    <View style={[styles.overlay, { bottom: dockInset }]} pointerEvents="box-none">
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onDismiss}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.scrim,
            { opacity: appear.interpolate({ inputRange: [0, 1], outputRange: [0, SCRIM_OPACITY] }) },
          ]}
        />
      </Pressable>
      <Animated.View
        style={[
          styles.panel,
          {
            // 浮层盖在页面内容之上，必须用不透明底色；q-surface-raised 带透明度，会透出下层文字。
            backgroundColor: theme['c-content-background'],
            borderColor: theme['q-outline'],
            opacity: appear,
            transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }],
          },
        ]}
      >
        <FlatList
          data={suggestions}
          keyExtractor={item => `${item.kind}:${item.text}`}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="none"
          showsVerticalScrollIndicator={false}
          renderItem={({ item, index }) => (
            <SuggestionRow
              suggestion={item}
              keyword={keyword}
              isLast={index == suggestions.length - 1}
              onSearch={onSearch}
              onFill={onFill}
            />
          )}
        />
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 12,
  },
  scrim: {
    backgroundColor: '#000',
  },
  panel: {
    marginTop: 6,
    marginHorizontal: 12,
    maxHeight: '82%',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  row: {
    minHeight: ROW_MIN_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 14,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    minHeight: ROW_MIN_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 12,
  },
  rowIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    flex: 1,
    minWidth: 0,
  },
  matchText: {
    fontWeight: '700',
  },
  fillButton: {
    width: 48,
    height: ROW_MIN_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
