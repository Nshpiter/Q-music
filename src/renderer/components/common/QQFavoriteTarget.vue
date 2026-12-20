<template>
  <section v-if="provider" :class="[$style.target, { [$style.compact]: compact }]" :aria-busy="working">
    <h3 :class="$style.label">{{ $t('favorite_platform_section') }}</h3>
    <div :class="$style.card">
    <div :class="$style.row">
      <div :class="$style.sourceTile"><SourceIcon :source="provider" :size="22" /></div>
      <div :class="$style.copy">
        <strong>{{ $t('favorite_destination_title') }}</strong>
        <span>{{ $t('favorite_destination_hint') }}</span>
      </div>
      <span v-if="status == 'added'" :class="$style.done" :aria-label="$t(actionLabel)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7" /></svg>{{ $t('favorite_action_added') }}</span>
      <base-btn v-else type="button" :class="$style.action" :aria-label="$t(actionLabel)" :disabled="submitDisabled" @click="submit">
        {{ $t(buttonLabel) }}
      </base-btn>
    </div>
    <button type="button" :class="$style.destination" :disabled="disabled || working" :aria-expanded="showTargets" @click="toggleTargets">
      <span>{{ playlistId === '' ? $t('favorite_destination_liked') : targetName || $t('favorite_destination_reselect') }}</span>
      <svg :class="[$style.chevron, { [$style.chevronOpen]: showTargets }]" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    <div v-if="showTargets" :class="$style.destinations" :aria-label="$t('favorite_destination_title')">
      <button type="button" :disabled="disabled || working || loadingTargets" :aria-pressed="playlistId === ''" @click="selectTarget('')"><span>{{ $t('favorite_destination_liked') }}</span><svg v-if="playlistId === ''" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7" /></svg></button>
      <p v-if="loadingTargets" role="status">{{ $t('favorite_destination_loading') }}</p>
      <template v-else>
        <button v-for="list in targets" :key="list.id" type="button" :disabled="disabled || working" :aria-pressed="playlistId === list.id" @click="selectTarget(list.id)"><span>{{ list.name }}</span><svg v-if="playlistId === list.id" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7" /></svg></button>
        <p v-if="targetError" role="status">{{ $t(targetError) }} <button type="button" @click="loadTargets">{{ $t('favorite_destination_retry') }}</button></p>
        <KugouVerifyButton v-if="provider == 'kg' && targetError == 'kugou__verification_required'" :disabled="working || loadingTargets" @verified="loadTargets" />
        <p v-else-if="!targets.length && !targetError">{{ $t('favorite_destination_empty') }}</p>
      </template>
    </div>
    <div v-if="status || !supported" :class="$style.feedback">
      <p role="status" :class="$style.message">{{ $t(['added', 'unconfirmed', 'not_found'].includes(status) ? 'favorite_destination_' + status : prefix + (status || 'supported')) }}<span v-if="errorCode != null"> {{ $t(prefix + 'error_code', { code: errorCode }) }}</span></p>
      <p v-if="localSync" role="status" :class="$style.message">{{ $t(localSync) }}</p>
    </div>
    </div>
  </section>
</template>

<script>
import { computed, ref, watch, onBeforeUnmount } from '@common/utils/vueTools'
import { addQQFavoriteSong, addNeteaseFavoriteSong, addKugouFavoriteSong, loginMusicAccount, getMusicAccountPlaylists } from '@renderer/utils/ipc'
import { syncQQFavorites } from '@renderer/store/list/syncSourceList'
import SourceIcon from './SourceIcon.vue'
import KugouVerifyButton from './KugouVerifyButton.vue'

