<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import {
  studioApi,
  type McpConnectorCategory,
  type McpConnectorSummary,
  type RecommendedMcpTemplate,
} from '../api';
import { toast } from '../composables/useToast';
import ConnectorModal, { type ConnectorModalMode } from './ConnectorModal.vue';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  connectors: McpConnectorSummary[];
  recommended: RecommendedMcpTemplate[];
  loading: boolean;
  sidebarCollapsed: boolean;
}>();

const emit = defineEmits<{
  (e: 'back-to-chat'): void;
  (e: 'toggle-sidebar'): void;
  (e: 'refresh'): void;
  (e: 'use-connector', connector: McpConnectorSummary): void;
}>();

const CATEGORY_TABS: Array<{ key: 'all' | McpConnectorCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'builtin', label: '系统核心' },
  { key: 'engineering', label: '研发工程' },
  { key: 'collaboration', label: '办公协同' },
  { key: 'data', label: '数据库与分析' },
  { key: 'custom', label: '自定义' },
];

const searchQuery = ref('');
const selectedCategory = ref<'all' | McpConnectorCategory>('all');
const onlyEnabled = ref(false);
const showAddMenu = ref(false);
const addMenuEl = ref<HTMLElement | null>(null);
const busyIds = ref<Record<string, boolean>>({});
const testingIds = ref<Record<string, boolean>>({});

const modalVisible = ref(false);
const modalMode = ref<ConnectorModalMode>('create');
const activeConnector = ref<McpConnectorSummary | null>(null);
const activeTemplate = ref<RecommendedMcpTemplate | null>(null);

const enabledCount = computed(() => props.connectors.filter((c) => c.enabled).length);
const externalCount = computed(() => props.connectors.filter((c) => !c.builtIn).length);

