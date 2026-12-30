<script setup lang="ts">
import { computed } from 'vue';
import type { ConversationDetail, TokenUsageSummary } from '../api';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  visible: boolean;
  conversation: ConversationDetail | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const turnTokenRows = computed(() => {
  const msgs = props.conversation?.messages || [];
  const rows: Array<{
    turnIndex: number;
    userPrompt: string;
    modelName: string;
    createdAt: string;
    usage: TokenUsageSummary;
  }> = [];
  let lastUserText = '';
  let turnIdx = 0;
  for (const m of msgs) {
    if (m.role === 'user') {
      lastUserText = m.content;
    } else if (m.role === 'assistant') {
      turnIdx++;
      rows.push({
        turnIndex: turnIdx,
        userPrompt: lastUserText.slice(0, 48) + (lastUserText.length > 48 ? '…' : ''),
        modelName: m.modelDisplayName || m.modelProfileId || '-',
        createdAt: m.createdAt,
        usage: m.tokenUsage || {
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          requestCount: 0,
        },
      });
    }
  }
  return rows;
});
</script>

<template>
  <div v-if="visible && conversation" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card wide" style="max-width: 900px">
      <div class="modal-header">
        <span class="modal-title-row">
          <SvgIcon name="activity" :size="16" />
          <span>Token 消耗明细 — {{ conversation.title }}</span>
        </span>
        <button class="icon-btn" title="关闭" @click="emit('close')">
          <SvgIcon name="x" :size="16" />
        </button>
      </div>
      <div class="modal-body">
        <div class="token-kpi-grid tabular">
          <div class="token-kpi-card">
            <div class="token-kpi-label">本对话总消耗 (Total)</div>
            <div class="token-kpi-val">
              {{ (conversation.totalTokenUsage?.totalTokens || 0).toLocaleString() }}
            </div>
          </div>
          <div class="token-kpi-card">
            <div class="token-kpi-label">输入累计 (Prompt)</div>
            <div class="token-kpi-val">
              {{ (conversation.totalTokenUsage?.promptTokens || 0).toLocaleString() }}
            </div>
          </div>
          <div class="token-kpi-card">
            <div class="token-kpi-label">输出累计 (Completion)</div>
            <div class="token-kpi-val">
              {{ (conversation.totalTokenUsage?.completionTokens || 0).toLocaleString() }}
            </div>
          </div>
          <div class="token-kpi-card">
            <div class="token-kpi-label">缓存命中 / LLM 调用次数</div>
            <div class="token-kpi-val" style="font-size: 17px">
              {{ (conversation.totalTokenUsage?.cacheReadTokens || 0).toLocaleString() }} /
              {{ conversation.totalTokenUsage?.requestCount || 0 }} 次
            </div>
          </div>
        </div>

        <div class="preview-table-wrap">
          <table class="preview-table tabular">
            <thead>
              <tr>
                <th style="min-width: 64px">轮次</th>
                <th>用户指令摘要</th>
                <th style="min-width: 140px">使用模型</th>
                <th style="min-width: 95px">输入 Token</th>
                <th style="min-width: 95px">输出 Token</th>
                <th style="min-width: 95px">缓存命中</th>
                <th style="min-width: 85px">调用次数</th>
                <th style="min-width: 105px">本轮总 Token</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!turnTokenRows.length">
                <td colspan="8" style="text-align: center; color: var(--text-muted); padding: 20px">
                  当前对话尚未产生大模型调用
                </td>
              </tr>
              <tr v-for="tr in turnTokenRows" :key="tr.turnIndex">
                <td>第 {{ tr.turnIndex }} 轮</td>
                <td>{{ tr.userPrompt || '-' }}</td>
                <td>{{ tr.modelName }}</td>
                <td>{{ (tr.usage.promptTokens || 0).toLocaleString() }}</td>
                <td>{{ (tr.usage.completionTokens || 0).toLocaleString() }}</td>
                <td>{{ (tr.usage.cacheReadTokens || 0).toLocaleString() }}</td>
                <td>{{ tr.usage.requestCount || 0 }} 次</td>
                <td>
                  <strong>{{ (tr.usage.totalTokens || 0).toLocaleString() }}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>
