<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import type { ConversationSummary, HealthResponse, TokenUsageSummary } from '../api';
import { formatCompactTokens, formatRelativeTime, getConversationTooltip } from '../utils/formatters';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  collapsed: boolean;
  activeMainView: 'chat' | 'skills';
  enabledSkillsCount: number;
  conversations: ConversationSummary[];
  currentConvId?: string;
  streamingConvIds: Record<string, boolean>;
  globalTokenUsage: TokenUsageSummary;
  health: HealthResponse | null;
}>();

const emit = defineEmits<{
  (e: 'toggle-sidebar'): void;
  (e: 'new-conversation'): void;
  (e: 'open-skills'): void;
  (e: 'select-conversation', id: string): void;
  (e: 'rename-conversation', convId: string, title: string): void;
  (e: 'toggle-pin', conv: ConversationSummary): void;
  (e: 'delete-conversation', id: string): void;
  (e: 'open-token-modal'): void;
  (e: 'open-runtime-modal'): void;
}>();

const convSearchQuery = ref('');
const renamingConvId = ref<string | null>(null);
const renameDraft = ref('');

const filteredConversations = computed(() => {
  const kw = convSearchQuery.value.trim().toLowerCase();
  if (!kw) return props.conversations;
  return props.conversations.filter((c) => {
    const stageText = [
      c.stages?.cosmic ? 'cosmic 功能点 excel' : '',
      c.stages?.reqDoc ? '需求文档 word docx' : '',
      c.stages?.diagrams ? '架构图 用例图 时序图 uml' : '',
    ].join(' ');
    return `${c.title} ${stageText}`.toLowerCase().includes(kw);
  });
});

function startSidebarRename(c: ConversationSummary, ev?: Event) {
  ev?.stopPropagation();
  renamingConvId.value = c.id;
  renameDraft.value = c.title;
  nextTick(() => {
    const el = document.querySelector<HTMLInputElement>('.conv-rename-input');
    el?.focus();
    el?.select();
  });
}

function cancelSidebarRename() {
  renamingConvId.value = null;
  renameDraft.value = '';
}

function commitSidebarRename(convId: string) {
  if (renamingConvId.value !== convId) return;
  const nextTitle = renameDraft.value.trim();
  const existing = props.conversations.find((c) => c.id === convId);
  renamingConvId.value = null;
  if (!nextTitle || (existing && nextTitle === existing.title)) return;
  emit('rename-conversation', convId, nextTitle);
}
</script>

