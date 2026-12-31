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
  <div class="skills-page">
    <!-- Top Header (exact 50px studio topbar rhythm matching SkillsWorkspace) -->
    <header class="topbar skills-topbar">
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

        <button type="button" class="topbar-pill-btn" @click="emit('back-to-chat')">
          <SvgIcon name="arrow-left" :size="14" />
          <span>返回对话</span>
        </button>

        <div class="skills-topbar-title-group">
          <span class="conv-heading">连接器</span>
          <span class="skills-topbar-sub tabular">
            已启用 {{ enabledCount }} / {{ connectors.length }} 项（外部 {{ externalCount }} 项）· 写操作默认需人工确认
          </span>
        </div>
      </div>

      <div class="topbar-right">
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
            class="sidebar-search-clear"
            title="清空搜索"
            @click="searchQuery = ''"
          >
            <SvgIcon name="x" :size="13" />
          </button>
        </div>

        <div ref="addMenuEl" class="skills-add-dropdown">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            @click.stop="showAddMenu = !showAddMenu"
          >
            <SvgIcon name="plus" :size="14" />
            <span>添加连接器</span>
            <SvgIcon name="chevron-down" :size="13" />
          </button>

          <div v-if="showAddMenu" class="skills-add-menu">
            <button type="button" class="skills-add-item" @click="openCreateModal">
              <SvgIcon name="plug" :size="15" />
              <div class="skills-add-item-text">
                <div class="skills-add-item-title">可视化表单接入</div>
                <div class="skills-add-item-desc">配置远程 HTTP/SSE 或本地 Stdio 命令并测试拉取工具</div>
              </div>
            </button>
            <button type="button" class="skills-add-item" @click="openImportJsonModal">
              <SvgIcon name="code" :size="15" />
              <div class="skills-add-item-text">
                <div class="skills-add-item-title">粘贴标准 JSON 导入</div>
                <div class="skills-add-item-desc">兼容 mcpServers / opencode.json 格式一键批量导入</div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </header>

    <!-- Main Scrollable Content -->
    <div class="skills-scroll">
      <div class="skills-container">
        <!-- Category Tabs & Filter Toolbar -->
        <div class="skills-filter-bar">
          <div class="skills-cat-tabs">
            <button
              v-for="tab in CATEGORY_TABS"
              :key="tab.key"
              type="button"
              class="skills-cat-pill"
              :class="{ active: selectedCategory === tab.key }"
              @click="selectedCategory = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>

          <div class="skills-filter-right">
            <button
              type="button"
              class="skills-cat-pill"
              :class="{ active: onlyEnabled }"
              @click="onlyEnabled = !onlyEnabled"
            >
              仅看已启用
            </button>
            <button
              type="button"
              class="icon-btn"
              title="刷新连接器列表"
              @click="emit('refresh')"
            >
              <SvgIcon name="refresh" :size="14" :class="{ spin: loading }" />
            </button>
          </div>
        </div>

        <!-- Section 1: Installed Connectors -->
        <section class="skills-section">
          <div class="skills-section-head">
            <div class="skills-section-title-wrap">
              <h2 class="skills-section-title">已接入连接器</h2>
              <span class="count-pill tabular">{{ filteredConnectors.length }}</span>
            </div>
            <span class="skills-section-hint">
              已启用的外部 MCP 在下轮对话自动热加载至主控智能体；写/删操作默认触发人工审批卡
            </span>
          </div>

          <div v-if="loading && connectors.length === 0" class="skills-empty-box">
            <SvgIcon name="loader" :size="18" class="spin" />
            <span>正在加载连接器...</span>
          </div>

          <div v-else-if="filteredConnectors.length === 0" class="skills-empty-box">
            <SvgIcon name="plug" :size="20" />
            <span>{{ searchQuery || onlyEnabled ? '没有符合筛选条件的连接器' : '暂无已接入连接器' }}</span>
          </div>

          <div v-else class="skills-card-grid">
            <div
              v-for="c in filteredConnectors"
              :key="c.id"
              class="skill-card"
              :class="{ disabled: !c.enabled }"
            >
              <div class="skill-card-top">
                <div class="skill-card-head-left" @click="openToolsModal(c)">
                  <div class="skill-card-icon">
                    <SvgIcon :name="c.builtIn ? 'layers' : 'plug'" :size="17" />
                  </div>
                  <div class="skill-card-title-col">
                    <div class="skill-card-name" :title="c.displayName">{{ c.displayName }}</div>
                    <div class="skill-card-slug">{{ c.id }}</div>
                  </div>
                </div>

                <button
                  type="button"
                  class="skill-switch"
                  :class="{ on: c.enabled }"
                  :disabled="c.builtIn || busyIds[c.id]"
                  :title="c.builtIn ? '系统核心引擎始终启用' : c.enabled ? '已启用，点击停用' : '已停用，点击启用'"
                  @click.stop="handleToggle(c)"
                >
                  <span class="skill-switch-thumb"></span>
                </button>
              </div>

              <p class="skill-card-desc" @click="openToolsModal(c)">{{ c.description }}</p>

              <div v-if="!c.builtIn" class="mcp-card-endpoint">
                <span v-if="c.transport === 'remote'" :title="c.url">{{ c.url }}</span>
                <span v-else :title="(c.command || []).join(' ')">
                  {{ (c.command || []).join(' ') }}
                </span>
              </div>

              <div class="skill-card-meta">
                <span class="skill-pill" :class="{ 'pill-builtin': c.builtIn }">
                  {{ c.builtIn ? '系统核心' : c.transport === 'remote' ? 'HTTP / SSE' : '本地 Stdio' }}
                </span>
                <span class="skill-pill">
                  工具 {{ activeToolCount(c) }}/{{ c.discoveredTools?.length || 0 }}
                </span>
                <span class="skill-pill mcp-policy-summary-tag" :class="c.defaultWritePolicy || 'ask'">
                  {{ policyBadgeLabel(c) }}
                </span>
                <span
                  v-if="c.lastTest"
                  class="skill-pill mcp-status-inline"
                  :class="c.lastTest.ok ? 'ok' : 'fail'"
                >
                  <span class="mcp-dot"></span>
                  <span>{{ c.lastTest.ok ? `正常 ${c.lastTest.latencyMs}ms` : '连接异常' }}</span>
                </span>
              </div>

              <div class="skill-card-actions">
                <button
                  type="button"
                  class="skill-act-link"
                  :disabled="testingIds[c.id]"
                  @click="handleTest(c)"
                >
                  <SvgIcon name="plug" :size="12" />
                  <span>{{ testingIds[c.id] ? '测通中' : '测试连通' }}</span>
                </button>

                <button type="button" class="skill-act-link" @click="openToolsModal(c)">
                  <SvgIcon name="sliders" :size="12" />
                  <span>工具权限</span>
                </button>

                <button
                  v-if="!c.builtIn && c.enabled"
                  type="button"
                  class="skill-act-link"
                  @click="emit('use-connector', c)"
                >
                  <SvgIcon name="play" :size="12" />
                  <span>对话使用</span>
                </button>

                <button
                  v-if="!c.builtIn"
                  type="button"
                  class="skill-act-link"
                  @click="openEditModal(c)"
                >
                  <SvgIcon name="pencil" :size="12" />
                  <span>编辑</span>
                </button>

                <button
                  v-if="!c.builtIn"
                  type="button"
                  class="skill-act-link danger"
                  :disabled="busyIds[c.id]"
                  @click="handleDelete(c)"
                >
                  <SvgIcon name="trash" :size="12" />
                  <span>移除</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- Section 2: Recommended Enterprise Connector Templates -->
        <section class="skills-section">
          <div class="skills-section-head">
            <div class="skills-section-title-wrap">
              <h2 class="skills-section-title">常用连接器模板库</h2>
              <span class="count-pill tabular">{{ filteredRecommended.length }}</span>
            </div>
            <span class="skills-section-hint">
              选择模板快速预填企业常见 MCP 参数，填入地址或凭证即可测试连通并启用
            </span>
          </div>

          <div v-if="filteredRecommended.length === 0" class="skills-empty-box">
            <SvgIcon name="plug" :size="20" />
            <span>当前分类或搜索词下暂无匹配的连接器模板</span>
          </div>

          <div v-else class="skills-card-grid">
            <div
              v-for="tpl in filteredRecommended"
              :key="tpl.id"
              class="skill-card recommended-card"
            >
              <div class="skill-card-top">
                <div class="skill-card-head-left" @click="openTemplateModal(tpl)">
                  <div class="skill-card-icon">
                    <SvgIcon name="plug" :size="17" />
                  </div>
                  <div class="skill-card-title-col">
                    <div class="skill-card-name" :title="tpl.displayName">{{ tpl.displayName }}</div>
                    <div class="skill-card-slug">{{ tpl.id }}</div>
                  </div>
                </div>

                <span v-if="tpl.installed" class="skill-installed-badge">
                  <SvgIcon name="check" :size="12" />
                  <span>已接入</span>
                </span>
                <button
                  v-else
                  type="button"
                  class="skill-install-btn"
                  @click="openTemplateModal(tpl)"
                >
                  <SvgIcon name="plus" :size="13" />
                  <span>配置接入</span>
                </button>
              </div>

              <p class="skill-card-desc" @click="openTemplateModal(tpl)">{{ tpl.description }}</p>

              <div class="skill-card-meta">
                <span class="skill-pill">
                  {{ tpl.transport === 'remote' ? 'HTTP / SSE' : '本地 Stdio' }}
                </span>
                <span class="skill-pill">{{ categoryLabel(tpl.category) }}</span>
                <span v-for="t in tpl.tags.slice(0, 2)" :key="t" class="skill-pill">{{ t }}</span>
              </div>

              <div class="skill-card-actions">
                <button
                  type="button"
                  class="skill-act-link"
                  @click="openTemplateModal(tpl)"
                >
                  <SvgIcon name="sliders" :size="12" />
                  <span>{{ tpl.installed ? '再配一份实例' : '填写配置并接入' }}</span>
                </button>
              </div>
            </div>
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
