<template lang="pug">
material-modal(:show="modelValue" bg-close teleport="#root" width="min(620px, calc(100vw - 32px))" max-width="calc(100vw - 32px)" height="min(660px, calc(100vh - 48px))" max-height="calc(100vh - 48px)" @close="handleClose")
  main(:class="$style.main")
    h2 {{ $t('user_api__title') }}
    div(v-if="apiList.length" :class="$style.toolbar")
      div(:class="$style.modeOptions")
        base-checkbox(v-for="mode in ['play', 'quality']" :id="`user-api-mode-${mode}`" :key="mode" name="user-api-mode" need :value="mode" :model-value="appSetting['common.apiPreferQuality'] ? 'quality' : 'play'" :label="$t(`user_api_${mode}_first`)" @update:model-value="setMode")
      div(:class="$style.updateAllRow")
        base-btn(outline :disabled="importDisabled" @click="handleUpdateAll") {{ isUpdatingAll ? $t('user_api__btn_updating') : $t('user_api__btn_update_all') }}
        span(v-if="updateSummaryText" role="status" :class="$style.updateSummary") {{ updateSummaryText }}
    p(:class="$style.backupHint") {{ $t(appSetting['common.apiPreferQuality'] ? 'user_api_quality_hint' : 'user_api_backup_hint') }}
    ul.scroll(v-if="apiList.length" :class="$style.content")
      li(v-for="(api, index) in apiList" :key="api.id" :class="[$style.listItem, {[$style.active]: appSetting['common.apiSource'] == api.id}]")
        div(:class="$style.listLeft")
          div(:class="$style.itemHeader")
            div(:class="$style.titleWrap")
              h3
                | {{ api.name }}
                span(v-if="api.version" :class="$style.versionPill") {{ formatVersionName(api.version) }}
                span(v-if="api.author") {{ api.author }}
              div(v-if="healthMap[api.id]" :class="$style.healthRow")
                button.hover(v-if="healthMap[api.id].coolingDown" type="button" :class="[$style.healthBadge, $style.health_cooldown]" @click="resetHealth(api.id)")
                  span(:class="$style.healthDot" aria-hidden="true")
                  | {{ $t('user_api__health_cooldown') }}
                span(v-else :class="[$style.healthBadge, healthMap[api.id].successRate < 60 ? $style.health_warn : $style.health_ok]")
                  span(:class="$style.healthDot" aria-hidden="true")
                  | {{ $t('user_api__health_ok', { latency: healthMap[api.id].avgLatencyMs, rate: healthMap[api.id].successRate }) }}
            div(:class="$style.headerRight")
              span(v-if="appSetting['common.apiSource'] == api.id" :class="$style.primaryBadge") {{ $t('user_api_primary') }}
              base-btn(v-else outline :class="$style.compactBtn" @click="setPrimary(api.id)") {{ $t('user_api__set_primary') }}
              base-btn(:class="$style.listBtn" outline :disabled="importing" :aria-label="$t('user_api__btn_remove')" @click.stop="handleRemove(index)")
                svg(v-once version="1.1" xmlns="http://www.w3.org/2000/svg" xlink="http://www.w3.org/1999/xlink" viewBox="0 0 212.982 212.982" space="preserve")
                  use(xlink:href="#icon-delete")
          p(v-if="api.description" :class="$style.descText") {{ api.description }}
          div(:class="$style.actionBar")
            div(v-if="appSetting['common.apiSource'] != api.id" :class="$style.backupGroup")
              base-checkbox(:id="`user_api_backup_${api.id}`" :model-value="backupIds.includes(api.id)" :class="$style.checkbox" :label="$t('user_api_backup')" @update:model-value="handleBackup(api.id, $event)")
              template(v-if="backupIds.includes(api.id)")
                span(:class="$style.priorityTag") {{ `#${backupIds.indexOf(api.id) + 1}` }}
                base-btn(outline :class="$style.compactBtn" :disabled="backupIds.indexOf(api.id) == 0" @click="moveBackup(api.id, -1)") {{ $t('user_api_backup_up') }}
                base-btn(outline :class="$style.compactBtn" :disabled="backupIds.indexOf(api.id) == backupIds.length - 1" @click="moveBackup(api.id, 1)") {{ $t('user_api_backup_down') }}
            div(:class="$style.quickBtns")
              base-btn(outline :class="$style.compactBtn" :disabled="Boolean(updatingIds[api.id]) || isUpdatingAll || importing" @click="handleUpdateOne(api)") {{ updatingIds[api.id] ? $t('user_api__btn_updating') : $t('user_api__btn_update') }}
              base-btn(v-if="api.hasRollback" outline :class="$style.compactBtn" :disabled="Boolean(updatingIds[api.id]) || isUpdatingAll || importing" @click="handleRollbackOne(api)") {{ $t('user_api__btn_rollback') }}
              base-btn(outline :class="$style.compactBtn" @click="toggleExpand(api.id)") {{ isCardExpanded(api.id) ? $t('user_api__less_options') : $t('user_api__more_options') }}
          span(v-if="updateStatuses[api.id]" :class="[$style.statusBadge, $style[`status_${updateStatuses[api.id].status}`]]") {{ formatStatusText(updateStatuses[api.id]) }}
          p(v-if="getChangelog(api)" :class="$style.changelogText") {{ getChangelog(api) }}
          div(v-if="isCardExpanded(api.id)" :class="$style.moreDrawer")
            div(:class="$style.sourceUrlSection")
              div(v-if="editingUrlId !== api.id" :class="$style.sourceUrlRow")
                span(:class="$style.sourceUrlLabel") {{ $t('user_api__source_url_label') }}
                span(:class="[$style.sourceUrlText, { [$style.muted]: !api.sourceUrl }]") {{ api.sourceUrl || $t('user_api__source_url_empty') }}
                base-btn(outline :class="$style.compactBtn" @click="startEditUrl(api)") {{ $t('user_api__source_url_edit') }}
              div(v-else :class="$style.sourceUrlEditRow")
                base-input(v-model="editingUrlText" :class="$style.urlInput" type="url" :placeholder="$t('user_api__source_url_placeholder')" @submit="saveSourceUrl(api)")
                base-btn(outline :class="$style.compactBtn" @click="saveSourceUrl(api)") {{ $t('user_api__source_url_save') }}
                base-btn(outline :class="$style.compactBtn" @click="cancelEditUrl") {{ $t('user_api__source_url_cancel') }}
            div(:class="$style.drawerToggles")
              base-checkbox(:id="`user_api_${api.id}`" :model-value="api.allowShowUpdateAlert" :class="$style.checkbox" :label="$t('user_api__allow_show_update_alert')" @update:model-value="handleChangeAllowUpdateAlert(api, $event)")
              base-checkbox(:id="`user_api_auto_update_${api.id}`" :model-value="Boolean(api.autoUpdate)" :class="$style.checkbox" :label="$t('user_api__auto_update')" @update:model-value="handleChangeAutoUpdate(api, $event)")
    div(v-else :class="$style.content")
      div(role="status" :class="$style.noitem") {{ importing ? updateSummaryText : $t('user_api__noitem') }}
    div(:class="$style.note")
      p(:class="[$style.ruleLink]")
        | {{ $t('user_api__readme') }}
        span.hover.underline(aria-label="https://lxmusic.toside.cn/desktop/custom-source" @click="handleOpenUrl('https://lyswhut.github.io/lx-music-doc/desktop/custom-source')") FAQ
      p {{ $t('user_api__note') }}
    div(:class="$style.footer")
      base-btn(:class="$style.footerBtn" :disabled="importDisabled" @click="isShowOnlineImportModal = true") {{ $t('user_api__btn_import_online') }}
      base-btn(:class="$style.footerBtn" :disabled="importDisabled" @click="handleImport") {{ $t('user_api__btn_import') }}
    UserApiOnlineImportModal(v-model:show="isShowOnlineImportModal" @import="importUserApi")
