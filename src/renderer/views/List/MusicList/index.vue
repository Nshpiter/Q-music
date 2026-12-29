<template>
  <div :class="[$style.list, $style.listColumns, { [$style.selecting]: isSelectionMode, [$style.searching]: isShowSearchBar }]">
    <div v-if="route.query.from == 'cloud-library'" :class="$style.cloudReturnBar">
      <button type="button" :class="$style.cloudBack" @click="returnToCloud">
        <svg-icon name="angle-right-solid" />
        <span>返回云端曲库</span>
      </button>
      <button type="button" :class="$style.cloudClose" aria-label="关闭导入结果" title="关闭导入结果" @click="closeImportResult">×</button>
    </div>
    <material-list-toolbar
      :count="list.length" :selected-count="selectedList.length" :selecting="isSelectionMode" show-play
      :download-visible="appSetting['download.enable']" :download-enabled="canDownloadSelection"
      @select="startSelection" @invert="invertSelection" @play="handlePlayAll" @select-all="handleSelectAllData" @clear="removeAllSelect"
      @add="handleShowMusicAddModal(0)" @download="handleShowDownloadModal(0)"
    >
      <template #actions>
        <button ref="searchButton" type="button" :title="$t('list__search_in_list')" :aria-label="$t('list__search_in_list')" @click="handleShowSearchBar()">
          <svg-icon name="search-2" />
        </button>
      </template>
      <template #selected-actions><button type="button" @click="handleSaveAudition">{{ $t('queue_save_audition') }}</button></template>
      <template #heading><span v-if="currentPlaylist" :class="$style.playlistHeading"><PlaylistIdentity :list="currentPlaylist" :name="['default', 'love'].includes(currentPlaylist.id) ? $t(currentPlaylist.name) : currentPlaylist.name" /></span><button v-if="listId != 'default' && list.length" type="button" style="border: 0; background: transparent; color: var(--color-primary); padding: 8px; border-radius: 10px; cursor: pointer;" @click="handleSaveAudition">{{ $t('queue_save_audition') }}</button></template>
    </material-list-toolbar>
    <div class="thead">
      <table>
        <thead>
          <tr>
            <th class="num" :class="$style.numberColumn">#</th>
            <th class="nobreak">{{ $t('music_name') }}</th>
            <th class="nobreak" :class="$style.singerColumn">{{ $t('music_singer') }}</th>
            <th class="nobreak" :class="$style.albumColumn">{{ $t('music_album') }}</th>
            <th class="nobreak" :class="$style.durationColumn">{{ $t('music_time') }}</th>
            <th class="nobreak" :class="actionButtonsVisible ? $style.actionColumn : $style.menuColumn">{{ actionButtonsVisible ? $t('action') : '' }}</th>
          </tr>
        </thead>
      </table>
    </div>
    <div v-show="list.length" ref="dom_listContent" :class="$style.content">
      <base-virtualized-list
        ref="listRef" v-slot="{ item, index }" :list="list" key-name="id"
        :item-height="listItemHeight" container-class="scroll" content-class="list"
        @scroll="saveListPosition" @contextmenu.capture="handleListRightClick"
      >
        <div
          class="list-item" :class="[{ playing: isCurrentMusic(item) }, { selected: selectedIndex == index || rightClickSelectedIndex == index }, { active: selectedList.includes(item) }, { disabled: !assertApiSupport(item.source) }]"
          @click="handleListItemClick($event, index)" @contextmenu="handleListItemRightClick($event, index)"
        >
          <div class="list-item-cell no-select" :class="[$style.num, $style.numberColumn, $style.selectColumn]">
            <transition name="play-active">
              <span v-if="isCurrentMusic(item)" class="list-eq" :class="{ [$style.paused]: !isPlay }" aria-hidden="true"><i /><i /><i /></span>
              <div v-else class="num">{{ index + 1 }}</div>
            </transition>
            <input type="checkbox" :checked="selectedList.includes(item)" :aria-label="$t('list__select_song', { name: item.name })" @click.stop @change="toggleSelectData(index)">
          </div>
          <div class="list-item-cell auto name" :aria-label="item.name">
            <SongTitle class="select name" :music="item" />
            <source-icon v-if="isShowSource || item.source != 'local'" class="no-select label-source" :source="item.source" :size="14" />
          </div>
          <div class="list-item-cell" :class="$style.singerColumn"><span class="select" :aria-label="item.singer">{{ item.singer }}</span></div>
          <div class="list-item-cell" :class="$style.albumColumn"><span class="select" :aria-label="item.meta.albumName">{{ item.meta.albumName }}</span></div>
          <div class="list-item-cell" :class="$style.durationColumn"><span class="no-select">{{ item.interval || '--/--' }}</span></div>
          <div class="list-item-cell" :class="actionButtonsVisible ? $style.actionColumn : $style.menuColumn" style="padding-left: 0; padding-right: 0; display: flex; justify-content: flex-end; align-items: center;">
            <material-list-buttons
              :index="index"
              :playing="isCurrentMusic(item) && isPlay"
              :play-btn="actionButtonsVisible"
              :list-add-btn="actionButtonsVisible"
              :download-btn="actionButtonsVisible && assertApiSupport(item.source) && item.source != 'local'"
              :menu-btn="true"
              @btn-click="handleListBtnClick"
            />
          </div>
        </div>
      </base-virtualized-list>
    </div>
    <div v-show="!list.length" :class="$style.noItem">
      <p v-text="$t('no_item')" />
    </div>
    <common-list-add-modal
      v-model:show="isShowListAdd" :is-move="isMove" :from-list-id="listId"
      :music-info="selectedAddMusicInfo" :exclude-list-id="excludeListIds" teleport="#view"
    />
    <common-list-add-multiple-modal
      v-model:show="isShowListAddMultiple" :from-list-id="listId"
      :is-move="isMoveMultiple" :music-list="selectedList" :exclude-list-id="excludeListIds" teleport="#view" @confirm="removeAllSelect"
    />
    <common-download-modal v-model:show="isShowDownload" :music-info="selectedDownloadMusicInfo" teleport="#view" :list-id="listId" />
    <common-download-multiple-modal v-model:show="isShowDownloadMultiple" :list="selectedList" teleport="#view" :list-id="listId" @confirm="removeAllSelect" />
    <search-list
      v-if="isShowSearchBar" ref="searchPanel" v-model:text="searchText" :class="$style.searchPanel"
      :list="list" :item-height="listItemHeight" :is-current-music="isCurrentMusic"
      @action="handleMusicSearchAction" @close="hideSearch"
    />
    <music-sort-modal v-model:show="isShowMusicSortModal" :music-info="selectedSortMusicInfo" :selected-num="selectedNum" @confirm="sortMusic" />
    <music-toggle-modal v-model:show="isShowMusicToggleModal" :music-info="selectedToggleMusicInfo" @toggle="toggleSource" />
    <base-menu v-model="isShowItemMenu" :menus="menus" :xy="menuLocation" item-name="name" @menu-click="handleMenuClick" />
  </div>
