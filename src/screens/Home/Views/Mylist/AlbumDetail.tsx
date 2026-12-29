import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { StyleSheet, View } from 'react-native'
import Image from '@/components/common/Image'
import IconButton from '@/components/common/IconButton'
import Text from '@/components/common/Text'
import RelatedList from '@/screens/Home/Views/Search/RelatedList'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { BorderWidths } from '@/theme'
import { useBackHandler } from '@/utils/hooks/useBackHandler'
import commonState from '@/store/common/state'
import {
  getQQFavoriteAlbumsState,
  removeQQFavoriteAlbum,
  subscribeQQFavoriteAlbums,
  toBrowseAlbum,
  type AccountFavoriteAlbum,
} from '@/core/musicAccount/favoriteAlbums'
import { confirmDialog, toast } from '@/utils/tools'

export default ({ record, onBack }: { record: AccountFavoriteAlbum, onBack: () => void }) => {
  const theme = useTheme()
  const t = useI18n()
  const favoriteState = useSyncExternalStore(subscribeQQFavoriteAlbums, getQQFavoriteAlbumsState)
  const savedRecord = favoriteState.albums.find(item => item.key == record.key)
  const album = useMemo(() => toBrowseAlbum(savedRecord ?? record), [record, savedRecord])
  const sameAccount = favoriteState.accountId == record.accountId
  useEffect(() => {
    if (favoriteState.hydrated && (!sameAccount || !savedRecord)) onBack()
  }, [favoriteState.hydrated, sameAccount, savedRecord, onBack])

  useBackHandler(useCallback(() => {
    if (commonState.navActiveId != 'nav_songlist' || Object.keys(commonState.componentIds).length != 1) return false
    onBack()
    return true
  }, [onBack]))

  const handleRemove = useCallback(async() => {
    if (!savedRecord) return
    const confirmed = await confirmDialog({
      message: t('favorite_albums_remove_confirm', { name: savedRecord.name }),
    })
    if (!confirmed) return
    try {
      await removeQQFavoriteAlbum(savedRecord)
      toast(t('favorite_albums_removed'))
    } catch {
      toast(t('favorite_albums_remove_failed'))
    }
  }, [savedRecord, t])

  if (!sameAccount || !savedRecord) return null

  const subtitle = [
    album.singer,
    t(`source_real_${album.source}`),
    album.count > 0 ? t('album_track_count', { count: album.count }) : '',
  ].filter(Boolean).join(' · ')

  return (
    <View style={styles.container}>
      <View style={[styles.header, { borderBottomColor: theme['q-outline'] }]}>
        <IconButton
          accessibilityLabel={t('library_back')}
          name="chevron-left"
          iconSize={22}
          style={styles.backBtn}
          onPress={onBack}
        />
        <View style={[styles.coverWrap, { borderColor: theme['q-outline'], backgroundColor: theme['q-surface-tint'] }]}>
          <Image url={album.pic} style={styles.cover} />
        </View>
        <View style={styles.copy}>
          <Text size={16} numberOfLines={1} color={theme['q-text-primary']} style={styles.title}>{album.name}</Text>
          {subtitle ? (
            <Text size={12} numberOfLines={1} color={theme['q-text-secondary']}>{subtitle}</Text>
          ) : null}
        </View>
        <IconButton
          accessibilityLabel={t('favorite_albums_remove')}
          name="remove"
          iconSize={18}
          iconColor={theme['q-text-secondary']}
          style={styles.backBtn}
          onPress={() => { void handleRemove() }}
        />
      </View>
      <View style={styles.body}>
        <RelatedList key={record.key} info={album} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: BorderWidths.normal,
  },
  backBtn: {
    width: 44,
    minWidth: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverWrap: {
    width: 42,
    height: 42,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  cover: {
    width: '100%',
    height: '100%',
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  title: {
    fontWeight: '700',
  },
  body: {
    flex: 1,
  },
})
