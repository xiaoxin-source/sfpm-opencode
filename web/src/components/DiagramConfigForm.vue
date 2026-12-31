<script setup lang="ts">
import { computed, reactive } from 'vue';
import type { DiagramConfigFormSpec } from '../api';
import { toast } from '../composables/useToast';
import { estimateDiagramCounts, formatDiagramEstimateDetail } from '../utils/diagram-estimate';
import { cleanDisplayFileName } from '../utils/formatters';
import SvgIcon from './SvgIcon.vue';

interface DiagramFormDraft {
  includeArchitecture: boolean;
  architectureSyntax: 'html' | 'architecture-json';
  architectureFields: string[];
  architecturePrompt: string;
  includeUseCase: boolean;
  useCaseGroupByHeader: string;
  useCaseReferenceFields: string[];
  useCasePrompt: string;
  includeSequence: boolean;
  sequenceGroupByHeader: string;
  sequenceReferenceFields: string[];
  sequencePrompt: string;
  groupByHeader: string;
  actorField: string;
  moduleFilterKeyword: string;
  maxDiagrams: number;
  embedIntoRequirementDoc: boolean;
  architectureInsertMode: 'TOP' | 'CHAPTER' | 'TARGET';
  architectureInsertTarget: string;
}

const props = defineProps<{
  cardId: string;
  spec: DiagramConfigFormSpec;
  isStale: boolean;
  submitted: boolean;
  isStreaming: boolean;
  isUploading: boolean;
}>();

const emit = defineEmits<{
  (e: 'submit', visibleText: string, hiddenContext: string, cardId: string): void;
}>();

function createInitialDraft(spec: DiagramConfigFormSpec): DiagramFormDraft {
  const allHeaders = Array.isArray(spec.allHeaders) ? spec.allHeaders : [];
  const defaultGroup = spec.groupByHeader || allHeaders[0] || '二级模块';
  const defaultArchFields =
    Array.isArray(spec.architectureFields) && spec.architectureFields.length > 0
      ? [...spec.architectureFields]
      : ['一级模块', '二级模块', '三级模块'].filter((h) => allHeaders.includes(h));
  const defaultUcRef =
    Array.isArray(spec.useCaseReferenceFields) && spec.useCaseReferenceFields.length > 0
      ? [...spec.useCaseReferenceFields]
      : ['功能用户', '功能用户需求', '功能过程'].filter((h) => allHeaders.includes(h));
  const defaultSeqRef =
    Array.isArray(spec.sequenceReferenceFields) && spec.sequenceReferenceFields.length > 0
      ? [...spec.sequenceReferenceFields]
      : ['功能用户', '功能过程', '子过程描述', '数据移动类型', '数据组'].filter((h) =>
          allHeaders.includes(h),
        );

  return {
    includeArchitecture: spec.includeArchitecture !== false,
    architectureSyntax: spec.architectureSyntax || 'html',
    architectureFields:
      defaultArchFields.length > 0
        ? defaultArchFields
        : allHeaders.slice(0, Math.min(3, allHeaders.length)),
    architecturePrompt: spec.architecturePrompt || '',
    includeUseCase: Boolean(spec.includeUseCase),
    useCaseGroupByHeader: spec.useCaseGroupByHeader || defaultGroup,
    useCaseReferenceFields: defaultUcRef,
    useCasePrompt: spec.useCasePrompt || '',
    includeSequence: Boolean(spec.includeSequence),
    sequenceGroupByHeader: spec.sequenceGroupByHeader || defaultGroup,
    sequenceReferenceFields: defaultSeqRef,
    sequencePrompt: spec.sequencePrompt || '',
    groupByHeader: defaultGroup,
    actorField: spec.actorField || '功能用户',
    moduleFilterKeyword: '',
    maxDiagrams: spec.maxDiagrams ?? 0,
    embedIntoRequirementDoc: Boolean(spec.embedIntoRequirementDoc && spec.hasRequirementDoc),
    architectureInsertMode: spec.architectureInsertTarget
      ? 'TARGET'
      : spec.architectureInsertMode || 'TOP',
    architectureInsertTarget:
      spec.architectureInsertTarget ||
      (spec.requirementDocSections?.[0]
        ? `${spec.requirementDocSections[0].numberLabel} ${spec.requirementDocSections[0].title}`
        : ''),
  };
}

