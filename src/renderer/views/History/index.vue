<template>
  <section :class="$style.page">
    <div :class="$style.panel">
      <header :class="$style.header">
        <h2>{{ $t('play_history_title') }} <small v-if="!loading">{{ sortedRows.length }}</small></h2>
        <div v-if="entries.length" ref="orderRef" :class="$style.order" role="group" ignore-tip :aria-label="$t('play_history_title')">
          <span
            v-show="orderIndicator.width > 0"
            :class="[$style.orderIndicator, { [$style.orderReady]: orderReady }]"
            :style="{ width: `${orderIndicator.width}px`, transform: `translateX(${orderIndicator.left}px)` }"
            aria-hidden="true"
          />
          <button v-for="tab in historyViews" :key="tab" type="button" :aria-pressed="view == tab" @click="view = tab">{{ $t(tab) }}</button>
        </div>
        <div :class="$style.headerActions">
          <button v-if="entries.length || searching" ref="searchButton" type="button" :class="$style.searchButton" :aria-label="$t('play_history_search')" :title="$t('play_history_search')" :aria-expanded="searching" @click="toggleSearch"><svg-icon name="search-2" /></button>
          <base-btn :class="$style.playAll" :disabled="!rows.length || busy || loading" @click="playAll"><svg-icon name="play" />{{ $t(hasFilter ? 'play_history_play_matches' : 'list__play_all') }}</base-btn>
          <base-btn v-if="!searching && offline" outline :disabled="busy || scanning" @click="refreshOffline">{{ $t('play_history_check_files') }}</base-btn>
          <base-btn v-else-if="!searching && (recent || unplayed)" outline :disabled="!rows.length || busy || loading" @click="clear">{{ $t(unplayed ? 'play_history_clear_unplayed' : 'play_history_clear') }}</base-btn>
        </div>
      </header>
      <transition
        :enter-active-class="$style.searchEnterActive"
        :leave-active-class="$style.searchLeaveActive"
        :enter-from-class="$style.searchHidden"
        :leave-to-class="$style.searchHidden"
      >
        <div v-if="searching" :class="$style.searchBar">
          <div :class="$style.searchFieldWrap">
            <svg-icon name="search-2" :class="$style.searchFieldIcon" />
            <input ref="searchInput" v-model="query" type="search" :aria-label="$t('play_history_search')" :placeholder="$t('play_queue__search_hint')" @keydown.esc.stop.prevent="!$event.isComposing && toggleSearch()">
          </div>
          <span :class="$style.searchCount" role="status">{{ $t('play_queue__songs', { num: rows.length }) }}</span>
        </div>
      </transition>
      <div v-if="error" :class="$style.error" role="alert"><span>{{ error }}</span><base-btn v-if="!entries.length" min :disabled="loading" @click="load">{{ $t('search__retry') }}</base-btn></div>
      <base-virtualized-list v-if="rows.length" :key="view" ref="listRef" :list="rows" :item-height="listItemHeight" key-name="key" container-class="scroll" :content-class="$style.historyRows" :class="$style.list">
        <template #default="{ item }: { item: HistoryRow }">
          <div
            :class="[$style.row, { [$style.playing]: isCurrentTrack(item), [$style.selected]: menuTrackKey == item.key }]"
            @contextmenu.prevent="openMenu($event, item.track)"
          >
            <span v-if="isCurrentTrack(item)" class="list-eq" :class="[$style.rank, { [$style.paused]: !isPlay }]" aria-hidden="true"><i /><i /><i /></span>
            <span v-else-if="ranked" :class="[$style.rank, { [$style.rankTop]: item.rank <= 3 }]">{{ item.rank }}</span>
            <span v-else :class="$style.rank" aria-hidden="true" />
            <button type="button" :class="$style.track" :disabled="busy" @click="playAt(item.key)">
              <TrackArtwork :music="item.playback" :class="$style.cover">
                <source-icon v-if="item.track.source != 'local'" :source="item.track.source" :size="20" />
                <svg-icon v-else name="music" />
              </TrackArtwork>
              <span :class="$style.trackCopy">
                <strong>{{ item.track.name }}</strong>
                <span>{{ item.track.singer }}<template v-if="item.track.singer"> · </template>{{ $t(item.track.source == 'local' ? 'play_history_local' : `source_${item.track.source}`) }}</span>
              </span>
            </button>
            <div v-if="ranked" :class="$style.count">
              <span>{{ $t('play_history_count', { count: item.playCount }) }}</span>
              <div :class="$style.meter" aria-hidden="true"><i :style="{ width: (item.playCount / sortedRows[0].playCount) * 100 + '%' }" /></div>
            </div>
            <template v-else>
              <button v-if="item.failedAt != null" type="button" :class="$style.unplayed" :title="$t('search__retry')" :aria-label="`${$t('search__retry')} ${item.track.name}`" :disabled="busy" @click="playAt(item.key)">
                <svg-icon name="refresh" />{{ $t('play_history_unplayed') }}
              </button>
              <span v-if="offline && item.track.source != 'local'" :class="$style.fileKind">{{ $t('play_history_downloaded') }}</span>
              <time :datetime="new Date(historyTime(item)).toISOString()" :title="new Date(historyTime(item)).toLocaleString()"><span>{{ dayLabel(historyTime(item)) }}</span><span>{{ clock.format(historyTime(item)) }}</span></time>
            </template>
            <div :class="$style.rowActions">
              <button type="button" :class="$style.rowBtn" :aria-label="$t('more')" :disabled="busy" @click.stop="openMenu($event, item.track)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" /><circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none" /></svg>
              </button>
              <button type="button" :class="[$style.rowBtn, $style.remove]" :aria-label="removeLabel(item.track)" :disabled="busy" @click.stop="remove(item.track)"><svg-icon name="close" viewBox="0 0 24 24" /></button>
            </div>
          </div>
        </template>
      </base-virtualized-list>
      <div v-else-if="loading || !error" :class="$style.empty" role="status" :aria-busy="loading">
        <div :class="$style.emptyIcon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></svg>
        </div>
        <p>{{ $t(emptyLabel) }}</p>
      </div>
      <transition :enter-active-class="$style.searchEnterActive" :leave-active-class="$style.searchLeaveActive" :enter-from-class="$style.searchHidden" :leave-to-class="$style.searchHidden">
        <div v-if="lastRemoval" :class="$style.undoBar" role="status">
          <span>{{ $t('play_history_removed', { name: lastRemoval?.name ?? '' }) }}</span>
          <button type="button" :disabled="busy" @click="undoRemoval">{{ $t('play_history_undo') }}</button>
        </div>
      </transition>
    </div>
    <common-list-add-modal v-model:show="isShowListAdd" :music-info="selectedAddMusicInfo" teleport="#view" />
    <base-menu v-model="isShowItemMenu" :menus="menus" :xy="menuLocation" item-name="name" @menu-click="handleMenuClick" />
  </section>
