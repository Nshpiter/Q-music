import { useEffect, useRef, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import Skeleton from '@/components/common/Skeleton'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import { discoveryChoices, getDiscoveryPlaylists } from '@/core/discoveryPlaylists'
import type { DiscoveryPlaylist, DiscoveryProvider } from '@/utils/discoveryPlaylists'
import { pushSonglistDetailScreen } from '@/navigation/navigation'
import commonState from '@/store/common/state'
import { useHorizontalCarouselProps } from '@/core/homePagerLock'

export default ({ provider }: { provider: DiscoveryProvider }) => {
  const theme = useTheme()
  const t = useI18n()
  const carouselProps = useHorizontalCarouselProps()
  const choiceScrollProps = useHorizontalCarouselProps()
  const [choice, setChoice] = useState('hot')
  const [page, setPage] = useState(1)
  const [offset, setOffset] = useState(0)
  const [width, setWidth] = useState(0)
  const [list, setList] = useState<DiscoveryPlaylist[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [hasNext, setHasNext] = useState(false)
  const [retry, setRetry] = useState(0)
  const lastOpen = useRef(0)
  useEffect(() => {
    let active = true
    setLoading(true)
    setError(false)
    setList([])
    void getDiscoveryPlaylists(provider, choice, page).then(result => {
      if (!active) return
      setList(result.list)
      setOffset(previous => previous < 0 ? Math.max(0, Math.floor((result.list.length - 1) / 6) * 6) : previous)
      setHasNext(result.list.length > 0 && page * result.limit < result.total)
    }).catch(() => { if (active) { setError(true); setHasNext(false) } }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [provider, choice, page, retry])
  const cardWidth = width >= 560 ? 168 : 140
  // 第一批时不显示“上一批”，避免一个常驻的灰色按钮挤占标题空间。
  const atFirstBatch = page == 1 && offset == 0
  const prevDisabled = loading || atFirstBatch
  const nextDisabled = loading || (!hasNext && offset + 6 >= list.length)
  const open = (item: DiscoveryPlaylist) => {
    if (!commonState.componentIds.home || Date.now() - lastOpen.current < 800) return
    lastOpen.current = Date.now()
    pushSonglistDetailScreen(commonState.componentIds.home, item)
  }
  return (
    <View style={styles.section} onLayout={event => { setWidth(event.nativeEvent.layout.width) }}>
      <View style={styles.heading}>
        <View style={styles.headingCopy}>
          <Text size={18} style={styles.title} color={theme['q-text-primary']}>{t('discovery_collections')}</Text>
          <Text size={12} color={theme['q-text-secondary']} numberOfLines={1}>{t('discovery_collections_hint')}</Text>
        </View>
        <View style={[styles.paging, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          {atFirstBatch ? null : <><Button
            disabled={prevDisabled}
            accessibilityLabel={t('discovery_previous')}
            style={[styles.prevButton, prevDisabled && styles.pageButtonDisabled]}
            onPress={() => { if (offset > 0) setOffset(offset - 6); else { setOffset(-1); setPage(page - 1) } }}
          >
            <Icon accessible={false} name="chevron-left" rawSize={14} color={theme['q-text-primary']} />
          </Button>
          <View style={[styles.pageDivider, { backgroundColor: theme['q-outline'] }]} /></>}
          <Button
            disabled={nextDisabled}
            accessibilityLabel={`${t('daily_shuffle')} · ${t('discovery_next')}`}
            style={[styles.nextButton, nextDisabled && styles.pageButtonDisabled]}
            onPress={() => { if (offset + 6 < list.length) setOffset(offset + 6); else { setOffset(0); setPage(page + 1) } }}
          >
            <Icon accessible={false} name="exchange" rawSize={12} color={theme['q-accent-text']} />
            <Text size={11.5} style={styles.nextLabel} color={theme['q-accent-text']} numberOfLines={1}>
              {t('daily_shuffle')}
            </Text>
          </Button>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.choices} {...choiceScrollProps}>
        {discoveryChoices[provider].map(option => {
          const active = choice == option.id
          return (
            <Button
              key={option.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[
                styles.choice,
                {
                  backgroundColor: active ? theme['q-surface-tint'] : theme['q-surface-raised'],
                  borderColor: active ? theme['q-accent'] : theme['q-outline'],
                },
              ]}
              onPress={() => { setChoice(option.id); setPage(1); setOffset(0) }}
            >
              <Text
                size={12}
                style={{ fontWeight: active ? '700' : '500' }}
                color={active ? theme['q-accent-text'] : theme['q-text-secondary']}
              >
                {t(option.label)}
              </Text>
            </Button>
          )
        })}
      </ScrollView>
      {loading ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.carousel} accessible accessibilityLabel={t('list_loading')}>
          {[0, 1, 2, 3].map(index => (
            <View key={index} style={{ width: cardWidth }}>
              <Skeleton width={cardWidth} height={cardWidth} radius={16} />
              <Skeleton width="84%" height={12} style={styles.skeletonText} />
              <Skeleton width="46%" height={10} style={styles.skeletonSubtext} />
            </View>
          ))}
        </ScrollView>
      ) : error || !list.length ? (
        <View key="empty" style={[styles.empty, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          <Text size={13} color={theme['q-text-secondary']}>{t(error ? 'discovery_failed' : 'discovery_empty')}</Text>
          <Button style={[styles.retry, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => { setRetry(retry + 1) }}>
            <Text size={12} style={styles.title} color={theme['q-accent-text']}>{t('list_retry')}</Text>
          </Button>
        </View>
      ) : (
        <ScrollView
          key={`content:${provider}:${choice}:${page}:${offset}`}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.carousel}
          decelerationRate="normal"
          {...carouselProps}
        >
          {list.slice(offset, offset + 6).map(item => {
            const playCount = item.play_count?.trim()
            const totalBadge = item.total ? `${String(item.total).replace(/\s*首$/, '')}首` : ''
            const rawBadge = playCount != null && playCount.length > 0 ? playCount : totalBadge
            return (
              <Button
                key={`${item.source}:${item.id}`}
                accessibilityLabel={`${t('discovery_playlist')} · ${item.name}`}
                pressScale={0.97}
                ripple={null}
                style={[styles.card, { width: cardWidth }]}
                onPress={() => { open(item) }}
              >
                <View style={[styles.coverFrame, { width: cardWidth, height: cardWidth, borderColor: theme['q-outline'], backgroundColor: theme['q-surface-tint'] }]}>
                  <Image url={item.img} style={{ width: cardWidth, height: cardWidth }} />
                  {rawBadge ? (
                    <View style={[styles.countBadge, { maxWidth: cardWidth - 46 }]}>
                      <Text size={10} color="#ffffff" style={styles.countText} numberOfLines={1}>
                        {rawBadge}
                      </Text>
                    </View>
                  ) : null}
                  <View style={styles.playBadge}>
                    <Icon accessible={false} name="play" rawSize={12} color="#ffffff" />
                  </View>
                </View>
                <Text numberOfLines={2} size={13} style={styles.name} color={theme['q-text-primary']}>{item.name}</Text>
                <Text numberOfLines={1} size={11} color={theme['q-text-secondary']}>{item.author || t('discovery_playlist')}</Text>
              </Button>
            )
          })}
        </ScrollView>
      )}
    </View>
  )
}

const styles = createStyle({
  section: { gap: 11 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  headingCopy: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontWeight: '700' },
  paging: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  prevButton: { width: 32, height: 34, alignItems: 'center', justifyContent: 'center' },
  nextButton: {
    height: 34,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  nextLabel: { fontWeight: '600' },
  pageButtonDisabled: { opacity: 0.34 },
  pageDivider: { width: StyleSheet.hairlineWidth, height: 16 },
  choices: { gap: 8, paddingVertical: 2 },
  choice: {
    minHeight: 34,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
  },
  carousel: { gap: 12, paddingTop: 2, paddingBottom: 4 },
  // Button 恒定 overflow:hidden，卡片若带圆角会裁掉左下角作者行首字；圆角只交给封面，按压仅用缩放反馈
  card: { borderRadius: 0, paddingBottom: 2 },
  coverFrame: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  countBadge: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: 'rgba(10, 14, 20, 0.62)',
  },
  countText: { fontWeight: '600' },
  playBadge: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(10, 14, 20, 0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontWeight: '600', marginTop: 8, marginBottom: 3, lineHeight: 18 },
  empty: {
    minHeight: 148,
    gap: 12,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  retry: { minHeight: 38, paddingHorizontal: 18, borderRadius: 19, justifyContent: 'center' },
  skeletonText: { marginTop: 9 },
  skeletonSubtext: { marginTop: 6 },
})
