<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { GeneratedArtifact } from '../api';
import SvgIcon from './SvgIcon.vue';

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

const props = defineProps<{
  visible: boolean;
  loading: boolean;
  excelData: PreviewExcelData | null;
  docData: PreviewDocData | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'revise-section', prompt: string): void;
}>();

const previewFilter = ref('');

watch(
  () => props.visible,
  (vis) => {
    if (vis) previewFilter.value = '';
  },
);

const filteredPreviewRows = computed(() => {
  if (!props.excelData) return [];
  const kw = previewFilter.value.trim().toLowerCase();
  if (!kw) return props.excelData.rows;
  return props.excelData.rows.filter((r) =>
    Object.values(r).some((v) => String(v || '').toLowerCase().includes(kw)),
  );
});

const filteredDocSections = computed(() => {
  if (!props.docData) return [];
  const kw = previewFilter.value.trim().toLowerCase();
  if (!kw) return props.docData.sections;
  return props.docData.sections.filter((s) =>
    `${s.numberLabel} ${s.title} ${s.content}`.toLowerCase().includes(kw),
  );
});
</script>

<template>
  <div v-if="visible" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card wide">
      <div class="modal-header">
        <span v-if="excelData" class="modal-title-row">
          <SvgIcon name="table" :size="16" />
          <span>Excel 在线预览：{{ excelData.artifact.fileName }}（共 {{ excelData.totalRows }} 行）</span>
        </span>
        <span v-else-if="docData" class="modal-title-row">
          <SvgIcon name="file-text" :size="16" />
          <span>Word 章节与表格预览：{{ docData.artifact.fileName }}（共 {{ docData.totalSections }} 节）</span>
        </span>
        <span v-else>在线预览</span>
        <div style="display: flex; gap: 8px; align-items: center">
          <input
            v-model="previewFilter"
            placeholder="输入关键词筛选..."
            class="modal-search-input"
          />
          <button class="icon-btn" title="关闭" @click="emit('close')">
            <SvgIcon name="x" :size="16" />
          </button>
        </div>
      </div>
      <div class="modal-body">
        <div v-if="loading" style="padding: 30px; text-align: center; color: var(--text-muted)">
          正在加载预览数据...
        </div>

        <!-- Excel Table Preview -->
        <div v-else-if="excelData" class="preview-table-wrap">
          <table class="preview-table">
            <thead>
              <tr>
                <th style="min-width: 50px">#</th>
                <th v-for="h in excelData.headers" :key="h">{{ h }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, idx) in filteredPreviewRows" :key="idx">
                <td class="tabular">{{ idx + 1 }}</td>
                <td v-for="h in excelData.headers" :key="h">{{ row[h] }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Requirement Docx Structured Preview -->
        <div v-else-if="docData" style="max-height: 68vh; overflow-y: auto">
          <div v-for="sec in filteredDocSections" :key="sec.sectionId" class="doc-section-card">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px">
              <strong :style="{ fontSize: `${Math.max(14, 18 - sec.level)}px`, color: 'var(--text-primary)' }">
                {{ sec.numberLabel }} {{ sec.title }}
              </strong>
              <button
                class="btn btn-sm"
                @click="
                  emit('close');
                  emit('revise-section', `请修改需求文档第 ${sec.numberLabel} 节《${sec.title}》（${sec.sectionId}）：`);
                "
              >
                <SvgIcon name="message" :size="13" />
                <span>修改本节</span>
              </button>
            </div>
            <div
              v-if="sec.content"
              style="white-space: pre-wrap; font-size: 13.5px; line-height: 1.7; color: var(--text-secondary); margin-bottom: 10px"
            >
              {{ sec.content }}
            </div>
            <div v-if="sec.displayRows?.length" class="preview-table-wrap" style="max-height: 240px">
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
        </div>
      </div>
    </div>
  </div>
</template>