</template>

<script>
import { clipboardWriteText } from '@common/utils/electron'
import { assertApiSupport } from '@renderer/store/utils'
import SearchList from './components/SearchList.vue'
import SourceIcon from '@renderer/components/common/SourceIcon.vue'
import SongTitle from '@renderer/components/common/SongTitle.vue'
import MusicSortModal from './components/MusicSortModal.vue'
import MusicToggleModal from './components/MusicToggleModal.vue'
import useListInfo from './useListInfo'
import useList from './useList'
import useMenu from './useMenu'
import usePlay from './usePlay'
import useMusicDownload from './useMusicDownload'
import useMusicAdd from './useMusicAdd'
import useSort from './useSort'
import useMusicActions from './useMusicActions'
import useSearch from './useSearch'
import useListScroll from './useListScroll'
import useMusicToggle from './useMusicToggle'
import { appSetting } from '@renderer/store/setting'
import { useRoute, useRouter } from '@common/utils/vueRouter'
import { computed } from '@common/utils/vueTools'
import { userLists, defaultList, loveList } from '@renderer/store/list/state'
import PlaylistIdentity from '@renderer/components/common/PlaylistIdentity.vue'
import { isPlay, playMusicInfo } from '@renderer/store/player/state'
import { togglePlay } from '@renderer/core/player'
export default {
  name: 'MusicList',
  components: {
    PlaylistIdentity,
    SourceIcon,
    SongTitle,
    SearchList,
    MusicSortModal,
    MusicToggleModal,
  },
  props: {
    listId: {
      type: String,
      required: true,
    },
  },
  emits: ['show-menu'],
  setup(props, { emit }) {
    const currentPlaylist = computed(() => [...userLists, defaultList, loveList].find(list => list.id == props.listId))
    const route = useRoute()
    const router = useRouter()
    const returnToCloud = () => { void router.push({ path: '/setting', query: { name: 'SettingSync', section: 'cloud-library' } }) }
    const closeImportResult = () => { void router.replace({ path: '/list', query: { id: props.listId } }) }
    const actionButtonsVisible = computed(() => appSetting['list.actionButtonsVisible'])
    const isCurrentMusic = item => !!item && playMusicInfo.musicInfo?.id == item.id && playMusicInfo.musicInfo?.source == item.source

    let scrollIndex = null
    let isAnimation = false
    const handleRestoreScroll = (_scrollIndex, _isAnimation) => {
      if (_scrollIndex != null) isShowSearchBar.value = false
      scrollIndex = _scrollIndex
      isAnimation = _isAnimation
      if (isAnimation) void restoreScroll(scrollIndex, isAnimation)
      // console.log('handleRestoreScroll', scrollIndex, isAnimation)
    }
    const onLoadedList = () => {
      // console.log('restoreScroll', scrollIndex, isAnimation)
      void restoreScroll(scrollIndex, isAnimation)
    }

    const {
      rightClickSelectedIndex,
      selectedIndex,
      dom_listContent,
      listRef,
      list,
      playerInfo,
      setSelectedIndex,
      isShowSource,
      excludeListIds,
    } = useListInfo({ props, onLoadedList })

    const {
      selectedList,
      isSelectionMode,
      startSelection,
      invertSelection,
      selectFromMenu,
      listItemHeight,
      handleSelectData,
      removeAllSelect,
      handleSelectAllData,
      toggleSelectData,
    } = useList({ listRef, list })
    const canDownloadSelection = computed(() => selectedList.value.length > 0 && selectedList.value.every(item => item.source != 'local' && assertApiSupport(item.source)))

    const {
      handleSaveAudition,
      handlePlayAll,
      handlePlayMusic,
      handlePlayMusicNext,
      handlePlayMusicLater,
      doubleClickPlay,
    } = usePlay({ props, selectedList, list, removeAllSelect })

    const {
      isShowListAdd,
      isMove,
      isShowListAddMultiple,
      isMoveMultiple,
      selectedAddMusicInfo,
      handleShowMusicAddModal,
      handleShowMusicMoveModal,
    } = useMusicAdd({ selectedList, list })

    const {
      isShowDownload,
      isShowDownloadMultiple,
      selectedDownloadMusicInfo,
      handleShowDownloadModal,
    } = useMusicDownload({ selectedList, list })

    const {
      isShowMusicSortModal,
      selectedNum,
      selectedSortMusicInfo,
      handleShowSortModal,
      sortMusic,
    } = useSort({ props, list, selectedList, removeAllSelect })

    const {
      handleShowMusicToggleModal,
      isShowMusicToggleModal,
      selectedToggleMusicInfo,
      toggleSource,
    } = useMusicToggle(props, list)

    const {
      handleSearch,
      handleOpenMusicDetail,
      handleCopyName,
      handleDislikeMusic,
      handleRemoveMusic,
    } = useMusicActions({ props, list, removeAllSelect, selectedList })

    const {
      menus,
      menuLocation,
      isShowItemMenu,
      showMenu,
      menuClick,
    } = useMenu({
      isSelectionMode,
      selectedList,
      selectFromMenu,
      assertApiSupport,
      emit,

      handleShowDownloadModal,
      handlePlayMusic,
      handlePlayMusicNext,
      handlePlayMusicLater,
      handleShowMusicToggleModal,
      handleSearch,
      handleShowMusicAddModal,
      handleShowMusicMoveModal,
      handleShowSortModal,
      handleOpenMusicDetail,
      handleCopyName,
      handleDislikeMusic,
      handleRemoveMusic,
    })

    const {
      isShowSearchBar,
      searchButton,
      searchPanel,
      searchText,
      handleShowSearchBar,
      hideSearch,
      handleMusicSearchAction,
    } = useSearch({
      props,
      list,
      setSelectedIndex,
      handlePlayMusic,
      listRef,
    })

    const { saveListPosition, restoreScroll } = useListScroll({ props, listRef, list, handleRestoreScroll })


    const handleListItemClick = (event, index) => {
      if (rightClickSelectedIndex.value > -1) return
      if (handleSelectData(index, event)) return
      doubleClickPlay(index)
    }
    const handleListItemRightClick = (event, index) => {
      rightClickSelectedIndex.value = index
      showMenu(event, list.value[index], index)
    }
    const handleMenuClick = (action) => {
      let index = rightClickSelectedIndex.value
      rightClickSelectedIndex.value = -1
      menuClick(action, index)
    }
    const handleListRightClick = (event) => {
      if (!event.target.classList.contains('select') || !window.getSelection()?.toString().trim()) return
      event.stopImmediatePropagation()
      let classList = dom_listContent.value.classList
      classList.add('copying')
      window.requestAnimationFrame(() => {
        let str = window.getSelection().toString()
        classList.remove('copying')
        str = str.split(/\n\n/).map(s => s.replace(/\n/g, '  ')).join('\n').trim()
        if (!str.length) return
        clipboardWriteText(str)
      })
    }
    const handleListBtnClick = ({ action, index, event }) => {
      switch (action) {
        case 'download':
          handleShowDownloadModal(index, true)
          break
        case 'play':
          if (isCurrentMusic(list.value[index])) togglePlay()
          else void handlePlayMusic(index, true)
          break
        case 'search':
          handleSearch(index)
          break
        case 'listAdd':
          handleShowMusicAddModal(index, true)
          break
        case 'menu':
          rightClickSelectedIndex.value = index
          showMenu(event, list.value[index], index)
          break
      }
    }
    const scrollToTop = () => {
      listRef.value.scrollTo(0, true)
    }

    return {
      currentPlaylist,
      route,
      returnToCloud,
      closeImportResult,
      listItemHeight,
      handleListItemClick,
      selectedList,
      isSelectionMode,
      startSelection,
      invertSelection,
      handleSelectAllData,
      toggleSelectData,
      handleSaveAudition,
      handlePlayAll,
      handlePlayMusic,
      handleShowMusicAddModal,
      handleShowDownloadModal,
      canDownloadSelection,
      appSetting,
      isCurrentMusic,
      isPlay,
      handleListItemRightClick,
      removeAllSelect,
      handleListBtnClick,
      rightClickSelectedIndex,
      selectedIndex,
      dom_listContent,
      listRef,
      excludeListIds,

      menus,
      isShowItemMenu,
      menuLocation,
      handleMenuClick,

      handleListRightClick,
      assertApiSupport,

      isShowListAdd,
      isMove,
      isShowListAddMultiple,
      isMoveMultiple,
      selectedAddMusicInfo,

      isShowMusicSortModal,
      selectedNum,
      selectedSortMusicInfo,
      sortMusic,

      isShowDownload,
      isShowDownloadMultiple,
      selectedDownloadMusicInfo,

      scrollToTop,

      isShowSearchBar,
      searchButton,
      searchPanel,
      searchText,
      handleShowSearchBar,
      hideSearch,
      handleMusicSearchAction,

      list,
      playerInfo,

      saveListPosition,
      isShowSource,
      handleRestoreScroll,

      actionButtonsVisible,

      isShowMusicToggleModal,
      selectedToggleMusicInfo,
      toggleSource,
    }
  },
}
</script>


