<template>
  <teleport to="#root">
    <section ref="menuRef" :class="[$style.container, { [$style.dark]: dark }]" :style="menuStyle" role="dialog" :aria-label="$t('player_favorite_title')" :aria-busy="busy" @click.stop>
      <header :class="$style.header">
        <div><strong>{{ $t('player_favorite_title') }}</strong><p :title="`${musicInfo.name} · ${musicInfo.singer}`">{{ musicInfo.name }} · {{ musicInfo.singer }}</p></div>
        <button type="button" :class="$style.close" :disabled="busy" :aria-label="$t('btn_close')" @click="close()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
        </button>
      </header>
      <QQFavoriteTarget :music-info="musicInfo" compact :disabled="localBusy" @busy="cloudBusy = $event" />
      <h3 :class="$style.label">{{ $t('favorite_local_section') }}</h3>
      <button type="button" :class="[$style.local, { [$style.localLoved]: localFavorite }]" :disabled="busy || localFavorite == null" @click="toggleLocal">
        <span :class="$style.heartTile" aria-hidden="true">
          <svg viewBox="0 0 24 24" :class="{ [$style.loved]: localFavorite }"><path d="M12 20s-7-4.2-7-9a4 4 0 0 1 7-2.7A4 4 0 0 1 19 11c0 4.8-7 9-7 9z" /></svg>
        </span>
        <span><strong>{{ $t('player_favorite_local') }}</strong><small>{{ $t(localFavorite ? 'player_favorite_local_remove' : 'player_favorite_local_add') }}</small></span>
        <span v-if="localFavorite" :class="$style.check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7" /></svg></span>
      </button>
      <p v-if="localMessage" :class="$style.message" role="status">{{ $t(localMessage) }}</p>
      <button type="button" :class="$style.more" :disabled="busy" @click="$emit('more')">
        <span>{{ $t('player_favorite_more') }}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
      </button>
    </section>
  </teleport>
</template>

<script setup>
import useMenuOutsideClick from '@renderer/utils/compositions/useMenuOutsideClick'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from '@common/utils/vueTools'
import { checkListExistMusic, addListMusics, removeListMusics } from '@renderer/store/list/action'
import { loveList } from '@renderer/store/list/state'
import QQFavoriteTarget from '@renderer/components/common/QQFavoriteTarget.vue'

const props = defineProps({ dark: Boolean, anchor: { type: Object, default: null }, musicInfo: { type: Object, required: true } })
const emit = defineEmits(['close', 'more'])
const menuRef = ref(null)
const localFavorite = ref(null)
const localBusy = ref(false)
const cloudBusy = ref(false)
const localMessage = ref('')
const busy = computed(() => localBusy.value || cloudBusy.value)
const viewport = ref({ width: window.innerWidth, height: window.innerHeight })
const menuStyle = computed(() => {
  const width = Math.min(350, Math.max(1, viewport.value.width - 24))
  const bottom = Math.max(12, Math.min(viewport.value.height - (props.anchor?.y ?? viewport.value.height - 84) + 10, viewport.value.height - 180))
  return {
    width: `${width}px`,
    left: `${Math.max(12, Math.min((props.anchor?.x ?? viewport.value.width / 2) - width / 2, viewport.value.width - width - 12))}px`,
    bottom: `${bottom}px`,
    maxHeight: `${Math.max(0, viewport.value.height - bottom - 12)}px`,
  }
})
const close = (restoreFocus = true) => { if (!busy.value) emit('close', restoreFocus) }
const toggleLocal = async() => {
  if (busy.value || localFavorite.value == null) return
  localBusy.value = true
  localMessage.value = ''
  try {
    if (localFavorite.value) await removeListMusics({ listId: loveList.id, ids: [props.musicInfo.id] })
    else await addListMusics(loveList.id, [props.musicInfo])
    localFavorite.value = !localFavorite.value
    localMessage.value = localFavorite.value ? 'player_favorite_local_added' : 'player_favorite_local_removed'
  } catch { localMessage.value = 'list_add__action_failed' } finally { localBusy.value = false }
}
useMenuOutsideClick(menuRef, () => props.anchor?.trigger, () => { close(false) })
const handleKeydown = event => {
  if (event.key == 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
}
const handleResize = () => { viewport.value = { width: window.innerWidth, height: window.innerHeight } }
onMounted(async() => {
  document.addEventListener('keydown', handleKeydown, true)
  window.addEventListener('resize', handleResize)
  try { localFavorite.value = await checkListExistMusic(loveList.id, props.musicInfo.id) } catch { localMessage.value = 'list_add__action_failed' }
  await nextTick()
  menuRef.value?.querySelector('button:not(:disabled)')?.focus()
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleKeydown, true)
  window.removeEventListener('resize', handleResize)
})
defineExpose({ busy })
</script>

