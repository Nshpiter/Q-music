<template>
  <div :class="['q-player-footer', $style.footer, { [$style.detailFooter]: isImmersiveDetail, [$style.commentVisible]: isImmersiveDetail && isShowPlayComment }]">
    <div v-if="!isImmersiveDetail" :class="$style.trackInfo">
      <button
        type="button"
        :class="$style.coverBtn"
        :aria-label="props.detail ? $t('player__hide_detail_tip') : $t('player__pic_tip')"
        @mousedown.stop
        @pointerdown.stop
        @click.stop="toggleDetail"
      >
        <img v-if="musicInfo.pic" :key="musicInfo.pic" :class="$style.coverImg" :src="musicInfo.pic" decoding="async" @error="handleImgError">
        <empty-cover-mark v-else :class="$style.coverPlaceholder" />
        <span :class="[$style.coverHint, { [$style.coverHintFlip]: props.detail }]" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M6 14l6-6 6 6" />
          </svg>
        </span>
      </button>
      <div :key="musicInfo.id || title" :class="$style.trackText">
        <div :class="$style.trackTitle">{{ title || notice }}</div>
        <div :class="$style.trackMetaRow">
          <div v-if="notice && title" :class="$style.trackMeta" role="status" :title="notice">{{ notice }}</div>
          <div v-else :class="[$style.trackMeta, { [$style.lyricGlass]: footerLines.length && appSetting['player.footerLyricGlass'] }]" :title="footerLines.length ? footerLines.map(line => line.text).join(' · ') : artist">
            <template v-if="footerLines.length"><template v-for="(line, index) in footerLines" :key="line.kind"><span v-if="index"> · </span><span :style="lyricStyle(line.kind)">{{ line.text }}</span></template></template>
            <template v-else>{{ artist }}</template>
          </div>
        </div>
      </div>
    </div>
    <div :class="['q-player-center-control', $style.centerControl]">
      <div ref="transportControls" :class="$style.playControl">
        <button type="button" :class="$style.playBtn" :aria-label="$t('player__prev')" @click="playPrev()">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="6.5" y="7" width="2.5" height="10" rx="1.25" />
            <path d="M17.6 7.65c.65-.43 1.4.04 1.4.82v7.06c0 .78-.75 1.25-1.4.82l-6.04-3.53a.95.95 0 0 1 0-1.64z" />
          </svg>
        </button>
        <button type="button" :class="[$style.playBtn, $style.playBtnPrimary]" :aria-label="(isPlay || isPlayPending) ? $t('player__pause') : $t('player__play')" @click="togglePlay">
          <svg v-if="isPlay || isPlayPending" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="7.6" y="6.4" width="3.4" height="11.2" rx="1.6" />
            <rect x="13" y="6.4" width="3.4" height="11.2" rx="1.6" />
          </svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9.1 6.7c0-.86.94-1.39 1.68-.95l8.08 4.82a1.65 1.65 0 0 1 0 2.86l-8.08 4.82c-.74.44-1.68-.09-1.68-.95z" />
          </svg>
        </button>
        <button type="button" :class="$style.playBtn" :aria-label="$t('player__next')" @click="playNext()">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="15" y="7" width="2.5" height="10" rx="1.25" />
            <path d="M6.4 7.65C5.75 7.22 5 7.69 5 8.47v7.06c0 .78.75 1.25 1.4.82l6.04-3.53a.95.95 0 0 0 0-1.64z" />
          </svg>
        </button>
      </div>
      <div :class="$style.progressRow">
        <span :class="$style.timeLabel">{{ nowPlayTimeStr }}</span>
        <div :class="$style.progressContent">
          <common-progress-bar
            :preview-anchor="transportControls"
            :class-name="$style.progress"
            :progress="progress"
            :handle-transition-end="handleTransitionEnd"
            :is-active-transition="isActiveTransition"
          />
        </div>
        <span :class="$style.timeLabel">{{ maxPlayTimeStr }}</span>
      </div>
      <div v-if="isImmersiveDetail && notice" :class="$style.detailNotice" role="status" :title="notice">{{ notice }}</div>
    </div>
    <div :class="$style.toolArea">
      <control-btns :class="$style.tools" :detail="isImmersiveDetail" />
      <player-favorite-button :dark="isImmersiveDetail" />
      <button
        type="button"
        class="q-player-tool"
        :class="$style.queueBtn"
        :aria-label="$t('play_queue__title')"
        :aria-expanded="isShowPlayQueue"
        :title="$t('play_queue__title')"
        @click.stop="togglePlayQueue"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3.5 5.5h16m-16 6h10m-10 6h7M16 13l5 3.5-5 3.5z" />
        </svg>
        <span v-if="tempPlayList.length" :class="$style.queueBadge">{{ queueBadgeText }}</span>
      </button>
    </div>
  </div>
