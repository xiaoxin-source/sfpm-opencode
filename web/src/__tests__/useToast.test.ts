import { afterEach, describe, expect, it } from 'vitest';
import { clearToasts, dismissToast, showToast, toast, useToast } from '../composables/useToast';

describe('useToast global notification composable', () => {
  afterEach(() => {
    clearToasts();
  });

  it('adds, deduplicates, caps at 4 and dismisses toast items', () => {
    const { toasts } = useToast();
    const id1 = toast.success('保存成功', 0);
    const id1Dup = toast.success('保存成功', 0);
    expect(id1Dup).toBe(id1);
    expect(toasts.value.length).toBe(1);

    showToast('提示 2', 'info', 0);
    showToast('警告 3', 'warning', 0);
    showToast('错误 4', 'error', 0);
    showToast('错误 5', 'error', 0);
    expect(toasts.value.length).toBe(4);
    expect(toasts.value[0].message).toBe('提示 2');

    dismissToast(toasts.value[0].id);
    expect(toasts.value.length).toBe(3);
  });
});
