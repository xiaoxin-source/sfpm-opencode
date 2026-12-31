<script setup lang="ts">
import type { HealthResponse } from '../api';
import SvgIcon from './SvgIcon.vue';

defineProps<{
  visible: boolean;
  health: HealthResponse | null;
  enabledSkillsCount: number;
  enabledConnectorsCount: number;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'refresh-health'): void;
  (e: 'open-skills'): void;
  (e: 'open-connectors'): void;
}>();
</script>

<template>
  <div v-if="visible" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card">
      <div class="modal-header">
        <span class="modal-title-row">
          <SvgIcon name="cpu" :size="16" />
          <span>OpenCode 运行态与编排拓扑</span>
        </span>
        <button class="icon-btn" title="关闭" @click="emit('close')">
          <SvgIcon name="x" :size="16" />
        </button>
      </div>
      <div class="modal-body" style="font-size: 13.5px; line-height: 1.65">
        <div style="margin-bottom: 14px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
          <strong>OpenCode Serve 状态：</strong>
          <span v-if="health?.opencode?.healthy" style="color: var(--success); font-weight: 600">
            在线 (v{{ health.opencode.version }})
          </span>
          <span v-else style="color: var(--danger); font-weight: 600">
            离线 ({{ health?.opencode?.error || '请运行 start-opencode-serve.ps1 启动 :4096' }})
          </span>
          <button class="btn btn-sm" @click="emit('refresh-health')">刷新状态</button>
        </div>

        <div style="margin-bottom: 14px">
          <strong>已注入的自定义 Agents（1 主控 + 3 支专业分队）：</strong>
          <ul class="runtime-ul">
            <li v-for="ag in health?.opencode?.agents || []" :key="ag.name">
              <code>{{ ag.name }}</code> ({{ ag.mode }}) — {{ ag.description }}
            </li>
          </ul>
        </div>

        <div style="margin-bottom: 14px">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
            <strong>已挂载的 MCP Server（当前启用 {{ enabledConnectorsCount }} 项）：</strong>
            <button
              type="button"
              class="btn btn-sm"
              @click="
                emit('close');
                emit('open-connectors');
              "
            >
              <SvgIcon name="plug" :size="13" />
              <span>管理连接器</span>
            </button>
          </div>
          <ul class="runtime-ul">
            <li v-for="(st, name) in health?.opencode?.mcpServers || {}" :key="name">
              <code>{{ name }}</code> — 状态: <strong>{{ st.status }}</strong>
            </li>
          </ul>
        </div>

        <div>
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
            <strong>已加载的领域 Skills（当前启用 {{ enabledSkillsCount }} 项）：</strong>
            <button
              type="button"
              class="btn btn-sm"
              @click="
                emit('close');
                emit('open-skills');
              "
            >
              <SvgIcon name="book" :size="13" />
              <span>管理技能库</span>
            </button>
          </div>
          <ul class="runtime-ul">
            <li v-for="sk in health?.opencode?.skills || []" :key="sk.name">
              <code>{{ sk.name }}</code> — {{ sk.description }}
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>
