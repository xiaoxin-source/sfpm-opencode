<script setup lang="ts">
import { nextTick, ref } from 'vue';
import type { ConversationDetail } from '../api';
import { formatCompactTokens } from '../utils/formatters';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  sidebarCollapsed: boolean;
  currentConv: ConversationDetail | null;
  totalSessionAssetsCount: number;
}>();

const emit = defineEmits<{
  (e: 'toggle-sidebar'): void;
  (e: 'rename-title', title: string): void;
  (e: 'open-token-modal'): void;
  (e: 'open-assets-modal'): void;
  (e: 'open-model-modal'): void;
}>();

const editingTopTitle = ref(false);
const topTitleDraft = ref('');

function startTopTitleRename() {
  if (!props.currentConv) return;
  editingTopTitle.value = true;
  topTitleDraft.value = props.currentConv.title;
  nextTick(() => {
    const el = document.querySelector<HTMLInputElement>('.topbar-rename-input');
    el?.focus();
    el?.select();
  });
}

function cancelTopTitleRename() {
  editingTopTitle.value = false;
  topTitleDraft.value = '';
}

function commitTopTitleRename() {
  if (!editingTopTitle.value || !props.currentConv) return;
  const nextTitle = topTitleDraft.value.trim();
  editingTopTitle.value = false;
  if (!nextTitle || nextTitle === props.currentConv.title) return;
  emit('rename-title', nextTitle);
}
</script>

<template>
  <header class="topbar">
    <div class="topbar-left">
      <button
        v-if="sidebarCollapsed"
        type="button"
        class="icon-btn"
        title="展开左侧会话栏"
        @click="emit('toggle-sidebar')"
      >
        <SvgIcon name="panel-left" :size="16" />
      </button>

      <div class="conv-heading-wrap">
        <input
          v-if="editingTopTitle"
          v-model="topTitleDraft"
          type="text"
          class="topbar-rename-input"
          maxlength="120"
          @keydown.enter.prevent="commitTopTitleRename"
          @keydown.esc.prevent="cancelTopTitleRename"
          @blur="commitTopTitleRename"
        />
        <template v-else>
          <div
            class="conv-heading editable"
            title="双击重命名当前会话"
            @dblclick="startTopTitleRename"
          >
            {{ currentConv?.title || '新会话' }}
          </div>
          <button
            v-if="currentConv"
            type="button"
            class="topbar-edit-btn"
            title="重命名当前会话"
            @click="startTopTitleRename"
          >
            <SvgIcon name="pencil" :size="13" />
          </button>
        </template>
      </div>
    </div>

    <div class="topbar-right">
      <button
        v-if="currentConv"
        type="button"
        class="topbar-pill-btn tabular"
        :title="`本对话 Token 明细 · 输入 ${(currentConv.totalTokenUsage?.promptTokens || 0).toLocaleString()} · 输出 ${(currentConv.totalTokenUsage?.completionTokens || 0).toLocaleString()} · ${currentConv.totalTokenUsage?.requestCount || 0} 次调用`"
        @click="emit('open-token-modal')"
      >
        <SvgIcon name="activity" :size="14" />
        <span>{{ formatCompactTokens(currentConv.totalTokenUsage?.totalTokens) }} tokens</span>
      </button>

      <button
        type="button"
        class="topbar-pill-btn"
        title="查看本会话已上传的文件与各阶段产出物"
        @click="emit('open-assets-modal')"
      >
        <SvgIcon name="folder" :size="14" />
        <span>资产</span>
        <span v-if="totalSessionAssetsCount > 0" class="count-pill tabular">{{ totalSessionAssetsCount }}</span>
      </button>

      <button
        type="button"
        class="icon-btn"
        title="模型与服务配置"
        @click="emit('open-model-modal')"
      >
        <SvgIcon name="settings" :size="16" />
      </button>
    </div>
  </header>
</template>