export default {
  components: { SourceIcon, KugouVerifyButton },
  props: {
    musicInfo: { type: Object, required: true },
    disabled: { type: Boolean, default: false },
    compact: { type: Boolean, default: false },
  },
  emits: ['busy'],
  setup(props, { emit }) {
    const status = ref('')
    const errorCode = ref(null)
    const working = ref(false)
    const localSync = ref('')
    const needsCheck = computed(() => status.value == 'unknown' || status.value == 'unconfirmed' || status.value == 'verification_expired')
    const provider = computed(() => ['tx', 'wy', 'kg'].includes(props.musicInfo.source) ? props.musicInfo.source : null)
    const prefix = computed(() => ({ tx: 'qq_favorite_', wy: 'wy_favorite_', kg: 'kg_favorite_' })[provider.value])
    const needsVerify = computed(() => provider.value == 'kg' && status.value.startsWith('verification_') && status.value != 'verification_expired' && status.value != 'verification_unsupported')
    const needsLogin = computed(() => status.value == 'login_required' || status.value == 'verification_unsupported')
    const actionLabel = computed(() => working.value ? prefix.value + 'working' : status.value == 'added' ? 'favorite_action_added' : needsLogin.value ? prefix.value + 'login' : needsVerify.value ? 'kg_favorite_verify' : needsCheck.value ? prefix.value + 'check' : 'favorite_action_add')
    const buttonLabel = computed(() => working.value ? 'favorite_action_working' : needsLogin.value ? 'favorite_action_login' : needsVerify.value ? 'favorite_action_verify' : needsCheck.value ? 'favorite_action_check' : 'favorite_action_add')
    const supported = computed(() => provider.value == 'kg' ? /^[a-f0-9]{32}$/i.test(String(props.musicInfo.meta?.hash ?? '')) : props.musicInfo.source == 'wy' ? /^[1-9]\d*$/.test(String(props.musicInfo.meta?.songId ?? '')) : props.musicInfo.source == 'tx' && /^[a-zA-Z0-9]{1,64}$/.test(String(props.musicInfo.meta?.songId ?? '')))
    let generation = 0
    let accountId
    // 空字符串明确表示“我喜欢”，null 表示原目标已失效，需要重新选择。
    const playlistId = ref(/** @type {string | null} */ (''))
    const targets = ref(/** @type {Array<{id: string, name: string, accountId?: string}>} */ ([]))
    const showTargets = ref(false)
    const loadingTargets = ref(false)
    const targetError = ref('')
    const results = new Map()
    const targetName = computed(() => {
      for (const list of targets.value) if (list.id === playlistId.value) return list.name
      return ''
    })
    const submitDisabled = computed(() => props.disabled || working.value || loadingTargets.value || !supported.value ||
      (!needsLogin.value && playlistId.value !== '' && !targetName.value))
    const resetTargets = (id = null) => {
      generation++
      results.clear()
      accountId = undefined
      targets.value = []
      loadingTargets.value = false
      targetError.value = ''
      status.value = ''
      errorCode.value = null
      localSync.value = ''
      playlistId.value = id
    }
    const selectTarget = id => {
      if (working.value || loadingTargets.value || props.disabled) return
      if (playlistId.value != null) results.set(playlistId.value, { status: status.value, errorCode: errorCode.value, localSync: localSync.value })
      playlistId.value = id
      const saved = results.get(id)
      status.value = saved?.status ?? ''; errorCode.value = saved?.errorCode ?? null; localSync.value = saved?.localSync ?? ''
      showTargets.value = false
    }
    const loadTargets = async() => {
      if (loadingTargets.value || working.value || props.disabled) return
      const current = generation
      loadingTargets.value = true; targetError.value = ''
      try {
        const result = await getMusicAccountPlaylists(provider.value, true)
        if (current != generation) return
        if (result.status != 'available') {
          targets.value = []
          if (result.status == 'login_required') {
            resetTargets(playlistId.value === '' ? '' : null)
            status.value = 'login_required'
          }
          targetError.value = result.status == 'verification_required' ? 'kugou__verification_required' : 'favorite_destination_' + (result.status == 'login_required' ? 'login' : 'error')
          return
        }
        const next = result.playlists.filter(list => list.kind == 'created' && (provider.value != 'kg' || list.writable === true) && list.id != 'dir:201')
        const nextAccount = result.playlists.find(list => list.accountId)?.accountId
        if ((accountId && accountId !== nextAccount) || (playlistId.value && !next.some(list => list.id === playlistId.value))) resetTargets()
        accountId = nextAccount
        targets.value = next
      } catch {
        if (current !== generation) return
        targets.value = []
        targetError.value = 'favorite_destination_error'
      } finally { if (current == generation) loadingTargets.value = false }
    }
    const toggleTargets = () => { showTargets.value = !showTargets.value; if (showTargets.value) void loadTargets() }
    watch(() => props.musicInfo, () => { resetTargets(''); showTargets.value = false })
    onBeforeUnmount(() => { generation++ })
    const submit = async() => {
      if (submitDisabled.value || status.value == 'added') return
      const current = generation
      const destination = playlistId.value
      const source = provider.value
      const loggingIn = needsLogin.value
      const songMid = String(props.musicInfo.meta.songId)
      working.value = true
      errorCode.value = null
      emit('busy', true)
      try {
        if (loggingIn) {
          const result = await loginMusicAccount(source)
          if (generation == current && result.status == 'connected') {
            resetTargets(destination === '' ? '' : null)
            status.value = 'ready'
          }
        } else {
          const checking = needsCheck.value
          const action = checking ? 'check' : 'add'
          const result = await (source == 'kg'
            ? addKugouFavoriteSong({ hash: props.musicInfo.meta.hash, name: [props.musicInfo.singer, props.musicInfo.name].filter(Boolean).join(' - '), albumId: props.musicInfo.meta.albumId || undefined, playlistId: destination || undefined, action: needsVerify.value ? 'verify' : action })
            : (source == 'wy' ? addNeteaseFavoriteSong : addQQFavoriteSong)(songMid, action, destination || undefined))
          if (generation === current && result.status == 'account_changed') {
            resetTargets()
            status.value = 'account_changed'
          }
          if (generation === current && result.accountId) accountId = result.accountId
          if (source == 'tx' && destination === '' && result.status == 'added' && result.accountId) {
            // 本地同步失败不能改变已经确认的云端收藏结果。
            const updateSync = value => {
              if (generation !== current) return
              if (playlistId.value === destination) localSync.value = value
              else if (results.has(destination)) results.get(destination).localSync = value
            }
            updateSync('list_sync_favorite_pending')
            void syncQQFavorites(result.accountId).then(sync => {
              updateSync(sync.failed ? 'list_sync_favorite_failed' : sync.total ? 'list_sync_favorite_done' : 'list_sync_favorite_unlinked')
            }).catch(() => { updateSync('list_sync_favorite_failed') })
          }
          if (generation == current) {
            // 核对失败仍保留只读核对入口，不把下一次点击隐式变成重新写入。
            status.value = checking && result.status == 'unavailable' ? 'unknown' : result.status
            errorCode.value = result.code ?? null
          }
        }
      } catch {
        if (generation == current) status.value = loggingIn ? 'unavailable' : 'unknown'
      } finally {
        working.value = false
        emit('busy', false)
      }
    }
    return { provider, prefix, status, errorCode, working, supported, actionLabel, buttonLabel, submit, submitDisabled, localSync, playlistId, targets, showTargets, loadingTargets, targetError, targetName, selectTarget, loadTargets, toggleTargets }
  },
}
</script>

