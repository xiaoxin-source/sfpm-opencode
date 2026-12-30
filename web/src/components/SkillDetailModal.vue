<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { marked } from 'marked';
import {
  studioApi,
  type ParsedSkillUploadPreview,
  type RecommendedSkillItem,
  type SkillCategory,
  type SkillRecordDetail,
} from '../api';
import SvgIcon from './SvgIcon.vue';

export type SkillModalMode = 'view-installed' | 'view-recommended' | 'create' | 'create-ai' | 'edit' | 'upload';

const props = defineProps<{
  visible: boolean;
  mode: SkillModalMode;
  installedDetail?: SkillRecordDetail | null;
  recommendedItem?: RecommendedSkillItem | null;
  selectedModelId?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved', skill: SkillRecordDetail): void;
  (e: 'toggled', slug: string, enabled: boolean): void;
  (e: 'deleted', slug: string): void;
  (e: 'duplicated', skill: SkillRecordDetail): void;
  (e: 'installed-recommended', skill: SkillRecordDetail): void;
  (e: 'try-skill', prompt: string, slug?: string): void;
  (e: 'switch-edit', skill: SkillRecordDetail): void;
}>();

const CATEGORY_OPTIONS: Array<{ value: SkillCategory; label: string }> = [
  { value: 'requirement', label: '需求工程' },
  { value: 'engineering', label: '研发交付' },
  { value: 'quality', label: '质量保障' },
  { value: 'office', label: '办公协作' },
  { value: 'custom', label: '自定义' },
];

const SOURCE_LABELS: Record<string, string> = {
  builtin: '内置核心',
  recommended: '推荐安装',
  custom: '自定义创建',
  imported: '本地导入',
};

const showRawMarkdown = ref(false);
const editorTab = ref<'edit' | 'preview'>('edit');
const saving = ref(false);
const actionBusy = ref(false);
const errorMsg = ref('');

// Form state for create / edit / upload confirm
const formSlug = ref('');
const formDisplayName = ref('');
const formDescription = ref('');
const formCategory = ref<SkillCategory>('custom');
const formTagsText = ref('');
const formSamplePrompt = ref('');
const formBody = ref('');

// AI draft state
const showAiBox = ref(false);
const aiRequirement = ref('');
const aiGenerating = ref(false);

// Upload state
const uploadFileInputEl = ref<HTMLInputElement | null>(null);
const uploadDragging = ref(false);
const uploadParsing = ref(false);
const uploadPreview = ref<ParsedSkillUploadPreview | null>(null);

const isEditOrCreate = computed(
  () => props.mode === 'create' || props.mode === 'create-ai' || props.mode === 'edit',
);

const isViewMode = computed(
  () => props.mode === 'view-installed' || props.mode === 'view-recommended',
);

const activeViewItem = computed(() => {
  if (props.mode === 'view-installed' && props.installedDetail) return props.installedDetail;
  if (props.mode === 'view-recommended' && props.recommendedItem) return props.recommendedItem;
  return null;
});

function categoryLabel(cat: string): string {
  return CATEGORY_OPTIONS.find((c) => c.value === cat)?.label || '自定义';
}

