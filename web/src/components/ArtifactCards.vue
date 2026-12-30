<script setup lang="ts">
import { ref } from 'vue';
import { studioApi, type DiagramArtifactEntry, type DiagramBundleStats, type GeneratedArtifact } from '../api';
import { toast } from '../composables/useToast';
import { renderOfflineDiagramSvg } from '../diagram-svg';
import SvgIcon from './SvgIcon.vue';

interface DiagramViewFilterState {
  kind: 'ALL' | 'ARCHITECTURE' | 'USE_CASE' | 'SEQUENCE';
  keyword: string;
  page: number;
  pageSize: number;
  loadingAll?: boolean;
}

const props = defineProps<{
  convId: string;
  artifacts: GeneratedArtifact[];
  hasRequirementDoc: boolean;
  isStreaming: boolean;
}>();

const emit = defineEmits<{
  (e: 'preview-artifact', art: GeneratedArtifact): void;
  (e: 'ask-revision', art: GeneratedArtifact): void;
  (e: 'quick-prompt', prompt: string, autoSend: boolean): void;
  (e: 'fullscreen-diagram', diag: DiagramArtifactEntry): void;
  (e: 'ask-diagram-revision', diag: DiagramArtifactEntry): void;
}>();

const showCodeForDiagram = ref<Record<string, boolean>>({});
const diagramFilterStates = ref<Record<string, DiagramViewFilterState>>({});
const expandedDiagramBundles = ref<Record<string, DiagramBundleStats>>({});

function toggleDiagramCode(diagramKey: string) {
  showCodeForDiagram.value[diagramKey] = !showCodeForDiagram.value[diagramKey];
}

function getDiagramStats(art: GeneratedArtifact): DiagramBundleStats | undefined {
  return expandedDiagramBundles.value[art.id] || art.diagramStats;
}

function getDiagramFilterState(artId: string): DiagramViewFilterState {
  if (!diagramFilterStates.value[artId]) {
    diagramFilterStates.value[artId] = {
      kind: 'ALL',
      keyword: '',
      page: 1,
      pageSize: 6,
    };
  }
  return diagramFilterStates.value[artId];
}

function getFilteredDiagramItems(art: GeneratedArtifact): DiagramArtifactEntry[] {
  const items = getDiagramStats(art)?.items || [];
  const st = getDiagramFilterState(art.id);
  const kw = st.keyword.trim().toLowerCase();
  return items.filter((d) => {
    if (st.kind !== 'ALL' && d.kind !== st.kind) return false;
    if (
      kw &&
      !`${d.title} ${d.diagramId} ${(d.titlePath || []).join('/')}`.toLowerCase().includes(kw)
    ) {
      return false;
    }
    return true;
  });
}

function getPagedDiagramItems(art: GeneratedArtifact): DiagramArtifactEntry[] {
  const filtered = getFilteredDiagramItems(art);
  if (filtered.length <= 6) return filtered;
  const st = getDiagramFilterState(art.id);
  const maxPage = Math.max(1, Math.ceil(filtered.length / st.pageSize));
  if (st.page > maxPage) st.page = maxPage;
  const start = (st.page - 1) * st.pageSize;
  return filtered.slice(start, start + st.pageSize);
}

function getDiagramTotalPages(art: GeneratedArtifact): number {
  const filtered = getFilteredDiagramItems(art);
  const st = getDiagramFilterState(art.id);
  return Math.max(1, Math.ceil(filtered.length / st.pageSize));
}