<style lang="less" module>
.target { flex: none; margin: 0 20px 16px; }
.label { margin: 0 0 8px; padding: 0 2px; font-size: 11px; font-weight: 640; letter-spacing: .02em; color: inherit; opacity: .62; }
.card { padding: 14px; border: 1px solid rgb(from currentColor r g b / .09); border-radius: 16px; background: rgb(from currentColor r g b / .03); }
.sourceTile { flex: none; width: 36px; height: 36px; display: grid; place-items: center; border-radius: 11px; border: 1px solid rgb(from currentColor r g b / .08); background: rgb(from currentColor r g b / .035); }
.destination {
  width: 100%;
  margin-top: 12px;
  padding: 9px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border: 1px solid var(--q-outline);
  border-radius: 11px;
  background: var(--q-surface-soft);
  color: inherit;
  font-size: 12.5px;
  font-weight: 520;
  cursor: pointer;
  text-align: left;
  transition: background-color .15s ease, border-color .15s ease, transform .14s ease;
  &:hover:not(:disabled) { background: var(--q-surface); border-color: rgb(from var(--color-font) r g b / .16); }
  &:active:not(:disabled) { transform: scale(.99); }
  &:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }
  &[aria-expanded=true] { border-color: var(--color-primary-alpha-500); }
}
.destination span:first-child { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.chevron { flex: none; width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; opacity: .62; transition: transform .18s ease; }
.chevronOpen { transform: rotate(180deg); }
.destinations {
  max-height: 184px;
  overflow-y: auto;
  margin-top: 7px;
  border: 1px solid var(--q-outline);
  border-radius: 12px;
  background: var(--q-surface-soft);
  padding: 5px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.destinations button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  border: none;
  padding: 9px 10px;
  border-radius: 8px;
  font-size: 12.5px;
  color: inherit;
  background: transparent;
  cursor: pointer;
  text-align: left;
  line-height: 1.4;
  overflow-wrap: anywhere;
  transition: background-color .14s ease, color .14s ease;
  svg { flex: none; width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
}
.destinations button:hover:not(:disabled), .destinations button[aria-pressed=true] { background: var(--color-primary-alpha-900); color: var(--color-primary); }
.destinations button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.destinations p { margin: 0; padding: 8px 10px; font-size: 12px; line-height: 1.55; opacity: .72; }
.destinations p button { display: inline-flex; width: auto; padding: 2px 8px; margin-left: 4px; color: var(--color-primary); background: var(--color-primary-alpha-900); border-radius: 6px; font-size: 11.5px; }
.row { display: flex; align-items: center; gap: 11px; }
.copy { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 3px; line-height: 1.45; }
.copy strong { font-size: 13.5px; font-weight: 620; color: inherit; }
.copy span, .message { font-size: 11px; line-height: 1.55; color: inherit; opacity: .66; overflow-wrap: anywhere; }
.action { flex: none; min-width: 66px; min-height: 36px; border-radius: 11px !important; padding: 7px 13px !important; font-size: 12px; font-weight: 580; }
.done {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 580;
  color: var(--color-primary);
  background: var(--color-primary-alpha-900);
  box-shadow: inset 0 0 0 1px rgb(from var(--color-primary) r g b / .16);
  svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
}
.feedback { border-top: 1px solid rgb(from currentColor r g b / .08); margin-top: 12px; padding-top: 10px; }
.message { margin: 0; }
.message + .message { margin-top: 5px; }
.compact { margin: 12px 0 0; }
.compact .card { padding: 12px; }
.compact .row { gap: 10px; }
@media (prefers-reduced-motion: reduce) { .destination, .chevron, .destinations button { transition: none; } }
</style>
