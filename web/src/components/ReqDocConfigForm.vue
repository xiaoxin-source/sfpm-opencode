<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import type { ReqDocConfigFormSpec } from '../api';
import { toast } from '../composables/useToast';
import { cleanDisplayFileName } from '../utils/formatters';
import SvgIcon from './SvgIcon.vue';

interface ReqFormLevelDraft {
  header: string;
  enabled: boolean;
  generateHeaders: string[];
  wordCount: number;
}

interface ReqFormDraft {
  docMode: 'doc1' | 'doc2';
  useBuiltinTemplate: boolean;
  levels: ReqFormLevelDraft[];
  displayHeaders: string[];
  startHeadingLevel: 1 | 2 | 3;
  autoNumberHeadings: boolean;
  includeDocumentTitle: boolean;
  includeDiagrams: boolean;
}

const props = defineProps<{
  cardId: string;
  spec: ReqDocConfigFormSpec;
  isStale: boolean;
  submitted: boolean;
  isStreaming: boolean;
  isUploading: boolean;
  templateSyncNonce?: number;
}>();

const emit = defineEmits<{
  (e: 'trigger-docx-upload'): void;
  (e: 'submit', visibleText: string, hiddenContext: string, cardId: string): void;
}>();

function createInitialDraft(spec: ReqDocConfigFormSpec): ReqFormDraft {
  const genLevelSet = new Set(
    spec.generateLevels && spec.generateLevels.length > 0
      ? spec.generateLevels
      : [Math.max(1, spec.titleHeaders.length)],
  );
  const titleSet = new Set(spec.titleHeaders);
  const nonTitleDefaults = spec.generateHeaders.filter((h) => !titleSet.has(h));
  const fallbackGen =
    nonTitleDefaults.length > 0
      ? nonTitleDefaults
      : spec.allHeaders.filter((h) => !titleSet.has(h)).slice(0, 2);

  return {
    docMode: spec.docMode || 'doc1',
    useBuiltinTemplate: !spec.hasUploadedTemplate,
    levels: spec.titleHeaders.map((h, i) => ({
      header: h,
      enabled: genLevelSet.has(i + 1),
      generateHeaders: [...fallbackGen],
      wordCount: spec.targetWordCount || 250,
    })),
    displayHeaders: [...(spec.displayHeaders || [])],
    startHeadingLevel:
      spec.startHeadingLevel === 2 || spec.startHeadingLevel === 3 ? spec.startHeadingLevel : 1,
    autoNumberHeadings:
      spec.autoNumberHeadings !== undefined
        ? Boolean(spec.autoNumberHeadings)
        : !spec.hasUploadedTemplate,
    includeDocumentTitle:
      spec.includeDocumentTitle !== undefined
        ? Boolean(spec.includeDocumentTitle)
        : !spec.hasUploadedTemplate,
    includeDiagrams: Boolean(spec.includeDiagrams),
  };
}

const draft = reactive<ReqFormDraft>(createInitialDraft(props.spec));

watch(
  () => [props.templateSyncNonce, props.spec.selectedTemplatePath],
  ([nonce, tplPath], [prevNonce, prevPath]) => {
    if (
      props.spec.hasUploadedTemplate &&
      ((nonce && nonce !== prevNonce) || (tplPath && tplPath !== prevPath))
    ) {
      draft.useBuiltinTemplate = false;
      draft.autoNumberHeadings = false;
      draft.includeDocumentTitle = false;
    }
  },
);

const remainingHeaders = computed(() => {
  const chosenTitles = new Set(draft.levels.map((l) => l.header));
  return props.spec.allHeaders.filter((h) => !chosenTitles.has(h));
});

function addLevel() {
  if (remainingHeaders.value.length === 0) return;
  draft.levels.push({
    header: remainingHeaders.value[0],
    enabled: true,
    generateHeaders: remainingHeaders.value.slice(1, 3),
    wordCount: props.spec.targetWordCount || 250,
  });
}

function removeLevel(idx: number) {
  if (draft.levels.length <= 1) return;
  draft.levels.splice(idx, 1);
}

