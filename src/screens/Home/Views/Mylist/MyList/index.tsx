import { useRef, useState } from 'react'
import { Image, ScrollView, StyleSheet, View } from 'react-native'
import Text from '@/components/common/Text'
import Button from '@/components/common/Button'
import BottomSheet from '@/components/common/BottomSheet'
import { Icon } from '@/components/common/Icon'
import { setNavActiveId } from '@/core/common'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { pushMusicAccountScreen } from '@/navigation/navigation'
import commonState from '@/store/common/state'
import listState from '@/store/list/state'
import { useMyList } from '@/store/list/hook'
import { selectSettingSection } from '@/store/setting/navigation'
import ExternalImportModal, { type ExternalImportModalType } from '../ExternalImportModal'
import PlaylistSyncModal, { type PlaylistSyncModalType } from '../PlaylistSyncModal'

import ListMenu, { type ListMenuType } from './ListMenu'
import ListNameEdit, { type ListNameEditType } from './ListNameEdit'
import List from './List'
import ListImportExport, { type ListImportExportType } from './ListImportExport'
import { handleRemove, handleSync } from './listAction'
import ListMusicSort, { type ListMusicSortType } from './ListMusicSort'
import DuplicateMusic, { type DuplicateMusicType } from './DuplicateMusic'


export default ({ embedded = false, catalog = false, onSelect }: { embedded?: boolean, catalog?: boolean, onSelect?: (id: string) => void }) => {
  const theme = useTheme()
  const t = useI18n()
  const allLists = useMyList()
  const importRef = useRef<ExternalImportModalType>(null)
  const syncRef = useRef<PlaylistSyncModalType>(null)
  const [sorting, setSorting] = useState(false)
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
    const idx = allLists.findIndex(item => item.id == listState.activeListId)
    return {
      listInfo: idx >= 0 ? allLists[idx] : allLists[0],
      index: Math.max(0, idx),
    }
  }

  // 竖屏主歌单栏使用固定单层页头（消除「歌单 + 我的歌单」双标题堆叠）；分栏/抽屉模式保持紧凑小标题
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

  const topBar = catalog ? (
    <View style={[styles.catalogHeader, { backgroundColor: theme['q-surface-raised'], borderBottomColor: theme['q-outline'] }]}>
      <View style={styles.catalogHeaderRow}>
        <View style={styles.brand}>
          <Image source={require('../../../../../resources/images/q-music.png')} style={styles.logo} />
          <Text size={23} color={theme['q-text-primary']} style={styles.brandTitle} numberOfLines={1}>
            {t('nav_songlist')}
          </Text>
          <View style={[styles.countBadge, { backgroundColor: theme['q-surface-tint'] }]}>
            <Text size={11} color={theme['q-accent-text']} style={{ fontWeight: '700' }}>{allLists.length}</Text>
          </View>
        </View>
        {toolbarControls}
      </View>
      {sorting ? (
        <Text size={11} color={theme['q-text-secondary']} style={styles.sortHint}>{t('playlist_order_hint')}</Text>
      ) : null}
    </View>
  ) : (
    <View style={{ paddingHorizontal: 14, paddingTop: embedded ? 12 : 10, paddingBottom: 8, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text size={16} numberOfLines={1} style={{ flex: 1, minWidth: 0, fontWeight: '700' }}>{t('mobile_playlists')}</Text>
        {toolbarControls}
      </View>
      {sorting ? <Text size={11} color={theme['q-text-secondary']}>{t('playlist_order_hint')}</Text> : null}
    </View>
  )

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
      {topBar}
      <ExternalImportModal ref={importRef} />
      <PlaylistSyncModal ref={syncRef} />
      <List catalog={catalog} onSelect={onSelect} sorting={sorting} onShowMenu={(info, position) => listMenuRef.current?.show(info, position)} />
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
            {t('mylist_import_sources_desc')}
          </Text>
        </View>
        <ScrollView contentContainerStyle={styles.sheetList} showsVerticalScrollIndicator={false}>
          <Text size={11} color={theme['q-text-secondary']} style={styles.sheetGroupLabel}>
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
          ))}

          <Text size={11} color={theme['q-text-secondary']} style={[styles.sheetGroupLabel, { marginTop: 8 }]}>
            {t('mylist_import_group_local')}
          </Text>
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
  catalogHeader: {
    zIndex: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  catalogHeaderRow: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 6,
  },
  brand: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  logo: {
    width: 30,
    height: 30,
    borderRadius: 8,
    marginRight: 10,
  },
  brandTitle: {
    fontWeight: '700',
    flexShrink: 1,
  },
  countBadge: {
    marginLeft: 7,
    paddingHorizontal: 7,
    minHeight: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sortHint: {
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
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
