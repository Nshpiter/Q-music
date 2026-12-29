<template>
  <section :class="$style.panel" @keydown.esc.stop="escape">
    <div :class="$style.form">
      <svg-icon name="search-2" />
      <input
        ref="input" v-model="query" class="ignore-esc" type="search" autocomplete="off"
        :placeholder="$t('list__search_in_list')" :aria-label="$t('list__search_in_list')"
        @keydown="onKey" @contextmenu.prevent="paste"
      >
      <span role="status">{{ loading ? $t('loading') : $t('list__count', { count: results.length }) }}</span>
      <button type="button" :aria-label="$t('btn_close')" :title="$t('btn_close')" @click="$emit('close')">
        <svg-icon name="delete" viewBox="0 0 212.982 212.982" />
      </button>
    </div>
    <base-virtualized-list
      v-if="results.length" ref="scroll" v-slot="{ item, index }" :list="results"
      key-name="id" :item-height="itemHeight" container-class="scroll"
    >
      <div :class="[$style.row, { [$style.selected]: index == selected, [$style.current]: isCurrentMusic(item) }]">
        <button
          type="button" :class="$style.play" :aria-label="$t('list__play') + ' ' + item.name + ' · ' + item.singer"
          @focus="selected = index" @click="act('play', index)"
        >
          <svg-icon name="play-outline" />
          <span :class="$style.track">
            <strong>{{ item.name }}</strong>
            <span>{{ item.singer }}<template v-if="item.meta.albumName"> · {{ item.meta.albumName }}</template></span>
          </span>
          <source-icon :source="item.source" :size="15" />
          <span :class="$style.time">{{ item.interval }}</span>
        </button>
        <button type="button" :class="$style.locate" :title="$t('list__locate')" :aria-label="$t('list__locate') + ' ' + item.name" @click="act('locate', index)">
          <svg-icon name="angle-right-solid" />
        </button>
      </div>
    </base-virtualized-list>
    <p v-else-if="!loading" :class="$style.empty" role="status">{{ $t(failed ? 'list__load_failed' : 'list__no_matches') }}</p>
  </section>
</template>

<script setup>
import { computed, ref, shallowRef, toRaw, watch } from '@common/utils/vueTools'
import { clipboardReadText } from '@common/utils/electron'
import SourceIcon from '@renderer/components/common/SourceIcon.vue'

const props = defineProps({
  text: { type: String, required: true },
  list: { type: Array, required: true },
  itemHeight: { type: Number, required: true },
  isCurrentMusic: { type: Function, required: true },
})
const emit = defineEmits(['action', 'close', 'update:text'])
const input = ref(null)
const scroll = ref(null)
const selected = ref(-1)
const results = shallowRef([])
const loading = ref(false)
const failed = ref(false)
const query = computed({ get: () => props.text, set: value => { emit('update:text', value) } })

watch([() => props.list, () => query.value.trim()], ([list, keyword], [, previousKeyword], onCleanup) => {
  // 播放时更新封面、时长也会刷新原歌单，同一次搜索不要卸载虚拟列表。
  const refreshing = keyword == previousKeyword && results.value.length > 0
  if (!refreshing) selected.value = -1
  failed.value = false
  loading.value = !!keyword && !refreshing
  const updateResults = matches => {
    const previousTrack = results.value[selected.value]
    if (previousTrack) selected.value = matches.findIndex(item => item.id == previousTrack.id && item.source == previousTrack.source)
    results.value = matches
  }
  if (!keyword) {
    updateResults(list)
    return
  }
  if (!refreshing) results.value = []
  // 每次输入、换歌单或离开页面都要丢弃之前的搜索，即使工作线程还没有返回。
  let cancelled = false
  const timer = setTimeout(async() => {
    try {
      const matches = await window.lx.worker.main.searchListMusic(toRaw(list), keyword)
      if (!cancelled) updateResults(matches)
    } catch {
      if (!cancelled) {
        failed.value = true
        updateResults([])
      }
    } finally {
      if (!cancelled) loading.value = false
    }
  }, 100)
  onCleanup(() => { cancelled = true; clearTimeout(timer) })
}, { immediate: true })

const focus = () => {
  input.value?.focus({ preventScroll: true })
  input.value?.select()
}
defineExpose({ focus })

const escape = event => {
  if (event.isComposing) return
  event.preventDefault()
  if (!query.value) emit('close')
  else {
    query.value = ''
    focus()
  }
}
const paste = () => {
  const text = clipboardReadText().trim().replace(/\s+/g, ' ')
  if (!text) return
  const field = input.value
  field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end')
  query.value = field.value
}
const act = (action, index) => {
  const track = results.value[index]
  if (!track || loading.value) return
  selected.value = index
  emit('action', action, track)
  if (action == 'play') input.value?.focus({ preventScroll: true })
}
const onKey = event => {
  if (event.isComposing || event.keyCode == 229) return
  const count = results.value.length
  if (!count) return
  if (event.key == 'Enter') {
    event.preventDefault()
    if (!event.repeat) act(event.shiftKey ? 'locate' : 'play', Math.max(selected.value, 0))
    return
  }
  if (event.key != 'ArrowDown' && event.key != 'ArrowUp') return
  event.preventDefault()
  const direction = event.key == 'ArrowDown' ? 1 : -1
  selected.value = selected.value < 0 ? (direction > 0 ? 0 : count - 1) : (selected.value + direction + count) % count
  const top = selected.value * props.itemHeight
  const box = scroll.value?.$el
  if (!box) return
  if (top < box.scrollTop) box.scrollTop = top
  else if (top + props.itemHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + props.itemHeight - box.clientHeight
}
</script>

<style lang="less" module>
.panel {
  position: absolute;
  inset: 0 0 10px;
  display: flex;
  flex-direction: column;
  min-width: 0;
  color: var(--color-font);
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    border: 0;
    background: transparent;
    color: inherit;
    padding: 0;
    cursor: pointer;
    border-radius: 8px;
    &:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
  }
  svg { flex: none; width: 15px; height: 15px; }
}
.form {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  height: 46px;
  padding: 0 12px 0 18px;
  border-bottom: 1px solid var(--q-panel-border);
  color: var(--color-font-label);
  font-size: 12px;
  input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--color-font);
    font-size: 14px;
  }
  button { width: 30px; height: 30px; &:hover { background: var(--color-primary-background-hover); } }
  &:focus-within { border-bottom-color: var(--color-primary); }
}
.row {
  display: flex;
  align-items: center;
  height: calc(100% - 4px);
  margin: 2px 8px;
  padding: 0 5px 0 10px;
  border-radius: 8px;
  &:hover, &.selected { background: var(--color-primary-background-hover); }
  &.current { color: var(--color-primary); }
  .play { flex: 1; height: 100%; min-width: 0; padding: 0 5px; text-align: left; }
  .locate { width: 32px; height: 32px; opacity: .7; &:hover { opacity: 1; background: var(--color-primary-alpha-900); } }
}
.track {
  flex: 1;
  min-width: 0;
  strong, span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  strong { font-size: 13px; font-weight: 550; }
  span { margin-top: 3px; font-size: 11px; color: var(--color-font-label); }
}
.time { color: var(--color-font-label); font-size: 12px; font-variant-numeric: tabular-nums; }
.empty { margin: auto; color: var(--color-font-label); font-size: 13px; }
</style>