function renderMd(md: string): string {
  try {
    return marked.parse(md || '', { breaks: true, gfm: true }) as string;
  } catch {
    return md || '';
  }
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function resetStateForOpen() {
  errorMsg.value = '';
  showRawMarkdown.value = false;
  editorTab.value = 'edit';
  uploadPreview.value = null;
  uploadDragging.value = false;
  aiRequirement.value = '';

  if (props.mode === 'edit' && props.installedDetail) {
    const s = props.installedDetail;
    formSlug.value = s.slug;
    formDisplayName.value = s.displayName;
    formDescription.value = s.description;
    formCategory.value = s.category;
    formTagsText.value = (s.tags || []).join(', ');
    formSamplePrompt.value = s.samplePrompt || '';
    formBody.value = s.body || '';
    showAiBox.value = false;
  } else if (props.mode === 'create' || props.mode === 'create-ai') {
    formSlug.value = '';
    formDisplayName.value = '';
    formDescription.value = '';
    formCategory.value = 'custom';
    formTagsText.value = '';
    formSamplePrompt.value = '';
    formBody.value = `# 技能标题\n\n## 适用场景\n说明在什么业务场景或用户指令下触发本技能。\n\n## 执行步骤\n1. 第一步做什么\n2. 第二步做什么\n3. 第三步输出标准格式\n\n## 质量红线\n- 明确禁止项与校验要求\n`;
    showAiBox.value = props.mode === 'create-ai';
  }
}

watch(
  () => [props.visible, props.mode, props.installedDetail?.slug, props.recommendedItem?.slug],
  () => {
    if (props.visible) {
      resetStateForOpen();
    }
  },
  { immediate: true },
);

async function handleAiDraft() {
  const req = aiRequirement.value.trim();
  if (!req) {
    errorMsg.value = '请先输入想创建的技能用途或工作流说明';
    return;
  }
  errorMsg.value = '';
  aiGenerating.value = true;
  try {
    const { draft } = await studioApi.draftSkillWithAi({
      requirement: req,
      category: formCategory.value,
      modelId: props.selectedModelId,
    });
    formDisplayName.value = draft.displayName;
    if (props.mode !== 'edit') {
      formSlug.value = draft.slug;
    }
    formDescription.value = draft.description;
    formCategory.value = draft.category;
    formTagsText.value = (draft.tags || []).join(', ');
    formSamplePrompt.value = draft.samplePrompt;
    formBody.value = draft.body;
    editorTab.value = 'edit';
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    aiGenerating.value = false;
  }
}

async function handleSaveSkill() {
  errorMsg.value = '';
  if (!formDisplayName.value.trim()) {
    errorMsg.value = '请填写技能名称';
    return;
  }
  if (!formDescription.value.trim()) {
    errorMsg.value = '请填写技能触发描述（AI 依据此描述判断是否自动调用）';
    return;
  }
  if (!formBody.value.trim()) {
    errorMsg.value = '请填写技能规范正文';
    return;
  }
  saving.value = true;
  try {
    const tags = formTagsText.value
      .split(/[,，、\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const { skill } = await studioApi.saveSkill({
      slug: formSlug.value.trim() || undefined,
      displayName: formDisplayName.value.trim(),
      description: formDescription.value.trim(),
      category: formCategory.value,
      tags,
      samplePrompt: formSamplePrompt.value.trim() || undefined,
      body: formBody.value,
      source: props.mode === 'edit' ? undefined : 'custom',
      enabled: props.mode === 'edit' && props.installedDetail ? props.installedDetail.enabled : true,
    });
    emit('saved', skill);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    saving.value = false;
  }
}

async function processUploadFile(file: File) {
  errorMsg.value = '';
  uploadParsing.value = true;
  try {
    const preview = await studioApi.uploadSkillPreview(file);
    uploadPreview.value = preview;
    formSlug.value = preview.slug;
    formDisplayName.value = preview.displayName;
    formDescription.value = preview.description;
    formCategory.value = preview.category;
    formTagsText.value = (preview.tags || []).join(', ');
    formBody.value = preview.body;
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    uploadParsing.value = false;
  }
}

function handleUploadInputChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) {
    void processUploadFile(file);
  }
}

function handleUploadDrop(e: DragEvent) {
  uploadDragging.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    void processUploadFile(file);
  }
}

