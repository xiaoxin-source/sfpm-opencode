<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import type {
  ModelProfileDto,
  SelectedSkillRef,
  SkillRecordSummary,
  UploadedAttachment,
} from '../api';
import { formatBytes, getSkillAvatarLetter, getSkillAvatarTone } from '../utils/formatters';
import SvgIcon from './SvgIcon.vue';

export interface QuickPromptChip {
  icon: string;
  label: string;
  prompt: string;
}

const props = defineProps<{
  modelValue: string;
  hasMessages: boolean;
  quickPromptChips: QuickPromptChip[];
  selectedSkills: SelectedSkillRef[];
  pendingAttachments: UploadedAttachment[];
  installedSkills: SkillRecordSummary[];
  models: ModelProfileDto[];
  selectedModelId: string;
  isStreaming: boolean;
  isUploading: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', val: string): void;
  (e: 'update:selectedModelId', id: string): void;
  (e: 'apply-quick-prompt', prompt: string): void;
  (e: 'drop-files', files: File[]): void;
  (e: 'trigger-file-select', accept: string): void;
  (e: 'toggle-skill', skill: SkillRecordSummary): void;
  (e: 'remove-skill', slug: string): void;
  (e: 'remove-attachment', id: string): void;
  (e: 'open-skills-view'): void;
  (e: 'open-model-modal'): void;
  (e: 'send'): void;
  (e: 'abort'): void;
}>();

const isDragging = ref(false);
const showModelMenu = ref(false);
const showPlusMenu = ref(false);
const showSkillSubmenu = ref(false);
const skillPickerQuery = ref('');

const textareaEl = ref<HTMLTextAreaElement | null>(null);
const modelMenuEl = ref<HTMLElement | null>(null);
const plusMenuEl = ref<HTMLElement | null>(null);
const skillSearchInputEl = ref<HTMLInputElement | null>(null);

const enabledInstalledSkills = computed(() => props.installedSkills.filter((s) => s.enabled));
const enabledSkillsCount = computed(() => enabledInstalledSkills.value.length);
const disabledSkillsCount = computed(() => props.installedSkills.length - enabledInstalledSkills.value.length);

const filteredPickerSkills = computed(() => {
  const kw = skillPickerQuery.value.trim().toLowerCase();
  if (!kw) return enabledInstalledSkills.value;
  return enabledInstalledSkills.value.filter((s) =>
    `${s.displayName} ${s.slug} ${s.description} ${(s.tags || []).join(' ')}`.toLowerCase().includes(kw),
  );
});

const selectedModelObj = computed(
  () => props.models.find((m) => m.id === props.selectedModelId) || props.models[0] || null,
);

function closePlusMenu() {
  showPlusMenu.value = false;
  showSkillSubmenu.value = false;
  skillPickerQuery.value = '';
}

function closeMenus() {
  showModelMenu.value = false;
  closePlusMenu();
}

function togglePlusMenu() {
  if (showPlusMenu.value) {
    closePlusMenu();
  } else {
    showModelMenu.value = false;
    showPlusMenu.value = true;
    showSkillSubmenu.value = false;
    skillPickerQuery.value = '';
  }
}

function openSkillSubmenu(focusSearch = false) {
  showSkillSubmenu.value = true;
  if (focusSearch) {
    nextTick(() => {
      skillSearchInputEl.value?.focus();
    });
  }
}

function isSkillSelected(slug: string): boolean {
  return props.selectedSkills.some((s) => s.slug === slug);
}

function handleSelectSkill(skill: SkillRecordSummary) {
  emit('toggle-skill', skill);
  closePlusMenu();
  nextTick(() => {
    textareaEl.value?.focus();
  });
}

function selectModelFromMenu(id: string) {
  emit('update:selectedModelId', id);
  showModelMenu.value = false;
}

function handleDrop(ev: DragEvent) {
  isDragging.value = false;
  const files = ev.dataTransfer?.files;
  if (!files || files.length === 0) return;
  emit('drop-files', Array.from(files));
}

function handleKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    emit('send');
  } else if (ev.key === 'Backspace' && !props.modelValue && props.selectedSkills.length > 0) {
    const last = props.selectedSkills[props.selectedSkills.length - 1];
    if (last) emit('remove-skill', last.slug);
  }
}

