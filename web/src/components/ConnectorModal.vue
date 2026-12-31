<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  studioApi,
  type McpConnectorCategory,
  type McpConnectorSummary,
  type McpConnectorTestResult,
  type McpToolInfo,
  type McpToolPolicy,
  type McpTransportType,
  type RecommendedMcpTemplate,
} from '../api';
import { toast } from '../composables/useToast';
import SvgIcon from './SvgIcon.vue';

export type ConnectorModalMode = 'create' | 'edit' | 'import-json' | 'tools';

interface KvRow {
  key: string;
  value: string;
}

const props = defineProps<{
  visible: boolean;
  mode: ConnectorModalMode;
  connector?: McpConnectorSummary | null;
  template?: RecommendedMcpTemplate | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved', message?: string): void;
}>();

const CATEGORY_OPTIONS: Array<{ value: McpConnectorCategory; label: string }> = [
  { value: 'engineering', label: '研发工程' },
  { value: 'collaboration', label: '办公协同' },
  { value: 'data', label: '数据库与分析' },
  { value: 'browser', label: '浏览器与自动化' },
  { value: 'custom', label: '自定义' },
];

const SAMPLE_IMPORT_JSON = `{
  "mcpServers": {
    "my-http-mcp": {
      "url": "http://127.0.0.1:8080/mcp",
      "headers": {
        "Authorization": "Bearer your-token"
      }
    }
  }
}`;

const activeMode = ref<ConnectorModalMode>('create');
const idInput = ref('');
const displayNameInput = ref('');
const descriptionInput = ref('');
const categoryInput = ref<McpConnectorCategory>('custom');
const transportInput = ref<McpTransportType>('remote');
const urlInput = ref('');
const headerRows = ref<KvRow[]>([]);
const commandLineInput = ref('');
const envRows = ref<KvRow[]>([]);
const timeoutMsInput = ref(20000);
const defaultWritePolicyInput = ref<McpToolPolicy>('ask');
const enabledInput = ref(true);
const tagsInput = ref('');
const setupHint = ref('');

const saving = ref(false);
const testing = ref(false);
const testResult = ref<McpConnectorTestResult | null>(null);
const discoveredTools = ref<McpToolInfo[]>([]);
const toolPolicies = ref<Record<string, McpToolPolicy>>({});
const disabledTools = ref<string[]>([]);
const toolSearch = ref('');

const rawJsonInput = ref('');

const isBuiltIn = computed(() => Boolean(props.connector?.builtIn));
const isEditMode = computed(() => activeMode.value === 'edit');

const filteredTools = computed(() => {
  const kw = toolSearch.value.trim().toLowerCase();
  if (!kw) return discoveredTools.value;
  return discoveredTools.value.filter((t) =>
    `${t.name} ${t.description || ''} ${t.inputSummary || ''}`.toLowerCase().includes(kw),
  );
});

function resolveToolPolicy(tool: McpToolInfo): McpToolPolicy {
  if (isBuiltIn.value) return 'allow';
  const explicit = toolPolicies.value[tool.name];
  if (explicit) return explicit;
  if (disabledTools.value.includes(tool.name)) return 'deny';
  return tool.readOnlyHint === true ? 'allow' : defaultWritePolicyInput.value;
}

const policyStats = computed(() => {
  let allow = 0;
  let ask = 0;
  let deny = 0;
  for (const t of discoveredTools.value) {
    const p = resolveToolPolicy(t);
    if (p === 'allow') allow++;
    else if (p === 'ask') ask++;
    else deny++;
  }
  return { allow, ask, deny };
});

function splitCommandLine(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        parts.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function joinCommandLine(cmd?: string[]): string {
  if (!cmd || cmd.length === 0) return '';
  return cmd.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(' ');
}

function recordToRows(rec?: Record<string, string>): KvRow[] {
  if (!rec) return [];
  return Object.entries(rec).map(([key, value]) => ({ key, value }));
}

function rowsToRecord(rows: KvRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const k = row.key.trim();
    if (!k) continue;
    out[k] = row.value;
  }
  return out;
}