</template>

<script setup>
import { playNext, playPrev, togglePlay } from '@renderer/core/player'
import { computed, ref, watch, onBeforeUnmount } from '@common/utils/vueTools'
import { useI18n } from '@renderer/plugins/i18n'
import { status, isPlay, isPlayPending, isShowPlayComment, isShowPlayQueue, musicInfo, tempPlayList } from '@renderer/store/player/state'
import { setMusicInfo, setShowPlayerDetail, setShowPlayQueue } from '@renderer/store/player/action'
import usePlayProgress from '@renderer/utils/compositions/usePlayProgress'
import { appSetting } from '@renderer/store/setting'
import { getLineAtTime } from '@renderer/store/player/lyric'
import { parseTimed } from '@common/utils/amllProtocol'
import { playProgress } from '@renderer/store/player/playProgress'

import PlayerFavoriteButton from './PlayDetail/components/PlayerFavoriteButton.vue'
import ControlBtns from './PlayDetail/components/ControlBtns.vue'
import EmptyCoverMark from '@renderer/components/common/EmptyCoverMark.vue'

const props = defineProps({
  detail: {
    type: Boolean,
    default: true,
  },
})

const {
  nowPlayTimeStr,
  maxPlayTimeStr,
  progress,
  isActiveTransition,
  handleTransitionEnd,
} = usePlayProgress()

// 歌手已在第二行单独展示，标题只显示歌名，避免拼接后被截断
const title = computed(() => musicInfo.name || '')
const artist = computed(() => musicInfo.singer || '')
const t = useI18n()
const notice = ref('')
let noticeTimer
// 短暂加载不替换歌手或歌词；同一次等待中从主源转到备用时不重新计时。
watch([status, () => musicInfo.id], ([text, id], [, previousId]) => {
  const hide = !text || text === t('player__end')
  if (id !== previousId || hide) {
    clearTimeout(noticeTimer)
    noticeTimer = undefined
    notice.value = ''
    if (hide) return
  }
  if (!isPlayPending.value || text === t('player__skipping_failed') || notice.value) {
    clearTimeout(noticeTimer)
    noticeTimer = undefined
    notice.value = text
    if (text === t('player__keeping_source')) {
      noticeTimer = setTimeout(() => { notice.value = ''; noticeTimer = undefined }, 3500)
    }
  } else if (!noticeTimer) {
    noticeTimer = setTimeout(() => { notice.value = status.value; noticeTimer = undefined }, 450)
  }
}, { immediate: true })
onBeforeUnmount(() => { clearTimeout(noticeTimer) })
const translations = computed(() => parseTimed(musicInfo.tlrc))
const readings = computed(() => parseTimed(musicInfo.rlrc))
const lyricStyle = kind => ({
  fontSize: Math.max(10, Math.min(22, appSetting['player.footerSize.' + kind] || 13)) + 'px',
  fontWeight: appSetting['player.footerBold.' + kind] ? 'bold' : 'normal',
  fontStyle: appSetting['player.footerItalic.' + kind] ? 'italic' : 'normal',
})
const footerLines = computed(() => {
  if (props.detail || !appSetting['player.showFooterLyric'] || !musicInfo.lrc) return []
  const line = getLineAtTime(playProgress.nowPlayTime)
  if (!line) return []
  const original = { text: line.text, kind: 'original' }
  const mode = appSetting['player.footerLyricLanguage']
  if (mode === 'original') return [original]
  const roman = mode === 'roman'
  const text = (roman ? readings : translations).value.get(line.time)
  if (!text) return [original]
  const extra = { text, kind: roman ? 'roman' : 'translation' }
  return mode === 'paired' ? [original, extra] : [extra]
})
const queueBadgeText = computed(() => tempPlayList.length > 99 ? '99+' : String(tempPlayList.length))
const isImmersiveDetail = computed(() => props.detail && appSetting['playDetail.style.layout'] == 'immersive')
const transportControls = ref(null)