<style lang="less" module>
.playlistHeading { flex: 1; min-width: 100px; max-width: min(280px, 50%); font-size: 13px; font-weight: 600; }
@import '@renderer/assets/styles/layout.less';
@import '@renderer/assets/styles/listColumns.less';

.list {
  --track-list-inset: 18px;
  position: relative;
  // 保留原列表的尺寸和滚动位置，退出搜索时无需重新定位。
  &.searching > :not(.searchPanel) { visibility: hidden; }
  overflow: hidden;
  height: 100%;
  flex: auto;
  display: flex;
  flex-flow: column nowrap;
  min-width: 0;
  box-sizing: border-box;
  padding-right: var(--track-list-inset);
  // 底部留出内边距，滚动区不再压在面板描边上
  padding-bottom: 10px;
  border-radius: 20px;
  background: var(--q-surface);
  box-shadow: inset 0 0 0 1px var(--q-panel-border), var(--q-shadow-soft);
  backdrop-filter: blur(calc(var(--q-glass-blur, 20px) * .8)) saturate(1.1);

  :global(.thead) {
    flex: none;
    background: transparent;
    border-bottom: 1px solid var(--q-panel-border);
  }

  :global(.list-item) {
    margin: 2px 7px;
    width: calc(100% - 14px);
    border-radius: 10px;
    transition: background-color @transition-fast, box-shadow @transition-fast, transform @transition-fast;
  }
  .paused i { animation-play-state: paused !important; }
  :global {
    .label-source {
      flex: none;
      margin-left: 0;
      color: var(--color-font-label);
      opacity: .9;
    }
  }
}
.cloudReturnBar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  min-height: 42px;
  padding: 0 12px;
  border-bottom: 1px solid rgba(122, 136, 150, .1);
}
.cloudBack, .cloudClose {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-button-font);
  cursor: pointer;
  &:hover, &:focus-visible { background: var(--color-primary-background-hover); }
}
.cloudBack {
  gap: 7px;
  padding: 0 9px;
  font-size: 12px;
  font-weight: 600;
  svg { width: 12px; height: 12px; transform: rotate(180deg); }
}
.cloudClose { width: 32px; font-size: 22px; line-height: 1; }
.num {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
}
.playIcon {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;

  color: var(--color-button-font);
  opacity: .7;
}
.content {
  margin-right: calc(-1 * var(--track-list-inset));
  min-height: 0;
  font-size: 14px;
  display: flex;
  flex-flow: column nowrap;
  flex: auto;
  :global(.list) { width: calc(100% - var(--track-list-inset)); }
}

.noItem {
  position: relative;
  height: 100%;
  display: flex;
  flex-flow: column nowrap;
  justify-content: center;
  align-items: center;

  p {
    margin: 0;
    padding: 12px 18px;
    border-radius: 14px;
    background: var(--q-surface);
    box-shadow: inset 0 0 0 1px var(--q-panel-border);
    font-size: 14px;
    color: var(--color-font-label);
  }
}

</style>
