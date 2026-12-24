import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Image from '@/components/common/Image'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import SourceLogo from '@/components/SourceLogo'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import type { Album } from '@/core/search/albums'
import commonState from '@/store/common/state'
import { pushMusicAccountScreen } from '@/navigation/navigation'
import { logoutMusicAccount } from '@/core/musicAccount'
import {
  favoriteAlbumsErrorKey,
  getQQFavoriteAlbumsState,
  hydrateQQFavoriteAlbums,
  refreshQQFavoriteAlbums,
  removeQQFavoriteAlbum,
  subscribeQQFavoriteAlbums,
  toBrowseAlbum,
  type AccountFavoriteAlbum,
} from '@/core/musicAccount/favoriteAlbums'
import { confirmDialog, toast } from '@/utils/tools'

const AlbumCard = memo(({ item, compact, onPress, onLongPress }: {
  item: AccountFavoriteAlbum
  compact: boolean
  onPress: (album: AccountFavoriteAlbum) => void
  onLongPress: (album: AccountFavoriteAlbum) => void
}) => {
  const theme = useTheme()
  const coverSize = compact ? 92 : 108
  return (
    <Button
      pressScale={0.97}
      accessibilityRole="button"
      accessibilityLabel={[item.name, item.singer].filter(Boolean).join('，')}
      onPress={() => { onPress(item) }}
      onLongPress={() => { onLongPress(item) }}
      style={[styles.card, { width: coverSize + 8 }]}
    >
      <View style={[styles.coverWrap, { width: coverSize, height: coverSize, borderColor: theme['q-outline'], backgroundColor: theme['q-surface-tint'] }]}>
        <Image url={item.pic} style={styles.cover} />
      </View>
      <View style={styles.meta}>
        <Text size={12.5} numberOfLines={1} color={theme['q-text-primary']} style={styles.albumName}>{item.name}</Text>
        {item.singer ? <Text size={11} numberOfLines={1} color={theme['q-text-secondary']} style={styles.singer}>{item.singer}</Text> : null}
      </View>
    </Button>
  )
})

