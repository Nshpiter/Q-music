<template>
  <div :class="$style.download">
    <div :class="$style.header">
      <base-tab v-model="activeTab" :class="$style.tab" :list="tabs" />
      <router-link :class="$style.settingsLink" :to="{ path: '/setting', query: { name: 'SettingDownload', section: 'download_path' } }">{{ $t('setting__download') }}</router-link>
    </div>
    <div :class="[$style.downloadPanel, $style.listColumns, { [$style.selecting]: isSelectionMode }]">
      <material-list-toolbar :show-play="list.some(task => task.isComplate)" :count="list.length" :selected-count="selectedList.length" :selecting="isSelectionMode" @play="handlePlayAll" @select="startSelection" @invert="invertSelection" @clear="removeAllSelect" @select-all="handleSelectAllData">
        <template v-if="activeTab == 'error' && list.length && !isSelectionMode" #heading>
          <base-btn min :disabled="isBusy" @click="handleRetryFailed">{{ $t('download__retry_failed') }}</base-btn>
        </template>
        <template #selected-actions>
          <button type="button" :disabled="isBusy || !selectedList.some(task => task.status == downloadStatus.PAUSE || task.status == downloadStatus.ERROR)" @click="handleStartTask(-1)">{{ $t('list__start') }}</button>
          <button type="button" :disabled="isBusy || !selectedList.some(task => task.status == downloadStatus.RUN || task.status == downloadStatus.WAITING)" @click="handlePauseTask(-1)">{{ $t('list__pause') }}</button>
          <button type="button" :disabled="isBusy || !selectedList.length" @click="handleRemoveTask(-1)">{{ $t('download__remove_records') }}</button>
        </template>
      </material-list-toolbar>
      <div class="thead" :class="$style.thead">
        <table>
          <thead>
            <tr>
              <th class="num" :class="$style.numberColumn">#</th>
              <th class="nobreak">{{ $t('music_name') }}</th>
              <th class="nobreak" style="width: 20%;">{{ $t('download__progress') }}</th>
              <th class="nobreak" style="width: 22%;">{{ $t('download__status') }}</th>
              <th class="nobreak" :class="$style.qualityColumn">{{ $t('download__quality') }}</th>
              <th class="nobreak" :class="$style.actionColumn">{{ $t('action') }}</th>
            </tr>
          </thead>
        </table>
      </div>
      <div v-if="list.length" ref="dom_listContent" :class="$style.listContent">
        <base-virtualized-list
          ref="listRef" v-slot="{ item, index }" :list="list" key-name="id" :item-height="listItemHeight"
          container-class="scroll" :content-class="`list ${$style.downloadRows}`"
        >
          <div
            class="list-item"
            :class="[{ playing: playTaskId == item.id }, { selected: rightClickSelectedIndex == index }, { active: selectedList.includes(item) }]"
            @click="handleListItemClick($event, index)" @contextmenu="handleListItemRightClick($event, index)"
          >
            <div class="list-item-cell no-select" :class="[$style.num, $style.numberColumn, $style.selectColumn]">
              <transition name="play-active">
                <span v-if="playTaskId == item.id" class="list-eq" :class="{ [$style.paused]: !isPlay }" aria-hidden="true"><i /><i /><i /></span>
                <div v-else class="num">{{ index + 1 }}</div>
              </transition>
              <input type="checkbox" :checked="selectedList.includes(item)" :aria-label="$t('list__select_song', { name: getName(item) })" @click.stop @change="toggleSelect(index)">
            </div>
            <div class="list-item-cell auto name">
              <TrackArtwork :music="item.metadata.musicInfo" :class="$style.rowArtwork" />
              <span class="select name" :aria-label="getName(item)">{{ getName(item) }}</span>
            </div>
            <div class="list-item-cell" :class="$style.progress">
              <div :class="$style.progressInfo">
                <span>{{ item.progress }}%</span>
                <span v-if="item.status == downloadStatus.RUN && item.speed" :class="$style.speed">{{ item.speed }}/s</span>
              </div>
              <progress v-if="item.status != downloadStatus.COMPLETED" :value="item.progress" max="100" :aria-label="$t('download__progress')" />
            </div>
            <div class="list-item-cell" :class="$style.statusCell" style="flex: 0 0 22%;" :aria-label="item.statusText">
              <span :class="[$style.statusPill, $style[`status_${item.status}`]]">
                <svg v-if="item.status == downloadStatus.COMPLETED" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7" /></svg>
                <span v-else-if="item.status == downloadStatus.RUN" :class="$style.statusPulse" aria-hidden="true" />
                <svg v-else-if="item.status == downloadStatus.WAITING" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v4.5l3 2" /></svg>
                <svg v-else-if="item.status == downloadStatus.PAUSE" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5v11M15 6.5v11" /></svg>
                <svg v-else-if="item.status == downloadStatus.ERROR" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 8v4.5M12 16h.01" /></svg>
                <span :class="$style.statusText">{{ item.statusText }}</span>
              </span>
            </div>
            <div class="list-item-cell" :class="$style.qualityColumn"><span :class="$style.qualityBadge">{{ getTypeName(item.metadata.quality) }}</span></div>
            <div class="list-item-cell" :class="$style.actionColumn" style="padding-left: 0; padding-right: 0;">
              <material-list-buttons
                :index="index" :disabled="isBusy" :download-btn="false" :file-btn="item.status == downloadStatus.COMPLETED" remove-btn="remove-btn" :remove-label="$t('download__remove_records')"
                :start-btn="!item.isComplate && item.status != downloadStatus.WAITING && (item.status != downloadStatus.RUN)"
                :pause-btn="!item.isComplate && (item.status == downloadStatus.RUN || item.status == downloadStatus.WAITING)"
                :list-add-btn="false" :play-btn="item.status == downloadStatus.COMPLETED"
                :playing="playTaskId == item.id && isPlay"
                :search-btn="item.status == downloadStatus.ERROR" @btn-click="handleListBtnClick"
              />
            </div>
          </div>
        </base-virtualized-list>
      </div>
      <div v-else :class="$style.noItem">
        <div :class="$style.emptyIcon" aria-hidden="true">
          <svg version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" viewBox="0 0 425.2 425.2" space="preserve">
            <use xlink:href="#icon-download-2" />
          </svg>
        </div>
        <p>{{ $t(activeTab == 'all' ? 'download_empty_title' : 'download_filter_empty') }}</p>
        <span>{{ $t(activeTab == 'all' ? 'download_empty_hint' : 'download_filter_hint') }}</span>
        <base-btn v-if="activeTab != 'all'" min @click="activeTab = 'all'">{{ $t('download__all') }}</base-btn>
      </div>
      <base-menu v-model="isShowItemMenu" :menus="menus" :xy="menuLocation" item-name="name" @menu-click="handleMenuClick" />
      <!-- <base-menu :menus="listItemMenu" :location="listMenu.menuLocation" item-name="name" :is-show="listMenu.isShowItemMenu" @menu-click="handleListItemMenuClick" /> -->
    </div>
    <common-list-add-modal v-model:show="isShowListAdd" :music-info="selectedAddMusicInfo" teleport="#view" />
    <common-list-add-multiple-modal v-model:show="isShowListAddMultiple" :music-list="selectedList" teleport="#view" @confirm="removeAllSelect" />
  </div>