const toggleDetail = () => {
  setShowPlayerDetail(!props.detail)
}

const togglePlayQueue = () => {
  setShowPlayQueue(!isShowPlayQueue.value)
}

const handleImgError = event => {
  if (event.currentTarget.getAttribute('src') === musicInfo.pic) setMusicInfo({ pic: null })
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.footer {
  position: relative;
  z-index: 2;
  flex: 0 0 calc(@height-player - 18px);
  height: calc(@height-player - 18px);
  overflow: hidden;
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(300px, 520px) max-content;
  column-gap: clamp(12px, 2vw, 24px);
  align-items: center;
  margin: 0 clamp(28px, 3vw, 50px) 18px;
  padding: 8px 16px;
  pointer-events: auto;
  box-sizing: border-box;
  -webkit-app-region: no-drag;
  border-radius: 24px;
  color: var(--color-font);
  background: var(--q-surface-strong);
  border: 1px solid var(--q-outline);
  box-shadow:
    inset 0 1px 0 var(--q-border),
    0 8px 24px rgba(22, 28, 26, .08);
  backdrop-filter: blur(calc(var(--q-glass-blur, 20px) * 1.3)) saturate(1.22);

  button:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
}

.trackInfo {
  width: 100%;
  justify-self: start;
  min-width: 0;
  height: 64px;
  padding: 4px 0;
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--color-font);
}
.coverBtn {
  position: relative;
  flex: none;
  width: 52px;
  height: 52px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: none;
  border-radius: 14px;
  color: var(--color-font-label);
  cursor: pointer;
  pointer-events: auto;
  -webkit-app-region: no-drag;
  background: var(--q-surface-strong);
  border: 1px solid var(--q-outline);
  box-shadow: 0 3px 10px rgba(22, 28, 26, .06);
  transition: transform @transition-fast, box-shadow @transition-fast, opacity @transition-fast;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .coverImg {
    animation: q-footer-cover-in .42s cubic-bezier(.22, 1, .36, 1);
  }

  &:hover {
    transform: translateY(-1px);
    box-shadow: 0 5px 14px rgba(22, 28, 26, .12);

    .coverHint {
      opacity: 1;
    }
  }

  &:active {
    transform: scale(.96);
    opacity: .88;
  }
}
.coverPlaceholder {
  width: 30px;
  height: 30px;
  color: var(--color-font-label);
}
.coverHint {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(31, 40, 36, .34);
  opacity: 0;
  transition: opacity @transition-fast;
  pointer-events: none;

  svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: #fff;
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: transform @transition-fast;
  }
}
.coverHintFlip {
  svg {
    transform: rotate(180deg);
  }
}
.trackText {
  min-width: 0;
  flex: auto;
  animation: q-footer-text-in .36s cubic-bezier(.22, 1, .36, 1);
}