function initForm() {
  activeMode.value = props.mode;
  testResult.value = null;
  toolSearch.value = '';
  saving.value = false;
  testing.value = false;
  setupHint.value = '';

  if (props.mode === 'import-json') {
    rawJsonInput.value = '';
    return;
  }

  if ((props.mode === 'edit' || props.mode === 'tools') && props.connector) {
    const c = props.connector;
    idInput.value = c.id;
    displayNameInput.value = c.displayName;
    descriptionInput.value = c.description;
    categoryInput.value = c.category === 'builtin' ? 'custom' : c.category;
    transportInput.value = c.transport;
    urlInput.value = c.url || '';
    headerRows.value = recordToRows(c.headers);
    commandLineInput.value = joinCommandLine(c.command);
    envRows.value = recordToRows(c.environment);
    timeoutMsInput.value = c.timeoutMs || 20000;
    defaultWritePolicyInput.value = c.defaultWritePolicy || 'ask';
    enabledInput.value = c.enabled;
    tagsInput.value = (c.tags || []).join(', ');
    discoveredTools.value = [...(c.discoveredTools || [])];
    toolPolicies.value = { ...(c.toolPolicies || {}) };
    disabledTools.value = [...(c.disabledTools || [])];
    return;
  }

  if (props.template) {
    const tpl = props.template;
    idInput.value = tpl.id;
    displayNameInput.value = tpl.displayName;
    descriptionInput.value = tpl.description;
    categoryInput.value = tpl.category === 'builtin' ? 'custom' : tpl.category;
    transportInput.value = tpl.transport;
    urlInput.value = tpl.url || '';
    headerRows.value = recordToRows(tpl.headers);
    commandLineInput.value = joinCommandLine(tpl.command);
    envRows.value = recordToRows(tpl.environment);
    timeoutMsInput.value = tpl.timeoutMs || 20000;
    defaultWritePolicyInput.value = 'ask';
    enabledInput.value = true;
    tagsInput.value = (tpl.tags || []).join(', ');
    discoveredTools.value = [];
    toolPolicies.value = {};
    disabledTools.value = [];
    setupHint.value = tpl.setupHint || '';
    return;
  }

  idInput.value = '';
  displayNameInput.value = '';
  descriptionInput.value = '';
  categoryInput.value = 'custom';
  transportInput.value = 'remote';
  urlInput.value = '';
  headerRows.value = [{ key: 'Authorization', value: '' }];
  commandLineInput.value = '';
  envRows.value = [];
  timeoutMsInput.value = 20000;
  defaultWritePolicyInput.value = 'ask';
  enabledInput.value = true;
  tagsInput.value = '';
  discoveredTools.value = [];
  toolPolicies.value = {};
  disabledTools.value = [];
}

watch(
  () => [props.visible, props.mode, props.connector?.id, props.template?.id] as const,
  ([vis]) => {
    if (vis) initForm();
  },
  { immediate: true },
);

function addHeaderRow() {
  headerRows.value.push({ key: '', value: '' });
}

function removeHeaderRow(idx: number) {
  headerRows.value.splice(idx, 1);
}

function addEnvRow() {
  envRows.value.push({ key: '', value: '' });
}

function removeEnvRow(idx: number) {
  envRows.value.splice(idx, 1);
}

function setToolPolicy(name: string, policy: McpToolPolicy) {
  if (isBuiltIn.value) return;
  toolPolicies.value = { ...toolPolicies.value, [name]: policy };
  disabledTools.value = Object.entries(toolPolicies.value)
    .filter(([, p]) => p === 'deny')
    .map(([k]) => k);
}

function applyRecommendedReadWriteSplit() {
  if (isBuiltIn.value) return;
  defaultWritePolicyInput.value = 'ask';
  const next: Record<string, McpToolPolicy> = {};
  for (const t of discoveredTools.value) {
    next[t.name] = t.readOnlyHint === true ? 'allow' : 'ask';
  }
  toolPolicies.value = next;
  disabledTools.value = [];
}

