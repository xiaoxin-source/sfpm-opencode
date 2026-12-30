<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  studioApi,
  type DiagramArtifactEntry,
  type GeneratedArtifact,
  type WorkspaceAssetsSummary,
} from '../api';
import { renderOfflineDiagramSvg } from '../diagram-svg';
import { cleanDisplayFileName, copyToClipboard, formatBytes } from '../utils/formatters';
import SvgIcon from './SvgIcon.vue';

const DocxNativePreview = defineAsyncComponent(() => import('./DocxNativePreview.vue'));
const ExcelNativePreview = defineAsyncComponent(() => import('./ExcelNativePreview.vue'));

export interface PreviewExcelData {
  artifact: GeneratedArtifact;
  sheetName: string;
  headers: string[];
  totalRows: number;
  rows: Array<Record<string, string>>;
}

export interface PreviewDocData {
  artifact: GeneratedArtifact;
  totalSections: number;
  sections: Array<{
    sectionId: string;
    numberLabel: string;
    level: number;
    title: string;
    content: string;
    displayRows: Array<Record<string, string>>;
  }>;
}

export type WorkspacePaneTab = 'preview' | 'diagram' | 'assets';

const props = defineProps<{
  convId: string;
  activeTab: WorkspacePaneTab;
  maximized: boolean;
  isStreaming: boolean;
  artifacts: GeneratedArtifact[];
  activePreviewArtifact: GeneratedArtifact | null;
  previewLoading: boolean;
  excelData: PreviewExcelData | null;
  docData: PreviewDocData | null;
  activeDiagram: DiagramArtifactEntry | null;
  allDiagrams: DiagramArtifactEntry[];
  assets: WorkspaceAssetsSummary | null;
  assetsLoading: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:activeTab', tab: WorkspacePaneTab): void;
  (e: 'toggle-maximize'): void;
  (e: 'close'): void;
  (e: 'select-artifact-preview', artifact: GeneratedArtifact): void;
  (e: 'select-diagram', diag: DiagramArtifactEntry): void;
  (e: 'select-diagram-by-id', diagramId: string): void;
  (e: 'ask-revision', artifact: GeneratedArtifact): void;
  (e: 'ask-diagram-revision', diag: DiagramArtifactEntry): void;
  (e: 'quick-prompt', prompt: string, autoSend?: boolean): void;
  (e: 'trigger-file-select', accept: string): void;
  (e: 'refresh-assets'): void;
}>();

// ==================== Preview Tab State ====================
const previewFilter = ref('');
const previewViewMode = ref<'native' | 'structured'>('native');

const previewableArtifacts = computed(() =>
  [...props.artifacts]
    .filter(
      (a) =>
        !a.artifactType ||
        a.artifactType === 'cosmic-excel' ||
        a.artifactType === 'requirement-docx',
    )
    .reverse(),
);

const currentPreviewArtifact = computed<GeneratedArtifact | null>(
  () => props.activePreviewArtifact || props.excelData?.artifact || props.docData?.artifact || null,
);

const currentPreviewIsDocx = computed(() => {
  const art = currentPreviewArtifact.value;
  if (!art) return false;
  return art.artifactType === 'requirement-docx' || art.fileName.toLowerCase().endsWith('.docx');
});

const currentPreviewDownloadUrl = computed(() => {
  if (!props.convId || !currentPreviewArtifact.value) return '';
  return studioApi.getArtifactDownloadUrl(props.convId, currentPreviewArtifact.value.id);
});

const filteredPreviewRows = computed(() => {
  if (!props.excelData) return [];
  const kw = previewFilter.value.trim().toLowerCase();
  return props.excelData.rows
    .map((row, index) => ({ row, rowNo: index + 1 }))
    .filter(({ row }) => {
      if (!kw) return true;
      return Object.values(row).some((v) => String(v || '').toLowerCase().includes(kw));
    });
});

const filteredDocSections = computed(() => {
  if (!props.docData) return [];
  const kw = previewFilter.value.trim().toLowerCase();
  if (!kw) return props.docData.sections;
  return props.docData.sections.filter((s) =>
    `${s.numberLabel} ${s.title} ${s.content}`.toLowerCase().includes(kw),
  );
});