</template>

<script>
import {
  importUserApi,
  removeUserApi,
  replaceUserApiScript,
  rollbackUserApiScript,
  setUserApiSourceUrl,
  setUserApiAutoUpdate,
  showSelectDialog,
  setAllowShowUserApiUpdateAlert,
} from '@renderer/utils/ipc'
import { readFile } from '@common/utils/nodejs'
import { openUrl } from '@common/utils/electron'
import { httpFetch } from '@renderer/utils/request'
import { normalizeUserApiUrl, runUserApiUpdates } from '@common/utils/userApiImport'
import { userApiHealth } from '@renderer/core/music/userApiFallback'
import apiSourceInfo from '@renderer/utils/musicSdk/api-source-info'
import { userApi } from '@renderer/store'
import { appSetting, setApiSource, updateSetting } from '@renderer/store/setting'
import { computed, onBeforeUnmount, ref } from '@common/utils/vueTools'
import { dialog } from '@renderer/plugins/Dialog'

import UserApiOnlineImportModal from './UserApiOnlineImportModal.vue'

export default {
  components: {
    UserApiOnlineImportModal,
  },
  props: {
    modelValue: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['update:modelValue'],
  setup() {
    const isShowOnlineImportModal = ref(false)
    const editingUrlId = ref('')
    const editingUrlText = ref('')
    const expandedIds = ref({})
    const updatingIds = ref({})
    const isUpdatingAll = ref(false)
    const updateStatuses = ref({})
    const updateSummary = ref(null)
    const healthTick = ref(0)
    const stopHealth = userApiHealth.subscribe(() => { healthTick.value++ })
    onBeforeUnmount(stopHealth)

    const apiList = computed(() => {
      const order = [...new Set([appSetting['common.apiSource'], ...appSetting['common.apiBackupSources']])]
      const rank = id => order.includes(id) ? order.indexOf(id) : order.length
      return [...userApi.list].sort((a, b) => rank(a.id) - rank(b.id))
    })

    const healthMap = computed(() => {
      void healthTick.value
      const out = {}
      for (const api of userApi.list) {
        const snap = userApiHealth.getSnapshot(api.id)
        if (snap) out[api.id] = snap
      }
      return out
    })

    return {
      userApi,
      apiList,
      healthMap,
      backupIds: computed(() => appSetting['common.apiBackupSources'].filter(id => id != appSetting['common.apiSource'] && userApi.list.some(api => api.id == id))),
      appSetting,
      isShowOnlineImportModal,
      editingUrlId,
      editingUrlText,
      expandedIds,
      updatingIds,
      isUpdatingAll,
      importing: ref(false),
      updateStatuses,
      updateSummary,
    }
  },
  computed: {
    importDisabled() {
      return this.importing || this.isUpdatingAll || Object.keys(this.updatingIds).length > 0
    },
    updateSummaryText() {
      if (this.importing) return this.$t('user_api__importing')
      if (!this.updateSummary) return ''
      const key = 'added' in this.updateSummary ? 'user_api__import_summary' : 'user_api__update_all_summary'
      return this.$t(key, this.updateSummary)
    },
  },
  watch: {
    modelValue(show) {
      if (!show) {
        this.isShowOnlineImportModal = false
        this.cancelEditUrl()
      }
    },
  },
  methods: {
    formatVersionName(version) {
      return /^\d/.test(version) ? `v${version}` : version
    },
    getChangelog(api) {
      return this.updateStatuses[api.id]?.updateLog ?? api.updateLog ?? ''
    },
    isCardExpanded(id) {
      return Boolean(this.expandedIds[id] || this.editingUrlId === id)
    },
    toggleExpand(id) {
      const next = !this.isCardExpanded(id)
      if (!next && this.editingUrlId === id) this.cancelEditUrl()
      this.expandedIds = { ...this.expandedIds, [id]: next }
    },
    setPrimary(id) {
      if (appSetting['common.apiSource'] === id) return
      setApiSource(id)
    },
    resetHealth(id) {
      userApiHealth.reset(id)
    },
    setMode(mode) {
      updateSetting({ 'common.apiPreferQuality': mode == 'quality' })
    },
    handleBackup(id, enabled) {
      updateSetting({ 'common.apiBackupSources': enabled ? [...new Set([...this.backupIds, id])] : this.backupIds.filter(value => value != id) })
    },
    moveBackup(id, offset) {
      const ids = [...this.backupIds]
      const index = ids.indexOf(id)
      const next = index + offset
      if (index < 0 || next < 0 || next >= ids.length) return
      ;[ids[index], ids[next]] = [ids[next], ids[index]]
      updateSetting({ 'common.apiBackupSources': ids })
    },
    async importUserApi(payload) {
      if (this.importDisabled) return
      this.importing = true
      this.updateSummary = null
      try {
        const entries = []
        let unreadable = 0
        let readError
        if (Array.isArray(payload)) {
          for (const path of payload) {
            try {
              entries.push({ script: (await readFile(path)).toString() })
            } catch (error) {
              unreadable++
              readError ||= error.message
            }
          }
        } else entries.push(payload)
        const { apiList, summary, updatedIds } = await importUserApi(entries)
        userApi.list = apiList
        if (updatedIds.length) {
          for (const id of updatedIds) userApiHealth.reset(id)
          this.updateStatuses = Object.fromEntries(Object.entries(this.updateStatuses).filter(([id]) => !updatedIds.includes(id)))
        }
        summary.failed += unreadable
        this.updateSummary = summary
        if (summary.failed) {
          void dialog([this.$t('user_api__import_summary', summary), readError || summary.firstError].join('\n'))
        }
      } catch (err) {
        void dialog(this.$t('user_api_import__failed', { message: err.message }))
      } finally {
        this.importing = false
      }
    },
    startEditUrl(api) {
      this.expandedIds = { ...this.expandedIds, [api.id]: true }
      this.editingUrlId = api.id
      this.editingUrlText = api.sourceUrl || ''
    },
    cancelEditUrl() {
      this.editingUrlId = ''
      this.editingUrlText = ''
    },
    async saveSourceUrl(api) {
      const trimmed = this.editingUrlText.trim()
      try {
        const nextUrl = trimmed ? normalizeUserApiUrl(trimmed) : ''
        userApi.list = await setUserApiSourceUrl({ id: api.id, sourceUrl: nextUrl })
        if (this.updateStatuses[api.id]?.status === 'skipped' || this.updateStatuses[api.id]?.status === 'failed') {
          const { [api.id]: _removed, ...restStatuses } = this.updateStatuses
          this.updateStatuses = restStatuses
        }
        this.cancelEditUrl()
      } catch (err) {
        void dialog(err.message)
      }
    },
    async handleChangeAutoUpdate(api, enable) {
      try {
        userApi.list = await setUserApiAutoUpdate({ id: api.id, enable })
      } catch (err) {
        void dialog(err.message)
      }
    },
    formatStatusText(itemResult) {
      switch (itemResult.status) {
        case 'updated':
          if (itemResult.previousVersion && itemResult.nextVersion && itemResult.previousVersion !== itemResult.nextVersion) {
            return this.$t('user_api__status_updated_version', {
              from: this.formatVersionName(itemResult.previousVersion),
              to: this.formatVersionName(itemResult.nextVersion),
            })
          }
          return this.$t('user_api__status_updated')
        case 'rolled_back': return this.$t('user_api__status_rolled_back')
        case 'unchanged': return this.$t('user_api__status_unchanged')
        case 'skipped': return this.$t('user_api__status_skipped')
        case 'failed': return this.$t('user_api__status_failed', { message: itemResult.message || '' })
        default: return ''
      }
    },
    async runUpdatesForTargets(targets) {
      return runUserApiUpdates({
        apis: targets,
        fetchScript: url => httpFetch(url, { follow_max: 3 }),
        replaceScript: async(id, script) => {
          const result = await replaceUserApiScript({ id, script })
          userApi.list = result.apiList
          if (result.changed) userApiHealth.reset(id)
          return { changed: result.changed, apiInfo: result.apiInfo }
        },
      })
    },
    async handleUpdateOne(api) {
      if (this.importing || this.updatingIds[api.id] || this.isUpdatingAll) return
      if (!api.sourceUrl?.trim()) {
        this.startEditUrl(api)
        this.updateStatuses = {
          ...this.updateStatuses,
          [api.id]: { id: api.id, name: api.name, status: 'failed', message: this.$t('user_api__update_no_url') },
        }
        return
      }
      this.updatingIds = { ...this.updatingIds, [api.id]: true }
      this.updateSummary = null
      try {
        const { results } = await this.runUpdatesForTargets([api])
        if (results[0]) {
          this.updateStatuses = { ...this.updateStatuses, [api.id]: results[0] }
        }
      } finally {
        const { [api.id]: _done, ...restUpdating } = this.updatingIds
        this.updatingIds = restUpdating
      }
    },
    async handleRollbackOne(api) {
      if (this.importing || this.updatingIds[api.id] || this.isUpdatingAll) return
      this.updatingIds = { ...this.updatingIds, [api.id]: true }
      try {
        const result = await rollbackUserApiScript(api.id)
        userApi.list = result.apiList
        if (result.restored) {
          userApiHealth.reset(api.id)
          this.updateStatuses = {
            ...this.updateStatuses,
            [api.id]: { id: api.id, name: result.apiInfo.name, status: 'rolled_back', apiInfo: result.apiInfo },
          }
        }
      } catch (err) {
        this.updateStatuses = {
          ...this.updateStatuses,
          [api.id]: { id: api.id, name: api.name, status: 'failed', message: err.message || String(err) },
        }
      } finally {
        const { [api.id]: _done, ...restUpdating } = this.updatingIds
        this.updatingIds = restUpdating
      }
    },
    async handleUpdateAll() {
      if (this.importDisabled || !this.apiList.length) return
      this.isUpdatingAll = true
      const nextUpdating = { ...this.updatingIds }
      for (const api of this.apiList) nextUpdating[api.id] = true
      this.updatingIds = nextUpdating
      try {
        const { results, summary } = await this.runUpdatesForTargets(this.apiList)
        const nextStatuses = { ...this.updateStatuses }
        for (const item of results) {
          nextStatuses[item.id] = item
        }
        this.updateStatuses = nextStatuses
        this.updateSummary = summary
      } finally {
        this.updatingIds = {}
        this.isUpdatingAll = false
      }
    },
    async handleImport() {
      if (this.importDisabled) return
      const result = await showSelectDialog({
        title: this.$t('user_api__import_file'),
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: 'LX API File', extensions: ['js', 'mjs'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      })
      if (!result.canceled && result.filePaths.length) await this.importUserApi(result.filePaths)
    },
    async handleRemove(index) {
      const api = this.apiList[index]
      if (!api) return
      userApi.list = await removeUserApi([api.id])
      userApiHealth.reset(api.id)
      if (appSetting['common.apiSource'] == api.id) {
        const backApiId = this.backupIds[0] ?? apiSourceInfo.find(api => !api.disabled)?.id ?? userApi.list[0]?.id ?? ''
        setApiSource(backApiId)
      } else if (appSetting['common.apiBackupSources'].includes(api.id)) this.handleBackup(api.id, false)
    },
    handleClose() {
      this.$emit('update:modelValue', false)
    },
    handleOpenUrl(url) {
      void openUrl(url)
    },
    handleChangeAllowUpdateAlert(api, enable) {
      void setAllowShowUserApiUpdateAlert(api.id, enable)
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  padding: 10px 16px 18px;
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-flow: column nowrap;
  min-height: 0;
  h2 {
    flex-shrink: 0;
    font-size: 16px;
    color: var(--color-font);
    line-height: 1.3;
    text-align: center;
  }
}

.toolbar {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 12px 7px 0;
  flex-shrink: 0;
}
.modeOptions { display: flex; flex-wrap: wrap; gap: 14px; }
.updateAllRow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  button { padding: 4px 10px; font-size: 12px; }
}
.updateSummary {
  font-size: 12px;
  color: var(--color-font-label);
}
.backupHint {
  flex-shrink: 0;
  padding: 8px 7px 0;
  color: var(--color-font-label);
  font-size: 12px;
  line-height: 1.5;
}
.itemHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.titleWrap {
  flex: 1;
  min-width: 0;
}
.headerRight {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.versionPill {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 99px;
  background: rgb(from var(--color-font) r g b / .07);
  font-size: 11px !important;
}
.primaryBadge {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 99px;
  background: var(--color-primary-alpha-800);
  border: 1px solid var(--color-primary-alpha-600);
  color: var(--color-primary);
  font-size: 11px;
  font-weight: 600;
}
.healthRow {
  margin-top: 5px;
  font-size: 11px;
}
.healthBadge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-family: inherit;
  font-size: 11px;
  font-weight: 540;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
}
.healthDot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}
.health_ok {
  color: var(--color-primary-font);
  background: var(--color-primary-alpha-900);
  border-color: rgb(from var(--color-primary) r g b / .14);
}
.health_warn {
  color: color-mix(in srgb, #b45309 80%, var(--color-font));
  background: color-mix(in srgb, #d97706 11%, transparent);
  border-color: color-mix(in srgb, #d97706 24%, transparent);
}
.health_cooldown {
  color: color-mix(in srgb, #b42318 78%, var(--color-font));
  background: color-mix(in srgb, #dc2626 10%, transparent);
  border-color: color-mix(in srgb, #dc2626 22%, transparent);
  cursor: pointer;
  &:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
}
.descText {
  margin-top: 4px !important;
  font-size: 12px !important;
  line-height: 1.4;
}
.actionBar {
  margin-top: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 10px;
}
.backupGroup {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.priorityTag {
  padding: 1px 6px;
  border-radius: 6px;
  background: rgb(from var(--color-font) r g b / .06);
  color: var(--color-font-label);
  font-size: 11px;
  font-weight: 600;
}
.quickBtns {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.moreDrawer {
  margin-top: 9px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgb(from var(--color-font) r g b / .035);
  border: 1px solid rgb(from var(--color-font) r g b / .07);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.drawerToggles {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
}
.sourceUrlSection {
  margin: 0;
}
.sourceUrlRow, .sourceUrlEditRow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
}
.sourceUrlLabel {
  color: var(--color-font-label);
  flex-shrink: 0;
}
.sourceUrlText {
  color: var(--color-font);
  word-break: break-all;
  flex: 1 1 180px;
  &.muted {
    color: var(--color-font-label);
  }
}
.urlInput {
  flex: 1 1 200px;
  min-width: 0;
  font-size: 12px;
}
.compactBtn {
  padding: 3px 9px !important;
  font-size: 12px !important;
  line-height: 1.4 !important;
}
.statusBadge {
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.4;
  word-break: break-all;
}
.status_updated, .status_rolled_back {
  color: var(--color-primary-font);
}
.status_unchanged, .status_skipped {
  color: var(--color-font-label);
}
.status_failed {
  color: #c84b4b;
}
.changelogText {
  margin-top: 3px !important;
  font-size: 12px !important;
  color: var(--color-font-label);
  line-height: 1.45;
}

.checkbox {
  margin-top: 0;
  font-size: 12px;
  opacity: .88;
}

.content {
  flex: auto;
  min-height: 0;
  overflow-y: auto;
  margin-top: 12px;
  padding: 0 7px;
}
.listItem {
  display: flex;
  flex-flow: row nowrap;
  align-items: stretch;
  transition: background-color 0.18s ease, border-color 0.18s ease;
  padding: 12px 14px;
  + .listItem { margin-top: 8px; }
  border-radius: 14px;
  border: 1px solid rgb(from var(--color-font) r g b / .07);
  &:hover {
    background-color: var(--color-primary-background-hover);
  }
  &.active {
    background-color: var(--color-primary-background-active);
    border-color: var(--color-primary-alpha-500);
  }
  h3 {
    font-size: 14px;
    font-weight: 650;
    color: var(--color-font);
    word-break: break-all;
    span {
      font-size: 12px;
      font-weight: 400;
      color: var(--color-font-label);
      margin-left: 6px;
    }
  }
  p {
    margin-top: 4px;
    font-size: 13px;
    color: var(--color-font-label);
    word-break: break-all;
  }
}
.noitem {
  height: 100px;
  font-size: 18px;
  color: var(--color-font-label);
  display: flex;
  justify-content: center;
  align-items: center;
}
.listLeft {
  flex: auto;
  min-width: 0;
  display: flex;
  flex-flow: column nowrap;
  justify-content: center;
}
.listBtn {
  flex: none;
  height: 28px;
  width: 28px;
  padding: 0;
  display: flex;
  justify-content: center;
  align-items: center;
  svg {
    width: 58%;
  }
}
.note {
  flex-shrink: 0;
  padding: 0 7px;
  margin-top: 12px;
  font-size: 12px;
  line-height: 1.3;
  color: var(--color-font);
  p {
    + p {
      margin-top: 4px;
    }
  }
}
.footer {
  flex-shrink: 0;
  padding: 0 7px;
  margin-top: 12px;
  display: flex;
  flex-flow: row nowrap;
}
.footerBtn {
  flex: auto;
  height: 36px;
  line-height: 36px;
  padding: 0 10px !important;
  width: 150px;
  .mixin-ellipsis-1();
  + .footerBtn {
    margin-left: 15px;
  }
}
.ruleLink {
  .mixin-ellipsis-1();
}

</style>