const draft = reactive<DiagramFormDraft>(createInitialDraft(props.spec));

const estimate = computed(() =>
  estimateDiagramCounts({
    includeArchitecture: draft.includeArchitecture,
    includeUseCase: draft.includeUseCase,
    useCaseGroupByHeader: draft.useCaseGroupByHeader,
    includeSequence: draft.includeSequence,
    sequenceGroupByHeader: draft.sequenceGroupByHeader,
    maxDiagrams: Number(draft.maxDiagrams) || 0,
    groupCountByHeader: props.spec.groupCountByHeader,
  }),
);

const estimateDetailText = computed(() => formatDiagramEstimateDetail(estimate.value));

const selectedKindSummary = computed(() => {
  const parts: string[] = [];
  if (draft.includeArchitecture) parts.push('系统功能架构图');
  if (draft.includeUseCase) parts.push(`业务用例图（按「${draft.useCaseGroupByHeader}」）`);
  if (draft.includeSequence) parts.push(`业务时序图（按「${draft.sequenceGroupByHeader}」）`);
  return parts.join(' · ');
});

const submitButtonLabel = computed(() => {
  const est = estimate.value;
  if (props.submitted) {
    return est.hasSelection && est.hasCompleteCounts
      ? `已提交此配置（调整后可重生成 · 预计 ${est.effectiveTotal} 张）`
      : '已提交此配置（调整后可再次生成）';
  }
  return est.hasSelection && est.hasCompleteCounts
    ? `按以上配置立即生成（预计 ${est.effectiveTotal} 张）`
    : '按以上配置立即生成架构图 / UML';
});

function toggleField(list: string[], field: string, minOne = false) {
  const idx = list.indexOf(field);
  if (idx >= 0) {
    if (minOne && list.length <= 1) return;
    list.splice(idx, 1);
  } else {
    list.push(field);
  }
}