watch(
  () => currentPreviewArtifact.value?.id,
  () => {
    previewFilter.value = '';
  },
);

function handleSelectPreviewArtifactById(ev: Event) {
  const id = (ev.target as HTMLSelectElement).value;
  const found = previewableArtifacts.value.find((a) => a.id === id);
  if (found) emit('select-artifact-preview', found);
}

// ==================== Diagram Tab State ====================
const showDiagramSource = ref(false);
const diagramFitMode = ref<'fit' | 'actual'>('fit');
const copiedSource = ref(false);
let copiedSourceTimer: ReturnType<typeof setTimeout> | null = null;

const diagramStageEl = ref<HTMLElement | null>(null);
const stageWidth = ref(640);
let stageResizeObserver: ResizeObserver | null = null;

const htmlScale = computed(() => {
  if (diagramFitMode.value === 'actual') return 1;
  const avail = Math.max(320, stageWidth.value - 24);
  return Math.min(1, avail / 1280);
});

const activeDiagramIndex = computed(() => {
  if (!props.activeDiagram) return -1;
  return props.allDiagrams.findIndex((d) => d.diagramId === props.activeDiagram?.diagramId);
});

function stepDiagram(delta: number) {
  const list = props.allDiagrams;
  if (!list.length) return;
  const cur = activeDiagramIndex.value >= 0 ? activeDiagramIndex.value : 0;
  const next = (cur + delta + list.length) % list.length;
  emit('select-diagram', list[next]);
}

function handleSelectDiagramDropdown(ev: Event) {
  const id = (ev.target as HTMLSelectElement).value;
  const found = props.allDiagrams.find((d) => d.diagramId === id);
  if (found) emit('select-diagram', found);
}

async function copyDiagramCode() {
  if (!props.activeDiagram?.diagramCode) return;
  const ok = await copyToClipboard(props.activeDiagram.diagramCode);
  if (ok) {
    copiedSource.value = true;
    if (copiedSourceTimer) clearTimeout(copiedSourceTimer);
    copiedSourceTimer = setTimeout(() => {
      copiedSource.value = false;
    }, 1800);
  }
}

function kindLabel(kind: string): string {
  if (kind === 'ARCHITECTURE') return '功能架构图';
  if (kind === 'SEQUENCE') return '业务时序图';
  if (kind === 'USE_CASE') return '业务用例图';
  return kind;
}

// ==================== Assets Tab State ====================
const ASSETS_DIAG_PAGE_SIZE = 12;
const diagExpanded = ref(true);
const diagKindFilter = ref<'ALL' | 'ARCHITECTURE' | 'USE_CASE' | 'SEQUENCE'>('ALL');
const diagSearch = ref('');
const diagPage = ref(1);

const diagSorted = computed(() => {
  const list = props.assets?.activeDiagrams || [];
  const order: Record<string, number> = { ARCHITECTURE: 0, USE_CASE: 1, SEQUENCE: 2 };
  return [...list].sort((a, b) => {
    const ka = order[a.kind] ?? 9;
    const kb = order[b.kind] ?? 9;
    if (ka !== kb) return ka - kb;
    return a.diagramId.localeCompare(b.diagramId, 'zh-CN', { numeric: true });
  });
});

const diagCounts = computed(() => {
  const list = diagSorted.value;
  return {
    total: list.length,
    arch: list.filter((d) => d.kind === 'ARCHITECTURE').length,
    uc: list.filter((d) => d.kind === 'USE_CASE').length,
    seq: list.filter((d) => d.kind === 'SEQUENCE').length,
  };
});

const diagFiltered = computed(() => {
  const kw = diagSearch.value.trim().toLowerCase();
  return diagSorted.value.filter((d) => {
    if (diagKindFilter.value !== 'ALL' && d.kind !== diagKindFilter.value) return false;
    if (kw && !`${d.diagramId} ${d.title}`.toLowerCase().includes(kw)) return false;
    return true;
  });
});

const diagTotalPages = computed(() =>
  Math.max(1, Math.ceil(diagFiltered.value.length / ASSETS_DIAG_PAGE_SIZE)),
);