const filteredConnectors = computed(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  return props.connectors.filter((c) => {
    if (selectedCategory.value !== 'all' && c.category !== selectedCategory.value) return false;
    if (onlyEnabled.value && !c.enabled) return false;
    if (kw) {
      const hay = `${c.displayName} ${c.id} ${c.description} ${(c.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
});

const filteredRecommended = computed(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  return props.recommended.filter((tpl) => {
    if (selectedCategory.value !== 'all' && tpl.category !== selectedCategory.value) return false;
    if (kw) {
      const hay = `${tpl.displayName} ${tpl.id} ${tpl.description} ${(tpl.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
});

function categoryLabel(cat: string): string {
  return CATEGORY_TABS.find((t) => t.key === cat)?.label || '自定义';
}

function policyBadgeLabel(c: McpConnectorSummary): string {
  if (c.builtIn) return '内置全自动';
  if (c.defaultWritePolicy === 'deny') return '只读保护';
  if (c.defaultWritePolicy === 'allow') return '自动放行';
  return '写操作需确认';
}

function activeToolCount(c: McpConnectorSummary): number {
  const total = c.discoveredTools?.length || 0;
  if (total === 0) return 0;
  const disabledSet = new Set(c.disabledTools || []);
  return c.discoveredTools.filter((t) => !disabledSet.has(t.name)).length;
}

function handleDocClick(e: MouseEvent) {
  if (showAddMenu.value && addMenuEl.value && !addMenuEl.value.contains(e.target as Node)) {
    showAddMenu.value = false;
  }
}

onMounted(() => {
  document.addEventListener('click', handleDocClick);
});

onUnmounted(() => {
  document.removeEventListener('click', handleDocClick);
});

function openCreateModal() {
  showAddMenu.value = false;
  activeConnector.value = null;
  activeTemplate.value = null;
  modalMode.value = 'create';
  modalVisible.value = true;
}

function openImportJsonModal() {
  showAddMenu.value = false;
  activeConnector.value = null;
  activeTemplate.value = null;
  modalMode.value = 'import-json';
  modalVisible.value = true;
}

function openTemplateModal(tpl: RecommendedMcpTemplate) {
  activeConnector.value = null;
  activeTemplate.value = tpl;
  modalMode.value = 'create';
  modalVisible.value = true;
}

function openEditModal(c: McpConnectorSummary) {
  activeConnector.value = c;
  activeTemplate.value = null;
  modalMode.value = 'edit';
  modalVisible.value = true;
}

function openToolsModal(c: McpConnectorSummary) {
  activeConnector.value = c;
  activeTemplate.value = null;
  modalMode.value = 'tools';
  modalVisible.value = true;
}

async function handleToggle(c: McpConnectorSummary) {
  if (c.builtIn || busyIds.value[c.id]) return;
  busyIds.value = { ...busyIds.value, [c.id]: true };
  try {
    const next = !c.enabled;
    await studioApi.toggleMcpConnector(c.id, next);
    emit('refresh');
    toast.success(
      next
        ? `已启用连接器「${c.displayName}」，下轮对话自动热加载`
        : `已停用连接器「${c.displayName}」（保留配置）`,
    );
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    busyIds.value = { ...busyIds.value, [c.id]: false };
  }
}

async function handleTest(c: McpConnectorSummary) {
  if (testingIds.value[c.id]) return;
  testingIds.value = { ...testingIds.value, [c.id]: true };
  try {
    const { result } = await studioApi.testMcpConnector(c.id);
    emit('refresh');
    if (result.ok) {
      toast.success(`「${c.displayName}」连通正常，发现 ${result.tools.length} 个工具（${result.latencyMs}ms）`);
    } else {
      toast.error(`「${c.displayName}」连通失败：${result.error || '请检查地址或凭证'}`);
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    testingIds.value = { ...testingIds.value, [c.id]: false };
  }
}

async function handleDelete(c: McpConnectorSummary) {
  if (c.builtIn || busyIds.value[c.id]) return;
  if (!window.confirm(`确定要移除连接器「${c.displayName}」吗？移除后该连接器的配置与密钥将被清除。`)) {
    return;
  }
  busyIds.value = { ...busyIds.value, [c.id]: true };
  try {
    await studioApi.deleteMcpConnector(c.id);
    emit('refresh');
    toast.success(`已移除连接器「${c.displayName}」`);
  } catch (err) {
    toast.error(err instanceof Error ? err.message : String(err));
  } finally {
    busyIds.value = { ...busyIds.value, [c.id]: false };
  }
}

function handleModalSaved(message?: string) {
  emit('refresh');
  if (message) toast.success(message);
}
</script>

<template>
  <div class="skills-workspace">
    <header class="skills-topbar">
      <div class="skills-topbar-left">
        <button
          v-if="sidebarCollapsed"
          type="button"
          class="icon-btn"
          title="展开侧边栏"
          @click="emit('toggle-sidebar')"
        >
          <SvgIcon name="panel-left" :size="16" />
        </button>
        <button type="button" class="skills-back-btn" @click="emit('back-to-chat')">
          <SvgIcon name="chevron-left" :size="15" />
          <span>返回对话</span>
        </button>
        <div class="skills-title-group">
          <h1 class="skills-page-title">连接器</h1>
          <span class="skills-page-subtitle">
            接入外部 MCP 服务，扩展系统查询与协同能力 · 已启用 {{ enabledCount }} 项（外部 {{ externalCount }} 项）
          </span>
        </div>
      </div>

      <div class="skills-topbar-right">
        <div ref="addMenuEl" class="skills-add-dropdown">
          <button
            type="button"
            class="btn btn-primary"
            @click.stop="showAddMenu = !showAddMenu"
          >
            <SvgIcon name="plus" :size="15" />
            <span>添加连接器</span>
            <SvgIcon name="chevron-down" :size="13" />
          </button>

          <div v-if="showAddMenu" class="skills-add-menu">
            <button type="button" class="skills-add-item" @click="openCreateModal">
              <SvgIcon name="plug" :size="15" />
              <div>
                <div class="skills-add-item-title">可视化表单接入</div>
                <div class="skills-add-item-desc">配置远程 HTTP/SSE 或本地 Stdio 命令并测试拉取工具</div>
              </div>
            </button>
            <button type="button" class="skills-add-item" @click="openImportJsonModal">
              <SvgIcon name="code" :size="15" />
              <div>
                <div class="skills-add-item-title">粘贴标准 JSON 导入</div>
                <div class="skills-add-item-desc">兼容 mcpServers / opencode.json 格式一键批量导入</div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </header>

    <div class="skills-scroll">
      <div class="skills-content">
        <!-- Search & Category Filter Bar -->
        <div class="skills-filter-bar">
          <div class="skills-search-box">
            <SvgIcon name="search" :size="14" class="skills-search-icon" />
            <input
              v-model="searchQuery"
              type="text"
              class="skills-search-input"
              placeholder="搜索连接器名称、标识或用途..."
            />
            <button
              v-if="searchQuery"
              type="button"
              class="skills-search-clear"
              @click="searchQuery = ''"
            >
              <SvgIcon name="x" :size="13" />
            </button>
          </div>

          <div class="skills-cat-tabs">
            <button
              v-for="tab in CATEGORY_TABS"
              :key="tab.key"
              type="button"
              class="skills-cat-tab"
              :class="{ active: selectedCategory === tab.key }"
              @click="selectedCategory = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>

          <label class="skills-only-enabled">
            <input v-model="onlyEnabled" type="checkbox" />
            <span>仅看已启用</span>
          </label>
        </div>

        <!-- Section 1: Installed Connectors -->
        <section class="skills-section">
          <div class="skills-section-head">
            <div>
              <h2 class="skills-section-title">已接入连接器（{{ filteredConnectors.length }}）</h2>
              <p class="skills-section-desc">
                已启用的外部 MCP 会在下轮对话自动热加载至主控智能体；垂直子专家仅保留各自必需核心工具，确保安全与低 Token 消耗。
              </p>
            </div>
          </div>

          <div v-if="loading && connectors.length === 0" class="skills-empty">正在加载连接器...</div>

          <div v-else-if="filteredConnectors.length === 0" class="skills-empty">
            没有符合筛选条件的连接器。
          </div>

          <div v-else class="skills-grid">
            <article
              v-for="c in filteredConnectors"
              :key="c.id"
              class="skill-card"
              :class="{ 'is-disabled': !c.enabled }"
            >
              <div class="skill-card-top">
                <div class="skill-card-icon">
                  <SvgIcon :name="c.builtIn ? 'layers' : 'plug'" :size="16" />
                </div>
                <div class="skill-card-head-text">
                  <div class="skill-card-name-row">
                    <span class="skill-card-name">{{ c.displayName }}</span>
                    <span class="mcp-proto-badge" :class="c.transport">
                      {{ c.builtIn ? '系统核心' : c.transport === 'remote' ? 'HTTP / SSE' : '本地 Stdio' }}
                    </span>
                  </div>
                  <div class="skill-card-meta">
                    <code>{{ c.id }}</code>
                    <span>·</span>
                    <span>{{ categoryLabel(c.category) }}</span>
                    <template v-if="c.lastTest">
                      <span>·</span>
                      <span class="mcp-status-inline" :class="c.lastTest.ok ? 'ok' : 'fail'">
                        <span class="mcp-dot"></span>
                        {{ c.lastTest.ok ? `正常 (${c.lastTest.latencyMs}ms)` : '异常' }}
                      </span>
                    </template>
                  </div>
                </div>

                <label
                  class="skill-switch"
                  :title="c.builtIn ? '系统核心引擎始终启用' : c.enabled ? '点击停用' : '点击启用'"
                >
                  <input
                    type="checkbox"
                    :checked="c.enabled"
                    :disabled="c.builtIn || busyIds[c.id]"
                    @change="handleToggle(c)"
                  />
                  <span class="skill-switch-track"></span>
                </label>
              </div>

              <p class="skill-card-desc">{{ c.description }}</p>

              <div class="mcp-card-endpoint" v-if="!c.builtIn">
                <span v-if="c.transport === 'remote'" :title="c.url">{{ c.url }}</span>
                <span v-else :title="(c.command || []).join(' ')">
                  {{ (c.command || []).join(' ') }}
                </span>
              </div>

              <div class="skill-card-tags">
                <span class="skill-tag">
                  工具 {{ activeToolCount(c) }}/{{ c.discoveredTools?.length || 0 }}
                </span>
                <span class="skill-tag mcp-policy-summary-tag" :class="c.defaultWritePolicy || 'ask'">
                  {{ policyBadgeLabel(c) }}
                </span>
                <span v-for="t in (c.tags || []).slice(0, 2)" :key="t" class="skill-tag">
                  {{ t }}
                </span>
              </div>

              <div class="skill-card-actions">
                <button
                  type="button"
                  class="skill-act-btn"
                  :disabled="testingIds[c.id]"
                  @click="handleTest(c)"
                >
                  {{ testingIds[c.id] ? '测通中...' : '测试连通' }}
                </button>
                <button type="button" class="skill-act-btn" @click="openToolsModal(c)">
                  工具权限
                </button>
                <button
                  v-if="!c.builtIn && c.enabled"
                  type="button"
                  class="skill-act-btn"
                  @click="emit('use-connector', c)"
                >
                  对话使用
                </button>
                <button
                  v-if="!c.builtIn"
                  type="button"
                  class="skill-act-btn"
                  @click="openEditModal(c)"
                >
                  编辑
                </button>
                <button
                  v-if="!c.builtIn"
                  type="button"
                  class="skill-act-btn danger"
                  :disabled="busyIds[c.id]"
                  @click="handleDelete(c)"
                >
                  移除
                </button>
              </div>
            </article>
          </div>
        </section>

        <!-- Section 2: Recommended Enterprise Connector Templates -->
        <section class="skills-section">
          <div class="skills-section-head">
            <div>
              <h2 class="skills-section-title">常用连接器模板库（{{ filteredRecommended.length }}）</h2>
              <p class="skills-section-desc">
                选择模板快速预填企业常见 MCP 协议参数，填入服务地址或凭证即可测试连通并启用。
              </p>
            </div>
          </div>

          <div class="skills-grid">
            <article v-for="tpl in filteredRecommended" :key="tpl.id" class="skill-card recommended">
              <div class="skill-card-top">
                <div class="skill-card-icon">
                  <SvgIcon name="plug" :size="16" />
                </div>
                <div class="skill-card-head-text">
                  <div class="skill-card-name-row">
                    <span class="skill-card-name">{{ tpl.displayName }}</span>
                    <span class="mcp-proto-badge" :class="tpl.transport">
                      {{ tpl.transport === 'remote' ? 'HTTP / SSE' : '本地 Stdio' }}
                    </span>
                  </div>
                  <div class="skill-card-meta">
                    <code>{{ tpl.id }}</code>
                    <span>·</span>
                    <span>{{ categoryLabel(tpl.category) }}</span>
                  </div>
                </div>
              </div>

              <p class="skill-card-desc">{{ tpl.description }}</p>

              <div class="skill-card-tags">
                <span v-for="t in tpl.tags.slice(0, 4)" :key="t" class="skill-tag">{{ t }}</span>
              </div>

              <div class="skill-card-actions">
                <button
                  type="button"
                  class="btn btn-sm"
                  :class="{ 'btn-primary': !tpl.installed }"
                  @click="openTemplateModal(tpl)"
                >
                  <SvgIcon :name="tpl.installed ? 'check' : 'plus'" :size="13" />
                  <span>{{ tpl.installed ? '已接入（可再配一份）' : '配置接入' }}</span>
                </button>
              </div>
            </article>
          </div>
        </section>
      </div>
    </div>

    <ConnectorModal
      :visible="modalVisible"
      :mode="modalMode"
      :connector="activeConnector"
      :template="activeTemplate"
      @close="modalVisible = false"
      @saved="handleModalSaved"
    />
  </div>
</template>
