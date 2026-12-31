<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import type {
  McpConnectorSummary,
  ModelProfileDto,
  SelectedConnectorRef,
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
  selectedConnectors: SelectedConnectorRef[];
  pendingAttachments: UploadedAttachment[];
  installedSkills: SkillRecordSummary[];
  mcpConnectors: McpConnectorSummary[];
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
  (e: 'select-skill', skill: SkillRecordSummary): void;
  (e: 'remove-skill', slug: string): void;
  (e: 'toggle-connector', connector: McpConnectorSummary): void;
  (e: 'remove-connector', id: string): void;
  (e: 'remove-attachment', id: string): void;
  (e: 'open-skills-view'): void;
  (e: 'open-connectors-view'): void;
  (e: 'open-model-modal'): void;
  (e: 'open-assets-modal'): void;
  (e: 'new-conversation'): void;
  (e: 'send'): void;
  (e: 'abort'): void;
}>();

interface SlashCommandDef {
  id: string;
  label: string;
  description: string;
  icon: string;
}

const SLASH_COMMANDS: SlashCommandDef[] = [
  { id: 'skills', label: '管理技能库', description: '打开全页技能中心，启停、创建或导入技能', icon: 'book' },
  { id: 'connectors', label: '管理连接器 (MCP)', description: '接入外部 MCP 服务、测试连通与配置工具权限', icon: 'plug' },
  { id: 'new', label: '新建会话', description: '开启一段新的空白交付会话', icon: 'plus' },
  { id: 'assets', label: '查看会话资产', description: '查看当前会话已上传文件与各阶段产出物', icon: 'folder' },
  { id: 'model', label: '模型与服务配置', description: '管理并测试已配置的 OpenAI 兼容模型', icon: 'settings' },
];

const PINNED_SKILLS_STORAGE_KEY = 'sfpm_pinned_slash_skills';

function loadPinnedSkillSlugs(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_SKILLS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const isDragging = ref(false);
const showModelMenu = ref(false);
const showPlusMenu = ref(false);
const showSkillSubmenu = ref(false);
const showConnectorSubmenu = ref(false);
const skillPickerQuery = ref('');
const connectorPickerQuery = ref('');

// Slash ("/") command & skill popover state
const slashOpen = ref(false);
const slashQuery = ref('');
const slashRange = ref<{ start: number; end: number } | null>(null);
const slashActiveIdx = ref(0);
const slashDismissedKey = ref('');
const pinnedSkillSlugs = ref<string[]>(typeof window !== 'undefined' ? loadPinnedSkillSlugs() : []);

const composerBoxEl = ref<HTMLElement | null>(null);
const slashPopoverEl = ref<HTMLElement | null>(null);
const textareaEl = ref<HTMLTextAreaElement | null>(null);
const modelMenuEl = ref<HTMLElement | null>(null);
const plusMenuEl = ref<HTMLElement | null>(null);
const skillSearchInputEl = ref<HTMLInputElement | null>(null);
const connectorSearchInputEl = ref<HTMLInputElement | null>(null);

const enabledInstalledSkills = computed(() => props.installedSkills.filter((s) => s.enabled));
const enabledSkillsCount = computed(() => enabledInstalledSkills.value.length);
const disabledSkillsCount = computed(() => props.installedSkills.length - enabledInstalledSkills.value.length);

const enabledExternalConnectors = computed(() =>
  props.mcpConnectors.filter((c) => c.enabled && !c.builtIn),
);
const enabledConnectorsCount = computed(() => enabledExternalConnectors.value.length);
const filteredPickerConnectors = computed(() => {
  const kw = connectorPickerQuery.value.trim().toLowerCase();
  if (!kw) return enabledExternalConnectors.value;
  return enabledExternalConnectors.value.filter((c) =>
    `${c.displayName} ${c.id} ${c.description} ${(c.tags || []).join(' ')}`.toLowerCase().includes(kw),
  );
});

const slashFilteredSkills = computed(() => {
  const kw = slashQuery.value.trim().toLowerCase();
  const pinnedSet = new Set(pinnedSkillSlugs.value);
  const filtered = enabledInstalledSkills.value.filter((s) => {
    if (!kw) return true;
    return `${s.slug} ${s.displayName} ${s.description} ${(s.tags || []).join(' ')}`
      .toLowerCase()
      .includes(kw);
  });
  return [...filtered].sort((a, b) => {
    const ap = pinnedSet.has(a.slug) ? 0 : 1;
    const bp = pinnedSet.has(b.slug) ? 0 : 1;
    return ap - bp;
  });
});

const slashFilteredCommands = computed(() => {
  const kw = slashQuery.value.trim().toLowerCase();
  if (!kw) return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter((c) =>
    `${c.id} ${c.label} ${c.description}`.toLowerCase().includes(kw),
  );
});

type FlatSlashItem =
  | { kind: 'skill'; skill: SkillRecordSummary }
  | { kind: 'command'; command: SlashCommandDef };

const flatSlashItems = computed<FlatSlashItem[]>(() => [
  ...slashFilteredSkills.value.map((skill) => ({ kind: 'skill' as const, skill })),
  ...slashFilteredCommands.value.map((command) => ({ kind: 'command' as const, command })),
]);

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
  showConnectorSubmenu.value = false;
  skillPickerQuery.value = '';
  connectorPickerQuery.value = '';
}

