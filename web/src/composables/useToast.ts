import { readonly, ref } from 'vue';

export type ToastLevel = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  level: ToastLevel;
  message: string;
}

const MAX_TOASTS = 4;
const items = ref<ToastItem[]>([]);
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let nextToastId = 1;

export function dismissToast(id: number): void {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
  items.value = items.value.filter((item) => item.id !== id);
}

export function clearToasts(): void {
  for (const timer of timers.values()) {
    clearTimeout(timer);
  }
  timers.clear();
  items.value = [];
}

export function showToast(message: string, level: ToastLevel = 'info', durationMs = 3600): number {
  const clean = String(message || '').trim();
  if (!clean) return -1;

  // Deduplicate identical active toast by refreshing its timer
  const existing = items.value.find((t) => t.message === clean && t.level === level);
  if (existing) {
    const oldTimer = timers.get(existing.id);
    if (oldTimer) clearTimeout(oldTimer);
    if (durationMs > 0) {
      timers.set(
        existing.id,
        setTimeout(() => dismissToast(existing.id), durationMs),
      );
    }
    return existing.id;
  }

  const id = nextToastId++;
  items.value = [...items.value, { id, level, message: clean }];
  while (items.value.length > MAX_TOASTS) {
    const oldest = items.value[0];
    if (oldest) dismissToast(oldest.id);
  }

  if (durationMs > 0) {
    timers.set(
      id,
      setTimeout(() => dismissToast(id), durationMs),
    );
  }
  return id;
}

export const toast = {
  info: (msg: string, durationMs = 3200) => showToast(msg, 'info', durationMs),
  success: (msg: string, durationMs = 2800) => showToast(msg, 'success', durationMs),
  warning: (msg: string, durationMs = 4200) => showToast(msg, 'warning', durationMs),
  error: (msg: string, durationMs = 5200) => showToast(msg, 'error', durationMs),
};

export function useToast() {
  return {
    toasts: readonly(items),
    showToast,
    dismissToast,
    clearToasts,
    toast,
  };
}