@keyframes q-footer-cover-in {
  from {
    opacity: 0;
    transform: scale(.9);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
@keyframes q-footer-text-in {
  from {
    opacity: 0;
    transform: translateY(5px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes q-footer-icon-in {
  from {
    opacity: .3;
    transform: scale(.72);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
.trackTitle {
  max-width: 100%;
  line-height: 1.4;
  font-size: 15px;
  font-weight: 700;
  .mixin-ellipsis-1();
}
.trackMetaRow { display: flex; align-items: center; gap: 8px; margin-top: 4px; min-width: 0; }
.detailNotice {
  position: absolute;
  top: 100%;
  max-width: 100%;
  line-height: 18px;
  font-size: 12px;
  color: rgba(255, 255, 255, .85);
  .mixin-ellipsis-1();
}
.trackMeta {
  min-width: 0;
  flex: 0 1 auto;
  max-width: 100%;
  margin-top: 0;
  line-height: 1.35;
  font-size: 13px;
  color: var(--color-font-label);
  .mixin-ellipsis-1();
}

.lyricGlass {
  padding-inline: 6px;
  border-radius: 5px;
  background: var(--q-surface);
  backdrop-filter: blur(var(--q-glass-blur, 10px));
}

.centerControl {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  justify-self: center;
  min-width: 0;
  height: 64px;
  padding: 2px 10px 6px;
  display: flex;
  flex-flow: column nowrap;
  align-items: center;
  justify-content: center;
}

.progressContent {
  position: relative;
  height: 12px;
  padding: 5px 0;
  width: 100%;
}
.progress {
  --q-progress-track-color: var(--color-font-label);
  --q-progress-bar-color: var(--color-primary);
  --q-progress-drag-color: var(--color-primary-dark-100);
  height: 100%;
  box-shadow: inset 0 0 0 1px var(--q-border);
}

.barTransition {
  transition-property: transform;
  transition-timing-function: ease-out;
  transition-duration: 0.2s;
}
.timeLabel {
  font-size: 12px;
  line-height: 1;
  color: var(--color-font-label);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.progressRow {
  position: relative;
  width: 100%;
  height: 16px;
  margin-top: 7px;
  display: grid;
  grid-template-columns: 46px minmax(130px, 1fr) 46px;
  align-items: center;
  gap: 10px;

  // 当前播放时间比总时长略重一档，一眼锁定
  .timeLabel:first-child {
    color: var(--color-font);
    font-weight: 600;
  }

  // 总时长贴右对齐，使两端时间与进度条、封面边缘对称
  .timeLabel:last-child {
    text-align: right;
  }
}

.playControl {
  flex: none;
  height: 32px;
  display: flex;
  justify-content: center;
  align-items: center;
  color: var(--color-font);
  gap: 14px;
}
.playBtn {
  width: 34px;
  height: 34px;
  padding: 0;
  flex: none;
  color: currentColor;
  border: none;
  background: transparent;
  transition: opacity .2s ease, background-color @transition-fast, color @transition-fast, transform @transition-fast;
  opacity: .76;
  cursor: pointer;
  display: flex;
  justify-content: center;
  align-items: center;
  border-radius: 50%;

  svg {
    width: 20px;
    height: 20px;
    display: block;
    flex: none;
    fill: currentColor;
    stroke: none;
  }
  &:hover {
    opacity: 1;
    color: var(--color-primary);
    background-color: transparent;
    transform: translateY(-1px) scale(1.04);
  }
  &:active {
    opacity: 0.82;
    transform: scale(.96);
  }
}

.playBtnPrimary {
  // 实心圆形主按钮：底色取正文色（深色主题为浅色、浅色主题为深色），图标反色，一眼可辨
  width: 40px;
  height: 40px;
  color: rgb(from var(--color-main-background) r g b);
  background: var(--color-font);
  box-shadow: 0 4px 12px rgba(0, 0, 0, .16);
  opacity: 1;

  svg {
    width: 22px;
    height: 22px;
    animation: q-footer-icon-in .26s cubic-bezier(.34, 1.56, .64, 1);
  }

  &:hover {
    color: #fff;
    background: var(--color-primary);
    box-shadow: 0 6px 16px var(--color-primary-alpha-700);
    transform: translateY(-1px) scale(1.04);
  }
  &:active {
    transform: scale(.95);
  }
}

.toolArea {
  --q-footer-tool-size: 30px;
  --q-footer-tool-icon: 21px;
  --q-footer-tool-gap: 3px;
  --q-footer-tool-ink: color-mix(in srgb, var(--color-font) 82%, transparent);
  --q-footer-tool-accent: var(--color-primary-font);
  --q-footer-tool-hover: var(--q-icon-btn-hover-bg);
  width: 100%;
  justify-self: end;
  align-self: center;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--q-footer-tool-gap);
  padding-bottom: 0;
  -webkit-app-region: no-drag;

  :global(.q-player-tool) {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: var(--q-footer-tool-size);
    height: var(--q-footer-tool-size);
    padding: 0;
    border: 0;
    border-radius: 8px;
    color: var(--q-footer-tool-ink);
    background: transparent;
    cursor: pointer;
    transition: color @transition-fast, background-color @transition-fast, transform @transition-fast;

    > svg {
      display: block;
      flex: none;
      width: var(--q-footer-tool-icon);
      height: var(--q-footer-tool-icon);
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
      opacity: 1;
    }
    &:enabled:hover,
    &[aria-pressed='true'],
    &[aria-expanded='true'] {
      color: var(--q-footer-tool-accent);
      background: var(--q-footer-tool-hover);
    }
    &:enabled:active { transform: scale(.94); }
    &:disabled { opacity: .4; cursor: default; }
  }
}

.tools {
  min-width: 0;
  flex: none;
  width: max-content;
}

.queueBtn {
  position: relative;
}

.queueBadge {
  position: absolute;
  top: -3px;
  right: -4px;
  min-width: 15px;
  height: 15px;
  padding: 0 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border: 2px solid var(--color-content-background);
  border-radius: 8px;
  color: var(--color-content-background);
  background-color: var(--color-font);
  font-size: 9px;
  line-height: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.detailFooter {
  position: fixed;
  inset: auto 0 0;
  z-index: 12;
  display: block;
  width: 100%;
  height: 132px;
  margin: 0;
  padding: 0;
  overflow: visible;
  color: rgba(255, 255, 255, .94);
  background: transparent;
  border: none;
  border-radius: 0;
  box-shadow: none;
  backdrop-filter: none;
  pointer-events: none;

  &:before {
    display: none;
  }

  .trackInfo {
    display: none;
  }

  .centerControl {
    position: fixed;
    left: clamp(76px, 8vw, 132px);
    bottom: 28px;
    width: clamp(410px, 34vw, 570px);
    height: 94px;
    padding: 0;
    box-sizing: border-box;
    overflow: visible;
    border: none;
    border-radius: 0;
    color: rgba(255, 255, 255, .94);
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    pointer-events: auto;
    transition: opacity .36s ease, transform .46s cubic-bezier(.22, 1, .36, 1);
  }

  .playControl {
    position: relative;
    z-index: 1;
    height: 48px;
    gap: clamp(26px, 2.7vw, 42px);
    color: rgba(255, 255, 255, .94);
  }

  .playBtn {
    width: 40px;
    height: 40px;
    color: rgba(255, 255, 255, .78);
    opacity: 1;

    svg {
      width: 24px;
      height: 24px;
    }

    &:hover {
      color: #fff;
      background: transparent;
      transform: translateY(-1px) scale(1.04);
    }
  }

  .playBtnPrimary {
    width: 54px;
    height: 54px;
    color: #fff;
    background: transparent;
    border: none;
    box-shadow: none;
    backdrop-filter: none;

    svg {
      width: 30px;
      height: 30px;
      filter: drop-shadow(0 4px 12px rgba(0, 0, 0, .28));
    }

    &:hover {
      color: #fff;
      background: transparent;
      box-shadow: none;
      transform: translateY(-1px) scale(1.04);
    }
  }

  .progressRow {
    position: relative;
    z-index: 1;
    grid-template-columns: 38px minmax(130px, 1fr) 38px;
    gap: 9px;
    margin-top: 7px;
  }

  .timeLabel,
  .progressRow .timeLabel:first-child {
    color: rgba(255, 255, 255, .62);
  }

  .progress {
    --q-progress-track-color: rgba(255, 255, 255, .24);
    --q-progress-bar-color: rgba(255, 255, 255, .94);
    --q-progress-drag-color: #fff;
    box-shadow: none;
  }

  .toolArea {
    --q-footer-tool-ink: rgba(255, 255, 255, .86);
    --q-footer-tool-accent: #fff;
    --q-footer-tool-hover: rgba(255, 255, 255, .16);
    position: fixed;
    right: clamp(34px, 4.4vw, 68px);
    bottom: 34px;
    width: auto;
    max-width: min(48vw, 620px);
    height: 48px;
    padding: 0 9px;
    box-sizing: border-box;
    overflow: hidden;
    isolation: isolate;
    border: none;
    border-radius: 24px;
    color: rgba(255, 255, 255, .86);
    background:
      linear-gradient(145deg, rgba(255, 255, 255, .12), rgba(255, 255, 255, .025) 52%, rgba(7, 12, 16, .14)),
      rgba(18, 23, 27, .18);
    box-shadow:
      inset 0 1px 0 rgba(255, 255, 255, .2),
      inset 0 -1px 0 rgba(255, 255, 255, .045),
      0 18px 48px rgba(0, 0, 0, .2);
    backdrop-filter: blur(30px) saturate(1.45) brightness(1.08);
    pointer-events: auto;
    transition: opacity .36s ease, transform .46s cubic-bezier(.22, 1, .36, 1);

    &:before {
      content: '';
      position: absolute;
      z-index: -1;
      inset: 0;
      border-radius: inherit;
      background:
        radial-gradient(110% 130% at 8% -35%, rgba(255, 255, 255, .22), transparent 48%),
        radial-gradient(100% 120% at 100% 135%, rgba(133, 205, 191, .1), transparent 56%);
      pointer-events: none;
    }
  }

  .tools {
    flex: none;
  }

  .queueBadge {
    border-color: rgba(18, 22, 25, .82);
  }
}

// 窄窗口下中间播放簇与右侧工具簇仍保持独立区域；工具簇允许横向滚动，
// 避免固定宽度和大量按钮互相覆盖或被 overflow 裁掉。
@media (max-width: 1100px) {
  .detailFooter {
    .centerControl {
      left: clamp(32px, 5vw, 76px);
      width: clamp(224px, 40vw, 420px);
    }

    .toolArea {
      right: clamp(18px, 3vw, 34px);
      max-width: min(47vw, 420px);
      justify-content: flex-start;
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;

      &::-webkit-scrollbar {
        display: none;
      }
    }
  }
}

:global(body.immersive-controls-hidden) .detailFooter {
  .centerControl,
  .toolArea {
    opacity: 0;
    visibility: hidden;
    transform: translateY(22px) scale(.98);
    pointer-events: none;
    transition:
      opacity .3s ease,
      visibility 0s linear .3s,
      transform .42s cubic-bezier(.22, 1, .36, 1);
  }
}

.detailFooter.commentVisible {
  .toolArea {
    // 评论面板开启时保留工具栏，并停靠在底部空白区。
    right: clamp(34px, 4.4vw, 68px);
    bottom: 24px;
    max-width: min(46vw, 600px);
  }

  .centerControl {
    // 评论三栏布局中播放条只占封面列，不再伸入中间歌词列。
    left: clamp(42px, 5vw, 82px);
    width: clamp(230px, 22vw, 320px);
  }
}

// 常规沉浸布局：播放簇与进度条精确贴合封面宽度与中轴（锚点由 PlayDetail/useCoverAnchor 发布）。
// 变量缺失时回退到原有的 clamp 估算；评论布局有独立的过渡几何，不参与锚定。
.detailFooter:not(.commentVisible) .centerControl {
  left: var(--q-detail-cover-left, clamp(76px, 8vw, 132px));
  width: var(--q-detail-cover-width, clamp(410px, 34vw, 570px));
}

@media (max-width: 1280px) {
  .footer {
    grid-template-columns: minmax(120px, 1fr) minmax(300px, 420px) max-content;
    column-gap: 12px;
    margin: 0 20px 16px clamp(22px, 3vw, 44px);
    padding-inline: 14px;
  }

  .trackInfo {
    gap: 10px;
  }

  .trackTitle {
    font-size: 14px;
  }

  .toolArea {
    --q-footer-tool-size: 28px;
    --q-footer-tool-gap: 2px;
  }
}

@media (max-width: 1100px) {
  .footer {
    grid-template-columns: minmax(120px, 1fr) minmax(270px, 380px) minmax(230px, 1fr);
  }

  .footer:not(.detailFooter) .toolArea {
    flex-wrap: wrap;
    align-content: center;
  }

  .footer:not(.detailFooter) .tools {
    display: contents;
  }
}

@media (max-width: 980px) {
  .footer {
    grid-template-columns: minmax(100px, 1fr) minmax(240px, 340px) minmax(180px, 1fr);
    column-gap: 10px;
    margin: 0 18px 14px 16px;
  }

  .trackInfo {
    gap: 9px;
  }

  .coverBtn {
    width: 48px;
    height: 48px;
  }

  .toolArea {
    --q-footer-tool-size: 24px;
    --q-footer-tool-icon: 20px;
    --q-footer-tool-gap: 1px;
  }
}
</style>