function handleGlobalDocClick(e: MouseEvent) {
  if (showModelMenu.value && modelMenuEl.value && !modelMenuEl.value.contains(e.target as Node)) {
    showModelMenu.value = false;
  }
  if (showPlusMenu.value && plusMenuEl.value && !plusMenuEl.value.contains(e.target as Node)) {
    closePlusMenu();
  }
}

function focus() {
  nextTick(() => {
    textareaEl.value?.focus();
  });
}

defineExpose({ focus, closeMenus });

onMounted(() => {
  document.addEventListener('click', handleGlobalDocClick);
});

onUnmounted(() => {
  document.removeEventListener('click', handleGlobalDocClick);
});
</script>

<template>
  <div class="composer-wrap">
    <div v-if="hasMessages" class="quick-strip">
      <button
        v-for="chip in quickPromptChips"
        :key="chip.label"
        type="button"
        class="prompt-chip"
        @click="emit('apply-quick-prompt', chip.prompt)"
      >
        <SvgIcon :name="chip.icon" :size="12" />
        <span>{{ chip.label }}</span>
      </button>
    </div>

    <div
      class="composer-box"
      :class="{ dragging: isDragging }"
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="isDragging = false"
      @drop.prevent="handleDrop"
    >
      <div
        v-if="selectedSkills.length > 0 || pendingAttachments.length > 0"
        class="pending-files"
      >
        <div
          v-for="sk in selectedSkills"
          :key="sk.slug"
          class="composer-skill-chip"
          :title="`已选技能：${sk.displayName} (${sk.slug})`"
        >
          <SvgIcon name="skill-wand" :size="13" />
          <span>{{ sk.displayName }}</span>
          <button
            type="button"
            class="composer-skill-remove"
            title="移除该技能"
            @click="emit('remove-skill', sk.slug)"
          >
            <SvgIcon name="x" :size="12" />
          </button>
        </div>

        <div v-for="att in pendingAttachments" :key="att.id" class="pending-pill">
          <SvgIcon :name="att.fileKind === 'docx-template' ? 'file-text' : 'table'" :size="13" />
          <span>{{ att.originalName }}</span>
          <span class="pending-size">{{ formatBytes(att.sizeBytes) }}</span>
          <button type="button" title="移除附件" @click="emit('remove-attachment', att.id)">
            <SvgIcon name="x" :size="12" />
          </button>
        </div>
      </div>

      <textarea
        ref="textareaEl"
        :value="modelValue"
        class="composer-textarea"
        placeholder="输入需求指令，或拖拽 Excel (.xlsx) / Word 模板 (.docx) 到此处..."
        @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
        @keydown="handleKeydown"
      ></textarea>

      <div class="composer-toolbar">
        <div class="composer-tools-left">
          <!-- WorkBuddy-style "+" Cascading Menu (添加文件 + 技能选择子菜单，后续可扩展专家与连接器) -->
          <div ref="plusMenuEl" class="composer-plus-wrap">
            <button
              type="button"
              class="composer-plus-btn"
              :class="{ open: showPlusMenu }"
              :disabled="isUploading || isStreaming"
              :title="showPlusMenu ? '收起菜单' : '添加文件或选择技能'"
              @click.stop="togglePlusMenu"
            >
              <SvgIcon :name="showPlusMenu ? 'x' : 'plus'" :size="16" />
            </button>

            <div v-if="showPlusMenu" class="composer-plus-menu" @click.stop>
              <button
                type="button"
                class="plus-menu-item"
                @mouseenter="showSkillSubmenu = false"
                @click="
                  closePlusMenu();
                  emit('trigger-file-select', '.xlsx,.xls,.docx');
                "
              >
                <span class="plus-menu-item-left">
                  <SvgIcon name="paperclip" :size="15" />
                  <span>添加文件</span>
                </span>
                <SvgIcon name="chevron-right" :size="14" class="plus-menu-arrow" />
              </button>

              <div class="plus-menu-divider"></div>

              <button
                type="button"
                class="plus-menu-item"
                :class="{ active: showSkillSubmenu }"
                @mouseenter="openSkillSubmenu(false)"
                @click="openSkillSubmenu(true)"
              >
                <span class="plus-menu-item-left">
                  <SvgIcon name="skill-wand" :size="15" />
                  <span>技能</span>
                </span>
                <span class="plus-menu-item-right">
                  <span v-if="enabledSkillsCount > 0" class="plus-menu-count tabular">
                    {{ enabledSkillsCount }}
                  </span>
                  <SvgIcon name="chevron-right" :size="14" class="plus-menu-arrow" />
                </span>
              </button>

              <!-- Cascading Searchable Skill Submenu (WorkBuddy-style) -->
              <div v-if="showSkillSubmenu" class="composer-skill-submenu">
                <div class="skill-submenu-search-wrap">
                  <SvgIcon name="search" :size="14" class="skill-submenu-search-icon" />
                  <input
                    ref="skillSearchInputEl"
                    v-model="skillPickerQuery"
                    type="text"
                    class="skill-submenu-search-input"
                    placeholder="搜索技能"
                  />
                </div>

                <div class="skill-submenu-list">
                  <button
                    v-for="sk in filteredPickerSkills"
                    :key="sk.slug"
                    type="button"
                    class="skill-submenu-item"
                    :class="{ selected: isSkillSelected(sk.slug) }"
                    @click="handleSelectSkill(sk)"
                  >
                    <span class="skill-avatar-badge" :class="getSkillAvatarTone(sk.category)">
                      {{ getSkillAvatarLetter(sk.slug) }}
                    </span>
                    <div class="skill-submenu-text">
                      <div class="skill-submenu-name-row">
                        <span class="skill-submenu-name">{{ sk.displayName }}</span>
                      </div>
                      <div class="skill-submenu-desc">{{ sk.description }}</div>
                    </div>
                    <SvgIcon
                      v-if="isSkillSelected(sk.slug)"
                      name="check"
                      :size="14"
                      class="skill-submenu-check"
                    />
                  </button>

                  <div v-if="filteredPickerSkills.length === 0" class="skill-submenu-empty">
                    {{ skillPickerQuery ? '未找到匹配的已启用技能' : '暂无已启用技能' }}
                  </div>
                  <div
                    v-if="!skillPickerQuery && disabledSkillsCount > 0"
                    class="skill-submenu-hint"
                  >
                    另有 {{ disabledSkillsCount }} 项已关闭技能，可在管理页开启
                  </div>
                </div>

                <div class="skill-submenu-foot">
                  <button
                    type="button"
                    class="skill-submenu-manage-btn"
                    @click="
                      closePlusMenu();
                      emit('open-skills-view');
                    "
                  >
                    <SvgIcon name="settings" :size="14" />
                    <span>管理技能</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Custom Model Popover Selector -->
          <div ref="modelMenuEl" class="model-picker">
            <button
              type="button"
              class="composer-tool-btn model-picker-trigger"
              title="切换当前对话模型"
              @click.stop="
                showModelMenu = !showModelMenu;
                closePlusMenu();
              "
            >
              <SvgIcon name="cpu" :size="14" />
              <span class="model-picker-label">{{ selectedModelObj?.name || '选择模型' }}</span>
              <SvgIcon name="chevron-down" :size="13" />
            </button>

            <div v-if="showModelMenu" class="model-popover">
              <div class="model-popover-head">选择对话模型</div>
              <div class="model-popover-list">
                <button
                  v-for="m in models"
                  :key="m.id"
                  type="button"
                  class="model-popover-item"
                  :class="{ selected: m.id === selectedModelId }"
                  @click="selectModelFromMenu(m.id)"
                >
                  <div class="model-item-text">
                    <div class="model-item-name">
                      <span>{{ m.name }}</span>
                      <span v-if="m.isDefault" class="model-default-tag">默认</span>
                    </div>
                    <div class="model-item-id">{{ m.modelId }}</div>
                  </div>
                  <SvgIcon v-if="m.id === selectedModelId" name="check" :size="14" class="model-check-icon" />
                </button>
              </div>
              <div class="model-popover-foot">
                <button
                  type="button"
                  class="model-popover-manage"
                  @click="
                    showModelMenu = false;
                    emit('open-model-modal');
                  "
                >
                  <SvgIcon name="settings" :size="13" />
                  <span>管理与配置模型...</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div class="composer-tools-right">
          <span class="composer-hint">Enter 发送 · Shift+Enter 换行</span>
          <button
            v-if="isStreaming"
            type="button"
            class="composer-send-btn stop"
            title="停止生成"
            @click="emit('abort')"
          >
            <SvgIcon name="stop" :size="14" />
          </button>
          <button
            v-else
            type="button"
            class="composer-send-btn"
            title="发送消息"
            :disabled="
              isUploading ||
              (!modelValue.trim() && pendingAttachments.length === 0 && selectedSkills.length === 0)
            "
            @click="emit('send')"
          >
            <SvgIcon name="arrow-up" :size="16" :stroke-width="2" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