function toggleChipInList(list: string[], value: string) {
  const i = list.indexOf(value);
  if (i >= 0) list.splice(i, 1);
  else list.push(value);
}

function handleSubmit() {
  if (props.isStreaming || props.isUploading) return;
  const spec = props.spec;

  const titleHeaders = draft.levels.map((l) => l.header).filter(Boolean);
  if (titleHeaders.length === 0) {
    toast.warning('请至少选择一个标题列');
    return;
  }
  const seenHeaders = new Set<string>();
  for (const h of titleHeaders) {
    if (seenHeaders.has(h)) {
      toast.warning(`标题层级中重复选择了「${h}」，请为不同级别选择不同的列名后再提交`);
      return;
    }
    seenHeaders.add(h);
  }
  let generateLevels = draft.levels
    .map((l, idx) => (l.enabled ? idx + 1 : -1))
    .filter((n) => n > 0);
  if (generateLevels.length === 0 && draft.levels.length > 0) {
    generateLevels = [draft.levels.length];
    draft.levels[draft.levels.length - 1].enabled = true;
  }

  const levelGenerateHeaders: Record<string, string[]> = {};
  const levelWordCounts: Record<string, number> = {};
  const unionGenHeaders = new Set<string>();
  draft.levels.forEach((l, idx) => {
    if (!l.enabled) return;
    const lvKey = String(idx + 1);
    if (l.generateHeaders.length > 0) {
      levelGenerateHeaders[lvKey] = [...l.generateHeaders];
      l.generateHeaders.forEach((h) => unionGenHeaders.add(h));
    }
    levelWordCounts[lvKey] = Math.max(80, Math.min(1200, Number(l.wordCount) || 250));
  });

  const templatePath =
    !draft.useBuiltinTemplate && spec.hasUploadedTemplate && spec.selectedTemplatePath
      ? spec.selectedTemplatePath
      : 'builtin';

  const leafWords =
    levelWordCounts[String(generateLevels[generateLevels.length - 1])] ||
    spec.targetWordCount ||
    250;
  const includeDiagrams = Boolean((spec.activeDiagramCount || 0) > 0 && draft.includeDiagrams);
  const configPayload = {
    excelPath: spec.excelPath,
    templatePath,
    docMode: draft.docMode,
    titleHeaders,
    generateLevels,
    generateHeaders: Array.from(unionGenHeaders),
    levelGenerateHeaders,
    levelWordCounts,
    displayHeaders: draft.docMode === 'doc1' ? [...draft.displayHeaders] : [],
    targetWordCount: leafWords,
    startHeadingLevel: draft.startHeadingLevel,
    autoNumberHeadings: draft.autoNumberHeadings,
    includeDocumentTitle: draft.includeDocumentTitle,
    includeDiagrams,
  };

  const levelSummary = draft.levels
    .map(
      (l, idx) =>
        `${idx + 1}级「${l.header}」(${l.enabled ? `开启生成，依据: ${l.generateHeaders.join('、') || '默认'}，约${l.wordCount}字` : '仅作目录标题'})`,
    )
    .join('；');

  const displayExcelName = cleanDisplayFileName(spec.excelFileName || spec.excelPath);
  const displayTemplateName =
    templatePath === 'builtin' ? '系统内置标准模板' : cleanDisplayFileName(templatePath);

  const visibleText =
    `已确认需求规格说明书生成配置：\n` +
    `- 数据源：${displayExcelName}\n` +
    `- Word 模板：${displayTemplateName}\n` +
    `- 文档模式：${draft.docMode.toUpperCase()}｜起始标题：${draft.startHeadingLevel}级标题｜自动编号：${draft.autoNumberHeadings ? '是' : '否'}｜顶部主标题：${draft.includeDocumentTitle ? '是' : '否'}\n` +
    `- 标题与生成开关：${levelSummary}\n` +
    `- 末级展示字段：${draft.displayHeaders.join('、') || '无'}\n` +
    `- 嵌入已有图表：${includeDiagrams ? `是（嵌入本会话已有 ${spec.activeDiagramCount} 张架构图/UML）` : '否（仅导出纯需求规格说明书 Word）'}`;

  const hiddenContext =
    `用户已在前端表单确认需求规格说明书参数，请直接按以下精确参数调用 req_plan_sections 并立即开始生成（无需再次确认）：\n` +
    `\`\`\`json\n${JSON.stringify(configPayload)}\n\`\`\``;

  emit('submit', visibleText, hiddenContext, props.cardId);
}
</script>

