<script setup lang="ts">
import type { InteractiveOptionCard, InteractiveOptionItem } from '../api';
import DiagramConfigForm from './DiagramConfigForm.vue';
import ReqDocConfigForm from './ReqDocConfigForm.vue';
import SvgIcon from './SvgIcon.vue';

defineProps<{
  card: InteractiveOptionCard;
  isStaleReqForm: boolean;
  isStaleDiagramForm: boolean;
  submitted: boolean;
  isStreaming: boolean;
  isUploading: boolean;
  templateSyncNonce?: number;
}>();

const emit = defineEmits<{
  (e: 'trigger-docx-upload'): void;
  (e: 'submit-form', visibleText: string, hiddenContext: string, cardId: string): void;
  (e: 'option-click', opt: InteractiveOptionItem): void;
}>();
</script>

<template>
  <div class="option-card">
    <div class="option-card-title">
      <SvgIcon name="sliders" :size="14" />
      <span>{{ card.title }}</span>
    </div>
    <div v-if="card.description" class="option-card-desc">
      {{ card.description }}
    </div>

    <!-- Inline Visual Requirement Doc Config Form -->
    <ReqDocConfigForm
      v-if="card.reqDocForm"
      :card-id="card.id"
      :spec="card.reqDocForm"
      :is-stale="isStaleReqForm"
      :submitted="submitted"
      :is-streaming="isStreaming"
      :is-uploading="isUploading"
      :template-sync-nonce="templateSyncNonce"
      @trigger-docx-upload="emit('trigger-docx-upload')"
      @submit="(v, h, id) => emit('submit-form', v, h, id)"
    />

    <!-- Inline Visual Architecture & UML Diagram Config Form -->
    <DiagramConfigForm
      v-if="card.diagramForm"
      :card-id="card.id"
      :spec="card.diagramForm"
      :is-stale="isStaleDiagramForm"
      :submitted="submitted"
      :is-streaming="isStreaming"
      :is-uploading="isUploading"
      @submit="(v, h, id) => emit('submit-form', v, h, id)"
    />

    <div v-if="card.options?.length" class="option-btn-grid">
      <button
        v-for="(opt, oIdx) in card.options"
        :key="oIdx"
        class="option-btn"
        :class="{ primary: opt.primary && !card.reqDocForm && !card.diagramForm }"
        :disabled="isStreaming"
        @click="emit('option-click', opt)"
      >
        <span>{{ opt.label }}</span>
        <span v-if="opt.description" class="option-btn-sub">{{ opt.description }}</span>
      </button>
    </div>
  </div>
</template>
