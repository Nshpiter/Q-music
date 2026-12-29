import { createContext, useCallback, useContext, useRef, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'
import BottomSheet from '@/components/common/BottomSheet'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import SourceLogo from '@/components/SourceLogo'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { usePlayMusicInfo, usePlayerMusicInfo } from '@/store/player/hook'
import playerState from '@/store/player/state'
import { downloadSelection } from '@/core/download/selection'
import { songArtists, type SongBrowseKind } from '@/core/music/songBrowse'
import { openSongSearch } from '@/core/search/openSongSearch'
import { shareMusic, toast } from '@/utils/tools'
import settingState from '@/store/setting/state'

type Page = 'menu' | SongBrowseKind | 'song' | 'albumKeyword'
const Context = createContext<(page?: Page) => void>(() => {})
export const useSongActions = () => useContext(Context)

export const SongMoreButton = ({ iconSize = 23, color }: { iconSize?: number, color?: string }) => {
  const open = useSongActions()
  const theme = useTheme()
  const { musicInfo } = usePlayMusicInfo()
  return <Button accessibilityLabel={global.i18n.t('song_actions_title')} disabled={!musicInfo} onPress={() => { open() }} style={styles.iconButton}>
    <Icon name="dots-horizontal" rawSize={iconSize} color={color ?? theme['q-text-primary']} />
  </Button>
}

export const SongMetadata = ({ titleSize, size, titleLines = 1, compact = false }: { titleSize: number, size: number, titleLines?: number, compact?: boolean }) => {
  const open = useSongActions()
  const { name, singer, album } = usePlayerMusicInfo()
  const theme = useTheme()
  const t = useI18n()
  const secondary = theme['q-text-secondary']
  const linkStyle = [styles.metadata, compact && styles.compactMetadata]
  return <>
    <Button accessibilityRole="button" accessibilityLabel={`${t('metadata_edit_modal_form_name')} · ${name}`} accessibilityHint={t('song_browse_search_keyword')} onPress={() => { open('song') }} style={linkStyle}>
      <Text size={titleSize} numberOfLines={titleLines} style={styles.trackTitle} color={theme['q-text-primary']}>{name}</Text>
    </Button>
    {singer || album ? <View style={styles.credits}>
      {singer ? <Button accessibilityRole="button" accessibilityLabel={`${t('song_actions_artist')} · ${singer}`} accessibilityHint={t('song_browse_search_keyword')} onPress={() => { open('artist') }} style={linkStyle}>
        <Text size={size} numberOfLines={1} color={secondary} style={styles.creditText}>{singer}</Text>
      </Button> : null}
      {album ? <Button accessibilityRole="button" accessibilityLabel={`${t('song_actions_album')} · ${album}`} accessibilityHint={t('song_browse_search_keyword')} onPress={() => { open('albumKeyword') }} style={linkStyle}>
        <Icon accessible={false} name="disc" rawSize={size} color={secondary} />
        <Text size={size} numberOfLines={1} color={secondary} style={styles.creditText}>{album}</Text>
      </Button> : null}
    </View> : null}
  </>
}

const ActionRow = ({ icon, label, value, divider = false, onPress }: { icon: string, label: string, value?: string, divider?: boolean, onPress: () => void }) => {
  const theme = useTheme()
  return <Button style={[styles.actionRow, divider && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme['q-outline'] }]} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}${value ? ` · ${value}` : ''}`}>
    <Icon name={icon} rawSize={22} color={theme['q-text-primary']} />
    <View style={styles.rowText}>
      <Text size={15} color={theme['q-text-primary']}>{label}</Text>
      {value ? <Text size={12} numberOfLines={1} color={theme['q-text-secondary']} style={{ marginTop: 4 }}>{value}</Text> : null}
    </View>
    <Icon name="chevron-right" rawSize={17} color={theme['q-text-secondary']} />
  </Button>
}

const QuickAction = ({ icon, label, busy = false, onPress }: { icon: string, label: string, busy?: boolean, onPress: () => void }) => {
  const theme = useTheme()
  return <Button pressScale={0.96} style={[styles.quick, { backgroundColor: theme['q-surface-tint'] }]} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ busy }} disabled={busy} onPress={onPress}>
    {busy ? <ActivityIndicator size="small" color={theme['q-accent-text']} /> : <Icon name={icon} rawSize={19} color={theme['q-accent-text']} />}
    <Text size={14} color={theme['q-accent-text']} style={styles.quickLabel}>{label}</Text>
  </Button>
}

export const SongActionsProvider = ({ children }: { children: React.ReactNode }) => {
  const theme = useTheme()
  const t = useI18n()
  const [song, setSong] = useState<LX.Music.MusicInfo | null>(null)
  const [visible, setVisible] = useState(false)
  const [page, setPage] = useState<'menu' | 'artist'>('menu')
  const [downloading, setDownloading] = useState(false)
  const pendingSearch = useRef<Parameters<typeof openSongSearch> | null>(null)
  const navigating = useRef(false)
  const navigate = useCallback((...args: Parameters<typeof openSongSearch>) => {
    if (navigating.current) return
    navigating.current = true
    void openSongSearch(...args).catch(() => { toast(global.i18n.t('load_failed')) }).finally(() => { navigating.current = false })
  }, [])
  const searchAfterClose = (...args: Parameters<typeof openSongSearch>) => {
    if (pendingSearch.current) return
    pendingSearch.current = args
    setVisible(false)
  }
  const open = useCallback((next: Page = 'menu') => {
    const info = playerState.playMusicInfo.musicInfo
    if (!info) return
    const original = 'progress' in info ? info.metadata.musicInfo : info
    const snapshot: LX.Music.MusicInfo = { ...original }
    snapshot.meta = { ...original.meta, picUrl: playerState.musicInfo.pic ? playerState.musicInfo.pic : original.meta.picUrl }
    if (next == 'song' || next == 'albumKeyword' || next == 'album') { navigate(snapshot, next); return }
    const artists = songArtists(snapshot.singer)
    if (next == 'artist' && artists.length <= 1) { navigate(snapshot, 'artist', artists[0]); return }
    pendingSearch.current = null
    setSong(snapshot)
    setPage(next)
    setVisible(true)
  }, [navigate])
  const close = useCallback(() => { setVisible(false) }, [])
  const back = () => { if (page == 'menu') close(); else setPage('menu') }
  return <Context.Provider value={open}>
    {children}
    <BottomSheet visible={visible} maxHeight={page == 'menu' ? 410 : 202 + Math.min(songArtists(song?.singer ?? '').length, 5) * 68} onClose={close} onBack={back} onClosed={() => {
      const request = pendingSearch.current
      pendingSearch.current = null
      // 先让原生弹窗收到隐藏更新，再收起播放器，避免残留遮罩。
      if (request) requestAnimationFrame(() => { navigate(...request) })
    }} testID="song-actions-sheet">
      {song ? <View style={{ flex: 1, backgroundColor: theme['c-content-background'] }}>
        {page != 'menu' ? <View style={styles.sheetHeader}>
          <Button accessibilityLabel={t('back')} style={styles.iconButton} onPress={back}><Icon name="chevron-left" rawSize={22} color={theme['q-text-primary']} /></Button>
          <Text size={15} color={theme['q-text-primary']} style={styles.sheetTitle} numberOfLines={1}>{t(`song_actions_${page}`)}</Text>
          <Button accessibilityLabel={t('close')} onPress={close} style={styles.iconButton}><Icon name="close" rawSize={21} color={theme['q-text-secondary']} /></Button>
        </View> : null}
        <View style={[styles.summary, { borderBottomColor: theme['q-outline'] }]}>
          <Image url={song.meta.picUrl ?? ''} style={styles.cover} />
          <Button accessibilityLabel={`${t('song_browse_search_keyword')} · ${song.name}`} onPress={() => { searchAfterClose(song, 'song') }} style={{ flex: 1, minWidth: 0, paddingVertical: 8, borderRadius: 8 }}><Text size={17} color={theme['q-text-primary']} numberOfLines={1} style={{ fontWeight: '600' }}>{song.name}</Text><Text size={13} color={theme['q-text-secondary']} numberOfLines={1} style={{ marginTop: 6 }}>{song.singer}</Text></Button>
          {song.source != 'local' ? <SourceLogo source={song.source} size={20} /> : null}
          {page == 'menu' ? <Button accessibilityLabel={t('close')} onPress={close} style={[styles.closeChip, { backgroundColor: theme['q-surface-base'] }]}><Icon name="close" rawSize={17} color={theme['q-text-secondary']} /></Button> : null}
        </View>
        {page == 'menu' ? <ScrollView contentContainerStyle={styles.menuContent}>
          <View style={styles.quickActions}>
            {song.source != 'local' ? <QuickAction icon="download-2" label={t('download')} busy={downloading} onPress={() => {
              if (downloading) return
              setDownloading(true)
              void downloadSelection([song]).catch(() => { toast(t('load_failed')) }).finally(() => { setDownloading(false) })
            }} /> : null}
            <QuickAction icon="share" label={t('song_actions_share')} onPress={() => { shareMusic(settingState.setting['common.shareType'], settingState.setting['download.fileName'], song) }} />
          </View>
          {song.meta.albumName || song.singer ? <View style={[styles.group, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
          {song.meta.albumName ? <ActionRow icon="disc" label={t('song_actions_album')} value={song.meta.albumName} onPress={() => { searchAfterClose(song, 'album') }} /> : null}
          {song.singer ? <ActionRow icon="user" label={t('song_actions_artist')} value={song.singer} divider={!!song.meta.albumName} onPress={() => {
            const artists = songArtists(song.singer)
            if (artists.length > 1) setPage('artist')
            else searchAfterClose(song, 'artist', artists[0])
          }} /> : null}
          </View> : null}
        </ScrollView> : <ScrollView contentContainerStyle={styles.menuContent}>
          <View style={[styles.group, { marginTop: 12, backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
            {songArtists(song.singer).map((artist, index) => <ActionRow key={artist} icon="user" label={artist} divider={index > 0} onPress={() => { searchAfterClose(song, 'artist', artist) }} />)}
          </View>
        </ScrollView>}
      </View> : null}
    </BottomSheet>
  </Context.Provider>
}

const styles = StyleSheet.create({
  iconButton: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  metadata: { minHeight: 32, minWidth: 36, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, alignSelf: 'flex-start', maxWidth: '100%', flexShrink: 1 },
  compactMetadata: { minHeight: 24 },
  credits: { flexDirection: 'row', alignItems: 'center', gap: 10, width: '100%' },
  trackTitle: { fontWeight: '700', flexShrink: 1 },
  creditText: { flexShrink: 1 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  sheetTitle: { flex: 1, fontWeight: '600', paddingHorizontal: 10 },
  summary: { flexDirection: 'row', gap: 12, alignItems: 'center', marginHorizontal: 20, paddingTop: 6, paddingBottom: 18, borderBottomWidth: StyleSheet.hairlineWidth },
  closeChip: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  cover: { width: 58, height: 58, borderRadius: 12 },
  menuContent: { paddingHorizontal: 14, paddingBottom: 16 },
  quickActions: { flexDirection: 'row', gap: 10, paddingTop: 16, paddingBottom: 14 },
  quick: { flex: 1, height: 50, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  quickLabel: { fontWeight: '600' },
  group: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  actionRow: { minHeight: 64, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  rowText: { flex: 1, minWidth: 0 },
})