</template>
<script setup lang="ts">
import { ref, shallowRef, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from '@common/utils/vueTools'
import { useRouter } from '@common/utils/vueRouter'
import { LIST_IDS } from '@common/constants'
import { clipboardWriteText, openUrl } from '@common/utils/electron'
import { playHistory } from '@renderer/core/playHistory'
import { findOfflineTracks } from '@renderer/core/offlineHistory'
import { getDownloadList } from '@renderer/store/download/action'
import { downloadList } from '@renderer/store/download/state'
import { historyRows, historyTime, historyViews, type HistoryView, type HistoryEntry } from '@common/utils/playHistory'
import { matchesTrackSearch, trackSearchTerms } from '@common/utils/trackSearch'
import { playFromPage, playAllFromPage } from '@renderer/core/player/selection'
import { addTempPlayList } from '@renderer/store/player/action'
import { isPlay, playMusicInfo } from '@renderer/store/player/state'
import { addDislikeInfo, hasDislike } from '@renderer/core/dislikeList'
import { playNext } from '@renderer/core/player'
import { isFullscreen } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import { formatMusicName, getFontSizeWithScreen, toOldMusicInfo } from '@renderer/utils'
import musicSdk from '@renderer/utils/musicSdk'
import { buildSongMenus } from '@renderer/utils/songMenu'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@root/lang'
import SourceIcon from '@renderer/components/common/SourceIcon.vue'
import TrackArtwork from '@renderer/components/common/TrackArtwork.vue'
const t = useI18n()
const router = useRouter()
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const dayLabel = (timestamp: number) => {
  const date = new Date(timestamp)
  const today = new Date()
  if (date.toDateString() == today.toDateString()) return t('play_history_today')
  today.setDate(today.getDate() - 1)
  return date.toDateString() == today.toDateString() ? t('play_history_yesterday') : date.toLocaleDateString()
}
const listItemHeight = computed(() => Math.max(50, Math.ceil((isFullscreen.value ? getFontSizeWithScreen() : appSetting['common.fontSize']) * 3.15)))
const entries = ref(playHistory.snapshot().entries)
const view = ref<HistoryView>('play_history_recent')
const recent = computed(() => view.value == 'play_history_recent')
const unplayed = computed(() => view.value == 'play_history_unplayed')
const ranked = computed(() => view.value == 'play_history_rank')
const offline = computed(() => view.value == 'play_history_offline')
const isShowItemMenu = ref(false)
const offlineTracks = shallowRef(new Map<string, LX.Music.MusicInfoLocal>())
const scanning = ref(false)
const scanRevision = ref(0)
const refreshOffline = () => { if (offline.value) scanRevision.value++ }
watch([
  offline, entries, scanRevision,
  () => offline.value ? downloadList.filter(task => task.isComplate && task.status == 'completed') : null,
  () => offline.value && appSetting['download.savePath'],
], async(_, __, onCleanup) => {
  if (!offline.value || !entries.value.length) {
    scanning.value = false
    offlineTracks.value = new Map()
    return
  }
  const controller = new AbortController()
  onCleanup(() => { controller.abort() })
  scanning.value = true
  try {
    const tasks = await getDownloadList().catch(() => [])
    if (controller.signal.aborted) return
    const tracks = await findOfflineTracks(playHistory.snapshot().entries, tasks, appSetting['player.playQuality'], controller.signal)
    if (!controller.signal.aborted) offlineTracks.value = tracks
  } finally {
    if (!controller.signal.aborted) scanning.value = false
  }
})
type HistoryRow = HistoryEntry<LX.Music.MusicInfo> & { key: string, rank: number, playback: LX.Music.MusicInfo }
const searching = ref(false)
const query = ref('')
const searchButton = ref<HTMLButtonElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)
const listRef = ref<{ scrollTo: (position: number) => void, getScrollTop: () => number } | null>(null)
let previousScroll = 0
const toggleSearch = async() => {
  if (searching.value) {
    searching.value = false
    query.value = ''
    await nextTick()
    listRef.value?.scrollTo(previousScroll)
    searchButton.value?.focus()
  } else {
    previousScroll = listRef.value?.getScrollTop() ?? 0
    searching.value = true
    await nextTick()
    searchInput.value?.focus()
  }
}
const orderRef = ref<HTMLElement | null>(null)
const orderIndicator = reactive({ left: 0, width: 0 })
const orderReady = ref(false)
const isCurrentTrack = ({ track, failedAt }: HistoryRow) => {
  if (failedAt != null) return false
  const current = playMusicInfo.musicInfo
  const song = current && ('progress' in current ? current.metadata.musicInfo : current.source == 'local' ? current.offlineOrigin ?? current : current)
  return song?.id == track.id && song?.source == track.source
}
const updateOrderIndicator = () => {
  const root = orderRef.value
  const active = root?.querySelector<HTMLElement>('button[aria-pressed="true"]')
  if (!root || !active) { orderIndicator.width = 0; return }
  // 在按钮按压缩放期间也按布局尺寸定位。
  orderIndicator.left = active.offsetLeft
  orderIndicator.width = active.offsetWidth
}
watch([view, () => entries.value.length], () => {
  if (!entries.value.length) view.value = 'play_history_recent'
  void nextTick(updateOrderIndicator)
}, { flush: 'post' })
const sortedRows = computed<HistoryRow[]>(() => {
  const list = historyRows(entries.value, view.value)
  const result: HistoryRow[] = []
  const seen = new Set<string>()
  for (const entry of list) {
    const key = `${entry.track.source}:${entry.track.id}`
    const playback = offline.value ? offlineTracks.value.get(key) : entry.track
    if (!playback || (offline.value && seen.has(playback.id))) continue
    if (offline.value) seen.add(playback.id)
    result.push({ ...entry, key, rank: result.length + 1, playback })
  }
  return result
})
const terms = computed(() => trackSearchTerms(query.value))
const hasFilter = computed(() => terms.value.length > 0)
const rows = computed(() => hasFilter.value ? sortedRows.value.filter(row => matchesTrackSearch(row.track, terms.value)) : sortedRows.value)
watch(query, () => { if (searching.value) listRef.value?.scrollTo(0) }, { flush: 'post' })
watch(view, () => { previousScroll = 0; isShowItemMenu.value = false })
const error = ref('')
const busy = ref(false)
const loadingHistory = ref(!entries.value.length)
const loading = computed(() => loadingHistory.value || (offline.value && scanning.value && !sortedRows.value.length))
const emptyLabel = computed(() => {
  if (loading.value) return 'list__loading'
  if (hasFilter.value) return 'play_history_no_matches'
  if (!entries.value.length) return 'play_history_empty'
  if (offline.value) return 'play_history_offline_empty'
  if (view.value == 'play_history_rediscover') return 'play_history_rediscover_empty'
  return ranked.value ? 'play_history_rank_empty' : 'play_history_unplayed_empty'
})
const unsubscribe = playHistory.subscribe(() => { entries.value = playHistory.snapshot().entries })
let resizeObserver: ResizeObserver | undefined
let readyFrame = 0
onBeforeUnmount(() => {
  unsubscribe()
  window.removeEventListener('focus', refreshOffline)
  resizeObserver?.disconnect()
  window.cancelAnimationFrame(readyFrame)
})
const load = async() => {
  loadingHistory.value = true
  error.value = ''
  try { await playHistory.load() } catch { error.value = t('play_history_failed') } finally { loadingHistory.value = false }
}
onMounted(() => {
  window.addEventListener('focus', refreshOffline)
  void load()
  updateOrderIndicator()
  readyFrame = window.requestAnimationFrame(() => { orderReady.value = true })
  if (typeof ResizeObserver != 'undefined') {
    resizeObserver = new ResizeObserver(updateOrderIndicator)
    if (orderRef.value) resizeObserver.observe(orderRef.value)
  }
})
watch(orderRef, el => {
  resizeObserver?.disconnect()
  if (el && resizeObserver) resizeObserver.observe(el)
  void nextTick(updateOrderIndicator)
})
const run = async(action: () => Promise<void>) => {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch { error.value = t('play_history_failed') } finally { busy.value = false }
}
const playAt = async(key: string) => run(async() => {
  const list = rows.value
  const index = list.findIndex(row => row.key == key)
  if (index >= 0) await playFromPage(offline.value ? 'play-history-offline' : 'play-history', list.map(item => item.playback), index, offline.value)
})
const playAll = async() => run(async() => playAllFromPage(offline.value ? 'play-history-offline' : 'play-history', rows.value.map(item => item.playback), offline.value))
const lastRemoval = shallowRef<{ name: string, restore: () => Promise<void> } | null>(null)
watch(lastRemoval, (removal, _, onCleanup) => {
  if (!removal) return
  const timer = window.setTimeout(() => { lastRemoval.value = null }, 6000)
  onCleanup(() => { window.clearTimeout(timer) })
})
const removeLabel = (track: LX.Music.MusicInfo) => unplayed.value
  ? t('play_history_dismiss_failure') + ': ' + track.name
  : t('play_history_remove', { name: track.name })