export default ({ visible, showWhenEmpty = false, compact = false, onOpenAlbum }: {
  visible: boolean
  showWhenEmpty?: boolean
  compact?: boolean
  onOpenAlbum: (album: Album) => void
}) => {
  const theme = useTheme()
  const t = useI18n()
  const state = useSyncExternalStore(subscribeQQFavoriteAlbums, getQQFavoriteAlbumsState)
  const [relogging, setRelogging] = useState(false)

  useEffect(() => {
    if (!visible) return
    // 仅从本地恢复当前账号已勾选导入的收藏专辑，不自动拉入未勾选专辑。
    void hydrateQQFavoriteAlbums()
  }, [visible])

  const handleRefresh = useCallback(() => {
    void refreshQQFavoriteAlbums({ force: true })
  }, [])

  const handleOpenAlbum = useCallback((record: AccountFavoriteAlbum) => {
    onOpenAlbum(toBrowseAlbum(record))
  }, [onOpenAlbum])

  const handleRemoveAlbum = useCallback(async(record: AccountFavoriteAlbum) => {
    const confirmed = await confirmDialog({
      message: t('favorite_albums_remove_confirm', { name: record.name }),
    })
    if (!confirmed) return
    try {
      await removeQQFavoriteAlbum(record)
      toast(t('favorite_albums_removed'))
    } catch {
      toast(t('favorite_albums_remove_failed'))
    }
  }, [t])

  const handleRelogin = useCallback(async() => {
    if (relogging || !commonState.componentIds.home) return
    setRelogging(true)
    try {
      await logoutMusicAccount('tx')
      pushMusicAccountScreen(commonState.componentIds.home, 'tx')
    } catch {
      toast(t('favorite_albums_login_expired'))
    } finally {
      setRelogging(false)
    }
  }, [relogging, t])

  if (!visible) return null
  if (!state.connected && state.albums.length == 0) return null
  if (!showWhenEmpty && !state.loading && !state.error && state.albums.length == 0) return null

  const errorMessage = state.error
    ? t(favoriteAlbumsErrorKey(state.error)) + (state.errorCode != null ? t('qq_favorite_error_code', { code: state.errorCode }) : '')
    : ''

  return (
    <View style={[styles.container, compact && styles.compactContainer]}>
      <View style={[styles.header, compact && styles.compactHeader]}>
        <View style={styles.titleRow}>
          <SourceLogo source="tx" size={16} />
          <Text size={14} color={theme['q-text-primary']} style={styles.title}>{t('favorite_albums_title')}</Text>
          {state.albums.length > 0 ? (
            <Text size={12} color={theme['q-text-secondary']} style={styles.count}>
              {t('favorite_albums_count', { count: state.albums.length })}
            </Text>
          ) : null}
        </View>
        {state.albums.length > 0 ? (
          <Button
            disabled={state.loading || relogging}
            accessibilityLabel={t('favorite_albums_refresh')}
            onPress={handleRefresh}
            style={[styles.refreshBtn, { backgroundColor: theme['q-surface-tint'] }]}
          >
            {state.loading
              ? <ActivityIndicator size="small" color={theme['q-accent-text']} />
              : <Icon accessible={false} name="available_updates" rawSize={15} color={theme['q-accent-text']} />}
          </Button>
        ) : null}
      </View>

      {errorMessage ? (
        <View style={[styles.errorBanner, compact && styles.compactBanner, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          <Text accessibilityLiveRegion="polite" size={11.5} color={theme['q-text-secondary']} style={styles.errorText}>
            {errorMessage}
          </Text>
          <View style={styles.errorActions}>
            <Button disabled={state.loading || relogging} onPress={handleRefresh} style={styles.inlineBtn}>
              <Text size={12} color={theme['q-accent-text']} style={styles.inlineBtnText}>{t('list_retry')}</Text>
            </Button>
            {state.needsLogin ? (
              <Button disabled={state.loading || relogging} onPress={() => { void handleRelogin() }} style={styles.inlineBtn}>
                <Text size={12} color={theme['q-accent-text']} style={styles.inlineBtnText}>{t('list_sync_relogin')}</Text>
              </Button>
            ) : null}
          </View>
        </View>
      ) : null}

      {state.albums.length > 0 ? (
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={state.albums}
          keyExtractor={item => item.key}
          contentContainerStyle={[styles.rail, compact && styles.compactRail]}
          renderItem={({ item }) => <AlbumCard item={item} compact={compact} onPress={handleOpenAlbum} onLongPress={record => { void handleRemoveAlbum(record) }} />}
        />
      ) : state.loading ? (
        <View style={[styles.placeholder, compact && styles.compactPlaceholder]}>
          <ActivityIndicator size="small" color={theme['q-accent']} />
          <Text size={12} color={theme['q-text-secondary']}>{t('favorite_albums_loading')}</Text>
        </View>
      ) : showWhenEmpty && !errorMessage ? (
        <View style={[styles.placeholder, compact && styles.compactPlaceholder]}>
          <Text size={12} color={theme['q-text-secondary']}>{t('favorite_albums_empty')}</Text>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    marginTop: 8,
    marginBottom: 4,
    gap: 8,
  },
  compactContainer: {
    marginTop: 4,
    marginBottom: 6,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 8,
  },
  compactHeader: {
    paddingHorizontal: 14,
  },
  titleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontWeight: '700',
  },
  count: {
    fontWeight: '500',
  },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    marginHorizontal: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  compactBanner: {
    marginHorizontal: 12,
  },
  errorText: {
    lineHeight: 17,
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inlineBtn: {
    minHeight: 32,
    paddingHorizontal: 6,
    justifyContent: 'center',
    borderRadius: 8,
  },
  inlineBtnText: {
    fontWeight: '600',
  },
  rail: {
    paddingHorizontal: 12,
    paddingBottom: 4,
    gap: 4,
  },
  compactRail: {
    paddingHorizontal: 8,
    gap: 4,
  },
  card: {
    borderRadius: 14,
    padding: 4,
    paddingBottom: 6,
    gap: 5,
  },
  coverWrap: {
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  cover: {
    width: '100%',
    height: '100%',
  },
  meta: {
    paddingHorizontal: 2,
    gap: 2,
  },
  albumName: {
    fontWeight: '600',
    lineHeight: 17,
  },
  singer: {
    lineHeight: 15,
  },
  placeholder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  compactPlaceholder: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
})
