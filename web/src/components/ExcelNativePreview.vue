<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import VueOfficeExcel from '@vue-office/excel';
import '@vue-office/excel/lib/index.css';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  srcUrl: string;
}>();

const hostEl = ref<HTMLElement | null>(null);
const loading = ref(false);
const errorMsg = ref('');
const excelBuffer = ref<ArrayBuffer | null>(null);
const renderKey = ref(0);

let fetchSeq = 0;
let resizeObserver: ResizeObserver | null = null;
let resizeDebounce: ReturnType<typeof setTimeout> | null = null;

const excelOptions = {
  xls: false,
  minColLength: 0,
  minRowLength: 0,
  widthOffset: 10,
  heightOffset: 10,
  showContextmenu: false,
};

async function loadExcelBinary() {
  const url = props.srcUrl;
  if (!url) return;
  const seq = ++fetchSeq;
  loading.value = true;
  errorMsg.value = '';
  excelBuffer.value = null;

  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`加载 Excel 文件失败 (HTTP ${res.status})`);
    }
    const buf = await res.arrayBuffer();
    if (seq !== fetchSeq) return;
    excelBuffer.value = buf;
    renderKey.value++;
  } catch (err) {
    if (seq !== fetchSeq) return;
    errorMsg.value = err instanceof Error ? err.message : String(err);
    loading.value = false;
  }
}

function handleRendered() {
  loading.value = false;
}

function handleError(err: unknown) {
  loading.value = false;
  errorMsg.value =
    err instanceof Error ? err.message : typeof err === 'string' ? err : 'Excel 渲染异常，可切换至「结构化修订」查看';
}

watch(
  () => props.srcUrl,
  () => {
    void loadExcelBinary();
  },
  { immediate: true },
);

onMounted(() => {
  if (hostEl.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (resizeDebounce) clearTimeout(resizeDebounce);
      resizeDebounce = setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
      }, 90);
    });
    resizeObserver.observe(hostEl.value);
  }
});

onUnmounted(() => {
  resizeObserver?.disconnect();
  if (resizeDebounce) clearTimeout(resizeDebounce);
});
</script>

<template>
  <div class="office-native-shell excel-native-shell">
    <div class="office-native-toolbar">
      <span class="office-native-hint">真实 Excel 工作簿预览（支持多 Sheet 切换、合并单元格与原始样式）</span>
    </div>

    <div ref="hostEl" class="excel-native-host">
      <div v-if="loading" class="excel-native-overlay">
        <SvgIcon name="loader" :size="18" class="spin" />
        <span>正在解析真实 Excel 工作簿...</span>
      </div>

      <div v-if="errorMsg" class="split-empty-state">
        <SvgIcon name="alert" :size="20" />
        <div class="split-empty-title">真实 Excel 预览加载失败</div>
        <div class="split-empty-sub">{{ errorMsg }}</div>
        <button type="button" class="btn btn-sm" @click="loadExcelBinary">重试加载</button>
      </div>

      <VueOfficeExcel
        v-if="excelBuffer && !errorMsg"
        :key="renderKey"
        :src="excelBuffer"
        :options="excelOptions"
        class="vue-office-excel-box"
        @rendered="handleRendered"
        @error="handleError"
      />
    </div>
  </div>
</template>