<template>
  <div class="reqform-box">
    <div v-if="isStale" class="stale-inline-hint">
      提示：这是较早的历史配置表单，对话下方已有更新的配置卡片，建议优先在最新表单中操作。
    </div>
    <div class="reqform-meta-bar">
      <span class="reqform-badge">
        <SvgIcon name="table" :size="13" />
        <span>数据源：<strong>{{ spec.excelFileName }}</strong>
        <template v-if="spec.isFromSessionCosmic">
          （本会话 COSMIC v{{ spec.sourceCosmicVersion }}）
        </template>
        · {{ spec.totalRows }} 行</span>
      </span>
      <span class="reqform-badge">
        <SvgIcon name="file-text" :size="13" />
        <span>模板：
        <strong v-if="spec.hasUploadedTemplate && !draft.useBuiltinTemplate">
          {{
            spec.selectedTemplatePath
              ? cleanDisplayFileName(spec.selectedTemplatePath)
              : '已上传模板'
          }}
        </strong>
        <strong v-else>系统内置标准模板</strong></span>
        <button
          type="button"
          class="reqform-link-btn"
          :disabled="isStreaming"
          @click="emit('trigger-docx-upload')"
        >
          {{ spec.hasUploadedTemplate ? '更换模板' : '上传自定义模板' }}
        </button>
        <button
          v-if="spec.hasUploadedTemplate"
          type="button"
          class="reqform-link-btn"
          :disabled="isStreaming"
          @click="draft.useBuiltinTemplate = !draft.useBuiltinTemplate"
        >
          {{ draft.useBuiltinTemplate ? '改用已上传模板' : '改用内置模板' }}
        </button>
      </span>
    </div>

    <!-- Doc Mode Toggle -->
    <div class="reqform-section">
      <div class="reqform-label">文档生成模式</div>
      <div class="reqform-mode-row">
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.docMode === 'doc1' }"
          @click="draft.docMode = 'doc1'"
        >
          Doc1（章节业务综述 + 末级明细表）
        </button>
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.docMode === 'doc2' }"
          @click="draft.docMode = 'doc2'"
        >
          Doc2（规约必填要素重写模式）
        </button>
      </div>
    </div>

    <!-- Title Levels & Per-Level Independent Generation Switches -->
    <div class="reqform-section">
      <div class="reqform-label">标题字段与各级「启动生成模块」开关（至少保留 1 级）</div>
      <div
        v-for="(lv, lvIdx) in draft.levels"
        :key="lvIdx"
        class="reqform-level-group"
      >
        <div class="reqform-level-head">
          <span class="reqform-level-tag">{{ lvIdx + 1 }}级标题</span>
          <select v-model="lv.header" class="reqform-select">
            <option
              v-for="h in spec.allHeaders"
              :key="h"
              :value="h"
            >
              {{ h }}
            </option>
          </select>
          <button
            type="button"
            class="reqform-del-btn"
            :disabled="draft.levels.length <= 1"
            title="删除该标题级别"
            @click="removeLevel(lvIdx)"
          >
            <SvgIcon name="trash" :size="13" />
          </button>
        </div>

        <div class="reqform-toggle-card" :class="{ enabled: lv.enabled }">
          <div class="reqform-toggle-row" @click="lv.enabled = !lv.enabled">
            <span class="reqform-toggle-title">
              {{ lvIdx + 1 }}级标题「{{ lv.header }}」启动生成模块
            </span>
            <span class="reqform-switch" :class="{ on: lv.enabled }">
              <span class="reqform-switch-label">{{ lv.enabled ? '开' : '关' }}</span>
              <span class="reqform-switch-dot"></span>
            </span>
          </div>

          <div v-if="lv.enabled" class="reqform-toggle-body">
            <div class="reqform-hint">
              摘要部分生成所需依据（点击多选，用于生成该级【功能描述】）：
            </div>
            <div class="reqform-chip-wrap">
              <button
                v-for="col in remainingHeaders"
                :key="col"
                type="button"
                class="reqform-chip"
                :class="{ active: lv.generateHeaders.includes(col) }"
                @click="toggleChipInList(lv.generateHeaders, col)"
              >
                {{ col }}
              </button>
            </div>
            <div class="reqform-wordcount-row">
              <label>功能描述字数（约）：</label>
              <input
                v-model.number="lv.wordCount"
                type="number"
                min="80"
                max="1200"
                step="10"
                class="reqform-num-input"
              />
              <span style="font-size: 12px; color: #64748b">字（范围 80-1200）</span>
            </div>
          </div>
        </div>
      </div>

      <button
        type="button"
        class="btn btn-sm"
        style="margin-top: 4px"
        :disabled="remainingHeaders.length === 0"
        @click="addLevel"
      >
        + 添加标题级别
      </button>
    </div>

    <!-- Display Columns for Leaf Level (Doc1) -->
    <div v-if="draft.docMode === 'doc1'" class="reqform-section">
      <div class="reqform-label">生成文档内容部分（可选，按最小标题级在 Word 表格中展示字段）</div>
      <div class="reqform-chip-wrap">
        <button
          v-for="col in remainingHeaders"
          :key="col"
          type="button"
          class="reqform-chip"
          :class="{ active: draft.displayHeaders.includes(col) }"
          @click="toggleChipInList(draft.displayHeaders, col)"
        >
          {{ col }}
        </button>
      </div>
    </div>

    <!-- Word Outline & Heading Formatting Controls -->
    <div class="reqform-section">
      <div class="reqform-label">Word 标题排版选项（上传模板时默认原包保真，可自由调节）</div>
      <div class="reqform-chip-wrap" style="align-items: center; gap: 8px">
        <button
          v-for="lv in ([1, 2, 3] as const)"
          :key="lv"
          type="button"
          class="reqform-chip"
          :class="{ active: draft.startHeadingLevel === lv }"
          @click="draft.startHeadingLevel = lv"
        >
          从 {{ lv }} 级标题起步{{ lv === 2 ? '（适配并入大文档）' : '' }}
        </button>
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.autoNumberHeadings }"
          @click="draft.autoNumberHeadings = !draft.autoNumberHeadings"
        >
          标题自动编号 (1 / 1.1)：{{ draft.autoNumberHeadings ? '开' : '关' }}
        </button>
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.includeDocumentTitle }"
          @click="draft.includeDocumentTitle = !draft.includeDocumentTitle"
        >
          顶部文档大标题：{{ draft.includeDocumentTitle ? '开' : '关' }}
        </button>
      </div>
    </div>

    <!-- Optional Embed Existing Diagrams Toggle -->
    <div
      v-if="(spec.activeDiagramCount || 0) > 0"
      class="reqform-toggle-card"
      :class="{ enabled: draft.includeDiagrams }"
    >
      <div
        class="reqform-toggle-row"
        @click="draft.includeDiagrams = !draft.includeDiagrams"
      >
        <span class="reqform-toggle-title">
          同时嵌入本会话已有的 {{ spec.activeDiagramCount }} 张架构图/UML（默认关，导出纯需求文档）
        </span>
        <span class="reqform-switch" :class="{ on: draft.includeDiagrams }">
          <span class="reqform-switch-label">{{ draft.includeDiagrams ? '开' : '关' }}</span>
          <span class="reqform-switch-dot"></span>
        </span>
      </div>
    </div>

    <div class="reqform-submit-row">
      <button
        type="button"
        class="btn btn-primary"
        :disabled="isStreaming || isUploading"
        @click="handleSubmit"
      >
        <SvgIcon :name="submitted ? 'check' : 'arrow-right'" :size="14" />
        <span>
          {{ submitted ? '已提交此配置（调整后可再次生成）' : '按以上配置立即生成需求文档' }}
        </span>
      </button>
    </div>
  </div>
</template>
