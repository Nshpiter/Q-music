<template>
  <material-popup-btn :class="$style.btnContent">
    <button class="q-player-tool" :class="[$style.btn, { [$style.active]: playbackRate != 1 }]" :title="`${$t('player__playback_rate')}${playbackRate.toFixed(2)}x`" :aria-label="`${$t('player__playback_rate')}${playbackRate}x`">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5.5 18.5a8.5 8.5 0 1 1 13 0zm6.5-5 4-4" />
      </svg>
    </button>
    <template #content>
      <common-playback-rate-panel />
    </template>
  </material-popup-btn>
</template>

<script setup>
// import { computed } from '@common/utils/vueTools'
import { playbackRate } from '@renderer/store/player/playbackRate'

// const icon = computed(() => {
//   return playbackRate.value == 0
//     ? '#icon-volume-off-outline'
//     : playbackRate.value < 0.3
//       ? '#icon-volume-low-outline'
//       : playbackRate.value < 0.7
//         ? '#icon-volume-medium-outline'
//         : '#icon-volume-high-outline'
// })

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
  // color: var(--color-button-font);
  justify-content: center;
  align-items: center;
  transition: color @transition-normal;
  cursor: pointer;
  background-color: transparent;
  border: none;
  width: var(--q-footer-tool-size, 34px);
  height: var(--q-footer-tool-size, 34px);
  display: flex;
  flex-flow: column nowrap;
  padding: 0;
  border-radius: 50%;

  svg {
    transition: opacity @transition-fast;
    width: 22px;
    height: 22px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: .72;
    // filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.2));
  }
  &:hover {
    svg {
      opacity: .9;
    }
  }
  &:active {
    svg {
      opacity: 1;
    }
  }

  &.active {
    svg {
      color: var(--color-primary);
      opacity: .8;
    }
  }
}

</style>