function closeSlashMenu(rememberDismiss = false) {
  if (rememberDismiss && slashRange.value) {
    slashDismissedKey.value = `${slashRange.value.start}:${props.modelValue}`;
  }
  slashOpen.value = false;
  slashRange.value = null;
  slashQuery.value = '';
  slashActiveIdx.value = 0;
}

function closeMenus() {
  showModelMenu.value = false;
  closePlusMenu();
  closeSlashMenu(false);
}

function togglePlusMenu() {
  if (showPlusMenu.value) {
    closePlusMenu();
  } else {
    showModelMenu.value = false;
    closeSlashMenu(false);
    showPlusMenu.value = true;
    showSkillSubmenu.value = false;
    showConnectorSubmenu.value = false;
    skillPickerQuery.value = '';
    connectorPickerQuery.value = '';
  }
}

function isSkillPinned(slug: string): boolean {
  return pinnedSkillSlugs.value.includes(slug);
}

function togglePinSkill(slug: string) {
  const idx = pinnedSkillSlugs.value.indexOf(slug);
  if (idx >= 0) {
    pinnedSkillSlugs.value.splice(idx, 1);
  } else {
    pinnedSkillSlugs.value.unshift(slug);
  }
  try {
    window.localStorage.setItem(PINNED_SKILLS_STORAGE_KEY, JSON.stringify(pinnedSkillSlugs.value));
  } catch {
    // Ignore storage error
  }
}

function syncSlashTrigger(valueOverride?: string) {
  const el = textareaEl.value;
  if (!el || props.isStreaming || props.isUploading) {
    closeSlashMenu(false);
    return;
  }
  const value = valueOverride !== undefined ? valueOverride : el.value;
  const caret = el.selectionStart ?? value.length;
  const beforeCaret = value.slice(0, caret);
  const match = beforeCaret.match(/(?:^|\s)(\/[^\s/]*)$/);
  if (!match) {
    slashDismissedKey.value = '';
    closeSlashMenu(false);
    return;
  }
  const token = match[1];
  const start = caret - token.length;
  const key = `${start}:${value}`;
  if (slashDismissedKey.value === key) {
    return;
  }
  slashDismissedKey.value = '';
  slashRange.value = { start, end: caret };
  slashQuery.value = token.slice(1);
  if (!slashOpen.value) {
    showPlusMenu.value = false;
    showSkillSubmenu.value = false;
    showModelMenu.value = false;
  }
  slashOpen.value = true;
  slashActiveIdx.value = 0;
}

function scrollActiveSlashItemIntoView() {
  nextTick(() => {
    const activeEl = slashPopoverEl.value?.querySelector<HTMLElement>('.slash-item.active');
    activeEl?.scrollIntoView({ block: 'nearest' });
  });
}

function removeSlashTokenFromInput(): number {
  const range = slashRange.value;
  if (!range) return props.modelValue.length;
  const raw = props.modelValue;
  const before = raw.slice(0, range.start);
  const after = raw.slice(range.end);
  const nextVal = `${before}${after}`;
  emit('update:modelValue', nextVal);
  return before.length;
}

function applySlashItem(item: FlatSlashItem) {
  const nextCaret = removeSlashTokenFromInput();
  closeSlashMenu(false);

  if (item.kind === 'skill') {
    emit('select-skill', item.skill);
    nextTick(() => {
      if (textareaEl.value) {
        textareaEl.value.focus();
        textareaEl.value.setSelectionRange(nextCaret, nextCaret);
      }
    });
    return;
  }

  const cmdId = item.command.id;
  if (cmdId === 'skills') emit('open-skills-view');
  else if (cmdId === 'connectors') emit('open-connectors-view');
  else if (cmdId === 'new') emit('new-conversation');
  else if (cmdId === 'assets') emit('open-assets-modal');
  else if (cmdId === 'model') emit('open-model-modal');
}

function handleTextareaInput(ev: Event) {
  const target = ev.target as HTMLTextAreaElement;
  emit('update:modelValue', target.value);
  syncSlashTrigger(target.value);
}

