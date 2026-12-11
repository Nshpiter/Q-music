<template>
  <div :class="$style.container">
    <button type="button" :class="$style.verifyBtn" :disabled="disabled || busy" @click="verify">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3.5 5.5 6.2v5.4c0 4.3 2.8 7.8 6.5 8.9 3.7-1.1 6.5-4.6 6.5-8.9V6.2L12 3.5Z" />
        <path d="m9.2 12.1 2 2 3.8-4" />
      </svg>
      <span>{{ $t(busy ? 'kugou_verify_working' : 'kugou_verify_action') }}</span>
    </button>
    <p v-if="status" :class="[$style.statusPill, status == 'available' ? $style.statusOk : $style.statusWarn]" role="status">
      {{ $t('kugou_verify_' + status) }}
    </p>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { verifyKugouAccess } from '@renderer/utils/ipc'
const props = defineProps({ disabled: Boolean })
const emit = defineEmits(['verified', 'busy'])
const busy = ref(false)
const status = ref('')
const verify = async() => {
  if (props.disabled || busy.value) return
  busy.value = true
  status.value = ''
  emit('busy', true)
  try {
    status.value = await verifyKugouAccess()
    if (status.value == 'available') emit('verified')
  } catch { status.value = 'verification_failed' } finally { busy.value = false; emit('busy', false) }
}
</script>

<style lang="less" module>
.container {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.verifyBtn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 13px;
  border: none;
  border-radius: 10px;
  background: var(--q-surface-strong);
  box-shadow: inset 0 0 0 1px var(--q-outline);
  color: var(--color-font);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color .16s ease, box-shadow .16s ease, color .16s ease, transform .14s ease;

  svg {
    width: 15px;
    height: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.85;
    stroke-linecap: round;
    stroke-linejoin: round;
    color: var(--color-primary);
  }

  &:hover:not(:disabled) {
    color: var(--color-primary);
    box-shadow: inset 0 0 0 1px var(--color-primary-alpha-500);
    background: var(--color-primary-alpha-900);
  }

  &:active:not(:disabled) {
    transform: scale(.98);
  }

  &:disabled {
    opacity: .5;
    cursor: default;
  }
}
.statusPill {
  margin: 0;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  line-height: 1.4;
  font-weight: 550;
}
.statusOk {
  color: #0f766e;
  background: rgba(16, 185, 129, .12);
}
.statusWarn {
  color: #b45309;
  background: rgba(245, 158, 11, .14);
}
</style>