<style lang="less" module>
.container { position: fixed; z-index: 80; box-sizing: border-box; max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); overflow-y: auto; overscroll-behavior: contain; padding: 14px; border: 1px solid rgb(from var(--color-font) r g b / .11); border-radius: 18px; color: var(--color-font); background: rgb(from var(--color-content-background) r g b / .96); box-shadow: 0 18px 50px rgba(20,28,32,.2), inset 0 1px 0 rgba(255,255,255,.65); backdrop-filter: blur(24px) saturate(1.18); animation: popIn .16s ease-out; }
.dark {
  --q-surface: rgba(255, 255, 255, .08);
  --q-surface-soft: rgba(255, 255, 255, .04);
  --q-outline: rgba(255, 255, 255, .14);
  color: rgba(255,255,255,.94);
  background: rgba(24,29,32,.96);
  border-color: rgba(255,255,255,.12);
  box-shadow: 0 22px 54px rgba(0,0,0,.42);
}
.label { margin: 14px 0 8px; padding: 0 2px; font-size: 11px; font-weight: 640; letter-spacing: .02em; opacity: .62; }
.header { display: flex; gap: 10px; align-items: flex-start; margin-bottom: 10px; padding: 0 2px; }
.header > div { flex: 1; min-width: 0; }
.header strong { font-size: 14px; font-weight: 660; }
.header p { margin: 4px 0 0; font-size: 11.5px; opacity: .62; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.container button { color: inherit; cursor: pointer; &:disabled { opacity: .45; cursor: default; } &:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; } }
.close {
  flex: none;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 9px;
  background: rgb(from currentColor r g b / .06);
  transition: background-color .14s ease, transform .14s ease;
  svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
  &:hover:not(:disabled) { background: rgb(from currentColor r g b / .11); }
  &:active:not(:disabled) { transform: scale(.93); }
}
.local {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  box-sizing: border-box;
  padding: 11px 12px;
  margin-bottom: 8px;
  border: 1px solid rgb(from currentColor r g b / .09);
  border-radius: 13px;
  background: rgb(from currentColor r g b / .032);
  text-align: left;
  transition: background-color .15s ease, border-color .15s ease, transform .14s ease;
  &:hover:not(:disabled) { background: rgb(from currentColor r g b / .07); }
  &:active:not(:disabled) { transform: scale(.985); }
}
.localLoved {
  border-color: rgb(246 91 132 / .28);
  background: rgb(246 91 132 / .065);
}
.heartTile {
  flex: none;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: rgb(from currentColor r g b / .05);
  svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linejoin: round; }
}
.local .loved { color: #f65b84; fill: currentColor; stroke: currentColor; }
.local > span:nth-child(2) { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 3px; }
.local strong { font-size: 13px; font-weight: 600; }
.local small { font-size: 11px; opacity: .62; }
.local .check {
  flex: none;
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  color: var(--color-primary);
  background: var(--color-primary-alpha-900);
  svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 2.3; stroke-linecap: round; stroke-linejoin: round; }
}
.message { font-size: 11px; line-height: 1.5; margin: 0 4px 8px; opacity: .68; }
.more {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  margin-top: 4px;
  padding: 9px 10px;
  border: 0;
  border-top: 1px solid rgb(from currentColor r g b / .08);
  border-radius: 0 0 10px 10px;
  background: transparent;
  font-size: 12px;
  font-weight: 540;
  transition: background-color .14s ease, color .14s ease;
  svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; opacity: .55; }
  &:hover:not(:disabled) { background: rgb(from currentColor r g b / .055); }
}
@keyframes popIn { from { opacity: 0; transform: translateY(6px) scale(.98); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .container { animation: none; } .close, .local, .more { transition: none; } }
</style>
