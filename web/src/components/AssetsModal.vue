<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { studioApi, type WorkspaceAssetsSummary } from '../api';
import { cleanDisplayFileName, formatBytes } from '../utils/formatters';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  visible: boolean;
  convId: string;
  assets: WorkspaceAssetsSummary | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'trigger-file-select', accept: string): void;
  (e: 'sync-refresh'): void;
}>();

const ASSETS_DIAG_PAGE_SIZE = 12;
const diagExpanded = ref(false);
const diagKindFilter = ref<'ALL' | 'ARCHITECTURE' | 'USE_CASE' | 'SEQUENCE'>('ALL');
const diagSearch = ref('');
const diagPage = ref(1);

watch(
  () => [props.visible, props.assets?.activeDiagrams?.length],
  ([vis]) => {
    if (vis) {
      diagKindFilter.value = 'ALL';
      diagSearch.value = '';
      diagPage.value = 1;
      diagExpanded.value = (props.assets?.activeDiagrams?.length || 0) <= 12;
    }
  },
);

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
</script>

<template>
  <div v-if="visible" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card wide" style="max-width: 860px">
      <div class="modal-header">
        <span class="modal-title-row">
          <SvgIcon name="folder" :size="16" />
          <span>本会话工作区文件资产与上下游台账</span>
        </span>
        <button class="icon-btn" title="关闭" @click="emit('close')">
          <SvgIcon name="x" :size="16" />
        </button>
      </div>
      <div class="modal-body">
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
            @click="
              emit('close');
              emit('sync-refresh');
            "
          >
            一键同步刷新
          </button>
        </div>

        <div class="asset-group">
          <div class="asset-group-title">
            1. 已上传源文件（Excel {{ assets?.uploadedExcels.length || 0 }} 份 · Word 模板
            {{ assets?.uploadedWordTemplates.length || 0 }} 份）
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap">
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
          <div style="margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap">
            <button
              class="btn btn-sm"
              @click="
                emit('close');
                emit('trigger-file-select', '.xlsx,.xls');
              "
            >
              <SvgIcon name="plus" :size="13" />
              <span>上传 Excel</span>
            </button>
            <button
              class="btn btn-sm"
              @click="
                emit('close');
                emit('trigger-file-select', '.docx');
              "
            >
              <SvgIcon name="plus" :size="13" />
              <span>上传 Word 模板 (.docx)</span>
            </button>
            <a class="btn btn-sm" href="/api/sample-docx" style="text-decoration: none">
              <SvgIcon name="download" :size="13" />
              <span>下载标准 Word 模板示例</span>
            </a>
          </div>
        </div>

        <div class="asset-group">
          <div class="asset-group-title">
            2. 已生成的 COSMIC 结果表（{{ assets?.generatedCosmicExcels.length || 0 }} 个版本）
          </div>
          <div v-for="c in assets?.generatedCosmicExcels || []" :key="c.id" class="asset-file-row">
            <SvgIcon name="table" :size="14" />
            <span><strong>v{{ c.version }}</strong> · {{ c.fileName }}（{{ c.totalCfp }} CFP）</span>
            <a
              v-if="convId"
              :href="studioApi.getArtifactDownloadUrl(convId, c.id)"
              class="asset-download-link"
            >
              下载
            </a>
          </div>
          <div v-if="!assets?.generatedCosmicExcels.length" class="muted-empty">
            尚未生成 COSMIC 结果
          </div>
        </div>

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
            <span><strong>v{{ d.version }}</strong> · {{ d.fileName }}（{{ d.docStats?.totalSections }} 节 · 嵌图
            {{ d.docStats?.embeddedDiagramCount }} 张）</span>
            <a
              v-if="convId"
              :href="studioApi.getArtifactDownloadUrl(convId, d.id)"
              class="asset-download-link"
            >
              下载
            </a>
          </div>
          <div v-if="!assets?.generatedRequirementDocs.length" class="muted-empty">
            尚未生成需求文档
          </div>
        </div>

        <div class="asset-group" style="margin-bottom: 0">
          <div
            class="asset-group-title"
            style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap"
          >
            <span>4. 当前工作区架构图与 UML 设计图（{{ diagCounts.total }} 张）</span>
            <button
              v-if="diagCounts.total > 0"
              type="button"
              class="btn btn-sm"
              @click="diagExpanded = !diagExpanded"
            >
              {{ diagExpanded ? '收起明细列表' : `展开明细列表与检索（${diagCounts.total} 张）` }}
            </button>
          </div>

          <div v-if="diagCounts.total > 0" style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px">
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
                style="width: 210px; padding: 4px 8px; font-size: 12px"
                placeholder="按图表 ID 或名称搜索..."
                @input="diagPage = 1"
              />
            </div>

            <div style="display: flex; gap: 6px; flex-wrap: wrap">
              <span v-for="dg in diagPaged" :key="dg.diagramId" class="msg-token-pill">
                <SvgIcon name="network" :size="12" />
                <span>[{{ dg.diagramId }}] {{ dg.title }} (v{{ dg.revisionNo }})</span>
              </span>
              <span v-if="diagPaged.length === 0" class="muted-empty">无匹配的设计图</span>
            </div>

            <div v-if="diagTotalPages > 1" class="assets-pager-row tabular">
              <span>
                共 {{ diagFiltered.length }} 张 · 第 {{ Math.min(diagPage, diagTotalPages) }} / {{ diagTotalPages }} 页（每页 {{ ASSETS_DIAG_PAGE_SIZE }} 张）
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
  </div>
</template>
