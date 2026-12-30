<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { renderAsync } from 'docx-preview';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  srcUrl: string;
}>();

const hostEl = ref<HTMLElement | null>(null);
const styleEl = ref<HTMLElement | null>(null);
const contentEl = ref<HTMLElement | null>(null);

const loading = ref(false);
const errorMsg = ref('');
const zoomMode = ref<'fit' | 'actual'>('fit');
const computedScale = ref(1);
const naturalWidth = ref(794);
const naturalHeight = ref(1123);

let renderSeq = 0;
let resizeObserver: ResizeObserver | null = null;

function updateScale() {
  const host = hostEl.value;
  const content = contentEl.value;
  if (!host || !content) return;

  const firstSection = content.querySelector<HTMLElement>('section.sfpm-docx');
  const wrapper = content.querySelector<HTMLElement>('.sfpm-docx-wrapper');
  const measuredW = firstSection?.offsetWidth || wrapper?.scrollWidth || 794;
  const measuredH = wrapper?.scrollHeight || content.scrollHeight || 1123;

  if (measuredW > 100) naturalWidth.value = measuredW + 32;
  if (measuredH > 100) naturalHeight.value = measuredH;

  if (zoomMode.value === 'actual') {
    computedScale.value = 1;
    return;
  }
  const avail = Math.max(300, host.clientWidth - 20);
  computedScale.value = Math.min(1, avail / naturalWidth.value);
}

async function renderDocx() {
  const url = props.srcUrl;
  if (!url) return;
  const seq = ++renderSeq;
  loading.value = true;
  errorMsg.value = '';

  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`加载 Word 文件失败 (HTTP ${res.status})`);
    }
    const buf = await res.arrayBuffer();
    if (seq !== renderSeq) return;

    await nextTick();
    if (!contentEl.value || !styleEl.value) return;

    contentEl.value.innerHTML = '';
    styleEl.value.innerHTML = '';

    await renderAsync(buf, contentEl.value, styleEl.value, {
      className: 'sfpm-docx',
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      ignoreLastRenderedPageBreak: true,
      experimental: false,
      trimXmlDeclaration: true,
      useBase64URL: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
    });

    if (seq !== renderSeq) return;
    await nextTick();
    // Re-measure after embedded images finish decoding
    updateScale();
    setTimeout(() => {
      if (seq === renderSeq) updateScale();
    }, 180);
  } catch (err) {
    if (seq !== renderSeq) return;
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (seq === renderSeq) {
      loading.value = false;
    }
  }
}

watch(
  () => props.srcUrl,
  () => {
    void renderDocx();
  },
  { immediate: true },
);

watch(zoomMode, () => {
  updateScale();
});

onMounted(() => {
  if (hostEl.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      updateScale();
    });
    resizeObserver.observe(hostEl.value);
  }
});

onUnmounted(() => {
  resizeObserver?.disconnect();
});
</script>

<template>
  <div class="office-native-shell">
    <div class="office-native-toolbar">
      <span class="office-native-hint">真实 Word 排版预览（含模板样式、页眉页脚与嵌入图表）</span>
      <div class="office-native-btns">
        <button
          type="button"
          class="split-inline-act"
          :class="{ active: zoomMode === 'fit' }"
          @click="zoomMode = 'fit'"
        >
          自适应宽度 ({{ Math.round(computedScale * 100) }}%)
        </button>
        <button
          type="button"
          class="split-inline-act"
          :class="{ active: zoomMode === 'actual' }"
          @click="zoomMode = 'actual'"
        >
          100% 原尺寸
        </button>
      </div>
    </div>

    <div ref="hostEl" class="docx-native-viewport" :class="{ actual: zoomMode === 'actual' }">
      <div v-if="loading" class="split-empty-state">
        <SvgIcon name="loader" :size="18" class="spin" />
        <span>正在解析真实 Word 文档排版...</span>
      </div>

      <div v-else-if="errorMsg" class="split-empty-state">
        <SvgIcon name="alert" :size="20" />
        <div class="split-empty-title">真实 Word 预览加载失败</div>
        <div class="split-empty-sub">{{ errorMsg }}</div>
        <button type="button" class="btn btn-sm" @click="renderDocx">重试加载</button>
      </div>

      <div ref="styleEl" class="docx-style-mount"></div>
      <div
        v-show="!loading && !errorMsg"
        class="docx-scale-frame"
        :style="{
          width: `${Math.round(naturalWidth * computedScale)}px`,
          minHeight: `${Math.round(naturalHeight * computedScale)}px`,
        }"
      >
        <div
          ref="contentEl"
          class="docx-render-root"
          :style="{
            width: `${naturalWidth}px`,
            transform: `scale(${computedScale})`,
          }"
        ></div>
      </div>
    </div>
  </div>
</template>