const diagPaged = computed(() => {
  const p = Math.min(diagPage.value, diagTotalPages.value);
  const start = (p - 1) * ASSETS_DIAG_PAGE_SIZE;
  return diagFiltered.value.slice(start, start + ASSETS_DIAG_PAGE_SIZE);
});

const totalAssetsCount = computed(() => {
  const a = props.assets;
  if (!a) return props.artifacts.length;
  return (
    (a.uploadedExcels?.length || 0) +
    (a.uploadedWordTemplates?.length || 0) +
    (a.generatedCosmicExcels?.length || 0) +
    (a.generatedRequirementDocs?.length || 0) +
    (a.activeDiagrams?.length || 0)
  );
});

function previewArtifactById(artifactId: string) {
  const found = props.artifacts.find((a) => a.id === artifactId);
  if (found) emit('select-artifact-preview', found);
}

function observeDiagramStage() {
  if (stageResizeObserver) {
    stageResizeObserver.disconnect();
    stageResizeObserver = null;
  }
  const el = diagramStageEl.value;
  if (!el || typeof ResizeObserver === 'undefined') return;
  stageWidth.value = el.clientWidth || 640;
  stageResizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.contentRect.width > 0) {
        stageWidth.value = entry.contentRect.width;
      }
    }
  });
  stageResizeObserver.observe(el);
}

watch(
  () => [props.activeTab, props.activeDiagram?.diagramId, showDiagramSource.value],
  () => {
    requestAnimationFrame(() => observeDiagramStage());
  },
);

onMounted(() => {
  observeDiagramStage();
});

onUnmounted(() => {
  stageResizeObserver?.disconnect();
  if (copiedSourceTimer) clearTimeout(copiedSourceTimer);
});
</script>

