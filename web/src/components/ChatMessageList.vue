<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import type {
  ChatMessageRecord,
  DiagramArtifactEntry,
  GeneratedArtifact,
  InteractiveOptionItem,
  PermissionReplyDecision,
  TraceEventItem,
  TraceProgressInfo,
} from '../api';
import {
  copyToClipboard,
  formatBytes,
  formatCompactTokens,
  formatFullDateTime,
  formatMessageTime,
  renderMarkdown,
} from '../utils/formatters';
import ArtifactCards from './ArtifactCards.vue';
import ChatWelcomeStage from './ChatWelcomeStage.vue';
import OptionConfigCard from './OptionConfigCard.vue';
import PermissionApprovalCard from './PermissionApprovalCard.vue';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  convId: string;
  messages: ChatMessageRecord[];
  hasRequirementDoc: boolean;
  isStreaming: boolean;
  isUploading: boolean;
  submittedCardIds: Record<string, boolean>;
  templateSyncMap: Record<string, number>;
  replyingPermissionIds: Record<string, boolean>;
}>();

const emit = defineEmits<{
  (e: 'trigger-file-select', accept: string, autoPromptHint?: string): void;
  (e: 'attach-sample-excel'): void;
  (e: 'submit-form', visibleText: string, hiddenContext: string, cardId: string): void;
  (e: 'option-click', opt: InteractiveOptionItem): void;
  (e: 'reply-permission', requestId: string, decision: PermissionReplyDecision, reason?: string): void;
  (e: 'preview-artifact', art: GeneratedArtifact): void;
  (e: 'ask-revision', art: GeneratedArtifact): void;
  (e: 'quick-prompt', prompt: string, autoSend: boolean): void;
  (e: 'fullscreen-diagram', diag: DiagramArtifactEntry): void;
  (e: 'ask-diagram-revision', diag: DiagramArtifactEntry): void;
  (e: 'open-token-modal'): void;
  (e: 'retry-user-message', msg: ChatMessageRecord): void;
  (e: 'regenerate-assistant-message', msg: ChatMessageRecord): void;
}>();

const expandedTraces = ref<Record<string, boolean>>({});
const copiedMsgId = ref<string | null>(null);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

// Track message status transitions so completed traces auto-collapse like before
const prevStatusMap = new Map<string, string | undefined>();
watch(
  () => props.messages.map((m) => `${m.id}:${m.status || ''}`).join('|'),
  () => {
    for (const m of props.messages) {
      const prev = prevStatusMap.get(m.id);
      if (prev === 'streaming' && m.status && m.status !== 'streaming') {
        expandedTraces.value[m.id] = false;
      }
      prevStatusMap.set(m.id, m.status);
    }
  },
  { immediate: true },
);

const latestReqFormCardId = computed(() => {
  let latest = '';
  for (const m of props.messages) {
    if (m.optionCard?.reqDocForm) latest = m.optionCard.id;
  }
  return latest;
});

const latestDiagramFormCardId = computed(() => {
  let latest = '';
  for (const m of props.messages) {
    if (m.optionCard?.diagramForm) latest = m.optionCard.id;
  }
  return latest;
});

function isTraceExpanded(msgId: string, msgStatus?: string): boolean {
  if (msgId in expandedTraces.value) return expandedTraces.value[msgId];
  return msgStatus === 'streaming';
}

function toggleTrace(msgId: string, msgStatus?: string) {
  expandedTraces.value[msgId] = !isTraceExpanded(msgId, msgStatus);
}

function getActiveBatchProgress(msg: ChatMessageRecord): TraceProgressInfo | null {
  if (msg.role !== 'assistant' || msg.status !== 'streaming' || !msg.traces?.length) return null;
  for (let i = msg.traces.length - 1; i >= 0; i--) {
    const tr = msg.traces[i];
    if (tr.status === 'running' && tr.progress) {
      return tr.progress;
    }
  }
  return null;
}

function getActiveRunningTrace(msg: ChatMessageRecord): TraceEventItem | null {
  if (msg.role !== 'assistant' || msg.status !== 'streaming' || !msg.traces?.length) return null;
  for (let i = msg.traces.length - 1; i >= 0; i--) {
    const tr = msg.traces[i];
    if (tr.status === 'running') return tr;
  }
  return null;
}

async function handleCopyMessage(msgId: string, text: string) {
  const ok = await copyToClipboard(text);
  if (ok) {
    copiedMsgId.value = msgId;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      if (copiedMsgId.value === msgId) copiedMsgId.value = null;
    }, 1800);
  }
}