async function loadAllDiagramsForArtifact(art: GeneratedArtifact) {
  if (!props.convId || !art.diagramStats) return;
  const st = getDiagramFilterState(art.id);
  if (st.loadingAll) return;
  st.loadingAll = true;
  try {
    const res = await studioApi.previewArtifact(props.convId, art.id);
    const full = res?.diagramPreview;
    if (full && Array.isArray(full.items)) {
      expandedDiagramBundles.value[art.id] = full;
    }
  } catch (err) {
    toast.error(`加载全部图表失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    st.loadingAll = false;
  }
}
</script>

<template>
  <template v-for="art in artifacts" :key="art.id">
    <!-- 1. COSMIC Excel Artifact Card -->
    <div
      v-if="(!art.artifactType || art.artifactType === 'cosmic-excel') && art.stats"
      class="artifact-card"
    >
      <div class="artifact-top">
        <div class="artifact-title">
          <span class="artifact-icon-badge"><SvgIcon name="table" :size="15" /></span>
          <span>{{ art.fileName }}</span>
          <span class="badge-ver">COSMIC v{{ art.version }}</span>
          <span v-if="art.stats.validationPassed" class="badge-pass">
            <SvgIcon name="check" :size="11" />
            <span>校验通过</span>
          </span>
        </div>
        <span v-if="art.note" class="artifact-note">{{ art.note }}</span>
      </div>

      <div class="artifact-stats tabular">
        <div class="stat-box">
          输入需求 <strong>{{ art.stats.inputRowCount }}</strong> 条
        </div>
        <div class="stat-box">
          功能过程 <strong>{{ art.stats.functionalProcessCount }}</strong> 个
        </div>
        <div class="stat-box">
          总规模 <strong>{{ art.stats.totalCfp }} CFP</strong>
        </div>
        <div class="stat-box">
          分布
          <strong>
            E:{{ art.stats.moveCounts.E }} / R:{{ art.stats.moveCounts.R }} / W:{{
              art.stats.moveCounts.W
            }}
            / X:{{ art.stats.moveCounts.X }}
          </strong>
        </div>
      </div>

      <div class="artifact-actions">
        <a
          class="btn btn-primary btn-sm"
          :href="studioApi.getArtifactDownloadUrl(convId, art.id)"
          style="text-decoration: none"
        >
          <SvgIcon name="download" :size="13" />
          <span>下载 Excel</span>
        </a>
        <button class="btn btn-sm" @click="emit('preview-artifact', art)">
          <SvgIcon name="eye" :size="13" />
          <span>在线预览</span>
        </button>
        <button class="btn btn-sm" @click="emit('ask-revision', art)">
          <SvgIcon name="message" :size="13" />
          <span>提修改意见</span>
        </button>
        <button
          class="btn btn-sm btn-ghost-link"
          :disabled="isStreaming"
          @click="
            emit(
              'quick-prompt',
              '现在我想基于这个会话生成的 COSMIC 结果生成软件需求规格说明书，请帮我检查是否需要上传模板并确认生成字段',
              true,
            )
          "
        >
          <span>接力生成需求文档</span>
          <SvgIcon name="arrow-right" :size="12" />
        </button>
        <button
          class="btn btn-sm btn-ghost-link"
          :disabled="isStreaming"
          @click="
            emit(
              'quick-prompt',
              '现在请基于当前会话最新生成的 COSMIC 结果帮我生成架构图和 UML 图，请先与我确认画图范围与配置',
              true,
            )
          "
        >
          <span>接力生成架构图</span>
          <SvgIcon name="arrow-right" :size="12" />
        </button>
      </div>
    </div>

    <!-- 2. Requirement Document Word (.docx) Artifact Card -->
    <div
      v-else-if="art.artifactType === 'requirement-docx' && art.docStats"
      class="artifact-card docx-card"
    >
      <div class="artifact-top">
        <div class="artifact-title">
          <span class="artifact-icon-badge"><SvgIcon name="file-text" :size="15" /></span>
          <span>{{ art.fileName }}</span>
          <span class="badge-ver">Word v{{ art.version }}</span>
          <span class="badge-ver">{{ art.docStats.docMode.toUpperCase() }}</span>
          <span v-if="art.docStats.validationPassed" class="badge-pass">
            <SvgIcon name="check" :size="11" />
            <span>校验通过</span>
          </span>
        </div>
        <span v-if="art.note" class="artifact-note">{{ art.note }}</span>
      </div>

      <div class="artifact-stats tabular">
        <div class="stat-box">
          章节 <strong>{{ art.docStats.totalSections }}</strong> 节
        </div>
        <div class="stat-box">
          正文 <strong>{{ art.docStats.totalWords.toLocaleString() }}</strong> 字
        </div>
        <div class="stat-box">
          嵌图 <strong>{{ art.docStats.embeddedDiagramCount }}</strong> 张
        </div>
        <div class="stat-box">
          模板 <strong>{{ art.docStats.templateUsed }}</strong>
        </div>
      </div>

      <div class="artifact-actions">
        <a
          class="btn btn-primary btn-sm"
          :href="studioApi.getArtifactDownloadUrl(convId, art.id)"
          style="text-decoration: none"
        >
          <SvgIcon name="download" :size="13" />
          <span>下载 Word (.docx)</span>
        </a>
        <button class="btn btn-sm" @click="emit('preview-artifact', art)">
          <SvgIcon name="eye" :size="13" />
          <span>在线预览</span>
        </button>
        <button class="btn btn-sm" @click="emit('ask-revision', art)">
          <SvgIcon name="message" :size="13" />
          <span>修改章节</span>
        </button>
        <button
          class="btn btn-sm btn-ghost-link"
          :disabled="isStreaming"
          @click="
            emit(
              'quick-prompt',
              '请继续基于当前数据生成系统功能架构图、业务用例图和时序图，画好确认后帮我嵌入这份需求文档',
              true,
            )
          "
        >
          <span>继续生成架构图 / UML</span>
          <SvgIcon name="arrow-right" :size="12" />
        </button>
      </div>
    </div>

    <!-- 3. Architecture & UML Interactive Diagram Review Card -->
    <div
      v-else-if="art.artifactType === 'diagram-bundle' && getDiagramStats(art)"
      class="artifact-card diagram-card"
    >
      <div class="artifact-top">
        <div class="artifact-title">
          <span class="artifact-icon-badge"><SvgIcon name="network" :size="15" /></span>
          <span>系统架构与 UML 审图台（共 {{ getDiagramStats(art)!.totalDiagrams }} 张）</span>
          <span class="badge-ver">图集 v{{ art.version }}</span>
          <span class="badge-pass">
            <SvgIcon name="check" :size="11" />
            <span>语法校验通过</span>
          </span>
        </div>
        <span v-if="art.note" class="artifact-note">{{ art.note }}</span>
      </div>

      <!-- Diagram Filter & Pagination Bar -->
      <div
        v-if="getDiagramStats(art)!.totalDiagrams > 6 || getDiagramStats(art)!.items.length > 6"
        class="diagram-toolbar"
      >
        <div class="diagram-toolbar-left">
          <button
            type="button"
            class="reqform-chip"
            :class="{ active: getDiagramFilterState(art.id).kind === 'ALL' }"
            @click="
              getDiagramFilterState(art.id).kind = 'ALL';
              getDiagramFilterState(art.id).page = 1;
            "
          >
            全部 ({{ getDiagramStats(art)!.items.length }})
          </button>
          <button
            v-if="getDiagramStats(art)!.architectureCount > 0"
            type="button"
            class="reqform-chip"
            :class="{ active: getDiagramFilterState(art.id).kind === 'ARCHITECTURE' }"
            @click="
              getDiagramFilterState(art.id).kind = 'ARCHITECTURE';
              getDiagramFilterState(art.id).page = 1;
            "
          >
            架构图 ({{ getDiagramStats(art)!.architectureCount }})
          </button>
          <button
            v-if="getDiagramStats(art)!.useCaseCount > 0"
            type="button"
            class="reqform-chip"
            :class="{ active: getDiagramFilterState(art.id).kind === 'USE_CASE' }"
            @click="
              getDiagramFilterState(art.id).kind = 'USE_CASE';
              getDiagramFilterState(art.id).page = 1;
            "
          >
            用例图 ({{ getDiagramStats(art)!.useCaseCount }})
          </button>
          <button
            v-if="getDiagramStats(art)!.sequenceCount > 0"
            type="button"
            class="reqform-chip"
            :class="{ active: getDiagramFilterState(art.id).kind === 'SEQUENCE' }"
            @click="
              getDiagramFilterState(art.id).kind = 'SEQUENCE';
              getDiagramFilterState(art.id).page = 1;
            "
          >
            时序图 ({{ getDiagramStats(art)!.sequenceCount }})
          </button>
          <input
            v-model="getDiagramFilterState(art.id).keyword"
            type="text"
            placeholder="按标题或 ID 筛选..."
            class="diagram-search-input"
            @input="getDiagramFilterState(art.id).page = 1"
          />
        </div>
        <div class="diagram-toolbar-right">
          <button
            v-if="getDiagramStats(art)!.totalDiagrams > getDiagramStats(art)!.items.length"
            type="button"
            class="btn btn-sm"
            :disabled="getDiagramFilterState(art.id).loadingAll"
            @click="loadAllDiagramsForArtifact(art)"
          >
            <SvgIcon name="layers" :size="13" />
            <span>
              {{
                getDiagramFilterState(art.id).loadingAll
                  ? '加载中...'
                  : `加载全部 ${getDiagramStats(art)!.totalDiagrams} 张`
              }}
            </span>
          </button>
          <template v-if="getDiagramTotalPages(art) > 1">
            <button
              type="button"
              class="btn btn-sm"
              :disabled="getDiagramFilterState(art.id).page <= 1"
              @click="getDiagramFilterState(art.id).page--"
            >
              上一页
            </button>
            <span class="diagram-page-info">
              {{ getDiagramFilterState(art.id).page }} / {{ getDiagramTotalPages(art) }}
            </span>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="getDiagramFilterState(art.id).page >= getDiagramTotalPages(art)"
              @click="getDiagramFilterState(art.id).page++"
            >
              下一页
            </button>
          </template>
        </div>
      </div>

      <div class="inline-diagrams-list">
        <div
          v-for="diag in getPagedDiagramItems(art)"
          :key="`${art.id}_${diag.diagramId}`"
          class="diagram-item-box"
        >
          <div class="diagram-item-header">
            <div class="diagram-item-title-wrap">
              <span class="diagram-kind-tag">
                {{
                  diag.kind === 'ARCHITECTURE'
                    ? '功能架构图'
                    : diag.kind === 'SEQUENCE'
                      ? '业务时序图'
                      : '业务用例图'
                }}
              </span>
              <strong class="diagram-item-name">{{ diag.title }}</strong>
              <span class="diagram-item-id tabular">
                <code>{{ diag.diagramId }}</code> · v{{ diag.revisionNo }}
              </span>
            </div>
            <div class="diagram-item-btns">
              <button
                class="btn btn-sm"
                title="在右侧分屏审图台查看大图"
                @click="emit('fullscreen-diagram', diag)"
              >
                <SvgIcon name="panel-right" :size="13" />
                <span>分屏看图</span>
              </button>
              <button
                class="btn btn-sm"
                @click="toggleDiagramCode(`${art.id}_${diag.diagramId}`)"
              >
                <SvgIcon name="code" :size="13" />
                <span>{{ showCodeForDiagram[`${art.id}_${diag.diagramId}`] ? '渲染图' : '源码' }}</span>
              </button>
              <button class="btn btn-sm" @click="emit('ask-diagram-revision', diag)">
                <SvgIcon name="message" :size="13" />
                <span>改图</span>
              </button>
            </div>
          </div>

          <!-- Source Code View -->
          <pre
            v-if="showCodeForDiagram[`${art.id}_${diag.diagramId}`]"
            class="diagram-code-pre"
          >{{ diag.diagramCode }}</pre>

          <!-- Visual Render View -->
          <div v-else-if="diag.diagramSyntax === 'html'" class="html-arch-viewport">
            <div class="html-arch-scale-box">
              <iframe
                class="html-arch-iframe"
                sandbox="allow-same-origin"
                :srcdoc="diag.diagramCode"
              ></iframe>
            </div>
          </div>
          <div
            v-else
            class="svg-diagram-viewport"
            v-html="renderOfflineDiagramSvg(diag.diagramSyntax, diag.diagramCode)"
          ></div>
        </div>
      </div>

      <div class="artifact-actions">
        <a
          class="btn btn-primary btn-sm"
          :href="studioApi.getArtifactDownloadUrl(convId, art.id)"
          style="text-decoration: none"
        >
          <SvgIcon name="download" :size="13" />
          <span>下载离线图集 (.html)</span>
        </a>
        <button
          v-if="getDiagramStats(art)!.items.length > 0"
          type="button"
          class="btn btn-sm"
          @click="emit('fullscreen-diagram', getDiagramStats(art)!.items[0])"
        >
          <SvgIcon name="panel-right" :size="13" />
          <span>在右侧审图台浏览</span>
        </button>
        <button
          v-if="hasRequirementDoc"
          class="btn btn-sm btn-ghost-link"
          :disabled="isStreaming"
          @click="
            emit(
              'quick-prompt',
              '当前所有图表已确认，请将这组图表高清嵌入刚才的需求规格说明书对应章节，导出含图终版 Word 文档',
              true,
            )
          "
        >
          <SvgIcon name="file-text" :size="13" />
          <span>将全部图嵌入需求文档导出终版 Word</span>
        </button>
      </div>
    </div>
  </template>
</template>