<template>
  <aside class="workspace-split-pane" :class="{ maximized }">
    <!-- Split Pane Top Header & Tabs -->
    <div class="split-pane-header">
      <div class="split-pane-tabs" role="tablist">
        <button
          type="button"
          class="split-tab-btn"
          :class="{ active: activeTab === 'preview' }"
          @click="emit('update:activeTab', 'preview')"
        >
          <SvgIcon name="eye" :size="14" />
          <span>文档预览</span>
          <span v-if="previewableArtifacts.length > 0" class="split-tab-badge tabular">
            {{ previewableArtifacts.length }}
          </span>
        </button>

        <button
          type="button"
          class="split-tab-btn"
          :class="{ active: activeTab === 'diagram' }"
          @click="emit('update:activeTab', 'diagram')"
        >
          <SvgIcon name="network" :size="14" />
          <span>审图台</span>
          <span v-if="allDiagrams.length > 0" class="split-tab-badge tabular">
            {{ allDiagrams.length }}
          </span>
        </button>

        <button
          type="button"
          class="split-tab-btn"
          :class="{ active: activeTab === 'assets' }"
          @click="emit('update:activeTab', 'assets')"
        >
          <SvgIcon name="folder" :size="14" />
          <span>资产台账</span>
          <span v-if="totalAssetsCount > 0" class="split-tab-badge tabular">
            {{ totalAssetsCount }}
          </span>
        </button>
      </div>

      <div class="split-pane-controls">
        <button
          type="button"
          class="icon-btn"
          :title="maximized ? '还原分屏视图' : '展开全宽查看'"
          @click="emit('toggle-maximize')"
        >
          <SvgIcon :name="maximized ? 'minimize' : 'maximize'" :size="15" />
        </button>
        <button
          type="button"
          class="icon-btn"
          title="收起右侧产物区"
          @click="emit('close')"
        >
          <SvgIcon name="x" :size="16" />
        </button>
      </div>
    </div>

    <!-- ==================== TAB 1: EXCEL / WORD PREVIEW ==================== -->
    <div v-if="activeTab === 'preview'" class="split-pane-content">
      <div v-if="previewableArtifacts.length > 0" class="split-subbar">
        <div class="split-subbar-row">
          <select
            class="split-select"
            :value="currentPreviewArtifact?.id || ''"
            @change="handleSelectPreviewArtifactById"
          >
            <option
              v-for="art in previewableArtifacts"
              :key="art.id"
              :value="art.id"
            >
              {{ art.artifactType === 'requirement-docx' ? '[Word]' : '[COSMIC]' }} v{{ art.version }} · {{ art.fileName }}
            </option>
          </select>

          <div class="split-subbar-actions">
            <a
              v-if="currentPreviewArtifact && convId"
              class="btn btn-sm"
              :href="studioApi.getArtifactDownloadUrl(convId, currentPreviewArtifact.id)"
              style="text-decoration: none"
              title="下载当前文件"
            >
              <SvgIcon name="download" :size="13" />
              <span>下载</span>
            </a>
            <button
              v-if="currentPreviewArtifact"
              type="button"
              class="btn btn-sm"
              title="在左侧对话中针对此文件提出修改意见"
              @click="emit('ask-revision', currentPreviewArtifact)"
            >
              <SvgIcon name="message" :size="13" />
              <span>改此文件</span>
            </button>
          </div>
        </div>

        <div v-if="currentPreviewArtifact" class="split-subbar-row">
          <div class="split-view-switch" role="tablist" aria-label="文档预览视图模式">
            <button
              type="button"
              class="split-view-btn"
              :class="{ active: previewViewMode === 'native' }"
              @click="previewViewMode = 'native'"
            >
              <SvgIcon name="eye" :size="12" />
              <span>真实文档</span>
            </button>
            <button
              type="button"
              class="split-view-btn"
              :class="{ active: previewViewMode === 'structured' }"
              @click="previewViewMode = 'structured'"
            >
              <SvgIcon name="sliders" :size="12" />
              <span>结构化修订</span>
            </button>
          </div>

          <template v-if="previewViewMode === 'structured' && (excelData || docData)">
            <div class="split-search-box">
              <SvgIcon name="search" :size="13" class="split-search-icon" />
              <input
                v-model="previewFilter"
                type="text"
                class="split-search-input"
                :placeholder="excelData ? '筛选行内容、功能过程或数据组...' : '筛选章节标题或正文关键词...'"
              />
              <button
                v-if="previewFilter"
                type="button"
                class="split-search-clear"
                @click="previewFilter = ''"
              >
                <SvgIcon name="x" :size="12" />
              </button>
            </div>
            <span class="split-meta-count tabular">
              <template v-if="excelData">
                {{ filteredPreviewRows.length }} / {{ excelData.totalRows }} 行
              </template>
              <template v-else-if="docData">
                {{ filteredDocSections.length }} / {{ docData.totalSections }} 节
              </template>
            </span>
          </template>
        </div>
      </div>

      <!-- Native Real-Document View (docx-preview / @vue-office/excel) -->
      <div
        v-if="currentPreviewArtifact && currentPreviewDownloadUrl && previewViewMode === 'native'"
        class="split-native-body"
      >
        <DocxNativePreview
          v-if="currentPreviewIsDocx"
          :src-url="currentPreviewDownloadUrl"
        />
        <ExcelNativePreview
          v-else
          :src-url="currentPreviewDownloadUrl"
        />
      </div>

      <!-- Structured Revision View (Keyword Filter + Quick Row / Section Revision) -->
      <div v-else class="split-pane-scroll">
        <div v-if="previewLoading" class="split-empty-state">
          <SvgIcon name="loader" :size="18" class="spin" />
          <span>正在加载产物预览数据...</span>
        </div>

        <!-- Excel Table Preview -->
        <div v-else-if="excelData" class="split-excel-wrap">
          <table class="preview-table split-preview-table">
            <thead>
              <tr>
                <th style="min-width: 46px">#</th>
                <th v-for="h in excelData.headers" :key="h">{{ h }}</th>
                <th style="min-width: 64px">修订</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in filteredPreviewRows" :key="item.rowNo">
                <td class="tabular">{{ item.rowNo }}</td>
                <td v-for="h in excelData.headers" :key="h">{{ item.row[h] }}</td>
                <td>
                  <button
                    type="button"
                    class="split-inline-act"
                    title="带入左侧输入框修改此行"
                    @click="
                      emit(
                        'quick-prompt',
                        `请修改 ${excelData.artifact.fileName}（v${excelData.artifact.version}）第 ${item.rowNo} 行：`,
                        false,
                      )
                    "
                  >
                    改行
                  </button>
                </td>
              </tr>
              <tr v-if="filteredPreviewRows.length === 0">
                <td :colspan="excelData.headers.length + 2" class="split-table-empty">
                  没有匹配「{{ previewFilter }}」的数据行
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Requirement Docx Structured Preview -->
        <div v-else-if="docData" class="split-doc-list">
          <div v-for="sec in filteredDocSections" :key="sec.sectionId" class="doc-section-card">
            <div class="split-doc-sec-head">
              <strong :style="{ fontSize: `${Math.max(13.5, 17 - sec.level)}px`, color: 'var(--text-primary)' }">
                {{ sec.numberLabel }} {{ sec.title }}
              </strong>
              <button
                type="button"
                class="btn btn-sm"
                @click="
                  emit(
                    'quick-prompt',
                    `请修改需求文档第 ${sec.numberLabel} 节《${sec.title}》（${sec.sectionId}）：`,
                    false,
                  )
                "
              >
                <SvgIcon name="message" :size="13" />
                <span>修改本节</span>
              </button>
            </div>
            <div v-if="sec.content" class="split-doc-sec-body">
              {{ sec.content }}
            </div>
            <div v-if="sec.displayRows?.length" class="preview-table-wrap" style="max-height: 220px">
              <table class="preview-table">
                <thead>
                  <tr>
                    <th v-for="col in Object.keys(sec.displayRows[0])" :key="col">{{ col }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(r, rIdx) in sec.displayRows" :key="rIdx">
                    <td v-for="col in Object.keys(sec.displayRows[0])" :key="col">{{ r[col] }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div v-if="filteredDocSections.length === 0" class="split-empty-state">
            <span>没有匹配「{{ previewFilter }}」的文档章节</span>
          </div>
        </div>

        <!-- Empty State -->
        <div v-else class="split-empty-state">
          <SvgIcon name="file-text" :size="24" />
          <div class="split-empty-title">暂无正在预览的表格或文档</div>
          <div class="split-empty-sub">
            点击对话中 COSMIC Excel 或需求规格说明书卡片上的「在线预览」，即可在此处边看边改。
          </div>
          <div v-if="previewableArtifacts.length > 0" class="split-empty-list">
            <button
              v-for="art in previewableArtifacts.slice(0, 5)"
              :key="art.id"
              type="button"
              class="btn btn-sm"
              @click="emit('select-artifact-preview', art)"
            >
              <SvgIcon :name="art.artifactType === 'requirement-docx' ? 'file-text' : 'table'" :size="13" />
              <span>预览 v{{ art.version }} · {{ art.fileName }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== TAB 2: DIAGRAM STUDIO ==================== -->
    <div v-else-if="activeTab === 'diagram'" class="split-pane-content">
      <div v-if="activeDiagram" class="split-subbar">
        <div class="split-subbar-row">
          <div class="split-diag-nav">
            <button
              v-if="allDiagrams.length > 1"
              type="button"
              class="icon-btn"
              title="上一张"
              @click="stepDiagram(-1)"
            >
              <SvgIcon name="chevron-left" :size="15" />
            </button>
            <select
              v-if="allDiagrams.length > 0"
              class="split-select"
              :value="activeDiagram.diagramId"
              @change="handleSelectDiagramDropdown"
            >
              <option v-for="d in allDiagrams" :key="d.diagramId" :value="d.diagramId">
                [{{ kindLabel(d.kind) }}] {{ d.title }} ({{ d.diagramId }} · v{{ d.revisionNo }})
              </option>
            </select>
            <span v-else class="split-diag-title-only">
              [{{ activeDiagram.diagramId }}] {{ activeDiagram.title }} (v{{ activeDiagram.revisionNo }})
            </span>
            <button
              v-if="allDiagrams.length > 1"
              type="button"
              class="icon-btn"
              title="下一张"
              @click="stepDiagram(1)"
            >
              <SvgIcon name="chevron-right" :size="15" />
            </button>
            <span v-if="allDiagrams.length > 1" class="split-meta-count tabular">
              {{ activeDiagramIndex + 1 }} / {{ allDiagrams.length }}
            </span>
          </div>
        </div>

        <div class="split-subbar-row">
          <div class="split-subbar-actions">
            <button
              type="button"
              class="btn btn-sm"
              @click="showDiagramSource = !showDiagramSource"
            >
              <SvgIcon :name="showDiagramSource ? 'eye' : 'code'" :size="13" />
              <span>{{ showDiagramSource ? '看渲染图' : '看源码' }}</span>
            </button>
            <button
              v-if="activeDiagram.diagramSyntax === 'html' && !showDiagramSource"
              type="button"
              class="btn btn-sm"
              @click="diagramFitMode = diagramFitMode === 'fit' ? 'actual' : 'fit'"
            >
              <span>{{ diagramFitMode === 'fit' ? '1:1 原始尺寸' : '自适应宽度' }}</span>
            </button>
            <button
              v-if="showDiagramSource"
              type="button"
              class="btn btn-sm"
              @click="copyDiagramCode"
            >
              <SvgIcon :name="copiedSource ? 'check' : 'copy'" :size="13" />
              <span>{{ copiedSource ? '已复制源码' : '复制源码' }}</span>
            </button>
          </div>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            @click="emit('ask-diagram-revision', activeDiagram)"
          >
            <SvgIcon name="message" :size="13" />
            <span>针对此图提修改意见</span>
          </button>
        </div>
      </div>

      <div ref="diagramStageEl" class="split-pane-scroll split-diagram-stage">
        <template v-if="activeDiagram">
          <pre v-if="showDiagramSource" class="split-diagram-code">{{ activeDiagram.diagramCode }}</pre>

          <div
            v-else-if="activeDiagram.diagramSyntax === 'html'"
            class="split-html-viewport"
            :class="{ actual: diagramFitMode === 'actual' }"
          >
            <div
              class="split-html-scale-shell"
              :style="{
                width: `${Math.round(1280 * htmlScale)}px`,
                height: `${Math.round(720 * htmlScale)}px`,
              }"
            >
              <iframe
                class="split-html-iframe"
                :style="{ transform: `scale(${htmlScale})` }"
                sandbox="allow-same-origin"
                :srcdoc="activeDiagram.diagramCode"
              ></iframe>
            </div>
          </div>

          <div
            v-else
            class="split-svg-viewport"
            v-html="renderOfflineDiagramSvg(activeDiagram.diagramSyntax, activeDiagram.diagramCode)"
          ></div>
        </template>

        <div v-else class="split-empty-state">
          <SvgIcon name="network" :size="24" />
          <div class="split-empty-title">暂无选中的架构图或 UML 图</div>
          <div class="split-empty-sub">
            点击对话中任意图表卡片上的「放大」按钮，或在「资产台账」中选择设计图，即可在此处分屏审图。
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== TAB 3: WORKSPACE ASSETS ==================== -->
    <div v-else class="split-pane-content">
      <div class="split-subbar">
        <div class="split-subbar-row">
          <span class="split-assets-heading">本会话文件资产与上下游台账</span>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="assetsLoading"
            @click="emit('refresh-assets')"
          >
            <SvgIcon name="refresh" :size="13" :class="{ spin: assetsLoading }" />
            <span>刷新</span>
          </button>
        </div>
      </div>

      <div class="split-pane-scroll split-assets-body">
        <div
          v-for="(warn, wIdx) in assets?.staleDownstreamWarnings || []"
          :key="wIdx"
          class="stale-alert"
        >
          <SvgIcon name="alert" :size="15" />
          <span>{{ warn }}</span>
          <button
            class="btn btn-sm"
            style="margin-left: auto"
            :disabled="isStreaming"
            @click="
              emit(
                'quick-prompt',
                '上游 COSMIC 数据已更新，请帮我同步更新刚才的需求规格说明书和相关图表',
                true,
              )
            "
          >
            一键同步刷新
          </button>
        </div>

        <!-- 1. Uploaded Sources -->
        <div class="asset-group">
          <div class="asset-group-title">
            1. 已上传源文件（Excel {{ assets?.uploadedExcels.length || 0 }} 份 · Word 模板
            {{ assets?.uploadedWordTemplates.length || 0 }} 份）
          </div>
          <div style="display: flex; gap: 6px; flex-wrap: wrap">
            <span
              v-for="f in assets?.uploadedExcels || []"
              :key="f.relativePath"
              class="msg-token-pill"
            >
              <SvgIcon name="table" :size="12" />
              <span>{{ cleanDisplayFileName(f.fileName) }} ({{ formatBytes(f.sizeBytes) }})</span>
            </span>
            <span
              v-for="f in assets?.uploadedWordTemplates || []"
              :key="f.relativePath"
              class="msg-token-pill"
            >
              <SvgIcon name="file-text" :size="12" />
              <span>{{ cleanDisplayFileName(f.fileName) }} ({{ formatBytes(f.sizeBytes) }})</span>
            </span>
            <span
              v-if="!assets?.uploadedExcels.length && !assets?.uploadedWordTemplates.length"
              class="muted-empty"
            >
              暂无上传文件
            </span>
          </div>
          <div style="margin-top: 10px; display: flex; gap: 6px; flex-wrap: wrap">
            <button class="btn btn-sm" @click="emit('trigger-file-select', '.xlsx,.xls')">
              <SvgIcon name="plus" :size="13" />
              <span>上传 Excel</span>
            </button>
            <button class="btn btn-sm" @click="emit('trigger-file-select', '.docx')">
              <SvgIcon name="plus" :size="13" />
              <span>上传 Word 模板</span>
            </button>
            <a class="btn btn-sm" href="/api/sample-docx" style="text-decoration: none">
              <SvgIcon name="download" :size="13" />
              <span>示例 Word 模板</span>
            </a>
          </div>
        </div>

        <!-- 2. COSMIC Excels -->
        <div class="asset-group">
          <div class="asset-group-title">
            2. 已生成的 COSMIC 结果表（{{ assets?.generatedCosmicExcels.length || 0 }} 个版本）
          </div>
          <div v-for="c in assets?.generatedCosmicExcels || []" :key="c.id" class="asset-file-row">
            <SvgIcon name="table" :size="14" />
            <span class="split-asset-name">
              <strong>v{{ c.version }}</strong> · {{ c.fileName }}（{{ c.totalCfp }} CFP）
            </span>
            <div class="split-asset-links">
              <button
                type="button"
                class="split-inline-act"
                @click="previewArtifactById(c.id)"
              >
                预览
              </button>
              <a
                v-if="convId"
                :href="studioApi.getArtifactDownloadUrl(convId, c.id)"
                class="asset-download-link"
              >
                下载
              </a>
            </div>
          </div>
          <div v-if="!assets?.generatedCosmicExcels.length" class="muted-empty">
            尚未生成 COSMIC 结果
          </div>
        </div>

        <!-- 3. Requirement Docs -->
        <div class="asset-group">
          <div class="asset-group-title">
            3. 已生成的需求规格说明书 Word（{{ assets?.generatedRequirementDocs.length || 0 }} 个版本）
          </div>
          <div
            v-for="d in assets?.generatedRequirementDocs || []"
            :key="d.id"
            class="asset-file-row"
          >
            <SvgIcon name="file-text" :size="14" />
            <span class="split-asset-name">
              <strong>v{{ d.version }}</strong> · {{ d.fileName }}（{{ d.docStats?.totalSections }} 节 · 嵌图
              {{ d.docStats?.embeddedDiagramCount }} 张）
            </span>
            <div class="split-asset-links">
              <button
                type="button"
                class="split-inline-act"
                @click="previewArtifactById(d.id)"
              >
                预览
              </button>
              <a
                v-if="convId"
                :href="studioApi.getArtifactDownloadUrl(convId, d.id)"
                class="asset-download-link"
              >
                下载
              </a>
            </div>
          </div>
          <div v-if="!assets?.generatedRequirementDocs.length" class="muted-empty">
            尚未生成需求文档
          </div>
        </div>

        <!-- 4. Active Diagrams -->
        <div class="asset-group" style="margin-bottom: 0">
          <div
            class="asset-group-title"
            style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap"
          >
            <span>4. 架构图与 UML 设计图（{{ diagCounts.total }} 张）</span>
            <button
              v-if="diagCounts.total > 0"
              type="button"
              class="btn btn-sm"
              @click="diagExpanded = !diagExpanded"
            >
              {{ diagExpanded ? '收起列表' : `展开（${diagCounts.total} 张）` }}
            </button>
          </div>

          <div v-if="diagCounts.total > 0" style="display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px">
            <span v-if="diagCounts.arch > 0" class="msg-token-pill">
              功能架构图：<strong>{{ diagCounts.arch }}</strong> 张
            </span>
            <span v-if="diagCounts.uc > 0" class="msg-token-pill">
              业务用例图：<strong>{{ diagCounts.uc }}</strong> 张
            </span>
            <span v-if="diagCounts.seq > 0" class="msg-token-pill">
              业务时序图：<strong>{{ diagCounts.seq }}</strong> 张
            </span>
          </div>

          <template v-if="diagCounts.total > 0 && diagExpanded">
            <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-bottom: 8px">
              <button
                type="button"
                class="reqform-chip"
                :class="{ active: diagKindFilter === 'ALL' }"
                @click="
                  diagKindFilter = 'ALL';
                  diagPage = 1;
                "
              >
                全部 ({{ diagCounts.total }})
              </button>
              <button
                v-if="diagCounts.arch > 0"
                type="button"
                class="reqform-chip"
                :class="{ active: diagKindFilter === 'ARCHITECTURE' }"
                @click="
                  diagKindFilter = 'ARCHITECTURE';
                  diagPage = 1;
                "
              >
                架构图 ({{ diagCounts.arch }})
              </button>
              <button
                v-if="diagCounts.uc > 0"
                type="button"
                class="reqform-chip"
                :class="{ active: diagKindFilter === 'USE_CASE' }"
                @click="
                  diagKindFilter = 'USE_CASE';
                  diagPage = 1;
                "
              >
                用例图 ({{ diagCounts.uc }})
              </button>
              <button
                v-if="diagCounts.seq > 0"
                type="button"
                class="reqform-chip"
                :class="{ active: diagKindFilter === 'SEQUENCE' }"
                @click="
                  diagKindFilter = 'SEQUENCE';
                  diagPage = 1;
                "
              >
                时序图 ({{ diagCounts.seq }})
              </button>
              <input
                v-model="diagSearch"
                type="text"
                class="reqform-select"
                style="width: 180px; padding: 4px 8px; font-size: 12px"
                placeholder="按 ID 或名称搜索..."
                @input="diagPage = 1"
              />
            </div>

            <div class="split-assets-diag-list">
              <button
                v-for="dg in diagPaged"
                :key="dg.diagramId"
                type="button"
                class="split-diag-pill-btn"
                title="点击在审图台查看此图"
                @click="emit('select-diagram-by-id', dg.diagramId)"
              >
                <SvgIcon name="network" :size="12" />
                <span>[{{ dg.diagramId }}] {{ dg.title }} (v{{ dg.revisionNo }})</span>
              </button>
              <span v-if="diagPaged.length === 0" class="muted-empty">无匹配的设计图</span>
            </div>

            <div v-if="diagTotalPages > 1" class="assets-pager-row tabular">
              <span>
                共 {{ diagFiltered.length }} 张 · 第 {{ Math.min(diagPage, diagTotalPages) }} / {{ diagTotalPages }} 页
              </span>
              <div style="display: flex; gap: 6px">
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="diagPage <= 1"
                  @click="diagPage = Math.max(1, diagPage - 1)"
                >
                  上一页
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  :disabled="diagPage >= diagTotalPages"
                  @click="diagPage = Math.min(diagTotalPages, diagPage + 1)"
                >
                  下一页
                </button>
              </div>
            </div>
          </template>

          <span v-if="diagCounts.total === 0" class="muted-empty">尚未生成设计图</span>
        </div>
      </div>
    </div>
  </aside>
</template>