onUnmounted(() => {
  if (copyResetTimer) clearTimeout(copyResetTimer);
});
</script>

<template>
  <div class="chat-container" :class="{ 'is-empty': !messages.length }">
    <!-- Minimalist Empty Welcome State -->
    <ChatWelcomeStage
      v-if="!messages.length"
      @trigger-file-select="(accept, hint) => emit('trigger-file-select', accept, hint)"
      @attach-sample-excel="emit('attach-sample-excel')"
    />

    <!-- Conversation Messages -->
    <div
      v-for="msg in messages"
      :key="msg.id"
      class="msg-row"
      :class="msg.role"
    >
      <div class="msg-bubble">
        <div v-if="msg.role === 'assistant'" class="msg-header">
          <span class="msg-author">
            <span class="author-mark" aria-hidden="true">S</span>
            <strong>SFPM</strong>
            <span v-if="msg.modelDisplayName" class="author-model">{{ msg.modelDisplayName }}</span>
          </span>
          <span class="msg-status-meta">
            <span v-if="msg.status === 'streaming'" class="streaming-badge">
              <span class="live-dot"></span>
              <span>编排与生成中</span>
            </span>
          </span>
        </div>

        <!-- User Selected Skills, Connectors & Attachments -->
        <div
          v-if="msg.selectedSkills?.length || msg.selectedConnectors?.length"
          class="user-selected-skills"
        >
          <div
            v-for="sk in msg.selectedSkills"
            :key="'sk_' + sk.slug"
            class="msg-skill-chip"
            :title="sk.slug"
          >
            <SvgIcon name="skill-wand" :size="13" />
            <span>{{ sk.displayName }}</span>
          </div>
          <div
            v-for="conn in msg.selectedConnectors"
            :key="'mcp_' + conn.id"
            class="msg-skill-chip msg-connector-chip"
            :title="conn.id"
          >
            <SvgIcon name="plug" :size="13" />
            <span>{{ conn.displayName }}</span>
          </div>
        </div>

        <div v-if="msg.attachments?.length" class="user-attachments">
          <div v-for="att in msg.attachments" :key="att.id" class="file-chip">
            <SvgIcon :name="att.fileKind === 'docx-template' ? 'file-text' : 'table'" :size="13" />
            <span>{{ att.originalName }}</span>
            <span class="file-chip-size">{{ formatBytes(att.sizeBytes) }}</span>
          </div>
        </div>

        <!-- OpenCode Agent & MCP Tool Orchestration Trace -->
        <div v-if="msg.role === 'assistant' && msg.traces?.length" class="trace-panel">
          <div class="trace-summary" @click="toggleTrace(msg.id, msg.status)">
            <span class="trace-summary-left">
              <SvgIcon name="terminal" :size="13" />
              <span>
                执行步骤（{{ msg.traces.length }} 步
                <template v-if="msg.traces.some((t) => t.kind === 'subagent')">
                  · {{ msg.traces.filter((t) => t.kind === 'subagent').length }} 次子任务
                </template>
                ）
              </span>
            </span>
            <span class="trace-toggle-text">
              <span>{{ isTraceExpanded(msg.id, msg.status) ? '收起' : '展开' }}</span>
              <SvgIcon :name="isTraceExpanded(msg.id, msg.status) ? 'chevron-up' : 'chevron-down'" :size="13" />
            </span>
          </div>

          <div v-if="isTraceExpanded(msg.id, msg.status)" class="trace-list">
            <div
              v-for="tr in msg.traces"
              :key="tr.id"
              class="trace-item"
              :class="tr.status"
            >
              <div class="trace-item-head">
                <span class="trace-item-title">
                  <SvgIcon v-if="tr.status === 'running'" name="loader" :size="13" class="spin" />
                  <SvgIcon v-else-if="tr.status === 'completed'" name="check-circle" :size="13" class="icon-ok" />
                  <SvgIcon v-else name="x-circle" :size="13" class="icon-err" />
                  <span>{{ tr.title }}</span>
                </span>
                <span v-if="tr.finishedAt" class="trace-duration tabular">
                  {{ ((tr.finishedAt - tr.startedAt) / 1000).toFixed(1) }}s
                </span>
              </div>
              <div v-if="tr.inputPreview" class="trace-item-detail">
                入参: {{ tr.inputPreview }}
              </div>
              <div v-if="tr.outputPreview" class="trace-item-detail">
                返回: {{ tr.outputPreview }}
              </div>
            </div>
          </div>
        </div>

        <!-- Message Content -->
        <div v-if="msg.role === 'user'" class="user-msg-text">{{ msg.content }}</div>
        <div
          v-else
          class="markdown-body"
          v-html="renderMarkdown(msg.content || (msg.status === 'streaming' ? '正在调度工具与处理中…' : ''))"
        ></div>

        <!-- Live Batch Generation Progress Bar -->
        <div v-if="getActiveBatchProgress(msg)" class="live-progress-card">
          <div class="live-progress-head">
            <span class="live-progress-title">
              <SvgIcon name="loader" :size="14" class="spin" />
              <span>
                {{
                  getActiveBatchProgress(msg)!.phase.startsWith('retry_round_')
                    ? `${getActiveBatchProgress(msg)!.taskTitle || 'COSMIC 并发批量生成'}失败重试中`
                    : `${getActiveBatchProgress(msg)!.taskTitle || 'COSMIC 并发批量生成'}中`
                }}
              </span>
            </span>
            <span class="live-progress-pct tabular">
              {{
                Math.max(
                  getActiveBatchProgress(msg)!.completedPercent,
                  getActiveBatchProgress(msg)!.streamingPercent,
                )
              }}% · {{ getActiveBatchProgress(msg)!.elapsedSec }}s
            </span>
          </div>
          <div class="live-progress-track">
            <div
              class="live-progress-bar-stream"
              :style="{ width: Math.max(4, getActiveBatchProgress(msg)!.streamingPercent) + '%' }"
            ></div>
            <div
              class="live-progress-bar-done"
              :style="{ width: getActiveBatchProgress(msg)!.completedPercent + '%' }"
            ></div>
          </div>
          <div class="live-progress-meta tabular">
            <span>
              已校验
              <strong>{{ getActiveBatchProgress(msg)!.completedRows }}/{{ getActiveBatchProgress(msg)!.totalRows }}</strong>
              {{ getActiveBatchProgress(msg)!.unitLabel || '行' }}
            </span>
            <span v-if="getActiveBatchProgress(msg)!.streamingRows > getActiveBatchProgress(msg)!.completedRows">
              流式接收
              <strong>{{ getActiveBatchProgress(msg)!.streamingRows }}/{{ getActiveBatchProgress(msg)!.totalRows }}</strong>
              {{ getActiveBatchProgress(msg)!.unitLabel || '行' }}
            </span>
            <span v-if="(getActiveBatchProgress(msg)!.unitLabel || '行') === '行'">
              批次
              <strong>{{ getActiveBatchProgress(msg)!.completedBatches }}/{{ getActiveBatchProgress(msg)!.totalBatches }}</strong>
            </span>
            <span v-if="getActiveBatchProgress(msg)!.inFlightBatches > 0">
              并发 <strong>{{ getActiveBatchProgress(msg)!.inFlightBatches }}</strong> 路
            </span>
            <span v-if="getActiveBatchProgress(msg)!.streamingChars > 0">
              已输出 <strong>{{ getActiveBatchProgress(msg)!.streamingChars.toLocaleString() }}</strong> 字
            </span>
            <span v-if="getActiveBatchProgress(msg)!.cacheHitRows > 0">
              缓存命中 <strong>{{ getActiveBatchProgress(msg)!.cacheHitRows }}</strong> {{ getActiveBatchProgress(msg)!.unitLabel || '行' }}
            </span>
          </div>
          <div v-if="getActiveBatchProgress(msg)!.note" class="live-progress-note">
            {{ getActiveBatchProgress(msg)!.note }}
          </div>
        </div>
        <div
          v-else-if="msg.role === 'assistant' && msg.status === 'streaming' && getActiveRunningTrace(msg)"
          class="live-running-hint"
        >
          <SvgIcon name="loader" :size="13" class="spin" />
          <span>正在执行：{{ getActiveRunningTrace(msg)!.title }}</span>
        </div>

        <!-- Runtime High-Risk External MCP Permission Approval Cards -->
        <div v-if="msg.pendingPermissions?.length" class="perm-card-stack">
          <PermissionApprovalCard
            v-for="perm in msg.pendingPermissions"
            :key="perm.requestId"
            :item="perm"
            :busy="Boolean(replyingPermissionIds[perm.requestId])"
            @reply="(reqId, dec, reason) => emit('reply-permission', reqId, dec, reason)"
          />
        </div>

        <div
          v-if="msg.error && msg.status === 'error'"
          class="msg-error-banner"
        >
          <SvgIcon name="alert" :size="14" />
          <span>{{ msg.error }}</span>
        </div>

        <!-- Interactive Option / Config Card -->
        <OptionConfigCard
          v-if="msg.optionCard"
          :card="msg.optionCard"
          :is-stale-req-form="Boolean(latestReqFormCardId && latestReqFormCardId !== msg.optionCard.id)"
          :is-stale-diagram-form="Boolean(latestDiagramFormCardId && latestDiagramFormCardId !== msg.optionCard.id)"
          :submitted="Boolean(submittedCardIds[msg.optionCard.id])"
          :is-streaming="isStreaming"
          :is-uploading="isUploading"
          :template-sync-nonce="templateSyncMap[msg.optionCard.id] || 0"
          @trigger-docx-upload="emit('trigger-file-select', '.docx', '')"
          @submit-form="(v, h, id) => emit('submit-form', v, h, id)"
          @option-click="(opt) => emit('option-click', opt)"
        />

        <!-- Multi-Type Generated Artifact Cards -->
        <ArtifactCards
          v-if="msg.artifacts?.length && convId"
          :conv-id="convId"
          :artifacts="msg.artifacts"
          :has-requirement-doc="hasRequirementDoc"
          :is-streaming="isStreaming"
          @preview-artifact="(art) => emit('preview-artifact', art)"
          @ask-revision="(art) => emit('ask-revision', art)"
          @quick-prompt="(prompt, autoSend) => emit('quick-prompt', prompt, autoSend)"
          @fullscreen-diagram="(diag) => emit('fullscreen-diagram', diag)"
          @ask-diagram-revision="(diag) => emit('ask-diagram-revision', diag)"
        />

        <!-- Unified Subtle Message Footer -->
        <div
          v-if="msg.role === 'user' || (msg.role === 'assistant' && msg.status !== 'streaming')"
          class="msg-footer-bar"
        >
          <div class="msg-footer-meta tabular">
            <button
              v-if="msg.role === 'assistant' && (msg.tokenUsage?.totalTokens || msg.tokenUsage?.requestCount)"
              type="button"
              class="msg-token-inline tabular"
              :title="`输入 ${(msg.tokenUsage?.promptTokens || 0).toLocaleString()} · 输出 ${(msg.tokenUsage?.completionTokens || 0).toLocaleString()}${msg.tokenUsage?.cacheReadTokens ? ` · 缓存命中 ${msg.tokenUsage.cacheReadTokens.toLocaleString()}` : ''} · 调用 ${msg.tokenUsage?.requestCount || 0} 次`"
              @click="emit('open-token-modal')"
            >
              <span>{{ (msg.tokenUsage?.totalTokens || 0).toLocaleString() }} tokens</span>
              <span class="dot-sep">·</span>
              <span>{{ msg.tokenUsage?.requestCount || 0 }} 次调用</span>
              <template v-if="msg.tokenUsage?.cacheReadTokens">
                <span class="dot-sep">·</span>
                <span class="cache-hit-text">缓存 {{ formatCompactTokens(msg.tokenUsage.cacheReadTokens) }}</span>
              </template>
            </button>
            <span
              v-if="msg.createdAt"
              class="msg-time-label"
              :title="formatFullDateTime(msg.createdAt)"
            >
              {{ formatMessageTime(msg.createdAt) }}
            </span>
          </div>

          <div class="msg-actions-group">
            <button
              v-if="msg.content"
              type="button"
              class="msg-act-btn"
              :title="copiedMsgId === msg.id ? '已复制' : '复制内容'"
              @click="handleCopyMessage(msg.id, msg.content)"
            >
              <SvgIcon :name="copiedMsgId === msg.id ? 'check' : 'copy'" :size="13" />
              <span>{{ copiedMsgId === msg.id ? '已复制' : '复制' }}</span>
            </button>
            <button
              v-if="msg.role === 'user'"
              type="button"
              class="msg-act-btn"
              :disabled="isStreaming"
              title="重新发送这条消息"
              @click="emit('retry-user-message', msg)"
            >
              <SvgIcon name="rotate-ccw" :size="13" />
              <span>重试</span>
            </button>
            <button
              v-else
              type="button"
              class="msg-act-btn"
              :disabled="isStreaming"
              title="使用当前选中的模型重新生成本轮回复"
              @click="emit('regenerate-assistant-message', msg)"
            >
              <SvgIcon name="rotate-ccw" :size="13" />
              <span>重新生成</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
