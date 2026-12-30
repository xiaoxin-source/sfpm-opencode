<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import {
  studioApi,
  type RecommendedSkillItem,
  type SkillCategory,
  type SkillRecordDetail,
  type SkillRecordSummary,
} from '../api';
import SkillDetailModal, { type SkillModalMode } from './SkillDetailModal.vue';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  installed: SkillRecordSummary[];
  recommended: RecommendedSkillItem[];
  loading: boolean;
  sidebarCollapsed: boolean;
  selectedModelId?: string;
}>();

const emit = defineEmits<{
  (e: 'back-to-chat'): void;
  (e: 'toggle-sidebar'): void;
  (e: 'refresh'): void;
  (e: 'try-skill', prompt: string, slug?: string): void;
}>();

const CATEGORY_TABS: Array<{ key: 'all' | SkillCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'requirement', label: '需求工程' },
  { key: 'engineering', label: '研发交付' },
  { key: 'quality', label: '质量保障' },
  { key: 'office', label: '办公协作' },
  { key: 'custom', label: '自定义' },
];

const SOURCE_LABELS: Record<string, string> = {
  builtin: '内置',
  recommended: '推荐安装',
  custom: '自定义',
  imported: '本地导入',
};

const searchQuery = ref('');
const selectedCategory = ref<'all' | SkillCategory>('all');
const onlyEnabled = ref(false);
const showAddMenu = ref(false);
const addMenuEl = ref<HTMLElement | null>(null);
const busySlugs = ref<Record<string, boolean>>({});
const toastMsg = ref('');
let toastTimer: ReturnType<typeof setTimeout> | null = null;

// Modal state
const modalVisible = ref(false);
const modalMode = ref<SkillModalMode>('view-installed');
const activeInstalledDetail = ref<SkillRecordDetail | null>(null);
const activeRecommendedItem = ref<RecommendedSkillItem | null>(null);

const enabledCount = computed(() => props.installed.filter((s) => s.enabled).length);