const remove = async(track: LX.Music.MusicInfo) => run(async() => {
  const restore = await playHistory.remove(track, unplayed.value)
  if (restore) lastRemoval.value = { name: track.name, restore }
})
const undoRemoval = async() => run(async() => {
  await lastRemoval.value?.restore()
  lastRemoval.value = null
})
const clear = async() => run(async() => {
  if (searching.value || (!recent.value && !unplayed.value)) return
  const failuresOnly = unplayed.value
  if (!await dialog.confirm({
    message: t(failuresOnly ? 'play_history_clear_unplayed_confirm' : 'play_history_clear_confirm'),
    confirmButtonText: t(failuresOnly ? 'play_history_clear_unplayed' : 'play_history_clear'),
    cancelButtonText: t('btn_cancel'),
  })) return
  if (failuresOnly) await playHistory.clearUnplayed()
  else await playHistory.clear()
  lastRemoval.value = null
})
const isShowListAdd = ref(false)
const selectedAddMusicInfo = ref<LX.Music.MusicInfo | null>(null)
const menuTrack = ref<LX.Music.MusicInfo | null>(null)
const menuLocation = reactive({ x: 0, y: 0 })
const menuTrackKey = computed(() => isShowItemMenu.value && menuTrack.value ? `${menuTrack.value.source}:${menuTrack.value.id}` : '')
const menus = computed(() => {
  const track = menuTrack.value
  return buildSongMenus({
    t,
    hasSelection: false,
    control: {
      play: true,
      playNext: true,
      playLater: true,
      addTo: true,
      download: false,
      copyName: true,
      search: true,
      sourceDetail: !!track && track.source != 'local' && !!musicSdk[track.source]?.getMusicDetailPageUrl,
      dislike: !!track && !hasDislike(track),
      remove: true,
    },
    includeDownload: false,
    includeCopyName: true,
    includeRemove: true,
  }).map(item => item.action == 'remove' && unplayed.value ? { ...item, name: t('play_history_dismiss_failure') } : item)
})
const openMenu = (event: MouseEvent, track: LX.Music.MusicInfo) => {
  menuTrack.value = track
  if (event.pageX || event.pageY) {
    menuLocation.x = event.pageX
    menuLocation.y = event.pageY
  } else if (event.currentTarget instanceof Element) {
    const rect = event.currentTarget.getBoundingClientRect()
    menuLocation.x = rect.right
    menuLocation.y = rect.bottom
  }
  void nextTick(() => { isShowItemMenu.value = true })
}
const handleMenuClick = async(action: { action?: string } | null) => {
  const track = menuTrack.value
  isShowItemMenu.value = false
  if (!action || !track) return
  switch (action.action) {
    case 'play':
      await playAt(`${track.source}:${track.id}`)
      break
    case 'playNext':
    case 'playLater': {
      const musicInfo = offline.value ? offlineTracks.value.get(`${track.source}:${track.id}`) : track
      if (musicInfo) addTempPlayList([{ listId: LIST_IDS.PLAY_LATER, musicInfo, isTop: action.action == 'playNext' }])
      break
    }
    case 'addTo':
      selectedAddMusicInfo.value = track
      void nextTick(() => { isShowListAdd.value = true })
      break
    case 'copyName':
      clipboardWriteText(formatMusicName(appSetting['download.fileName'], track.name, track.singer))
      break
    case 'search':
      void router.push({ path: '/search', query: { text: `${track.name} ${track.singer}` } })
      break
    case 'sourceDetail':
      if (track.source != 'local') {
        const url = musicSdk[track.source]?.getMusicDetailPageUrl?.(toOldMusicInfo(track))
        if (url) void openUrl(url)
      }
      break
    case 'dislike': {
      const confirm = await dialog.confirm({
        message: track.singer ? t('lists__dislike_music_singer_tip', { name: track.name, singer: track.singer }) : t('lists__dislike_music_tip', { name: track.name }),
        cancelButtonText: t('cancel_button_text_2'),
        confirmButtonText: t('confirm_button_text'),
      })
      if (!confirm) return
      await addDislikeInfo([{ name: track.name, singer: track.singer }])
      if (hasDislike(playMusicInfo.musicInfo)) void playNext(true)
      break
    }
    case 'remove':
      await remove(track)
      break
  }
}
</script>
<style module lang="less">
@import '@renderer/assets/styles/layout.less';
.page { height: 100%; display: flex; flex-direction: column; box-sizing: border-box; padding-block: 14px calc(@height-player + 16px); }
.panel {
  --history-inset: max(20px, calc((100% - 1240px) / 2));
  container-type: inline-size;
  position: relative;
  isolation: isolate;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.panel::before {
  content: '';
  position: absolute;
  inset: 0 var(--history-inset);
  pointer-events: none;
  z-index: -1;
  border-radius: 20px;
  border: 1px solid rgb(from var(--color-font) r g b / .08);
  background: rgb(from var(--color-content-background) r g b / .5);
  box-shadow: 0 18px 44px rgba(34, 45, 48, .08), inset 0 1px 0 rgba(255, 255, 255, .56);
  backdrop-filter: blur(16px) saturate(1.1);
}
.panel > :not(.list) { margin-inline: var(--history-inset); }
.header { display: flex; align-items: center; gap: 14px; padding: 16px 22px 14px; flex-wrap: wrap; border-bottom: 1px solid rgb(from var(--color-font) r g b / .07); }
.header h2 { flex: 1; min-width: 140px; font-size: 19px; font-weight: 660; display: flex; align-items: center; gap: 10px; }
.header small { min-width: 24px; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 600; font-variant-numeric: tabular-nums; text-align: center; color: var(--color-primary-dark-200); background: var(--color-primary-alpha-900); box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .12); }
.headerActions { display: flex; align-items: center; gap: 8px; }
@container (max-width: 850px) {
  .panel .header { gap: 10px; padding: 12px 18px; }
  .header .order { order: 1; flex-basis: 100%; }
  .header .order button { flex: 1; }
}
.searchButton {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--color-font);
  cursor: pointer;
  transition: background-color .16s ease, color .16s ease, transform .14s ease;
  svg { width: 16px; height: 16px; }
  &:hover, &[aria-expanded=true] { background: var(--color-primary-background-hover); color: var(--color-primary); }
  &:active { transform: scale(.94); }
  &:focus-visible { outline: 2px solid var(--color-primary); }
}
.searchBar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 20px;
  border-bottom: 1px solid rgb(from var(--color-font) r g b / .07);
  background: rgb(from var(--color-main-background) r g b / .32);
}
.searchFieldWrap {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  input {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 12px 0 34px;
    border: 1px solid var(--q-outline);
    border-radius: 11px;
    background: var(--q-surface-soft);
    color: var(--color-font);
    font: inherit;
    font-size: 13px;
    transition: border-color @transition-fast, background-color @transition-fast, box-shadow @transition-fast;
    &:focus {
      outline: none;
      border-color: var(--color-primary);
      background: var(--q-surface-strong);
      box-shadow: 0 0 0 3px var(--color-primary-alpha-900);
    }
  }
}
.searchFieldIcon {
  position: absolute;
  left: 11px;
  width: 14px;
  height: 14px;
  color: var(--color-font-label);
  pointer-events: none;
}
.searchCount {
  flex: none;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--color-primary-alpha-900);
  color: var(--color-primary-dark-200);
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.searchEnterActive {
  transition: opacity .2s ease, transform .24s cubic-bezier(.22, 1, .36, 1);
}
.searchLeaveActive {
  pointer-events: none;
  transition: opacity .14s ease, transform .16s cubic-bezier(.4, 0, 1, 1);
}
.searchHidden {
  opacity: 0;
  transform: translateY(-6px);
}
.playAll { display: flex; align-items: center; gap: 6px; svg { width: 14px; height: 14px; } }
.error { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 12px 16px; margin: 12px 16px 0; border: 1px solid var(--q-outline); border-radius: 12px; line-height: 1.5; }
.list { flex: 1; min-height: 0; padding-block: 6px; box-sizing: border-box; }
.historyRows { position: relative; margin-inline: calc(var(--history-inset) + 8px); }
.undoBar {
  position: absolute;
  bottom: 14px;
  align-self: center;
  display: flex;
  align-items: center;
  gap: 14px;
  z-index: 1;
  box-sizing: border-box;
  max-width: min(440px, 85%);
  padding: 5px 6px 5px 16px;
  border: 1px solid var(--q-outline);
  border-radius: 14px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, .14);
  background: rgb(from var(--color-content-background) r g b / 1);
  color: var(--color-font);
  font-size: 13px;
  span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  button {
    flex: none;
    border: 0;
    border-radius: 9px;
    padding: 8px 12px;
    cursor: pointer;
    background: var(--color-primary-alpha-900);
    color: var(--color-primary-dark-200);
    font-weight: 600;
    &:hover:not(:disabled) { background: var(--color-primary-alpha-800); }
    &:focus-visible { outline: 2px solid var(--color-primary); }
    &:disabled { opacity: .5; cursor: default; }
  }
}
.fileKind { flex: none; font-size: 11.5px; font-weight: 560; color: var(--color-primary-dark-200); }
.order {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 12px;
  background: rgb(from var(--color-font) r g b / .045);
  box-shadow: inset 0 0 0 1px rgb(from var(--color-font) r g b / .07);
  button {
    position: relative;
    z-index: 1;
    border: 0;
    border-radius: 9px;
    padding: 5px 12px;
    white-space: nowrap;
    color: var(--color-font-label);
    background: transparent;
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: color .18s ease, transform .14s ease;
    &:hover { color: var(--color-font); }
    &:active { transform: scale(.96); }
    &[aria-pressed=true] { color: var(--color-primary-dark-200); font-weight: 640; }
    &:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }
  }
}
.orderIndicator {
  position: absolute;
  left: 0;
  top: 3px;
  bottom: 3px;
  border-radius: 9px;
  background: rgb(from var(--color-content-background) r g b / .94);
  box-shadow: 0 2px 6px rgba(0, 0, 0, .06), inset 0 0 0 1px rgb(from var(--color-font) r g b / .07);
  pointer-events: none;
}
.orderReady { transition: transform .28s cubic-bezier(.22, 1, .36, 1), width .28s cubic-bezier(.22, 1, .36, 1); }
.rank { flex: none; min-width: 2.2ch; color: var(--color-font-label); text-align: right; font-variant-numeric: tabular-nums; font-size: 13px; }
.rankTop { color: var(--color-primary); font-weight: 700; }
.count { width: clamp(68px, 10vw, 132px); display: grid; gap: 5px; text-align: right; font-size: 11.5px; color: var(--color-font-label); font-variant-numeric: tabular-nums; }
.meter { height: 4px; overflow: hidden; border-radius: 999px; background: rgb(from var(--color-font) r g b / .08); }
.meter i { display: block; height: 100%; min-width: 2px; border-radius: inherit; background: var(--color-primary); transition: width .36s cubic-bezier(.22, 1, .36, 1); }
.row {
  display: flex;
  align-items: center;
  box-sizing: border-box;
  height: calc(100% - 4px);
  margin: 2px 8px;
  gap: 10px;
  padding: 0 10px;
  border-radius: 12px;
  box-shadow: inset 0 -1px 0 rgb(from var(--color-font) r g b / .045);
  transition: background-color .16s ease, box-shadow .16s ease;
  &:hover, &:focus-within { background: rgb(from var(--color-font) r g b / .038); box-shadow: none; }
  &.selected {
    background-color: var(--color-primary-background-hover);
    box-shadow: none;
  }
  &.playing {
    background: var(--color-primary-alpha-900);
    box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .12);
    .trackCopy strong { color: var(--color-primary-font-active); font-weight: 660; }
  }
  &.playing.selected {
    background-color: var(--color-primary-alpha-700);
  }
}
.paused i { animation-play-state: paused !important; }
@media (prefers-reduced-motion: reduce) { .row, .orderReady, .order button, .meter i, .row .unplayed, .rowBtn, .searchEnterActive, .searchLeaveActive { transition: none; } }
.row button { overflow: hidden; color: inherit; border: 0; background: transparent; cursor: pointer; border-radius: 8px; &:disabled { opacity: .4; cursor: default; } &:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; } }
.track { flex: 1; min-width: 0; align-self: stretch; padding: 4px 6px; text-align: left; display: flex; align-items: center; gap: 11px; }
.cover { --track-artwork-size: 36px; --track-artwork-radius: 9px; svg { width: 18px; height: 18px; } }
.trackCopy { min-width: 0; display: flex; flex-direction: column; gap: 3px; strong, > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } strong { font-weight: 600; font-size: 13.5px; } > span { font-size: 11.5px; color: var(--color-font-label); } }
.row .unplayed {
  flex: none;
  display: inline-flex;
  gap: 5px;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  background: var(--color-primary-alpha-900);
  box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .18);
  color: var(--color-primary-dark-200);
  font-size: 11.5px;
  font-weight: 560;
  transition: background-color .16s ease, box-shadow .16s ease, transform .14s ease;
  svg { width: 12px; height: 12px; }
  &:hover:not(:disabled), &:focus-visible:not(:disabled) { background: var(--color-primary-alpha-800); box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .3); }
  &:active:not(:disabled) { transform: scale(.96); }
}
.row time { flex: none; min-width: 68px; display: flex; flex-direction: column; gap: 2.5px; text-align: right; font-size: 11px; font-variant-numeric: tabular-nums; color: var(--color-font-label); }
.rowActions { flex: none; display: inline-flex; align-items: center; gap: 3px; }
.rowBtn {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: color-mix(in srgb, var(--color-font) 80%, transparent);
  transition: color .16s ease, background-color .16s ease, transform .14s ease, opacity .15s ease;
  svg { width: 16px; height: 16px; fill: currentColor; }
  &:hover:not(:disabled), &:focus-visible:not(:disabled) { color: var(--color-font); background: var(--q-icon-btn-hover-bg); }
  &:active:not(:disabled) { background: var(--color-button-background-active); transform: scale(.92); }
}
.remove { opacity: .65; &:hover:not(:disabled), &:focus-visible:not(:disabled) { opacity: 1; } }
.empty { flex: 1; min-height: 180px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 24px; color: var(--color-font-label); text-align: center; line-height: 1.6; }
.emptyIcon { width: 58px; height: 58px; display: flex; align-items: center; justify-content: center; border-radius: 18px; color: var(--color-primary); background: rgb(from var(--color-primary) r g b / .1); box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .12); svg { width: 28px; height: 28px; } }
</style>