<template>
  <aside class="sidebar" :class="{ collapsed }">
    <div class="sidebar-top">
      <div class="sidebar-brand">
        <div class="brand-mark" aria-hidden="true">S</div>
        <span class="brand-name">SFPM</span>
        <span class="brand-tag">Studio</span>
      </div>
      <button
        type="button"
        class="icon-btn"
        title="收起侧栏"
        @click="emit('toggle-sidebar')"
      >
        <SvgIcon name="panel-left" :size="16" />
      </button>
    </div>

    <button type="button" class="new-chat-btn" @click="emit('new-conversation')">
      <SvgIcon name="plus" :size="15" />
      <span>新建会话</span>
    </button>

    <div class="sidebar-workspace-nav">
      <button
        type="button"
        class="sidebar-nav-btn"
        :class="{ active: activeMainView === 'skills' }"
        @click="emit('open-skills')"
      >
        <span class="sidebar-nav-left">
          <SvgIcon name="book" :size="15" />
          <span>技能库</span>
        </span>
        <span class="sidebar-nav-badge tabular" title="当前已启用技能数">
          {{ enabledSkillsCount }}
        </span>
      </button>
    </div>

    <div class="sidebar-search-wrap">
      <SvgIcon name="search" :size="14" class="sidebar-search-icon" />
      <input
        v-model="convSearchQuery"
        type="text"
        class="sidebar-search-input"
        placeholder="搜索会话..."
      />
      <button
        v-if="convSearchQuery"
        type="button"
        class="sidebar-search-clear"
        title="清空搜索"
        @click="convSearchQuery = ''"
      >
        <SvgIcon name="x" :size="13" />
      </button>
    </div>

    <div class="sidebar-section-label">会话列表</div>

    <div class="conv-list">
      <div
        v-for="c in filteredConversations"
        :key="c.id"
        class="conv-item"
        :class="{ active: currentConvId === c.id, pinned: c.pinned }"
        :title="getConversationTooltip(c)"
        @click="emit('select-conversation', c.id)"
      >
        <input
          v-if="renamingConvId === c.id"
          v-model="renameDraft"
          type="text"
          class="conv-rename-input"
          maxlength="120"
          @click.stop
          @keydown.enter.prevent="commitSidebarRename(c.id)"
          @keydown.esc.prevent="cancelSidebarRename"
          @blur="commitSidebarRename(c.id)"
        />
        <template v-else>
          <div
            class="conv-item-left"
            @dblclick.stop="startSidebarRename(c, $event)"
          >
            <SvgIcon v-if="c.pinned" name="pin" :size="12" class="conv-pin-icon" />
            <span class="conv-item-title">{{ c.title }}</span>
          </div>

          <div class="conv-item-right">
            <span
              v-if="c.stages && (c.stages.cosmic || c.stages.reqDoc || c.stages.diagrams)"
              class="stage-dots"
              aria-hidden="true"
            >
              <span v-if="c.stages.cosmic" class="stage-dot dot-cosmic" title="COSMIC"></span>
              <span v-if="c.stages.reqDoc" class="stage-dot dot-req" title="需求文档"></span>
              <span v-if="c.stages.diagrams" class="stage-dot dot-diag" title="架构图/UML"></span>
            </span>
            <span v-if="c.isRunning || streamingConvIds[c.id]" class="conv-running-tag">
              <span class="live-dot"></span>
            </span>
            <span v-else class="conv-item-time">{{ formatRelativeTime(c.updatedAt) }}</span>
          </div>
        </template>

        <div class="conv-item-actions" @click.stop>
          <button
            type="button"
            class="conv-act-btn"
            :class="{ 'pin-active': c.pinned }"
            :title="c.pinned ? '取消置顶' : '置顶会话'"
            @click="emit('toggle-pin', c)"
          >
            <SvgIcon name="pin" :size="13" />
          </button>
          <button
            type="button"
            class="conv-act-btn"
            title="重命名会话"
            @click="startSidebarRename(c, $event)"
          >
            <SvgIcon name="pencil" :size="13" />
          </button>
          <button
            type="button"
            class="conv-act-btn danger"
            title="删除对话"
            @click="emit('delete-conversation', c.id)"
          >
            <SvgIcon name="trash" :size="13" />
          </button>
        </div>
      </div>

      <div v-if="filteredConversations.length === 0" class="sidebar-empty-hint">
        {{ convSearchQuery ? '没有匹配的会话' : '暂无会话' }}
      </div>
    </div>

    <div class="sidebar-footer">
      <div
        class="sidebar-foot-row"
        :title="`累计输入 ${(globalTokenUsage.promptTokens || 0).toLocaleString()} · 输出 ${(globalTokenUsage.completionTokens || 0).toLocaleString()} · 共 ${globalTokenUsage.requestCount || 0} 次请求`"
        @click="currentConvId && emit('open-token-modal')"
      >
        <span class="foot-left">
          <SvgIcon name="activity" :size="14" />
          <span>累计用量</span>
        </span>
        <span class="foot-right tabular">{{ formatCompactTokens(globalTokenUsage.totalTokens) }}</span>
      </div>

      <div class="sidebar-foot-row" @click="emit('open-runtime-modal')">
        <span class="foot-left">
          <span
            class="status-dot"
            :class="health?.opencode?.healthy ? 'online' : 'offline'"
          ></span>
          <span>
            OpenCode {{ health?.opencode?.healthy ? `v${health?.opencode?.version || ''}` : '未连接' }}
          </span>
        </span>
        <span class="foot-right">
          <span>{{ health?.opencode?.agents?.length || 7 }} Agents</span>
          <SvgIcon name="chevron-right" :size="13" />
        </span>
      </div>
    </div>
  </aside>
</template>
