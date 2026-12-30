import { useEffect, useRef, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import Text from '@/components/common/Text'
import Button from '@/components/common/Button'
import BottomSheet from '@/components/common/BottomSheet'
import { Icon } from '@/components/common/Icon'
import { setNavActiveId } from '@/core/common'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { pushMusicAccountScreen } from '@/navigation/navigation'
import type { MusicAccountProvider } from '@/core/musicAccount'
import commonState from '@/store/common/state'
import listState from '@/store/list/state'
import { LIST_IDS } from '@/config/constant'
import { getPlaylistSource } from '@/components/PlaylistIdentity'
import type { ExternalImportSource } from '../importPlaylist'
import { useMyList } from '@/store/list/hook'
import { selectSettingSection } from '@/store/setting/navigation'
import ExternalImportModal, { type ExternalImportModalType } from '../ExternalImportModal'
import PlaylistSyncModal, { type PlaylistSyncModalType } from '../PlaylistSyncModal'

import ListMenu, { type ListMenuType } from './ListMenu'
import ListNameEdit, { type ListNameEditType } from './ListNameEdit'
import List from './List'
import GroupTabs from './GroupTabs'
import FavoriteAlbumsSection from './FavoriteAlbumsSection'
import type { AccountFavoriteAlbum } from '@/core/musicAccount/favoriteAlbums'
import ListImportExport, { type ListImportExportType } from './ListImportExport'
import { handleRemove, handleSync } from './listAction'
import ListMusicSort, { type ListMusicSortType } from './ListMusicSort'
import DuplicateMusic, { type DuplicateMusicType } from './DuplicateMusic'


// 记住歌单页上次选中的分组：切换外观会重建页面树，组件局部状态会被重置回默认分组。
let lastCategory: string | null = null

export default ({ embedded = false, catalog = false, onSelect, onOpenAlbum, focusAlbums = 0, activeAlbumKey }: {
  embedded?: boolean
  catalog?: boolean
  onSelect?: (id: string) => void
  onOpenAlbum?: (album: AccountFavoriteAlbum) => void
  focusAlbums?: number
  activeAlbumKey?: string
}) => {
  const theme = useTheme()
  const t = useI18n()
  const allLists = useMyList()
  const importRef = useRef<ExternalImportModalType>(null)
  const syncRef = useRef<PlaylistSyncModalType>(null)
  // 默认打开“全部”，避免一进来就落在空分组。
  const [category, setCategoryState] = useState<string>(() => lastCategory ?? 'all')
  const setCategory = (next: string) => {
    lastCategory = next
    setCategoryState(next)
  }
  const platformGroups = new Set<string>(['tx', 'wy', 'kg', 'bi', 'kw'])
  for (const list of allLists) {
    const source = getPlaylistSource(list)
    if (source) platformGroups.add(source)
  }
  const activeGroup = category == 'all' || category == 'love' || category == 'local' || platformGroups.has(category) ? category : 'all'
  const accountProvider: MusicAccountProvider | undefined = activeGroup == 'tx' || activeGroup == 'wy' || activeGroup == 'kg' || activeGroup == 'kw'
    ? activeGroup
    : undefined
  const importProvider: ExternalImportSource | undefined = activeGroup == 'bi'
    ? 'bi'
    : activeGroup == 'tx' || activeGroup == 'wy' || activeGroup == 'kg' || activeGroup == 'kw'
      ? activeGroup
      : undefined
  // “全部”分组可一次同步所有平台歌单；平台分组只同步该平台。
  const canSyncGroup = allLists.some(list => 'source' in list && !!list.sourceListId && (activeGroup == 'all' || list.source == activeGroup))
  const [sorting, setSorting] = useState(false)
  useEffect(() => {
    if (!focusAlbums) return
    setSorting(false)
    if (catalog) setCategory('tx')
  }, [catalog, focusAlbums])
  const [sourceSheetVisible, setSourceSheetVisible] = useState(false)
  const listMenuRef = useRef<ListMenuType>(null)
  const listNameEditRef = useRef<ListNameEditType>(null)
  const listMusicSortRef = useRef<ListMusicSortType>(null)
  const duplicateMusicRef = useRef<DuplicateMusicType>(null)
  const listImportExportRef = useRef<ListImportExportType>(null)

  const actionStyle = { minWidth: 40, height: 40, paddingHorizontal: 9, borderRadius: 12, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const }
  const actionGroupStyle = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 2, paddingHorizontal: 3, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, backgroundColor: theme['q-surface-base'], borderColor: theme['q-outline'] }
  const createBtnStyle = { width: 40, height: 40, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: theme['q-surface-tint'], borderColor: theme['c-primary-alpha-700'] }

  const importChipStyle = {
    height: 40,
    paddingHorizontal: 11,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 5,
    backgroundColor: theme['q-surface-base'],
    borderColor: theme['q-outline'],
  }

  const getDefaultImportTarget = () => {
    // 试听列表在界面上隐藏，导入时不把它当作目标，回退到“我的收藏”。
    const activeIdx = listState.activeListId == LIST_IDS.DEFAULT ? -1 : allLists.findIndex(item => item.id == listState.activeListId)
    const idx = activeIdx >= 0 ? activeIdx : allLists.findIndex(item => item.id == LIST_IDS.LOVE)
    return {
      listInfo: allLists[Math.max(0, idx)],
      index: Math.max(0, idx),
    }
  }

  const toolbarControls = (
    <>
      {!sorting ? (
        <Button
          pressScale={0.95}
          accessibilityLabel={t('mylist_import_sources')}
          onPress={() => { setSourceSheetVisible(true) }}
          style={importChipStyle}
        >
          <Icon accessible={false} name="add_folder" size={15} color={theme['q-accent-text']} />
          <Text size={12} color={theme['q-text-primary']} style={{ fontWeight: '600' }} numberOfLines={1}>
            {t('mylist_import_short')}
          </Text>
        </Button>
      ) : null}
      <View style={actionGroupStyle}>
        {!sorting ? (
          <Button pressScale={0.94} accessibilityLabel={t('list_sync_entry')} onPress={() => syncRef.current?.show()} style={actionStyle}>
            <Icon name="available_updates" size={16} color={theme['q-text-secondary']} />
          </Button>
        ) : null}
        <Button pressScale={0.94} accessibilityLabel={t(sorting ? 'playlist_order_done' : 'playlist_order_title')} accessibilityState={{ selected: sorting }} onPress={() => { setSorting(!sorting) }} style={actionStyle}>
          {sorting ? <Text size={12} color={theme['q-accent-text']} style={{ fontWeight: '600' }}>{t('playlist_order_done')}</Text> : <Icon name="slider" size={16} color={theme['q-text-secondary']} />}
        </Button>
      </View>
      <Button pressScale={0.94} accessibilityLabel={t('list_create')} onPress={() => listNameEditRef.current?.showCreate(0)} style={createBtnStyle}>
        <Icon name="add" size={19} color={theme['q-accent-text']} />
      </Button>
      {!embedded && !catalog ? <Button accessibilityLabel={t('close')} onPress={() => { global.app_event.changeLoveListVisible(false) }} style={actionStyle}><Icon name="close" size={20} color={theme['q-text-secondary']} /></Button> : null}
    </>
  )

  const catalogHeader = catalog ? (
    <GroupTabs groups={platformGroups} active={activeGroup} onChange={setCategory} onAdd={() => { setSourceSheetVisible(true) }} />
  ) : undefined

  const favoriteAlbumsSection = onOpenAlbum && !sorting ? (
    <FavoriteAlbumsSection
      visible={catalog ? activeGroup == 'all' || activeGroup == 'tx' : embedded}
      showWhenEmpty={catalog && activeGroup == 'tx'}
      compact={!catalog}
      activeAlbumKey={activeAlbumKey}
      onOpenAlbum={onOpenAlbum}
    />
  ) : undefined

  const groupActions = catalog && (importProvider != null || canSyncGroup || activeGroup == 'local') ? (
    <View style={styles.groupActions}>
      {activeGroup == 'local' ? <Button style={[styles.groupAction, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => { listNameEditRef.current?.showCreate(0) }}>
        <Icon accessible={false} name="add" rawSize={16} color={theme['q-accent-text']} />
        <Text size={13} style={styles.actionLabel} color={theme['q-accent-text']}>{t('list_create')}</Text>
      </Button> : null}
      {accountProvider ? <Button style={[styles.groupAction, { backgroundColor: theme['q-surface-tint'] }]} onPress={() => {
        if (commonState.componentIds.home) pushMusicAccountScreen(commonState.componentIds.home, accountProvider)
      }}>
        <Icon accessible={false} name="user" rawSize={15} color={theme['q-accent-text']} />
        <Text size={13} style={styles.actionLabel} color={theme['q-accent-text']}>{t('library_import_account')}</Text>
      </Button> : null}
      {importProvider ? <Button style={[styles.groupAction, { backgroundColor: theme[accountProvider ? 'q-surface-base' : 'q-surface-tint'] }]}
        onPress={() => { importRef.current?.show(listState.activeListId, importProvider) }}>
        <Icon accessible={false} name="add_folder" rawSize={16} color={theme[accountProvider ? 'q-text-secondary' : 'q-accent-text']} />
        <Text size={13} style={styles.actionLabel} color={theme[accountProvider ? 'q-text-primary' : 'q-accent-text']}>{t('library_import_link')}</Text>
      </Button> : null}
      {canSyncGroup ? <Button style={styles.groupAction} onPress={() => { syncRef.current?.show(activeGroup == 'all' ? undefined : activeGroup) }}>
        <Icon accessible={false} name="available_updates" rawSize={16} color={theme['q-text-secondary']} />
        <Text size={13} style={styles.actionLabel}>{t('list_sync_entry')}</Text>
      </Button> : null}
    </View>
  ) : undefined

  const compactHeader = !catalog ? (
    <View style={{ paddingHorizontal: 14, paddingTop: embedded ? 12 : 10, paddingBottom: 8, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text size={16} numberOfLines={1} style={{ flex: 1, minWidth: 0, fontWeight: '700' }}>{t('mobile_playlists')}</Text>
        {toolbarControls}
      </View>
      {sorting ? <Text size={11} color={theme['q-text-secondary']}>{t('playlist_order_hint')}</Text> : null}
    </View>
  ) : null

  const onlineSheetItems = [
    {
      key: 'platform',
      icon: 'platform-playlists',
      title: t('account_lists_entry'),
      desc: t('setting_accounts_summary'),
      onPress: () => {
        setSourceSheetVisible(false)
        global.app_event.changeLoveListVisible(false)
        if (commonState.componentIds.home) pushMusicAccountScreen(commonState.componentIds.home)
      },
    },
    {
      key: 'bilibili',
      icon: 'play-outline',
      title: t('bilibili_favorite_add'),
      desc: t('mylist_import_bilibili_desc'),
      onPress: () => {
        setSourceSheetVisible(false)
        importRef.current?.show(listState.activeListId, 'bi')
      },
    },
    {
      key: 'external',
      icon: 'add_folder',
      title: t('list_import'),
      desc: t('mylist_import_link_desc'),
      onPress: () => {
        setSourceSheetVisible(false)
        importRef.current?.show(listState.activeListId)
      },
    },
  ]

  const localAndCloudItems = [
    ...(catalog ? [{
      key: 'create',
      icon: 'add',
      title: t('list_create'),
      desc: t('playlist_local'),
      onPress: () => {
        setSourceSheetVisible(false)
        setCategory('local')
        listNameEditRef.current?.showCreate(0)
      },
    }] : []),
    {
      key: 'local_media',
      icon: 'music_time',
      title: t('mylist_import_local_audio'),
      desc: t('mylist_import_local_audio_desc'),
      onPress: () => {
        setSourceSheetVisible(false)
        const target = getDefaultImportTarget()
        listImportExportRef.current?.selectFile(target.listInfo, target.index, false)
      },
    },
    {
      key: 'local_file',
      icon: 'save',
      title: t('mylist_import_backup_file'),
      desc: t('mylist_import_backup_file_desc'),
      onPress: () => {
        setSourceSheetVisible(false)
        const target = getDefaultImportTarget()
        listImportExportRef.current?.import(target.listInfo, target.index)
      },
    },
    {
      key: 'cloud',
      icon: 'cloud-library',
      title: t('setting_cloud'),
      desc: t('setting_summary_cloud'),
      onPress: () => {
        setSourceSheetVisible(false)
        selectSettingSection('cloud', '', commonState.navActiveId)
        setNavActiveId('nav_setting')
      },
    },
  ]

  return (
    <View style={{ flex: 1 }}>
      {compactHeader}
      <ExternalImportModal ref={importRef} />
      <PlaylistSyncModal ref={syncRef} />
      <List header={catalogHeader} topSection={favoriteAlbumsSection} focusAlbums={focusAlbums} showActiveList={!activeAlbumKey}
        actions={groupActions} category={catalog && activeGroup != 'all' ? activeGroup : undefined} catalog={catalog} onSelect={onSelect}
        sorting={sorting} onShowMenu={(info, position) => listMenuRef.current?.show(info, position)} />
      <ListNameEdit ref={listNameEditRef} />
      <ListMusicSort ref={listMusicSortRef} />
      <DuplicateMusic ref={duplicateMusicRef} />
      <ListImportExport ref={listImportExportRef} />
      <ListMenu
        ref={listMenuRef}
        onNew={index => listNameEditRef.current?.showCreate(index)}
        onRename={info => listNameEditRef.current?.show(info)}
        onSort={info => listMusicSortRef.current?.show(info)}
        onDuplicateMusic={info => duplicateMusicRef.current?.show(info)}
        onImport={(info, position) => listImportExportRef.current?.import(info, position)}
        onExport={(info, position) => listImportExportRef.current?.export(info, position)}
        onRemove={info => { handleRemove(info) }}
        onSync={info => { handleSync(info) }}
        onSelectLocalFile={(info, position, byAlbum) => listImportExportRef.current?.selectFile(info, position, byAlbum)}
      />
      <BottomSheet
        visible={sourceSheetVisible}
        onClose={() => { setSourceSheetVisible(false) }}
        maxHeight={560}
        testID="playlist-import-sources-sheet"
      >
        <View style={styles.sheetHeader}>
          <Text size={17} color={theme['q-text-primary']} style={{ fontWeight: '700' }}>
            {t('mylist_import_sources')}
          </Text>
          <Text size={12} color={theme['q-text-secondary']}>
            {t(catalog ? 'mylist_import_group_local' : 'mylist_import_sources_desc')}
          </Text>
        </View>
        <ScrollView contentContainerStyle={styles.sheetList} showsVerticalScrollIndicator={false}>
          {!catalog ? <><Text size={11} color={theme['q-text-secondary']} style={styles.sheetGroupLabel}>
            {t('mylist_import_group_online')}
          </Text>
          {onlineSheetItems.map(item => (
            <Button
              key={item.key}
              pressScale={0.985}
              accessibilityLabel={`${item.title}，${item.desc}`}
              onPress={item.onPress}
              style={[
                styles.sheetRow,
                { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] },
              ]}
            >
              <View style={[styles.sheetIcon, { backgroundColor: theme['q-surface-tint'] }]}>
                <Icon accessible={false} name={item.icon} rawSize={19} color={theme['q-accent-text']} />
              </View>
              <View style={styles.sheetText}>
                <Text size={14} color={theme['q-text-primary']} style={{ fontWeight: '600' }} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text size={11} color={theme['q-text-secondary']} numberOfLines={1}>
                  {item.desc}
                </Text>
              </View>
              <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
            </Button>
          ))}</> : null}

          {!catalog ? <Text size={11} color={theme['q-text-secondary']} style={[styles.sheetGroupLabel, { marginTop: 8 }]}>
            {t('mylist_import_group_local')}
          </Text> : null}
          {localAndCloudItems.map(item => (
            <Button
              key={item.key}
              pressScale={0.985}
              accessibilityLabel={`${item.title}，${item.desc}`}
              onPress={item.onPress}
              style={[
                styles.sheetRow,
                { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] },
              ]}
            >
              <View style={[styles.sheetIcon, { backgroundColor: theme['q-surface-tint'] }]}>
                <Icon accessible={false} name={item.icon} rawSize={19} color={theme['q-accent-text']} />
              </View>
              <View style={styles.sheetText}>
                <Text size={14} color={theme['q-text-primary']} style={{ fontWeight: '600' }} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text size={11} color={theme['q-text-secondary']} numberOfLines={1}>
                  {item.desc}
                </Text>
              </View>
              <Icon accessible={false} name="chevron-right" rawSize={16} color={theme['q-text-secondary']} />
            </Button>
          ))}
        </ScrollView>
      </BottomSheet>
    </View>
  )
}

const styles = StyleSheet.create({
  groupActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  groupAction: { maxWidth: '100%', minHeight: 44, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 13, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 5 },
  actionLabel: { flexShrink: 1, textAlign: 'center' },
  sheetHeader: {
    paddingHorizontal: 20,
    paddingBottom: 10,
    gap: 4,
  },
  sheetGroupLabel: {
    paddingHorizontal: 4,
    paddingTop: 2,
    fontWeight: '600',
  },
  sheetList: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 8,
  },
  sheetRow: {
    minHeight: 60,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sheetIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
})
