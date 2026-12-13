<template>
  <div :class="$style.setting">
    <div :class="$style.info">
      <span>{{ playbackRate.toFixed(2) }}x</span>
      <div :class="$style.control">
        <base-checkbox
          :id="checkboxId"
          :model-value="appSetting['player.preservesPitch']"
          :label="$t('player__playback_preserves_pitch')"
          @update:model-value="updatePreservesPitch"
        />
        <base-btn min @click="handleUpdatePlaybackRate(100)">{{ $t('player__playback_rate_reset_btn') }}</base-btn>
      </div>
    </div>
    <base-slider-bar :class="$style.slider" :value="playbackRate * 100" :min="10" :max="250" @change="handleUpdatePlaybackRate" />
  </div>
</template>

<script setup>
// 播放倍速面板：供倍速按钮弹窗与播放栏「更多」菜单共用
import { getCurrentInstance } from 'vue'
import { playbackRate } from '@renderer/store/player/playbackRate'
import { appSetting, updateSetting } from '@renderer/store/setting'

// 主播放栏与播放详情页的控制栏可能同时挂载，复选框 id 需按实例区分
const checkboxId = `player__playback_preserves_pitch_${getCurrentInstance()?.uid ?? 0}`

const handleUpdatePlaybackRate = (val) => {
  window.app_event.setPlaybackRate(Math.round(val) / 100)
}

const updatePreservesPitch = (enabled) => {
  updateSetting({ 'player.preservesPitch': enabled })
}
</script>

<style lang="less" module>
.setting {
  display: flex;
  flex-flow: column nowrap;
  padding: 2px 3px;
  gap: 8px;
  width: 300px;
}

.info {
  display: flex;
  flex-flow: row nowrap;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  span {
    line-height: 1.2;
  }
}

.control {
  align-items: center;
  display: flex;
  gap: 10px;
}

.slider {
  width: 100%;
}
</style>