</template>

<script>
// import { checkPath, openDirInExplorer, openUrl } from '@common/utils/electron'

import { ref } from '@common/utils/vueTools'
import useListInfo from './useListInfo'
import useList from './useList'
import useTab from './useTab'
import useMenu from './useMenu'
import usePlay from './usePlay'
import useTaskActions from './useTaskActions'
import useMusicAdd from './useMusicAdd'
import { downloadStatus } from '@renderer/store/download/state'
import { appSetting } from '@renderer/store/setting'
import { formatMusicName } from '@renderer/utils'
import { isPlay } from '@renderer/store/player/state'
import TrackArtwork from '@renderer/components/common/TrackArtwork.vue'

export default {
  name: 'Download',
  components: { TrackArtwork },
  setup() {
    const listRef = ref()
    const {
      dom_listContent,
      listAll,
      playTaskId,
    } = useListInfo()
    const { tabs, activeTab, list } = useTab(listAll)

    const {
      selectedList,
      isSelectionMode,
      startSelection,
      invertSelection,
      selectFromMenu,
      listItemHeight,
      removeAllSelect,
      handleSelectData,
      handleSelectAllData,
      toggleSelect,
    } = useList({ listRef, list })

    const {
      handlePlayAll,
      handlePlayMusic,
      handlePlayMusicNext,
      handlePlayMusicLater,
    } = usePlay({ selectedList, list, listAll, removeAllSelect })

    const {
      isBusy,
      handleRetryFailed,
      handleSearch,
      handleOpenMusicDetail,
      handleStartTask,
      handlePauseTask,
      handleRemoveTask,
      handleOpenFile,
    } = useTaskActions({ list, removeAllSelect, selectedList })

    const {
      isShowListAdd,
      isShowListAddMultiple,
      selectedAddMusicInfo,
      handleShowMusicAddModal,
    } = useMusicAdd({ selectedList, list })

    const {
      rightClickSelectedIndex,
      menus,
      menuLocation,
      isShowItemMenu,
      showMenu,
      menuClick,
    } = useMenu({
      isSelectionMode,
      selectedList,
      selectFromMenu,
      list,
      activeTab,
      handleStartTask,
      handlePauseTask,
      handleRemoveTask,
      handleOpenFile,
      handlePlayMusic,
      handlePlayMusicNext,
      handlePlayMusicLater,
      handleShowMusicAddModal,
      handleSearch,
      handleOpenMusicDetail,
    })

    let clickTime = 0
    let clickIndex = -1
    const doubleClickPlay = index => {
      if (
        window.performance.now() - clickTime > 400 ||
      clickIndex !== index
      ) {
        clickTime = window.performance.now()
        clickIndex = index
        return
      }
      const task = list.value[index]
      if (task.isComplate) {
        handlePlayMusic(list.value.indexOf(task), true)
      } else if (task.status === downloadStatus.RUN || task.status === downloadStatus.WAITING) {
        void handlePauseTask(index, true)
      } else {
        void handleStartTask(index, true)
      }
      clickTime = 0
      clickIndex = -1
    }

    const handleListItemClick = (event, index) => {
      if (rightClickSelectedIndex.value > -1) return
      if (handleSelectData(index, event)) { clickIndex = -1; return }
      doubleClickPlay(index)
    }
    const handleListItemRightClick = (event, index) => {
      showMenu(event, list.value[index])
    }
    const handleMenuClick = (action) => {
      menuClick(action)
    }

    const handleListBtnClick = ({ action, index, event }) => {
      switch (action) {
        case 'play':
          handlePlayMusic(index, true)
          break
        case 'start':
          void handleStartTask(index, true)
          break
        case 'pause':
          void handlePauseTask(index, true)
          break
        case 'remove':
          void handleRemoveTask(index, true)
          break
        case 'file':
          void handleOpenFile(index)
          break
        case 'search':
          handleSearch(index)
          break
        case 'menu':
          showMenu(event, list.value[index])
          break
      }
    }

    const getName = (downloadInfo) => {
      return formatMusicName(appSetting['download.fileName'], downloadInfo.metadata.musicInfo.name, downloadInfo.metadata.musicInfo.singer)
    }
    const getTypeName = (quality) => {
      return quality == 'flac24bit' ? 'FLAC Hires' : quality?.toUpperCase()
    }
    return {
      handlePlayAll,
      listRef,
      list,
      downloadStatus,
      rightClickSelectedIndex,
      dom_listContent,
      tabs,
      activeTab,
      selectedList,
      isSelectionMode,
      startSelection,
      invertSelection,
      listItemHeight,
      playTaskId,
      isPlay,
      isBusy,
      handleRetryFailed,
      handleSelectAllData,
      toggleSelect,
      handleStartTask,
      handlePauseTask,
      handleRemoveTask,

      isShowListAdd,
      isShowListAddMultiple,
      selectedAddMusicInfo,

      removeAllSelect,

      menus,
      menuLocation,
      isShowItemMenu,

      handleListItemClick,
      handleListItemRightClick,
      handleMenuClick,
      handleListBtnClick,

      getName,
      getTypeName,
    }
  },
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';
@import '@renderer/assets/styles/listColumns.less';

.qualityColumn { width: 88px; flex: 0 0 88px; }
@container (max-width: 620px) {
  .qualityColumn { display: none; }
}

.download {
  container-type: inline-size;
  --download-inset: max(22px, calc((100cqi - 1240px) / 2));
  position: relative;
  overflow: hidden;
  height: 100%;
  display: flex;
  flex-flow: column nowrap;

  .actionColumn {
    width: 148px !important;
    flex: 0 0 148px !important;
  }
}
.paused i { animation-play-state: paused !important; }
.header {
  flex: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin: 10px var(--download-inset) 8px;
}
.settingsLink {
  margin-inline-start: auto;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid rgb(from var(--color-font) r g b / .09);
  background: rgb(from var(--color-content-background) r g b / .48);
  color: var(--color-font-label);
  font-size: 12px;
  text-decoration: none;
  transition: color .16s ease, background-color .16s ease, border-color .16s ease, transform .14s ease;
  &:hover, &:focus-visible { color: var(--color-primary); background: var(--color-primary-background-hover); border-color: var(--color-primary-alpha-700); outline: none; }
  &:active { transform: scale(.97); }
}
.tab { gap: clamp(10px, 2vw, 25px); font-variant-numeric: tabular-nums; }
.statusCell {
  min-width: 0;
  display: flex;
  align-items: center;
}
.statusPill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-width: 0;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 540;
  line-height: 1.3;
  color: var(--color-font-label);
  background: rgb(from var(--color-font) r g b / .055);
  box-shadow: inset 0 0 0 1px rgb(from var(--color-font) r g b / .06);
  svg {
    flex: none;
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
}
.statusText {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.statusPulse {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  animation: q-download-pulse 1.6s ease-in-out infinite;
}
.status_run {
  color: var(--color-primary-dark-200);
  background: var(--color-primary-alpha-900);
  box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .18);
}
.status_completed {
  color: var(--color-font);
  background: rgb(from var(--color-primary) r g b / .075);
  box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .14);
}
.status_error {
  color: color-mix(in srgb, #b45309 78%, var(--color-font));
  background: color-mix(in srgb, #d97706 11%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, #d97706 24%, transparent);
}
.status_pause, .status_waiting {
  color: var(--color-font-label);
  background: rgb(from var(--color-font) r g b / .045);
}
.qualityBadge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: .02em;
  color: var(--color-font-label);
  background: rgb(from var(--color-font) r g b / .05);
  box-shadow: inset 0 0 0 1px rgb(from var(--color-font) r g b / .07);
}
.rowArtwork {
  border-radius: 8px;
}
.downloadPanel .listContent .progress {
  flex: 0 0 20%;
  font-variant-numeric: tabular-nums;
  .progressInfo { display: flex; align-items: baseline; gap: 6px; font-size: 12px; }
  .speed { overflow: hidden; text-overflow: ellipsis; font-size: 11px; color: var(--color-font-label); }
  progress {
    display: block; width: 100%; max-width: 140px; height: 4px; margin-top: 5px; appearance: none;
    &::-webkit-progress-bar { background: rgb(from var(--color-font) r g b / .09); border-radius: 999px; }
    &::-webkit-progress-value { background: var(--color-primary); border-radius: 999px; transition: width .24s cubic-bezier(.22, 1, .36, 1); }
  }
}
.downloadPanel {
  position: relative;
  isolation: isolate;
  min-height: 0;
  margin-bottom: calc(@height-player + 14px);
  display: flex;
  flex-flow: column nowrap;
  flex: auto;
  font-size: 14px;
}
.downloadPanel::before {
  content: '';
  position: absolute;
  inset: 0 var(--download-inset);
  z-index: -1;
  pointer-events: none;
  border: 1px solid rgb(from var(--color-font) r g b / .08);
  border-radius: 18px;
  background: rgb(from var(--color-content-background) r g b / .46);
  box-shadow: 0 18px 44px rgba(34, 45, 48, .08), inset 0 1px 0 rgba(255, 255, 255, .5);
  backdrop-filter: blur(16px);
}
.downloadPanel > :not(.listContent) { margin-inline: var(--download-inset); }
.downloadPanel .thead {
  padding-inline: 0;
  padding-inline-end: 6px;
}
.listContent > :global(.scroll) { scrollbar-gutter: stable; }
.downloadPanel .downloadRows {
  position: relative;
  width: auto;
  margin-inline: var(--download-inset);
}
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

.listContent {
  min-height: 0;
  font-size: 14px;
  display: flex;
  flex-flow: column nowrap;
  flex: auto;
}

.noItem {
  position: relative;
  height: 100%;
  display: flex;
  flex-flow: column nowrap;
  justify-content: center;
  align-items: center;
  gap: 8px;
  color: var(--color-font-label);
  animation: q-download-empty-in .32s cubic-bezier(.22, 1, .36, 1);

  p {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
    color: var(--color-font);
  }

  span {
    font-size: 13px;
    max-width: 360px;
    padding: 0 18px;
    text-align: center;
    line-height: 1.6;
  }
}

.emptyIcon {
  width: 62px;
  height: 62px;
  margin-bottom: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 20px;
  color: var(--color-primary);
  background: rgb(from var(--color-primary) r g b / .1);
  box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .12);

  svg {
    width: 26px;
    height: 26px;
  }
}

@keyframes q-download-empty-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes q-download-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: .4; transform: scale(.82); }
}

@media (prefers-reduced-motion: reduce) {
  .noItem, .statusPulse { animation: none; }
  .settingsLink, .downloadPanel .listContent .progress progress::-webkit-progress-value { transition: none; }
}

@media (max-width: 980px) {
  .download { --download-inset: 12px; }
}

</style>