function openSkillSubmenu(focusSearch = false) {
  showConnectorSubmenu.value = false;
  showSkillSubmenu.value = true;
  if (focusSearch) {
    nextTick(() => {
      skillSearchInputEl.value?.focus();
    });
  }
}

function openConnectorSubmenu(focusSearch = false) {
  showSkillSubmenu.value = false;
  showConnectorSubmenu.value = true;
  if (focusSearch) {
    nextTick(() => {
      connectorSearchInputEl.value?.focus();
    });
  }
}

function isSkillSelected(slug: string): boolean {
  return props.selectedSkills.some((s) => s.slug === slug);
}

function isConnectorSelected(id: string): boolean {
  return props.selectedConnectors.some((c) => c.id === id);
}

function handleSelectSkill(skill: SkillRecordSummary) {
  emit('toggle-skill', skill);
  closePlusMenu();
  nextTick(() => {
    textareaEl.value?.focus();
  });
}

function handleSelectConnector(connector: McpConnectorSummary) {
  emit('toggle-connector', connector);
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
  if (slashOpen.value) {
    const total = flatSlashItems.value.length;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (total > 0) {
        slashActiveIdx.value = (slashActiveIdx.value + 1) % total;
        scrollActiveSlashItemIntoView();
      }
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (total > 0) {
        slashActiveIdx.value = (slashActiveIdx.value - 1 + total) % total;
        scrollActiveSlashItemIntoView();
      }
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeSlashMenu(true);
      return;
    }
    if ((ev.key === 'Enter' && !ev.shiftKey) || ev.key === 'Tab') {
      if (total > 0) {
        ev.preventDefault();
        const chosen = flatSlashItems.value[slashActiveIdx.value] || flatSlashItems.value[0];
        if (chosen) applySlashItem(chosen);
        return;
      }
    }
  }

  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    emit('send');
  } else if (ev.key === 'Backspace' && !props.modelValue) {
    if (props.selectedConnectors.length > 0) {
      const lastConn = props.selectedConnectors[props.selectedConnectors.length - 1];
      if (lastConn) emit('remove-connector', lastConn.id);
    } else if (props.selectedSkills.length > 0) {
      const last = props.selectedSkills[props.selectedSkills.length - 1];
      if (last) emit('remove-skill', last.slug);
    }
  }
}