async function handleConfirmUploadImport() {
  if (!uploadPreview.value) return;
  errorMsg.value = '';
  saving.value = true;
  try {
    const tags = formTagsText.value
      .split(/[,，、\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const { skill } = await studioApi.saveSkill({
      slug: formSlug.value.trim(),
      displayName: formDisplayName.value.trim(),
      description: formDescription.value.trim(),
      category: formCategory.value,
      tags: tags.length ? tags : ['本地导入'],
      body: formBody.value,
      source: 'imported',
      enabled: true,
      companionFiles: uploadPreview.value.companionFiles.map((f) => ({
        relativePath: f.relativePath,
        base64: f.base64,
      })),
    });
    emit('saved', skill);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    saving.value = false;
  }
}

async function handleInstallRecommended() {
  if (!props.recommendedItem) return;
  errorMsg.value = '';
  actionBusy.value = true;
  try {
    const { skill } = await studioApi.installRecommendedSkill(props.recommendedItem.slug);
    emit('installed-recommended', skill);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    actionBusy.value = false;
  }
}

async function handleDuplicateCurrent() {
  if (!props.installedDetail) return;
  errorMsg.value = '';
  actionBusy.value = true;
  try {
    const { skill } = await studioApi.duplicateSkill(props.installedDetail.slug);
    emit('duplicated', skill);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    actionBusy.value = false;
  }
}

async function handleDeleteCurrent() {
  if (!props.installedDetail || props.installedDetail.builtIn) return;
  if (!confirm(`确定要卸载技能「${props.installedDetail.displayName}」吗？卸载后该技能配置将被移除。`)) {
    return;
  }
  errorMsg.value = '';
  actionBusy.value = true;
  try {
    await studioApi.deleteSkill(props.installedDetail.slug);
    emit('deleted', props.installedDetail.slug);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    actionBusy.value = false;
  }
}

async function handleToggleInView() {
  if (!props.installedDetail) return;
  const next = !props.installedDetail.enabled;
  try {
    await studioApi.toggleSkill(props.installedDetail.slug, next);
    emit('toggled', props.installedDetail.slug, next);
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <div v-if="visible" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card skill-modal-card">
      <!-- Modal Header -->
      <div class="modal-header">
        <span class="modal-title-row">
          <SvgIcon
            :name="
              mode === 'upload'
                ? 'upload'
                : mode === 'create-ai'
                  ? 'sparkle'
                  : isEditOrCreate
                    ? 'pencil'
                    : activeViewItem?.icon || 'book'
            "
            :size="16"
          />
          <span v-if="mode === 'view-installed'">{{ installedDetail?.displayName || '技能详情' }}</span>
          <span v-else-if="mode === 'view-recommended'">{{ recommendedItem?.displayName || '推荐技能预览' }}</span>
          <span v-else-if="mode === 'create-ai'">AI 辅助创建技能</span>
          <span v-else-if="mode === 'create'">新建自定义技能</span>
          <span v-else-if="mode === 'edit'">编辑技能 · {{ installedDetail?.displayName }}</span>
          <span v-else>上传本地技能包 (.zip / SKILL.md)</span>
        </span>
        <button type="button" class="icon-btn" title="关闭" @click="emit('close')">
          <SvgIcon name="x" :size="16" />
        </button>
      </div>

      <!-- Modal Body -->
      <div class="modal-body skill-modal-body">
        <div v-if="errorMsg" class="msg-error-banner" style="margin-bottom: 12px">
          <SvgIcon name="alert" :size="14" />
          <span>{{ errorMsg }}</span>
        </div>

        <!-- ==================== MODE A: DETAIL / PREVIEW ==================== -->
        <template v-if="isViewMode && activeViewItem">
          <div class="skill-detail-meta-card">
            <div class="skill-detail-meta-top">
              <div>
                <div class="skill-detail-badges">
                  <span class="skill-slug-chip">{{ activeViewItem.slug }}</span>
                  <span class="skill-pill">{{ categoryLabel(activeViewItem.category) }}</span>
                  <span v-if="mode === 'view-installed' && installedDetail" class="skill-pill">
                    {{ SOURCE_LABELS[installedDetail.source] || installedDetail.source }}
                  </span>
                  <span class="skill-pill">v{{ activeViewItem.version }}</span>
                </div>
                <p class="skill-detail-desc">{{ activeViewItem.description }}</p>
              </div>

              <div v-if="mode === 'view-installed' && installedDetail" class="skill-detail-switch-wrap">
                <span class="skill-switch-text">{{ installedDetail.enabled ? '已启用' : '已关闭' }}</span>
                <button
                  type="button"
                  class="skill-switch"
                  :class="{ on: installedDetail.enabled }"
                  :title="installedDetail.enabled ? '点击暂时停用（不卸载）' : '点击重新启用'"
                  @click="handleToggleInView"
                >
                  <span class="skill-switch-thumb"></span>
                </button>
              </div>
              <div v-else-if="mode === 'view-recommended' && recommendedItem">
                <span v-if="recommendedItem.installed" class="skill-installed-badge">
                  <SvgIcon name="check" :size="13" />
                  <span>已安装</span>
                </span>
                <button
                  v-else
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="actionBusy"
                  @click="handleInstallRecommended"
                >
                  <SvgIcon name="plus" :size="13" />
                  <span>{{ actionBusy ? '安装中...' : '一键安装' }}</span>
                </button>
              </div>
            </div>

            <div v-if="activeViewItem.tags?.length" class="skill-tag-row">
              <span v-for="t in activeViewItem.tags" :key="t" class="skill-tag-item"># {{ t }}</span>
            </div>
          </div>

          <!-- Safety & Companion Files Inspection -->
          <div class="skill-safety-bar" :class="`level-${activeViewItem.safety.level}`">
            <SvgIcon
              :name="activeViewItem.safety.level === 'safe' ? 'shield' : 'alert'"
              :size="15"
            />
            <div class="skill-safety-text">
              <div class="skill-safety-title">
                <template v-if="activeViewItem.safety.level === 'safe'">
                  安全检查通过 · 纯规范提示词（共 {{ activeViewItem.safety.fileCount }} 个文件，无高危脚本）
                </template>
                <template v-else-if="activeViewItem.safety.level === 'caution'">
                  安全提示 · 技能包内含脚本或动态逻辑，请确认来源可信
                </template>
                <template v-else>
                  高风险提示 · 检测到敏感命令或可执行文件，请审慎核查后再启用
                </template>
              </div>
              <ul v-if="activeViewItem.safety.findings.length" class="skill-safety-list">
                <li v-for="(f, idx) in activeViewItem.safety.findings" :key="idx">{{ f }}</li>
              </ul>
            </div>
          </div>

          <div
            v-if="mode === 'view-installed' && installedDetail?.companionFiles?.length"
            class="skill-companions-box"
          >
            <div class="skill-sub-label">附属资源文件（{{ installedDetail.companionFiles.length }} 个）</div>
            <div class="skill-companion-chips">
              <span
                v-for="cf in installedDetail.companionFiles"
                :key="cf.relativePath"
                class="skill-companion-chip"
              >
                <SvgIcon name="file-text" :size="12" />
                <span>{{ cf.relativePath }}</span>
                <span class="muted-size">{{ formatBytes(cf.sizeBytes) }}</span>
              </span>
            </div>
          </div>

          <!-- SKILL.md Viewer -->
          <div class="skill-doc-section">
            <div class="skill-doc-head">
              <span class="skill-sub-label">SKILL.md 规范全文</span>
              <button
                type="button"
                class="btn btn-sm"
                @click="showRawMarkdown = !showRawMarkdown"
              >
                <SvgIcon :name="showRawMarkdown ? 'eye' : 'code'" :size="13" />
                <span>{{ showRawMarkdown ? '切换阅读视图' : '查看原始 Markdown' }}</span>
              </button>
            </div>
            <pre v-if="showRawMarkdown" class="skill-raw-pre">{{ activeViewItem.content }}</pre>
            <div
              v-else
              class="skill-md-preview markdown-body"
              v-html="renderMd(activeViewItem.body)"
            ></div>
          </div>

          <!-- Footer Actions -->
          <div class="skill-modal-footer">
            <div class="skill-footer-left">
              <button
                v-if="mode === 'view-installed' && installedDetail && !installedDetail.builtIn"
                type="button"
                class="btn btn-danger btn-sm"
                :disabled="actionBusy"
                @click="handleDeleteCurrent"
              >
                <SvgIcon name="trash" :size="13" />
                <span>卸载技能</span>
              </button>
              <a
                v-if="mode === 'view-installed' && installedDetail"
                class="btn btn-sm"
                style="text-decoration: none"
                :href="studioApi.getSkillExportUrl(installedDetail.slug)"
              >
                <SvgIcon name="download" :size="13" />
                <span>导出 .zip</span>
              </a>
            </div>
            <div class="skill-footer-right">
              <button
                v-if="mode === 'view-installed' && installedDetail?.builtIn"
                type="button"
                class="btn btn-sm"
                :disabled="actionBusy"
                @click="handleDuplicateCurrent"
              >
                <SvgIcon name="copy" :size="13" />
                <span>复制为自定义技能</span>
              </button>
              <button
                v-if="mode === 'view-installed' && installedDetail && !installedDetail.builtIn"
                type="button"
                class="btn btn-sm"
                @click="emit('switch-edit', installedDetail)"
              >
                <SvgIcon name="pencil" :size="13" />
                <span>编辑规范</span>
              </button>
              <button
                v-if="mode === 'view-installed' && installedDetail"
                type="button"
                class="btn btn-primary btn-sm"
                @click="
                  emit(
                    'try-skill',
                    installedDetail.samplePrompt || `请应用「${installedDetail.displayName}」技能协助完成当前任务。`,
                    installedDetail.slug,
                  )
                "
              >
                <SvgIcon name="play" :size="13" />
                <span>在对话中试用</span>
              </button>
            </div>
          </div>
        </template>

        <!-- ==================== MODE B: CREATE / AI DRAFT / EDIT ==================== -->
        <template v-else-if="isEditOrCreate">
          <!-- WorkBuddy-style AI Assistant Bar -->
          <div class="skill-ai-draft-box">
            <div class="skill-ai-draft-head" @click="showAiBox = !showAiBox">
              <span class="skill-ai-draft-title">
                <SvgIcon name="sparkle" :size="14" />
                <span>AI 自然语言生成技能草案</span>
              </span>
              <span class="skill-ai-draft-toggle">
                {{ showAiBox ? '收起' : '展开使用' }}
              </span>
            </div>
            <div v-if="showAiBox" class="skill-ai-draft-body">
              <textarea
                v-model="aiRequirement"
                rows="2"
                class="skill-textarea"
                placeholder="用自然语言描述你想要沉淀的工作流，例如：根据需求评审纪要自动生成验收测试大纲，包含测试范围、核心用例表、风险项与上线结论"
              ></textarea>
              <div class="skill-ai-draft-actions">
                <span class="skill-hint-inline">AI 将自动生成技能名称、触发描述与标准 SKILL.md，生成后可继续修改</span>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="aiGenerating || !aiRequirement.trim()"
                  @click="handleAiDraft"
                >
                  <SvgIcon :name="aiGenerating ? 'loader' : 'sparkle'" :size="13" :class="{ spin: aiGenerating }" />
                  <span>{{ aiGenerating ? '正在生成草案...' : '一键生成草案' }}</span>
                </button>
              </div>
            </div>
          </div>

          <div class="form-grid" style="margin-top: 12px">
            <div class="form-field">
              <label>技能名称 *</label>
              <input v-model="formDisplayName" placeholder="例如：验收测试报告编写规范" />
            </div>
            <div class="form-field">
              <label>唯一标识 (Slug，留空则自动生成)</label>
              <input
                v-model="formSlug"
                :disabled="mode === 'edit'"
                placeholder="例如：acceptance-test-report"
              />
            </div>
            <div class="form-field">
              <label>所属分类</label>
              <select v-model="formCategory" class="skill-select">
                <option v-for="c in CATEGORY_OPTIONS" :key="c.value" :value="c.value">
                  {{ c.label }}
                </option>
              </select>
            </div>
            <div class="form-field">
              <label>标签（逗号或空格分隔）</label>
              <input v-model="formTagsText" placeholder="例如：验收测试, 报告模板, 质量保障" />
            </div>
            <div class="form-field full">
              <label>触发描述 (description) * — AI 依靠这段话判断何时自动调用此技能</label>
              <input
                v-model="formDescription"
                placeholder="例如：当用户需要编写软件验收测试报告、整理通过率统计或输出上线结论时自动触发。"
              />
            </div>
            <div class="form-field full">
              <label>试用示例指令（可选，点击“在对话中试用”时自动填入输入框）</label>
              <input
                v-model="formSamplePrompt"
                placeholder="例如：请按验收测试报告编写规范，帮我输出本迭代的上线验收报告。"
              />
            </div>
          </div>

          <div class="skill-editor-block">
            <div class="skill-doc-head">
              <span class="skill-sub-label">SKILL.md 规范正文（Markdown）*</span>
              <div class="skill-seg-tabs">
                <button
                  type="button"
                  class="skill-seg-btn"
                  :class="{ active: editorTab === 'edit' }"
                  @click="editorTab = 'edit'"
                >
                  编写
                </button>
                <button
                  type="button"
                  class="skill-seg-btn"
                  :class="{ active: editorTab === 'preview' }"
                  @click="editorTab = 'preview'"
                >
                  预览
                </button>
              </div>
            </div>
            <textarea
              v-if="editorTab === 'edit'"
              v-model="formBody"
              rows="12"
              class="skill-code-editor"
              placeholder="# 技能标题&#10;&#10;## 适用场景&#10;...&#10;&#10;## 执行步骤&#10;1. ..."
            ></textarea>
            <div
              v-else
              class="skill-md-preview markdown-body"
              style="min-height: 240px"
              v-html="renderMd(formBody)"
            ></div>
          </div>

          <div class="skill-modal-footer">
            <span class="skill-hint-inline">保存后自动同步至对话工作区，下一条消息立即生效</span>
            <div class="skill-footer-right">
              <button type="button" class="btn" @click="emit('close')">取消</button>
              <button type="button" class="btn btn-primary" :disabled="saving" @click="handleSaveSkill">
                {{ saving ? '保存中...' : mode === 'edit' ? '保存修改' : '保存并启用技能' }}
              </button>
            </div>
          </div>
        </template>

        <!-- ==================== MODE C: UPLOAD / IMPORT PACKAGE ==================== -->
        <template v-else-if="mode === 'upload'">
          <input
            ref="uploadFileInputEl"
            type="file"
            accept=".zip,.md"
            style="display: none"
            @change="handleUploadInputChange"
          />

          <div
            class="skill-upload-zone"
            :class="{ dragging: uploadDragging }"
            @click="uploadFileInputEl?.click()"
            @dragover.prevent="uploadDragging = true"
            @dragleave.prevent="uploadDragging = false"
            @drop.prevent="handleUploadDrop"
          >
            <SvgIcon :name="uploadParsing ? 'loader' : 'upload'" :size="24" :class="{ spin: uploadParsing }" />
            <div class="skill-upload-title">
              {{ uploadParsing ? '正在解析技能包并执行安全扫描...' : '点击选择或拖拽本地技能包到此处' }}
            </div>
            <div class="skill-upload-sub">
              支持标准 <code>.zip</code> 技能包（内含 <code>SKILL.md</code> 及可选 <code>references/</code>、<code>scripts/</code>）或单个 <code>SKILL.md</code> 文件
            </div>
          </div>

          <template v-if="uploadPreview">
            <!-- Safety Check Result -->
            <div class="skill-safety-bar" :class="`level-${uploadPreview.safety.level}`" style="margin-top: 14px">
              <SvgIcon :name="uploadPreview.safety.level === 'safe' ? 'shield' : 'alert'" :size="15" />
              <div class="skill-safety-text">
                <div class="skill-safety-title">
                  <template v-if="uploadPreview.safety.level === 'safe'">
                    安全检查通过 · 共解析 {{ uploadPreview.safety.fileCount }} 个文件，未发现高危指令
                  </template>
                  <template v-else-if="uploadPreview.safety.level === 'caution'">
                    安全提示 · 技能包内包含附属脚本，请确认来源后再继续导入
                  </template>
                  <template v-else>
                    高风险警示 · 检测到高危模式或二进制文件，请务必人工核查
                  </template>
                </div>
                <ul v-if="uploadPreview.safety.findings.length" class="skill-safety-list">
                  <li v-for="(f, idx) in uploadPreview.safety.findings" :key="idx">{{ f }}</li>
                </ul>
              </div>
            </div>

            <div v-if="uploadPreview.existsAlready && !uploadPreview.isBuiltInConflict" class="stale-alert" style="margin-top: 10px">
              <SvgIcon name="alert" :size="14" />
              <span>已存在同名标识「{{ uploadPreview.slug }}」，直接导入将覆盖更新现有自定义技能，也可修改下方标识另存。</span>
            </div>
            <div v-if="uploadPreview.isBuiltInConflict" class="stale-alert" style="margin-top: 10px">
              <SvgIcon name="alert" :size="14" />
              <span>原标识与内置核心技能重名，已自动调整为「{{ formSlug }}」以免覆盖内置规范。</span>
            </div>

            <div class="form-grid" style="margin-top: 12px">
              <div class="form-field">
                <label>技能名称 *</label>
                <input v-model="formDisplayName" />
              </div>
              <div class="form-field">
                <label>唯一标识 (Slug) *</label>
                <input v-model="formSlug" />
              </div>
              <div class="form-field">
                <label>所属分类</label>
                <select v-model="formCategory" class="skill-select">
                  <option v-for="c in CATEGORY_OPTIONS" :key="c.value" :value="c.value">
                    {{ c.label }}
                  </option>
                </select>
              </div>
              <div class="form-field">
                <label>标签</label>
                <input v-model="formTagsText" />
              </div>
              <div class="form-field full">
                <label>触发描述 (description) *</label>
                <input v-model="formDescription" />
              </div>
            </div>

            <div v-if="uploadPreview.companionFiles.length" class="skill-companions-box" style="margin-top: 10px">
              <div class="skill-sub-label">将一并导入的附属文件（{{ uploadPreview.companionFiles.length }} 个）</div>
              <div class="skill-companion-chips">
                <span
                  v-for="cf in uploadPreview.companionFiles"
                  :key="cf.relativePath"
                  class="skill-companion-chip"
                >
                  <SvgIcon name="file-text" :size="12" />
                  <span>{{ cf.relativePath }}</span>
                  <span class="muted-size">{{ formatBytes(cf.sizeBytes) }}</span>
                </span>
              </div>
            </div>

            <div class="skill-doc-section" style="margin-top: 12px">
              <div class="skill-sub-label" style="margin-bottom: 6px">SKILL.md 正文预览</div>
              <div class="skill-md-preview markdown-body" style="max-height: 220px" v-html="renderMd(formBody)"></div>
            </div>
          </template>

          <div class="skill-modal-footer">
            <span class="skill-hint-inline">兼容 OpenCode / WorkBuddy 标准 SKILL.md 目录格式</span>
            <div class="skill-footer-right">
              <button type="button" class="btn" @click="emit('close')">取消</button>
              <button
                type="button"
                class="btn btn-primary"
                :disabled="!uploadPreview || saving"
                @click="handleConfirmUploadImport"
              >
                {{ saving ? '导入中...' : '确认导入并启用' }}
              </button>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
