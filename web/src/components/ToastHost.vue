<script setup lang="ts">
import { useToast, type ToastLevel } from '../composables/useToast';
import SvgIcon from './SvgIcon.vue';

const { toasts, dismissToast } = useToast();

function iconForLevel(level: ToastLevel): string {
  if (level === 'success') return 'check-circle';
  if (level === 'warning') return 'alert';
  if (level === 'error') return 'x-circle';
  return 'sparkle';
}
</script>

<template>
  <div v-if="toasts.length > 0" class="toast-host" role="status" aria-live="polite">
    <div
      v-for="item in toasts"
      :key="item.id"
      class="toast-card"
      :class="`toast-${item.level}`"
    >
      <SvgIcon :name="iconForLevel(item.level)" :size="15" class="toast-icon" />
      <span class="toast-text">{{ item.message }}</span>
      <button
        type="button"
        class="toast-close-btn"
        title="关闭提示"
        @click="dismissToast(item.id)"
      >
        <SvgIcon name="x" :size="13" />
      </button>
    </div>
  </div>
</template>
