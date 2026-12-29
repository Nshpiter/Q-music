import { ref, nextTick, watch, onBeforeUnmount } from '@common/utils/vueTools'
import { isShowPlayerDetail } from '@renderer/store/player/state'

export default ({ props, list, setSelectedIndex, handlePlayMusic, listRef }) => {
  const isShowSearchBar = ref(false)
  const searchPanel = ref(null)
  const searchButton = ref(null)
  const searchText = ref('')
  let highlightTimer

  const handleShowSearchBar = ({ event } = {}) => {
    if (isShowPlayerDetail.value || document.querySelector('[data-modal-container]') || window.lx.isEditingHotKey) return
    event?.preventDefault()
    isShowSearchBar.value = true
    nextTick(() => searchPanel.value?.focus())
  }

  const hideSearch = () => {
    isShowSearchBar.value = false
    nextTick(() => searchButton.value?.focus({ preventScroll: true }))
  }

  const handleMusicSearchAction = (action, track) => {
    // 搜索结果是工作线程返回的副本，播放和定位一律按原歌单的最新顺序执行。
    const index = list.value.findIndex(item => item.id == track.id && item.source == track.source)
    if (index < 0) return
    if (action == 'play') {
      handlePlayMusic(index)
      return
    }
    if (action != 'locate') return
    hideSearch()
    listRef.value?.scrollToIndex(index, -150, true)
    setSelectedIndex(index)
    clearTimeout(highlightTimer)
    highlightTimer = setTimeout(() => setSelectedIndex(-1), 900)
  }

  watch(() => props.listId, () => {
    searchText.value = ''
    isShowSearchBar.value = false
  })
  watch(list, () => {
    clearTimeout(highlightTimer)
    setSelectedIndex(-1)
  })
  window.key_event.on('key_mod+f_down', handleShowSearchBar)
  onBeforeUnmount(() => {
    clearTimeout(highlightTimer)
    window.key_event.off('key_mod+f_down', handleShowSearchBar)
  })

  return { isShowSearchBar, searchPanel, searchButton, searchText, handleShowSearchBar, hideSearch, handleMusicSearchAction }
}