function applyAllAsk() {
  if (isBuiltIn.value) return;
  defaultWritePolicyInput.value = 'ask';
  const next: Record<string, McpToolPolicy> = {};
  for (const t of discoveredTools.value) {
    next[t.name] = 'ask';
  }
  toolPolicies.value = next;
  disabledTools.value = [];
}

function applyReadOnlyOnly() {
  if (isBuiltIn.value) return;
  defaultWritePolicyInput.value = 'deny';
  const next: Record<string, McpToolPolicy> = {};
  for (const t of discoveredTools.value) {
    next[t.name] = t.readOnlyHint === true ? 'allow' : 'deny';
  }
  toolPolicies.value = next;
  disabledTools.value = Object.entries(next)
    .filter(([, p]) => p === 'deny')
    .map(([k]) => k);
}

function enableAllTools() {
  if (isBuiltIn.value) return;
  defaultWritePolicyInput.value = 'allow';
  const next: Record<string, McpToolPolicy> = {};
  for (const t of discoveredTools.value) {
    next[t.name] = 'allow';
  }
  toolPolicies.value = next;
  disabledTools.value = [];
}

async function handleTestDraft() {
  if (testing.value) return;
  testing.value = true;
  testResult.value = null;
  try {
    const cmd = transportInput.value === 'local' ? splitCommandLine(commandLineInput.value) : undefined;
    const { result } = await studioApi.testMcpDraft({
      id: isEditMode.value ? idInput.value : undefined,
      transport: transportInput.value,
      url: transportInput.value === 'remote' ? urlInput.value.trim() : undefined,
      headers: transportInput.value === 'remote' ? rowsToRecord(headerRows.value) : undefined,
      command: cmd,
      environment: transportInput.value === 'local' ? rowsToRecord(envRows.value) : undefined,
      timeoutMs: Number(timeoutMsInput.value) || 20000,
    });
    testResult.value = result;
    if (result.ok) {
      discoveredTools.value = result.tools;
      toast.success(`连接成功，发现 ${result.tools.length} 个工具（耗时 ${result.latencyMs}ms）`);
    } else {
      toast.error(result.error || '连通测试失败');
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    testing.value = false;
  }
}

async function handleRefreshExistingTools() {
  if (!props.connector || testing.value) return;
  testing.value = true;
  testResult.value = null;
  try {
    const { result, connector } = await studioApi.testMcpConnector(props.connector.id);
    testResult.value = result;
    if (result.ok) {
      discoveredTools.value = connector.discoveredTools;
      toast.success(`已刷新工具清单：共 ${result.tools.length} 个工具（${result.latencyMs}ms）`);
      emit('saved');
    } else {
      toast.error(result.error || '连接测试失败');
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    testing.value = false;
  }
}

async function handleSaveForm() {
  if (saving.value) return;
  const displayName = displayNameInput.value.trim();
  if (!displayName && !idInput.value.trim()) {
    toast.warning('请填写连接器名称');
    return;
  }
  const cmd = transportInput.value === 'local' ? splitCommandLine(commandLineInput.value) : undefined;
  if (transportInput.value === 'remote' && !urlInput.value.trim()) {
    toast.warning('请填写远程 MCP 服务地址 (URL)');
    return;
  }
  if (transportInput.value === 'local' && (!cmd || cmd.length === 0)) {
    toast.warning('请填写本地 MCP 启动命令');
    return;
  }

  saving.value = true;
  try {
    const tags = tagsInput.value
      .split(/[,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    await studioApi.saveMcpConnector({
      id: idInput.value.trim() || undefined,
      displayName: displayName || idInput.value.trim(),
      description: descriptionInput.value.trim() || undefined,
      category: categoryInput.value,
      source: props.template ? 'recommended' : isEditMode.value ? props.connector?.source : 'custom',
      transport: transportInput.value,
      enabled: enabledInput.value,
      tags: tags.length > 0 ? tags : undefined,
      url: transportInput.value === 'remote' ? urlInput.value.trim() : undefined,
      headers: transportInput.value === 'remote' ? rowsToRecord(headerRows.value) : undefined,
      command: cmd,
      environment: transportInput.value === 'local' ? rowsToRecord(envRows.value) : undefined,
      timeoutMs: Number(timeoutMsInput.value) || 20000,
      defaultWritePolicy: defaultWritePolicyInput.value,
      toolPolicies: toolPolicies.value,
      disabledTools: disabledTools.value,
      discoveredTools: discoveredTools.value.length > 0 ? discoveredTools.value : undefined,
    });
    emit('saved', isEditMode.value ? `已更新连接器「${displayName}」` : `已接入连接器「${displayName}」`);
    emit('close');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    saving.value = false;
  }
}

async function handleSaveToolsPolicy() {
  if (!props.connector || isBuiltIn.value || saving.value) return;
  saving.value = true;
  try {
    const materialized: Record<string, McpToolPolicy> = { ...toolPolicies.value };
    for (const t of discoveredTools.value) {
      materialized[t.name] = resolveToolPolicy(t);
    }
    await studioApi.updateMcpToolPermissions(props.connector.id, {
      defaultWritePolicy: defaultWritePolicyInput.value,
      toolPolicies: materialized,
    });
    emit('saved', `已保存「${props.connector.displayName}」的三态工具权限策略，下轮对话生效`);
    emit('close');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    saving.value = false;
  }
}

async function handleImportJson() {
  if (saving.value) return;
  if (!rawJsonInput.value.trim()) {
    toast.warning('请先粘贴 MCP JSON 配置');
    return;
  }
  saving.value = true;
  try {
    const res = await studioApi.importMcpJson(rawJsonInput.value);
    emit('saved', `已成功导入 ${res.count} 个 MCP 连接器`);
    emit('close');
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div v-if="visible" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card modal-wide">
      <div class="modal-header">
        <span class="modal-title-row">
          <SvgIcon name="plug" :size="16" />
          <span v-if="activeMode === 'import-json'">粘贴 JSON 导入 MCP 连接器</span>
          <span v-else-if="activeMode === 'tools'">
            {{ connector?.displayName || '连接器' }} · 工具清单与权限
          </span>
          <span v-else-if="activeMode === 'edit'">编辑连接器 · {{ connector?.displayName }}</span>
          <span v-else>{{ template ? `配置接入 · ${template.displayName}` : '添加外部 MCP 连接器' }}</span>
        </span>
        <button type="button" class="icon-btn" title="关闭" @click="emit('close')">
          <SvgIcon name="x" :size="16" />
        </button>
      </div>

      <!-- 1. JSON Import Mode -->
      <div v-if="activeMode === 'import-json'" class="modal-body mcp-modal-body">
        <div class="mcp-hint-banner">
          支持直接粘贴标准 <code>mcpServers</code>（Claude / Cursor / WorkBuddy 格式）或
          <code>mcp</code>（OpenCode 格式）JSON 片段，自动识别远程 HTTP/SSE 与本地 Stdio 连接器。
        </div>
        <div class="mcp-field-head">
          <label class="mcp-label">MCP JSON 配置</label>
          <button
            type="button"
            class="btn btn-sm"
            @click="rawJsonInput = SAMPLE_IMPORT_JSON"
          >
            填入示例
          </button>
        </div>
        <textarea
          v-model="rawJsonInput"
          class="mcp-json-textarea"
          rows="12"
          placeholder='{"mcpServers": { "my-service": { "url": "http://127.0.0.1:8080/mcp" } }}'
        ></textarea>
        <div class="mcp-modal-foot">
          <button type="button" class="btn" @click="emit('close')">取消</button>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="saving"
            @click="handleImportJson"
          >
            {{ saving ? '导入中...' : '解析并导入' }}
          </button>
        </div>
      </div>

      <!-- 2. Tools Inspection & 3-State Permission Mode -->
      <div v-else-if="activeMode === 'tools'" class="modal-body mcp-modal-body">
        <div class="mcp-tools-toolbar">
          <div class="mcp-tools-stats">
            <span class="mcp-tools-count">
              共 <strong>{{ discoveredTools.length }}</strong> 个工具：
              允许 <strong>{{ policyStats.allow }}</strong> · 需确认
              <strong>{{ policyStats.ask }}</strong> · 禁用
              <strong>{{ policyStats.deny }}</strong>
            </span>
            <span v-if="isBuiltIn" class="mcp-readonly-pill">系统核心工具全量启用</span>
          </div>
          <div class="mcp-tools-actions">
            <button
              type="button"
              class="btn btn-sm"
              :disabled="testing"
              @click="handleRefreshExistingTools"
            >
              <SvgIcon name="rotate-ccw" :size="13" />
              <span>{{ testing ? '检测中...' : '重新测试并拉取' }}</span>
            </button>
            <template v-if="!isBuiltIn">
              <button type="button" class="btn btn-sm" @click="applyRecommendedReadWriteSplit">
                读写分级（推荐）
              </button>
              <button type="button" class="btn btn-sm" @click="applyAllAsk">全部需确认</button>
              <button type="button" class="btn btn-sm" @click="applyReadOnlyOnly">仅保留只读</button>
              <button type="button" class="btn btn-sm" @click="enableAllTools">全部允许</button>
            </template>
          </div>
        </div>

        <div v-if="!isBuiltIn" class="mcp-default-policy-bar">
          <span class="mcp-label">未列出 / 写入类工具默认策略：</span>
          <div class="mcp-policy-seg">
            <button
              type="button"
              class="mcp-policy-btn allow"
              :class="{ active: defaultWritePolicyInput === 'allow' }"
              @click="defaultWritePolicyInput = 'allow'"
            >
              自动允许
            </button>
            <button
              type="button"
              class="mcp-policy-btn ask"
              :class="{ active: defaultWritePolicyInput === 'ask' }"
              @click="defaultWritePolicyInput = 'ask'"
            >
              需人工确认
            </button>
            <button
              type="button"
              class="mcp-policy-btn deny"
              :class="{ active: defaultWritePolicyInput === 'deny' }"
              @click="defaultWritePolicyInput = 'deny'"
            >
              禁止调用
            </button>
          </div>
        </div>

        <div v-if="testResult" class="mcp-test-banner" :class="testResult.ok ? 'ok' : 'fail'">
          <SvgIcon :name="testResult.ok ? 'check-circle' : 'alert'" :size="14" />
          <span v-if="testResult.ok">
            握手成功（{{ testResult.latencyMs }}ms）
            <template v-if="testResult.serverName">
              · {{ testResult.serverName }} {{ testResult.serverVersion || '' }}
            </template>
          </span>
          <span v-else>连接失败：{{ testResult.error }}</span>
        </div>

        <div v-if="discoveredTools.length > 5" class="mcp-tool-search-wrap">
          <SvgIcon name="search" :size="14" />
          <input
            v-model="toolSearch"
            type="text"
            class="mcp-tool-search-input"
            placeholder="搜索工具名称或说明..."
          />
        </div>

        <div v-if="discoveredTools.length === 0" class="mcp-tools-empty">
          尚未拉取到工具清单，请点击上方「重新测试并拉取」握手获取该连接器的真实工具列表（未拉取前将按上方默认策略保护）。
        </div>

        <div v-else class="mcp-tools-list">
          <div
            v-for="tool in filteredTools"
            :key="tool.name"
            class="mcp-tool-row"
            :class="{ disabled: resolveToolPolicy(tool) === 'deny' }"
          >
            <div class="mcp-tool-info">
              <div class="mcp-tool-name-row">
                <code class="mcp-tool-name">{{ tool.name }}</code>
                <span v-if="tool.readOnlyHint === true" class="mcp-tool-tag readonly">只读</span>
                <span v-else-if="tool.readOnlyHint === false" class="mcp-tool-tag write">写/执行</span>
              </div>
              <div v-if="tool.description" class="mcp-tool-desc">{{ tool.description }}</div>
              <div v-if="tool.inputSummary" class="mcp-tool-params">参数：{{ tool.inputSummary }}</div>
            </div>
            <div v-if="!isBuiltIn" class="mcp-policy-seg">
              <button
                type="button"
                class="mcp-policy-btn allow"
                :class="{ active: resolveToolPolicy(tool) === 'allow' }"
                @click="setToolPolicy(tool.name, 'allow')"
              >
                允许
              </button>
              <button
                type="button"
                class="mcp-policy-btn ask"
                :class="{ active: resolveToolPolicy(tool) === 'ask' }"
                @click="setToolPolicy(tool.name, 'ask')"
              >
                确认
              </button>
              <button
                type="button"
                class="mcp-policy-btn deny"
                :class="{ active: resolveToolPolicy(tool) === 'deny' }"
                @click="setToolPolicy(tool.name, 'deny')"
              >
                禁用
              </button>
            </div>
          </div>
        </div>

        <div class="mcp-modal-foot">
          <button type="button" class="btn" @click="emit('close')">关闭</button>
          <button
            v-if="!isBuiltIn"
            type="button"
            class="btn btn-primary"
            :disabled="saving"
            @click="handleSaveToolsPolicy"
          >
            {{ saving ? '保存中...' : '保存工具权限' }}
          </button>
        </div>
      </div>

      <!-- 3. Create / Edit Form Mode -->
      <div v-else class="modal-body mcp-modal-body">
        <div v-if="setupHint" class="mcp-hint-banner">{{ setupHint }}</div>

        <div class="mcp-form-grid">
          <div class="mcp-field">
            <label class="mcp-label">连接器名称 *</label>
            <input
              v-model="displayNameInput"
              type="text"
              class="mcp-input"
              placeholder="例如：GitLab 代码库 / 飞书文档"
            />
          </div>
          <div class="mcp-field">
            <label class="mcp-label">连接器标识（英文/数字/-/_）</label>
            <input
              v-model="idInput"
              type="text"
              class="mcp-input"
              :disabled="isEditMode"
              placeholder="留空自动生成，如 gitlab-mcp"
            />
          </div>
        </div>

        <div class="mcp-form-grid">
          <div class="mcp-field">
            <label class="mcp-label">接入协议</label>
            <div class="mcp-segment">
              <button
                type="button"
                class="mcp-segment-btn"
                :class="{ active: transportInput === 'remote' }"
                @click="transportInput = 'remote'"
              >
                远程 HTTP / SSE（推荐）
              </button>
              <button
                type="button"
                class="mcp-segment-btn"
                :class="{ active: transportInput === 'local' }"
                @click="transportInput = 'local'"
              >
                本地进程 Stdio
              </button>
            </div>
          </div>
          <div class="mcp-field">
            <label class="mcp-label">所属分类</label>
            <select v-model="categoryInput" class="mcp-input">
              <option v-for="opt in CATEGORY_OPTIONS" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </select>
          </div>
        </div>

        <div class="mcp-field">
          <label class="mcp-label">功能说明</label>
          <input
            v-model="descriptionInput"
            type="text"
            class="mcp-input"
            placeholder="简要说明该连接器提供的数据或能力，便于主控智能体按需调用"
          />
        </div>

        <!-- Remote Config -->
        <template v-if="transportInput === 'remote'">
          <div class="mcp-field">
            <label class="mcp-label">服务地址 (URL) *</label>
            <input
              v-model="urlInput"
              type="text"
              class="mcp-input"
              placeholder="https://example.com/mcp 或 http://127.0.0.1:8080/sse"
            />
          </div>

          <div class="mcp-field">
            <div class="mcp-field-head">
              <label class="mcp-label">请求头 (Headers，敏感密钥自动掩码保护)</label>
              <button type="button" class="btn btn-sm" @click="addHeaderRow">+ 添加请求头</button>
            </div>
            <div v-if="headerRows.length === 0" class="mcp-kv-empty">无自定义请求头</div>
            <div v-for="(row, idx) in headerRows" :key="idx" class="mcp-kv-row">
              <input v-model="row.key" type="text" class="mcp-input" placeholder="Header 名称，如 Authorization" />
              <input v-model="row.value" type="text" class="mcp-input" placeholder="值（编辑时保持 ******** 则保留原密钥）" />
              <button type="button" class="icon-btn" title="删除行" @click="removeHeaderRow(idx)">
                <SvgIcon name="trash" :size="14" />
              </button>
            </div>
          </div>
        </template>

        <!-- Local Stdio Config -->
        <template v-else>
          <div class="mcp-field">
            <label class="mcp-label">启动命令 (Command &amp; Args) *</label>
            <input
              v-model="commandLineInput"
              type="text"
              class="mcp-input"
              placeholder="例如：npx -y @modelcontextprotocol/server-gitlab"
            />
          </div>

          <div class="mcp-field">
            <div class="mcp-field-head">
              <label class="mcp-label">环境变量 (Environment，密钥自动掩码保护)</label>
              <button type="button" class="btn btn-sm" @click="addEnvRow">+ 添加环境变量</button>
            </div>
            <div v-if="envRows.length === 0" class="mcp-kv-empty">无额外环境变量</div>
            <div v-for="(row, idx) in envRows" :key="idx" class="mcp-kv-row">
              <input v-model="row.key" type="text" class="mcp-input" placeholder="变量名，如 GITLAB_PERSONAL_ACCESS_TOKEN" />
              <input v-model="row.value" type="text" class="mcp-input" placeholder="变量值（编辑时保持 ******** 则保留原值）" />
              <button type="button" class="icon-btn" title="删除行" @click="removeEnvRow(idx)">
                <SvgIcon name="trash" :size="14" />
              </button>
            </div>
          </div>
        </template>

        <div class="mcp-form-grid">
          <div class="mcp-field">
            <label class="mcp-label">写 / 高危操作默认策略</label>
            <select v-model="defaultWritePolicyInput" class="mcp-input">
              <option value="ask">需人工弹窗确认（推荐）</option>
              <option value="deny">默认禁止写入，仅允许只读</option>
              <option value="allow">自动放行（仅限可信内网服务）</option>
            </select>
          </div>
          <div class="mcp-field">
            <label class="mcp-label">超时时间（毫秒，默认 20000）</label>
            <input
              v-model.number="timeoutMsInput"
              type="number"
              min="3000"
              max="300000"
              step="1000"
              class="mcp-input"
            />
          </div>
        </div>

        <div class="mcp-field">
          <label class="mcp-label">标签（逗号分隔，可选）</label>
          <input
            v-model="tagsInput"
            type="text"
            class="mcp-input"
            placeholder="例如：研发协同, 只读查询"
          />
        </div>

        <div v-if="testResult" class="mcp-test-banner" :class="testResult.ok ? 'ok' : 'fail'">
          <SvgIcon :name="testResult.ok ? 'check-circle' : 'alert'" :size="14" />
          <div class="mcp-test-banner-text">
            <span v-if="testResult.ok">
              连通测试成功（{{ testResult.latencyMs }}ms），发现
              <strong>{{ testResult.tools.length }}</strong> 个工具
              <template v-if="testResult.tools.length > 0">
                ：{{ testResult.tools.slice(0, 6).map((t) => t.name).join('、')
                }}{{ testResult.tools.length > 6 ? ' 等' : '' }}
              </template>
            </span>
            <span v-else>连通测试失败：{{ testResult.error }}</span>
          </div>
        </div>

        <div class="mcp-modal-foot mcp-modal-foot--between">
          <button type="button" class="btn" :disabled="testing" @click="handleTestDraft">
            <SvgIcon name="plug" :size="14" />
            <span>{{ testing ? '测试握手中...' : '测试连通并拉取工具' }}</span>
          </button>
          <div class="mcp-foot-right">
            <button type="button" class="btn" @click="emit('close')">取消</button>
            <button type="button" class="btn btn-primary" :disabled="saving" @click="handleSaveForm">
              {{ saving ? '保存中...' : '保存连接器' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
