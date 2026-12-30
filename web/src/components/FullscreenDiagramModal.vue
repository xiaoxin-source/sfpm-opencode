<script setup lang="ts">
import type { DiagramArtifactEntry } from '../api';
import { renderOfflineDiagramSvg } from '../diagram-svg';
import SvgIcon from './SvgIcon.vue';

defineProps<{
  diagram: DiagramArtifactEntry | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'ask-revision', diag: DiagramArtifactEntry): void;
}>();
</script>

<template>
  <div v-if="diagram" class="modal-backdrop" @click.self="emit('close')">
    <div class="modal-card wide" style="max-width: 1340px">
      <div class="modal-header">
        <span class="modal-title-row">
          <SvgIcon name="maximize" :size="16" />
          <span>全屏审图：[{{ diagram.diagramId }}] {{ diagram.title }} (v{{ diagram.revisionNo }})</span>
        </span>
        <div style="display: flex; gap: 8px; align-items: center">
          <button
            class="btn btn-primary btn-sm"
            @click="
              emit('ask-revision', diagram);
              emit('close');
            "
          >
            <SvgIcon name="message" :size="13" />
            <span>针对此图提修改意见</span>
          </button>
          <button class="icon-btn" title="关闭" @click="emit('close')">
            <SvgIcon name="x" :size="16" />
          </button>
        </div>
      </div>
      <div class="modal-body" style="background: var(--bg-subtle); text-align: center; overflow: auto">
        <iframe
          v-if="diagram.diagramSyntax === 'html'"
          style="width: 1280px; height: 720px; border: 1px solid var(--border); border-radius: 8px; background: #fff"
          sandbox="allow-same-origin"
          :srcdoc="diagram.diagramCode"
        ></iframe>
        <div
          v-else
          style="background: #fff; padding: 16px; border-radius: 8px; border: 1px solid var(--border); display: inline-block; min-width: 80%"
          v-html="renderOfflineDiagramSvg(diagram.diagramSyntax, diagram.diagramCode)"
        ></div>
      </div>
    </div>
  </div>
</template>