function handleSubmit() {
  if (props.isStreaming || props.isUploading) return;
  const spec = props.spec;

  if (!draft.includeArchitecture && !draft.includeUseCase && !draft.includeSequence) {
    toast.warning('请至少勾选一种要生成的图表类型（系统功能架构图 / 业务用例图 / 业务时序图）');
    return;
  }

  if (
    spec.hasRequirementDoc &&
    draft.embedIntoRequirementDoc &&
    draft.architectureInsertMode === 'TARGET' &&
    !draft.architectureInsertTarget.trim()
  ) {
    toast.warning('请选择或输入功能架构图要插入的目标章节标题');
    return;
  }

  const chosenKinds = [
    ...(draft.includeArchitecture
      ? [
          `系统功能架构图(${draft.architectureSyntax === 'html' ? '1280×720 HTML卡片' : '标准4层结构图'})`,
        ]
      : []),
    ...(draft.includeUseCase ? ['业务用例图(PlantUML)'] : []),
    ...(draft.includeSequence ? ['业务时序图(PlantUML)'] : []),
  ];

  const normalizedMax = Math.max(0, Math.min(500, Math.floor(Number(draft.maxDiagrams) || 0)));
  const insertModeForBackend: 'TOP' | 'CHAPTER' =
    draft.architectureInsertMode === 'TOP' ? 'TOP' : 'CHAPTER';
  const insertTarget =
    draft.architectureInsertMode === 'TARGET' ? draft.architectureInsertTarget.trim() : '';

  const payload = {
    excelPath: spec.excelPath,
    includeArchitecture: draft.includeArchitecture,
    architectureSyntax: draft.architectureSyntax,
    ...(draft.includeArchitecture && draft.architectureFields.length > 0
      ? { architectureFields: draft.architectureFields }
      : {}),
    ...(draft.includeArchitecture && draft.architecturePrompt.trim()
      ? { architecturePrompt: draft.architecturePrompt.trim() }
      : {}),
    includeUseCase: draft.includeUseCase,
    ...(draft.includeUseCase ? { useCaseGroupByHeader: draft.useCaseGroupByHeader } : {}),
    ...(draft.includeUseCase && draft.useCaseReferenceFields.length > 0
      ? { useCaseReferenceFields: draft.useCaseReferenceFields }
      : {}),
    ...(draft.includeUseCase && draft.useCasePrompt.trim()
      ? { useCasePrompt: draft.useCasePrompt.trim() }
      : {}),
    includeSequence: draft.includeSequence,
    ...(draft.includeSequence ? { sequenceGroupByHeader: draft.sequenceGroupByHeader } : {}),
    ...(draft.includeSequence && draft.sequenceReferenceFields.length > 0
      ? { sequenceReferenceFields: draft.sequenceReferenceFields }
      : {}),
    ...(draft.includeSequence && draft.sequencePrompt.trim()
      ? { sequencePrompt: draft.sequencePrompt.trim() }
      : {}),
    groupByHeader: draft.useCaseGroupByHeader || draft.sequenceGroupByHeader || draft.groupByHeader,
    actorField: draft.actorField,
    maxDiagrams: normalizedMax,
    embedIntoRequirementDoc: Boolean(spec.hasRequirementDoc && draft.embedIntoRequirementDoc),
    architectureInsertMode: insertModeForBackend,
    ...(insertTarget ? { architectureInsertTarget: insertTarget } : {}),
  };

  const detailLines: string[] = [
    `- 数据源：${cleanDisplayFileName(spec.excelFileName || spec.excelPath)}`,
    `- 生成图种：${chosenKinds.join('、')}`,
  ];
  if (draft.includeArchitecture) {
    detailLines.push(
      `- 功能架构图字段：${draft.architectureFields.join(' → ') || '默认标题列'}${draft.architecturePrompt.trim() ? `｜自定义要求：${draft.architecturePrompt.trim()}` : ''}`,
    );
  }
  if (draft.includeUseCase) {
    detailLines.push(
      `- 用例图切图列：${draft.useCaseGroupByHeader}｜参考字段：${draft.useCaseReferenceFields.join('、') || '全行字段'}${draft.useCasePrompt.trim() ? `｜自定义要求：${draft.useCasePrompt.trim()}` : ''}`,
    );
  }
  if (draft.includeSequence) {
    detailLines.push(
      `- 时序图切图列：${draft.sequenceGroupByHeader}｜参考字段：${draft.sequenceReferenceFields.join('、') || '全行字段'}${draft.sequencePrompt.trim() ? `｜自定义要求：${draft.sequencePrompt.trim()}` : ''}`,
    );
  }
  detailLines.push(
    `- 角色列：${draft.actorField}｜生成张数：${normalizedMax === 0 ? '全量生成（不限张数）' : `最多 ${normalizedMax} 张`}`,
  );
  detailLines.push(
    `- 嵌入需求文档：${
      payload.embedIntoRequirementDoc
        ? insertTarget
          ? `是（架构图插入目标章节：${insertTarget}）`
          : `是（架构图位置：${insertModeForBackend}）`
        : '否（仅生成审图卡片）'
    }`,
  );

  const visibleText = `已确认架构图与 UML 制图配置：\n${detailLines.join('\n')}`;
  const hiddenContext =
    `用户已在前端表单确认架构图与 UML 制图参数，请直接按以下精确配置调用 pic_plan_tasks 并立即开始生成（无需再次确认）：\n` +
    `\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``;

  emit('submit', visibleText, hiddenContext, props.cardId);
}
</script>

<template>
  <div class="reqform-box">
    <div v-if="isStale" class="stale-inline-hint">
      提示：这是较早的历史画图配置表单，对话下方已有更新的配置卡片，建议优先在最新表单中操作。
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
      <span v-if="spec.hasRequirementDoc" class="reqform-badge">
        <SvgIcon name="file-text" :size="13" />
        <span>已检测到需求文档：<strong>{{ spec.latestRequirementDocName }}</strong></span>
      </span>
    </div>

    <!-- Diagram Kinds Multi-Select -->
    <div class="reqform-section">
      <div class="reqform-label">选择要生成的图表类型（可多选，至少选 1 项）</div>
      <div class="reqform-chip-wrap">
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.includeArchitecture }"
          @click="draft.includeArchitecture = !draft.includeArchitecture"
        >
          <SvgIcon v-if="draft.includeArchitecture" name="check" :size="12" />
          <span>系统功能架构图</span>
        </button>
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.includeUseCase }"
          @click="draft.includeUseCase = !draft.includeUseCase"
        >
          <SvgIcon v-if="draft.includeUseCase" name="check" :size="12" />
          <span>业务用例图 (PlantUML)</span>
        </button>
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.includeSequence }"
          @click="draft.includeSequence = !draft.includeSequence"
        >
          <SvgIcon v-if="draft.includeSequence" name="check" :size="12" />
          <span>业务时序图 (PlantUML)</span>
        </button>
      </div>
    </div>

    <!-- 1. Architecture Diagram Detailed Config -->
    <div v-if="draft.includeArchitecture" class="reqform-section diag-subpanel">
      <div class="reqform-label">1. 系统功能架构图配置</div>
      <div class="reqform-mode-row" style="margin-bottom: 10px">
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.architectureSyntax === 'html' }"
          @click="draft.architectureSyntax = 'html'"
        >
          1280×720 HTML 分层卡片（推荐）
        </button>
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: draft.architectureSyntax === 'architecture-json' }"
          @click="draft.architectureSyntax = 'architecture-json'"
        >
          标准 4 层结构图 (SVG)
        </button>
      </div>
      <div class="reqform-hint" style="margin-bottom: 6px">
        参与绘制的字段（可多选，按勾选顺序组织层级）：
        <strong>{{ draft.architectureFields.join(' → ') || '默认标题列' }}</strong>
      </div>
      <div class="reqform-chip-wrap" style="margin-bottom: 10px">
        <button
          v-for="h in spec.allHeaders"
          :key="'arch_' + h"
          type="button"
          class="reqform-chip"
          :class="{ active: draft.architectureFields.includes(h) }"
          @click="toggleField(draft.architectureFields, h, true)"
        >
          <SvgIcon v-if="draft.architectureFields.includes(h)" name="check" :size="12" />
          <span>{{ h }}</span>
        </button>
      </div>
      <div class="reqform-field">
        <label class="reqform-hint">功能架构图自定义要求（可选，留空按默认规范）：</label>
        <input
          v-model="draft.architecturePrompt"
          type="text"
          class="reqform-select"
          placeholder="例如：深蓝政务风、按业务域分三列布局、突出核心模块"
        />
      </div>
    </div>

    <!-- 2. Use-Case Diagram Detailed Config -->
    <div v-if="draft.includeUseCase" class="reqform-section diag-subpanel">
      <div class="reqform-label">2. 业务用例图配置 (PlantUML)</div>
      <div class="reqform-grid-2" style="margin-bottom: 10px">
        <div class="reqform-field">
          <label class="reqform-hint">用例图切图模块列：</label>
          <select v-model="draft.useCaseGroupByHeader" class="reqform-select">
            <option v-for="h in spec.allHeaders" :key="'uc_grp_' + h" :value="h">
              {{ h }}
            </option>
          </select>
        </div>
        <div class="reqform-field">
          <label class="reqform-hint">角色 (Actor) 提取列：</label>
          <select v-model="draft.actorField" class="reqform-select">
            <option v-for="h in spec.allHeaders" :key="'uc_act_' + h" :value="h">
              {{ h }}
            </option>
          </select>
        </div>
      </div>
      <div class="reqform-hint" style="margin-bottom: 6px">用例图参考字段（可多选，留空则传入整行字段）：</div>
      <div class="reqform-chip-wrap" style="margin-bottom: 10px">
        <button
          v-for="h in spec.allHeaders"
          :key="'uc_ref_' + h"
          type="button"
          class="reqform-chip"
          :class="{ active: draft.useCaseReferenceFields.includes(h) }"
          @click="toggleField(draft.useCaseReferenceFields, h)"
        >
          <SvgIcon v-if="draft.useCaseReferenceFields.includes(h)" name="check" :size="12" />
          <span>{{ h }}</span>
        </button>
      </div>
      <div class="reqform-field">
        <label class="reqform-hint">业务用例图自定义要求（可选）：</label>
        <input
          v-model="draft.useCasePrompt"
          type="text"
          class="reqform-select"
          placeholder="例如：合并查询类用例、标出 include/extend 关系、用例名称精简在 8 字以内"
        />
      </div>
    </div>

    <!-- 3. Sequence Diagram Detailed Config -->
    <div v-if="draft.includeSequence" class="reqform-section diag-subpanel">
      <div class="reqform-label">3. 业务时序图配置 (PlantUML)</div>
      <div class="reqform-grid-2" style="margin-bottom: 10px">
        <div class="reqform-field">
          <label class="reqform-hint">时序图切图模块列：</label>
          <select v-model="draft.sequenceGroupByHeader" class="reqform-select">
            <option v-for="h in spec.allHeaders" :key="'seq_grp_' + h" :value="h">
              {{ h }}
            </option>
          </select>
        </div>
        <div v-if="!draft.includeUseCase" class="reqform-field">
          <label class="reqform-hint">角色 (Actor) 提取列：</label>
          <select v-model="draft.actorField" class="reqform-select">
            <option v-for="h in spec.allHeaders" :key="'seq_act_' + h" :value="h">
              {{ h }}
            </option>
          </select>
        </div>
      </div>
      <div class="reqform-hint" style="margin-bottom: 6px">时序图参考字段（可多选，留空则传入整行字段）：</div>
      <div class="reqform-chip-wrap" style="margin-bottom: 10px">
        <button
          v-for="h in spec.allHeaders"
          :key="'seq_ref_' + h"
          type="button"
          class="reqform-chip"
          :class="{ active: draft.sequenceReferenceFields.includes(h) }"
          @click="toggleField(draft.sequenceReferenceFields, h)"
        >
          <SvgIcon v-if="draft.sequenceReferenceFields.includes(h)" name="check" :size="12" />
          <span>{{ h }}</span>
        </button>
      </div>
      <div class="reqform-field">
        <label class="reqform-hint">业务时序图自定义要求（可选）：</label>
        <input
          v-model="draft.sequencePrompt"
          type="text"
          class="reqform-select"
          placeholder="例如：补充异常分支 alt/else、明确外部网关和数据库交互步骤"
        />
      </div>
    </div>

    <!-- 4. Max Diagrams Range -->
    <div class="reqform-section">
      <label class="reqform-hint">生成张数范围（默认全量生成，支持数十至数百张并发批量出图）：</label>
      <div class="reqform-chip-list" style="align-items: center; margin-top: 6px">
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: (draft.maxDiagrams || 0) === 0 }"
          @click="draft.maxDiagrams = 0"
        >
          全量生成（不限张数）
        </button>
        <button
          type="button"
          class="reqform-chip"
          :class="{ active: (draft.maxDiagrams || 0) > 0 }"
          @click="
            if ((draft.maxDiagrams || 0) === 0) draft.maxDiagrams = 20;
          "
        >
          限制张数上限
        </button>
        <input
          v-if="(draft.maxDiagrams || 0) > 0"
          v-model.number="draft.maxDiagrams"
          type="number"
          min="1"
          max="500"
          class="reqform-num-input"
          style="width: 96px"
        />
        <span v-if="(draft.maxDiagrams || 0) > 0" class="reqform-hint">张（1-500）</span>
      </div>
    </div>

    <!-- Optional Embed into Word Toggle -->
    <div
      v-if="spec.hasRequirementDoc"
      class="reqform-toggle-card"
      :class="{ enabled: draft.embedIntoRequirementDoc }"
    >
      <div
        class="reqform-toggle-row"
        @click="draft.embedIntoRequirementDoc = !draft.embedIntoRequirementDoc"
      >
        <span class="reqform-toggle-title">
          画完后自动高清嵌入当前需求规格说明书 Word
        </span>
        <span class="reqform-switch" :class="{ on: draft.embedIntoRequirementDoc }">
          <span class="reqform-switch-label">
            {{ draft.embedIntoRequirementDoc ? '开' : '关' }}
          </span>
          <span class="reqform-switch-dot"></span>
        </span>
      </div>
      <div v-if="draft.embedIntoRequirementDoc" class="reqform-toggle-body">
        <div class="reqform-hint">功能架构图在 Word 中的插入位置：</div>
        <div class="reqform-mode-row" style="flex-wrap: wrap">
          <button
            type="button"
            class="reqform-chip"
            :class="{ active: draft.architectureInsertMode === 'TOP' }"
            @click="draft.architectureInsertMode = 'TOP'"
          >
            总体功能架构设计章置顶 (TOP)
          </button>
          <button
            type="button"
            class="reqform-chip"
            :class="{ active: draft.architectureInsertMode === 'CHAPTER' }"
            @click="draft.architectureInsertMode = 'CHAPTER'"
          >
            按对应业务章节自动匹配 (CHAPTER)
          </button>
          <button
            type="button"
            class="reqform-chip"
            :class="{ active: draft.architectureInsertMode === 'TARGET' }"
            @click="draft.architectureInsertMode = 'TARGET'"
          >
            指定目标章节后插入
          </button>
        </div>
        <div
          v-if="draft.architectureInsertMode === 'TARGET'"
          class="reqform-field"
          style="margin-top: 8px"
        >
          <label class="reqform-hint">选择要插入的目标章节：</label>
          <select
            v-if="spec.requirementDocSections?.length"
            v-model="draft.architectureInsertTarget"
            class="reqform-select"
          >
            <option
              v-for="sec in spec.requirementDocSections"
              :key="sec.sectionId"
              :value="`${sec.numberLabel} ${sec.title}`"
            >
              {{ sec.numberLabel }} {{ sec.title }}
            </option>
          </select>
          <input
            v-else
            v-model="draft.architectureInsertTarget"
            type="text"
            class="reqform-select"
            placeholder="输入目标章节标题，如：总体架构设计"
          />
        </div>
      </div>
    </div>

    <div class="reqform-submit-row reqform-submit-row--with-summary">
      <div class="reqform-estimate-summary" aria-live="polite">
        <template v-if="!estimate.hasSelection">
          <span class="reqform-estimate-warn">请至少勾选 1 种图表类型</span>
        </template>
        <template v-else-if="estimate.hasCompleteCounts">
          <span class="reqform-estimate-main">
            当前配置预计生成 <strong>{{ estimate.effectiveTotal }}</strong> 张图
            <span v-if="estimate.capped" class="reqform-estimate-cap">
              （已按上限 {{ estimate.capLimit }} 张截断，全量共 {{ estimate.rawTotal }} 张）
            </span>
          </span>
          <span class="reqform-estimate-detail">{{ estimateDetailText }}</span>
        </template>
        <template v-else>
          <span class="reqform-estimate-detail">当前已选：{{ selectedKindSummary }}</span>
        </template>
      </div>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="isStreaming || isUploading"
        @click="handleSubmit"
      >
        <SvgIcon :name="submitted ? 'check' : 'arrow-right'" :size="14" />
        <span>{{ submitButtonLabel }}</span>
      </button>
    </div>
  </div>
</template>