function handleGlobalDocClick(e: MouseEvent) {
  const target = e.target as Node;
  if (showModelMenu.value && modelMenuEl.value && !modelMenuEl.value.contains(target)) {
    showModelMenu.value = false;
  }
  if (showPlusMenu.value && plusMenuEl.value && !plusMenuEl.value.contains(target)) {
    closePlusMenu();
  }
  if (slashOpen.value && composerBoxEl.value && !composerBoxEl.value.contains(target)) {
    closeSlashMenu(false);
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
      ref="composerBoxEl"
      class="composer-box"
      :class="{ dragging: isDragging }"
      @dragover.prevent="isDragging = true"
      @dragleave.prevent="isDragging = false"
      @drop.prevent="handleDrop"
    >
      <!-- WorkBuddy-style "/" Slash Skill & Command Popover -->
      <div v-if="slashOpen" ref="slashPopoverEl" class="slash-popover" @mousedown.prevent>
        <div class="slash-popover-scroll">
          <template v-if="slashFilteredSkills.length > 0">
            <div class="slash-section-title">技能 ({{ slashFilteredSkills.length }})</div>
            <div
              v-for="(sk, idx) in slashFilteredSkills"
              :key="sk.slug"
              class="slash-item"
              :class="{ active: slashActiveIdx === idx, selected: isSkillSelected(sk.slug) }"
              @mouseenter="slashActiveIdx = idx"
              @click="applySlashItem({ kind: 'skill', skill: sk })"
            >
              <SvgIcon name="skill-wand" :size="15" class="slash-item-icon" />
              <span class="slash-item-name">{{ sk.displayName }}</span>
              <span class="slash-item-slug">{{ sk.slug }}</span>
              <span class="slash-item-desc">{{ sk.description }}</span>
              <SvgIcon
                v-if="isSkillSelected(sk.slug)"
                name="check"
                :size="13"
                class="slash-item-check"
              />
              <button
                type="button"
                class="slash-pin-btn"
                :class="{ pinned: isSkillPinned(sk.slug) }"
                :title="isSkillPinned(sk.slug) ? '取消置顶' : '置顶到列表顶部'"
                @click.stop="togglePinSkill(sk.slug)"
              >
                <SvgIcon name="pin" :size="13" />
              </button>
            </div>
          </template>

          <template v-if="slashFilteredCommands.length > 0">
            <div class="slash-section-title">指令 ({{ slashFilteredCommands.length }})</div>
            <div
              v-for="(cmd, cIdx) in slashFilteredCommands"
              :key="cmd.id"
              class="slash-item"
              :class="{ active: slashActiveIdx === slashFilteredSkills.length + cIdx }"
              @mouseenter="slashActiveIdx = slashFilteredSkills.length + cIdx"
              @click="applySlashItem({ kind: 'command', command: cmd })"
            >
              <SvgIcon :name="cmd.icon" :size="15" class="slash-item-icon" />
              <span class="slash-item-name">/{{ cmd.id }}</span>
              <span class="slash-item-cmd-label">{{ cmd.label }}</span>
              <span class="slash-item-desc">{{ cmd.description }}</span>
            </div>
          </template>

          <div v-if="flatSlashItems.length === 0" class="slash-empty">
            未找到与「/{{ slashQuery }}」匹配的技能或指令
          </div>
        </div>
      </div>

      <div
        v-if="
          selectedSkills.length > 0 ||
          selectedConnectors.length > 0 ||
          pendingAttachments.length > 0
        "
        class="pending-files"
      >
        <div
          v-for="sk in selectedSkills"
          :key="'sk_' + sk.slug"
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

        <div
          v-for="conn in selectedConnectors"
          :key="'mcp_' + conn.id"
          class="composer-skill-chip composer-connector-chip"
          :title="`已选连接器：${conn.displayName} (${conn.id})`"
        >
          <SvgIcon name="plug" :size="13" />
          <span>{{ conn.displayName }}</span>
          <button
            type="button"
            class="composer-skill-remove"
            title="移除该连接器"
            @click="emit('remove-connector', conn.id)"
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
        placeholder="输入需求指令、键入 / 快速调用技能，或拖拽 Excel (.xlsx) / Word 模板 (.docx) 到此处..."
        @input="handleTextareaInput"
        @click="syncSlashTrigger()"
        @keyup.left="syncSlashTrigger()"
        @keyup.right="syncSlashTrigger()"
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
                @mouseenter="
                  showSkillSubmenu = false;
                  showConnectorSubmenu = false;
                "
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

              <button
                type="button"
                class="plus-menu-item"
                :class="{ active: showConnectorSubmenu }"
                @mouseenter="openConnectorSubmenu(false)"
                @click="openConnectorSubmenu(true)"
              >
                <span class="plus-menu-item-left">
                  <SvgIcon name="plug" :size="15" />
                  <span>连接器</span>
                </span>
                <span class="plus-menu-item-right">
                  <span v-if="enabledConnectorsCount > 0" class="plus-menu-count tabular">
                    {{ enabledConnectorsCount }}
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

              <!-- Cascading Searchable Connector Submenu -->
              <div v-if="showConnectorSubmenu" class="composer-skill-submenu">
                <div class="skill-submenu-search-wrap">
                  <SvgIcon name="search" :size="14" class="skill-submenu-search-icon" />
                  <input
                    ref="connectorSearchInputEl"
                    v-model="connectorPickerQuery"
                    type="text"
                    class="skill-submenu-search-input"
                    placeholder="搜索已启用的外部连接器"
                  />
                </div>

                <div class="skill-submenu-list">
                  <button
                    v-for="conn in filteredPickerConnectors"
                    :key="conn.id"
                    type="button"
                    class="skill-submenu-item"
                    :class="{ selected: isConnectorSelected(conn.id) }"
                    @click="handleSelectConnector(conn)"
                  >
                    <span class="skill-avatar-badge tone-engineering">
                      <SvgIcon name="plug" :size="14" />
                    </span>
                    <div class="skill-submenu-text">
                      <div class="skill-submenu-name-row">
                        <span class="skill-submenu-name">{{ conn.displayName }}</span>
                      </div>
                      <div class="skill-submenu-desc">{{ conn.description }}</div>
                    </div>
                    <SvgIcon
                      v-if="isConnectorSelected(conn.id)"
                      name="check"
                      :size="14"
                      class="skill-submenu-check"
                    />
                  </button>

                  <div v-if="filteredPickerConnectors.length === 0" class="skill-submenu-empty">
                    {{
                      connectorPickerQuery
                        ? '未找到匹配的已启用连接器'
                        : '暂未接入外部 MCP 连接器，点击下方前往配置'
                    }}
                  </div>
                </div>

                <div class="skill-submenu-foot">
                  <button
                    type="button"
                    class="skill-submenu-manage-btn"
                    @click="
                      closePlusMenu();
                      emit('open-connectors-view');
                    "
                  >
                    <SvgIcon name="settings" :size="14" />
                    <span>管理连接器</span>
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
                closeSlashMenu(false);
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
          <span class="composer-hint">/ 调用技能 · Enter 发送 · Shift+Enter 换行</span>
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
              (!modelValue.trim() &&
                pendingAttachments.length === 0 &&
                selectedSkills.length === 0 &&
                selectedConnectors.length === 0)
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
