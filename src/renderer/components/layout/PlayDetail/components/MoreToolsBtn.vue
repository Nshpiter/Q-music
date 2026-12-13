<template>
  <material-popup-btn ref="popupRef" :class="$style.btnContent">
    <button
      class="q-player-tool"
      :class="$style.btn"
      :aria-label="$t('player__more_tools')"
      :title="$t('player__more_tools')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="6" cy="12" r="1.4" />
        <circle cx="12" cy="12" r="1.4" />
        <circle cx="18" cy="12" r="1.4" />
      </svg>
      <!-- 收起项处于非默认状态（倍速≠1、歌词选择开启）时给出提示，避免被遗忘 -->
      <span v-if="hasActiveState" :class="$style.dot" aria-hidden="true" />
    </button>
    <template #content>
      <div :class="$style.menu">
        <button type="button" :class="$style.row" :aria-pressed="lyricSelectActive" @click="handleLyricSelect">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
            <path d="M7 10h10M7 14h6" />
          </svg>
          <span :class="$style.label">{{ $t('lyric__select') }}</span>
          <span v-if="lyricSelectActive" :class="$style.check" aria-hidden="true">✓</span>
        </button>
        <button type="button" :class="$style.row" @click="handleSoundEffect">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7.5h9m4 0h3M4 16.5h3m4 0h9" />
            <circle cx="15" cy="7.5" r="2.2" />
            <circle cx="9" cy="16.5" r="2.2" />
          </svg>
          <span :class="$style.label">{{ $t('player__sound_effect') }}</span>
        </button>
        <div :class="$style.divider" aria-hidden="true" />
        <div :class="$style.rateTitle">{{ $t('player__playback_rate') }}</div>
        <common-playback-rate-panel />
      </div>
    </template>
  </material-popup-btn>
  <!-- 弹窗放在菜单外：菜单收起会卸载内容，音效窗口不能随之消失 -->
  <common-sound-effect-btn ref="soundEffectRef" :show-trigger="false" />
</template>

<script setup>
import { computed, ref } from '@common/utils/vueTools'
import { playbackRate } from '@renderer/store/player/playbackRate'

const props = defineProps({
  lyricSelectActive: Boolean,
})
const emit = defineEmits(['toggle-lyric-select'])

const popupRef = ref(null)
const soundEffectRef = ref(null)

const hasActiveState = computed(() => playbackRate.value != 1 || props.lyricSelectActive)

const handleLyricSelect = () => {
  popupRef.value?.hide()
  emit('toggle-lyric-select')
}

const handleSoundEffect = () => {
  popupRef.value?.hide()
  soundEffectRef.value?.open()
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.btnContent {
  flex: none;
  width: var(--q-footer-tool-size, 34px);
  height: var(--q-footer-tool-size, 34px);
  display: flex;
  align-items: center;
  justify-content: center;
}

.btn {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--q-footer-tool-size, 34px);
  height: var(--q-footer-tool-size, 34px);
  padding: 0;
  border: none;
  border-radius: 50%;
  background-color: transparent;
  cursor: pointer;
  transition: color @transition-normal;

  svg {
    width: 22px;
    height: 22px;
    fill: currentColor;
    stroke: none;
    opacity: .72;
    transition: opacity @transition-fast;
  }

  &:hover svg {
    opacity: .9;
  }

  &:active svg {
    opacity: 1;
  }
}

.dot {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--color-primary);
}

.menu {
  display: flex;
  flex-flow: column nowrap;
  gap: 2px;
  width: 306px;
}

.row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: 10px;
  color: var(--color-font);
  font-size: 13px;
  text-align: left;
  background-color: transparent;
  cursor: pointer;
  transition: background-color @transition-fast;

  svg {
    flex: none;
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: .72;
  }

  &:hover {
    background-color: var(--color-button-background-hover);
  }

  &:active {
    background-color: var(--color-button-background-active);
  }
}

.label {
  flex: auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.check {
  flex: none;
  color: var(--color-primary);
  font-weight: 600;
}

.divider {
  height: 1px;
  margin: 6px 4px;
  background-color: var(--q-panel-border, var(--color-primary-alpha-900));
}

.rateTitle {
  padding: 0 4px 2px;
  font-size: 12px;
  color: var(--color-font-label);
}
</style>