const filteredInstalled = computed(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  return props.installed.filter((s) => {
    if (selectedCategory.value !== 'all' && s.category !== selectedCategory.value) return false;
    if (onlyEnabled.value && !s.enabled) return false;
    if (kw) {
      const hay = `${s.displayName} ${s.slug} ${s.description} ${(s.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
});

const filteredRecommended = computed(() => {
  const kw = searchQuery.value.trim().toLowerCase();
  return props.recommended.filter((s) => {
    if (selectedCategory.value !== 'all' && s.category !== selectedCategory.value) return false;
    if (kw) {
      const hay = `${s.displayName} ${s.slug} ${s.description} ${(s.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
});

function categoryLabel(cat: string): string {
  return CATEGORY_TABS.find((t) => t.key === cat)?.label || '自定义';
}

function showToast(msg: string) {
  toastMsg.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastMsg.value = '';
  }, 2600);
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
  if (toastTimer) clearTimeout(toastTimer);
});

function openCreateModal(mode: 'create' | 'create-ai' | 'upload') {
  showAddMenu.value = false;
  activeInstalledDetail.value = null;
  activeRecommendedItem.value = null;
  modalMode.value = mode;
  modalVisible.value = true;
}

async function openInstalledDetail(slug: string, openAsEdit = false) {
  try {
    const { skill } = await studioApi.getSkillDetail(slug);
    activeInstalledDetail.value = skill;
    activeRecommendedItem.value = null;
    modalMode.value = openAsEdit ? 'edit' : 'view-installed';
    modalVisible.value = true;
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  }
}

function openRecommendedDetail(item: RecommendedSkillItem) {
  activeRecommendedItem.value = item;
  activeInstalledDetail.value = null;
  modalMode.value = 'view-recommended';
  modalVisible.value = true;
}

async function handleToggle(item: SkillRecordSummary) {
  if (busySlugs.value[item.slug]) return;
  busySlugs.value = { ...busySlugs.value, [item.slug]: true };
  try {
    const next = !item.enabled;
    await studioApi.toggleSkill(item.slug, next);
    emit('refresh');
    showToast(next ? `已启用「${item.displayName}」，下轮对话生效` : `已关闭「${item.displayName}」（保留本地配置）`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  } finally {
    busySlugs.value = { ...busySlugs.value, [item.slug]: false };
  }
}

async function handleInstallRecommended(item: RecommendedSkillItem) {
  if (item.installed || busySlugs.value[item.slug]) return;
  busySlugs.value = { ...busySlugs.value, [item.slug]: true };
  try {
    await studioApi.installRecommendedSkill(item.slug);
    emit('refresh');
    showToast(`已安装并启用「${item.displayName}」`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  } finally {
    busySlugs.value = { ...busySlugs.value, [item.slug]: false };
  }
}

async function handleDuplicate(item: SkillRecordSummary) {
  if (busySlugs.value[item.slug]) return;
  busySlugs.value = { ...busySlugs.value, [item.slug]: true };
  try {
    const { skill } = await studioApi.duplicateSkill(item.slug);
    emit('refresh');
    showToast(`已创建自定义副本「${skill.displayName}」`);
    activeInstalledDetail.value = skill;
    modalMode.value = 'edit';
    modalVisible.value = true;
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  } finally {
    busySlugs.value = { ...busySlugs.value, [item.slug]: false };
  }
}

async function handleUninstall(item: SkillRecordSummary) {
  if (item.builtIn) return;
  if (!confirm(`确定要卸载技能「${item.displayName}」吗？卸载后该技能配置将被移除。`)) {
    return;
  }
  busySlugs.value = { ...busySlugs.value, [item.slug]: true };
  try {
    await studioApi.deleteSkill(item.slug);
    emit('refresh');
    showToast(`已卸载「${item.displayName}」`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  } finally {
    busySlugs.value = { ...busySlugs.value, [item.slug]: false };
  }
}

function handleModalSaved(skill: SkillRecordDetail) {
  modalVisible.value = false;
  emit('refresh');
  showToast(`技能「${skill.displayName}」已保存并同步生效`);
}

function handleModalToggled(slug: string, enabled: boolean) {
  if (activeInstalledDetail.value && activeInstalledDetail.value.slug === slug) {
    activeInstalledDetail.value = { ...activeInstalledDetail.value, enabled };
  }
  emit('refresh');
  showToast(enabled ? '技能已重新启用' : '技能已暂时关闭');
}

function handleModalDeleted() {
  modalVisible.value = false;
  emit('refresh');
  showToast('技能已卸载');
}

function handleModalDuplicated(skill: SkillRecordDetail) {
  emit('refresh');
  activeInstalledDetail.value = skill;
  modalMode.value = 'edit';
  showToast(`已复制为「${skill.displayName}」，可直接编辑`);
}

function handleModalInstalledRecommended(skill: SkillRecordDetail) {
  modalVisible.value = false;
  emit('refresh');
  showToast(`已安装并启用「${skill.displayName}」`);
}

function handleTryPrompt(prompt: string, slug?: string) {
  modalVisible.value = false;
  emit('try-skill', prompt, slug);
}
</script>

<template>
  <div class="skills-page">
    <!-- Top Header (matches 50px studio topbar rhythm) -->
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
          <span class="conv-heading">技能库</span>
          <span class="skills-topbar-sub tabular">
            已启用 {{ enabledCount }} / {{ installed.length }} 项 · 对话自动匹配调用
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
            placeholder="搜索技能名称、描述或标签..."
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

        <!-- WorkBuddy-style "添加技能" Dropdown Button -->
        <div ref="addMenuEl" class="skills-add-dropdown">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            @click.stop="showAddMenu = !showAddMenu"
          >
            <SvgIcon name="plus" :size="14" />
            <span>添加技能</span>
            <SvgIcon name="chevron-down" :size="13" />
          </button>

          <div v-if="showAddMenu" class="skills-add-menu">
            <button type="button" class="skills-add-item" @click="openCreateModal('create-ai')">
              <SvgIcon name="sparkle" :size="15" />
              <div class="skills-add-item-text">
                <div class="skills-add-item-title">AI 自然语言创建</div>
                <div class="skills-add-item-desc">描述日常工作流，由 AI 自动生成 SKILL.md</div>
              </div>
            </button>
            <button type="button" class="skills-add-item" @click="openCreateModal('create')">
              <SvgIcon name="pencil" :size="15" />
              <div class="skills-add-item-text">
                <div class="skills-add-item-title">手动编写技能</div>
                <div class="skills-add-item-desc">自定义触发描述、步骤规范与输出格式</div>
              </div>
            </button>
            <button type="button" class="skills-add-item" @click="openCreateModal('upload')">
              <SvgIcon name="upload" :size="15" />
              <div class="skills-add-item-text">
                <div class="skills-add-item-title">上传本地技能包</div>
                <div class="skills-add-item-desc">导入 .zip 技能包或单个 SKILL.md（含安全检查）</div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </header>

    <!-- Main Scrollable Content -->
    <div class="skills-scroll">
      <div class="skills-container">
        <!-- Toast Notification -->
        <div v-if="toastMsg" class="skills-toast">
          <SvgIcon name="check-circle" :size="14" />
          <span>{{ toastMsg }}</span>
        </div>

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
              title="刷新技能列表"
              @click="emit('refresh')"
            >
              <SvgIcon name="refresh" :size="14" :class="{ spin: loading }" />
            </button>
          </div>
        </div>

        <!-- ==================== SECTION 1: 已安装技能 ==================== -->
        <section class="skills-section">
          <div class="skills-section-head">
            <div class="skills-section-title-wrap">
              <h2 class="skills-section-title">已安装技能</h2>
              <span class="count-pill tabular">{{ filteredInstalled.length }}</span>
            </div>
            <span class="skills-section-hint">
              关闭开关将暂停新对话调用（不卸载配置）；建议仅开启当前项目所需技能以降低误触发
            </span>
          </div>

          <div v-if="filteredInstalled.length === 0" class="skills-empty-box">
            <SvgIcon name="book" :size="20" />
            <span>{{ searchQuery || onlyEnabled ? '没有符合筛选条件的已安装技能' : '暂无已安装技能' }}</span>
          </div>

          <div v-else class="skills-card-grid">
            <div
              v-for="item in filteredInstalled"
              :key="item.slug"
              class="skill-card"
              :class="{ disabled: !item.enabled }"
            >
              <div class="skill-card-top">
                <div class="skill-card-head-left" @click="openInstalledDetail(item.slug)">
                  <div class="skill-card-icon">
                    <SvgIcon :name="item.icon || 'book'" :size="17" />
                  </div>
                  <div class="skill-card-title-col">
                    <div class="skill-card-name" :title="item.displayName">{{ item.displayName }}</div>
                    <div class="skill-card-slug">{{ item.slug }}</div>
                  </div>
                </div>

                <button
                  type="button"
                  class="skill-switch"
                  :class="{ on: item.enabled }"
                  :disabled="busySlugs[item.slug]"
                  :title="item.enabled ? '已启用，点击关闭' : '已关闭，点击启用'"
                  @click.stop="handleToggle(item)"
                >
                  <span class="skill-switch-thumb"></span>
                </button>
              </div>

              <p class="skill-card-desc" @click="openInstalledDetail(item.slug)">
                {{ item.description }}
              </p>

              <div class="skill-card-meta">
                <span class="skill-pill" :class="{ 'pill-builtin': item.builtIn }">
                  {{ SOURCE_LABELS[item.source] || item.source }}
                </span>
                <span class="skill-pill">{{ categoryLabel(item.category) }}</span>
                <span v-if="item.companionFiles.length > 0" class="skill-pill">
                  {{ item.companionFiles.length }} 附属文件
                </span>
                <span
                  v-if="item.safety.level !== 'safe'"
                  class="skill-pill"
                  :class="item.safety.level === 'warning' ? 'pill-warn' : 'pill-caution'"
                >
                  {{ item.safety.level === 'warning' ? '需核查' : '含脚本' }}
                </span>
              </div>

              <div class="skill-card-actions">
                <button
                  type="button"
                  class="skill-act-link"
                  @click="openInstalledDetail(item.slug)"
                >
                  <SvgIcon name="eye" :size="13" />
                  <span>详情</span>
                </button>

                <button
                  type="button"
                  class="skill-act-link"
                  :disabled="!item.enabled"
                  :title="item.enabled ? '带入示例指令到对话输入框' : '请先启用技能再试用'"
                  @click="
                    emit(
                      'try-skill',
                      item.samplePrompt || `请应用「${item.displayName}」技能协助完成当前任务。`,
                      item.slug,
                    )
                  "
                >
                  <SvgIcon name="play" :size="12" />
                  <span>试用</span>
                </button>

                <button
                  v-if="!item.builtIn"
                  type="button"
                  class="skill-act-link"
                  @click="openInstalledDetail(item.slug, true)"
                >
                  <SvgIcon name="pencil" :size="12" />
                  <span>编辑</span>
                </button>
                <button
                  v-else
                  type="button"
                  class="skill-act-link"
                  title="复制一份可自由编辑的自定义技能副本"
                  @click="handleDuplicate(item)"
                >
                  <SvgIcon name="copy" :size="12" />
                  <span>复制</span>
                </button>

                <a
                  class="skill-act-link"
                  :href="studioApi.getSkillExportUrl(item.slug)"
                  title="导出标准 .zip 技能包"
                >
                  <SvgIcon name="download" :size="12" />
                  <span>导出</span>
                </a>

                <button
                  v-if="!item.builtIn"
                  type="button"
                  class="skill-act-link danger"
                  title="彻底卸载此技能"
                  @click="handleUninstall(item)"
                >
                  <SvgIcon name="trash" :size="12" />
                  <span>卸载</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- ==================== SECTION 2: 推荐技能库 ==================== -->
        <section class="skills-section">
          <div class="skills-section-head">
            <div class="skills-section-title-wrap">
              <h2 class="skills-section-title">推荐技能库</h2>
              <span class="count-pill tabular">{{ filteredRecommended.length }}</span>
            </div>
            <span class="skills-section-hint">
              精选软件工程与团队协作标准规范，点击「+ 安装」即可一键装配至工作台
            </span>
          </div>

          <div v-if="filteredRecommended.length === 0" class="skills-empty-box">
            <SvgIcon name="package" :size="20" />
            <span>当前分类或搜索词下暂无匹配的推荐技能</span>
          </div>

          <div v-else class="skills-card-grid">
            <div
              v-for="rec in filteredRecommended"
              :key="rec.slug"
              class="skill-card recommended-card"
            >
              <div class="skill-card-top">
                <div class="skill-card-head-left" @click="openRecommendedDetail(rec)">
                  <div class="skill-card-icon">
                    <SvgIcon :name="rec.icon || 'package'" :size="17" />
                  </div>
                  <div class="skill-card-title-col">
                    <div class="skill-card-name" :title="rec.displayName">{{ rec.displayName }}</div>
                    <div class="skill-card-slug">{{ rec.slug }}</div>
                  </div>
                </div>

                <span v-if="rec.installed" class="skill-installed-badge">
                  <SvgIcon name="check" :size="12" />
                  <span>已安装</span>
                </span>
                <button
                  v-else
                  type="button"
                  class="skill-install-btn"
                  :disabled="busySlugs[rec.slug]"
                  @click="handleInstallRecommended(rec)"
                >
                  <SvgIcon name="plus" :size="13" />
                  <span>{{ busySlugs[rec.slug] ? '安装中' : '安装' }}</span>
                </button>
              </div>

              <p class="skill-card-desc" @click="openRecommendedDetail(rec)">
                {{ rec.description }}
              </p>

              <div class="skill-card-meta">
                <span class="skill-pill">{{ categoryLabel(rec.category) }}</span>
                <span v-for="t in rec.tags.slice(0, 3)" :key="t" class="skill-pill">{{ t }}</span>
              </div>

              <div class="skill-card-actions">
                <button
                  type="button"
                  class="skill-act-link"
                  @click="openRecommendedDetail(rec)"
                >
                  <SvgIcon name="eye" :size="13" />
                  <span>查看规范与示例</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- Detail / Create / AI Draft / Upload Modal -->
    <SkillDetailModal
      :visible="modalVisible"
      :mode="modalMode"
      :installed-detail="activeInstalledDetail"
      :recommended-item="activeRecommendedItem"
      :selected-model-id="selectedModelId"
      @close="modalVisible = false"
      @saved="handleModalSaved"
      @toggled="handleModalToggled"
      @deleted="handleModalDeleted"
      @duplicated="handleModalDuplicated"
      @installed-recommended="handleModalInstalledRecommended"
      @try-skill="handleTryPrompt"
      @switch-edit="
        (s) => {
          activeInstalledDetail = s;
          modalMode = 'edit';
        }
      "
    />
  </div>
</template>
