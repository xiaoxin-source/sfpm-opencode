<script setup lang="ts">
import { ref } from 'vue';
import type { PermissionApprovalItem, PermissionReplyDecision } from '../api';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  item: PermissionApprovalItem;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: 'reply', requestId: string, decision: PermissionReplyDecision, reason?: string): void;
}>();

const showRejectInput = ref(false);
const rejectReason = ref('');

function submitDecision(decision: PermissionReplyDecision) {
  if (props.busy || props.item.status !== 'pending') return;
  if (decision === 'reject' && !showRejectInput.value) {
    showRejectInput.value = true;
    return;
  }
  emit('reply', props.item.requestId, decision, decision === 'reject' ? rejectReason.value.trim() : undefined);
}
</script>

<template>
  <div
    class="perm-card"
    :class="[
      `status-${item.status}`,
      item.riskLevel === 'high' ? 'risk-high' : 'risk-medium',
    ]"
  >
    <div class="perm-card-head">
      <div class="perm-card-title-row">
        <SvgIcon
          :name="
            item.status === 'pending'
              ? 'alert'
              : item.status === 'rejected' || item.status === 'expired'
                ? 'x-circle'
                : 'check-circle'
          "
          :size="15"
        />
        <span class="perm-card-title">
          {{ item.riskLevel === 'high' ? '高危外部操作待确认' : '外部连接器操作待确认' }}
        </span>
      </div>
      <span class="perm-status-badge" :class="`status-${item.status}`">
        <template v-if="item.status === 'pending'">等待确认</template>
        <template v-else-if="item.status === 'approved-once'">已允许本次</template>
        <template v-else-if="item.status === 'approved-always'">本会话始终允许</template>
        <template v-else-if="item.status === 'rejected'">已拒绝</template>
        <template v-else>已结束</template>
      </span>
    </div>

    <div class="perm-meta-grid">
      <div class="perm-meta-item">
        <span class="perm-meta-label">连接器</span>
        <span class="perm-meta-val">
          {{ item.connectorName || item.connectorId || '外部工具' }}
          <code v-if="item.connectorId" class="perm-code-tag">{{ item.connectorId }}</code>
        </span>
      </div>
      <div class="perm-meta-item">
        <span class="perm-meta-label">目标操作</span>
        <code class="perm-tool-pill">{{ item.toolName }}</code>
      </div>
    </div>

    <div v-if="item.inputPreview" class="perm-preview-box">
      <div class="perm-preview-label">调用参数预览（敏感信息已自动脱敏）</div>
      <pre class="perm-preview-code">{{ item.inputPreview }}</pre>
    </div>

    <div v-if="item.status === 'rejected' && item.rejectReason" class="perm-reject-note">
      拒绝原因：{{ item.rejectReason }}
    </div>

    <template v-if="item.status === 'pending'">
      <div v-if="showRejectInput" class="perm-reject-row">
        <input
          v-model="rejectReason"
          type="text"
          class="mcp-input"
          placeholder="可选：填写拒绝原因（将告知智能体调整方案），直接点确认拒绝也可"
          @keydown.enter.prevent="submitDecision('reject')"
        />
      </div>

      <div class="perm-actions">
        <button
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="busy"
          @click="submitDecision('once')"
        >
          <SvgIcon name="check" :size="13" />
          <span>{{ busy ? '提交中...' : '允许本次' }}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="busy"
          @click="submitDecision('always')"
        >
          <span>本会话始终允许</span>
        </button>
        <button
          type="button"
          class="btn btn-sm perm-reject-btn"
          :disabled="busy"
          @click="submitDecision('reject')"
        >
          <SvgIcon name="x" :size="13" />
          <span>{{ showRejectInput ? '确认拒绝' : '拒绝执行' }}</span>
        </button>
      </div>
    </template>
  </div>
</template>
