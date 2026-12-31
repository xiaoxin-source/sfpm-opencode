<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { DiagramArtifactEntry, GeneratedArtifact, McpConnectorSummary } from './api';
import ChatComposer from './components/ChatComposer.vue';
import ChatMessageList from './components/ChatMessageList.vue';
import ChatTopbar from './components/ChatTopbar.vue';
import ConnectorsWorkspace from './components/ConnectorsWorkspace.vue';
import ModelConfigModal from './components/ModelConfigModal.vue';
import RuntimeModal from './components/RuntimeModal.vue';
import SkillsWorkspace from './components/SkillsWorkspace.vue';
import StudioSidebar from './components/StudioSidebar.vue';
import SvgIcon from './components/SvgIcon.vue';
import ToastHost from './components/ToastHost.vue';
import TokenUsageModal from './components/TokenUsageModal.vue';
import WorkspaceSplitPane from './components/WorkspaceSplitPane.vue';
import { useChatWorkspace } from './composables/useChatWorkspace';
import { useWorkspacePane } from './composables/useWorkspacePane';

const route = useRoute();
const router = useRouter();

const activeMainView = computed<'chat' | 'skills' | 'connectors'>(() => {
  if (route.name === 'skills') return 'skills';
  if (route.name === 'connectors') return 'connectors';
  return 'chat';
});

// UI shell refs & modal flags
const chatScrollEl = ref<HTMLElement | null>(null);
const fileInputEl = ref<HTMLInputElement | null>(null);
const fileInputAccept = ref('.xlsx,.xls,.docx');
const pendingAutoHintAfterUpload = ref('');
const composerRef = ref<InstanceType<typeof ChatComposer> | null>(null);
const showScrollBottomBtn = ref(false);
const showModelModal = ref(false);
const showRuntimeModal = ref(false);
const showTokenModal = ref(false);

const sidebarCollapsed = ref(
  typeof window !== 'undefined' && window.localStorage.getItem('sfpm_sidebar_collapsed') === '1',
);

function toggleSidebar() {
  sidebarCollapsed.value = !sidebarCollapsed.value;
  try {
    window.localStorage.setItem('sfpm_sidebar_collapsed', sidebarCollapsed.value ? '1' : '0');
  } catch {
    // Ignore storage error
  }
}

function handleChatScroll() {
  const el = chatScrollEl.value;
  if (!el) return;
  showScrollBottomBtn.value = el.scrollHeight - el.scrollTop - el.clientHeight > 280;
}

async function scrollToBottom(force = false) {
  await nextTick();
  const el = chatScrollEl.value;
  if (!el) return;
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 220;
  if (force || nearBottom) {
    el.scrollTop = el.scrollHeight;
    showScrollBottomBtn.value = false;
  }
}

function triggerFileSelect(accept = '.xlsx,.xls,.docx', autoPromptHint = '') {
  fileInputAccept.value = accept;
  pendingAutoHintAfterUpload.value = autoPromptHint;
  nextTick(() => fileInputEl.value?.click());
}

// Forward references for cross-composable hooks
let onConvActivatedHook: (() => void) | null = null;
let onLiveArtifactHook: ((artifact: GeneratedArtifact) => void) | null = null;

const chat = useChatWorkspace({
  onScrollToBottom: (force) => void scrollToBottom(force),
  onFocusComposer: () => composerRef.value?.focus(),
  onOpenModelModal: () => {
    showModelModal.value = true;
  },
  onTriggerFileSelect: triggerFileSelect,
  onConversationActivated: () => onConvActivatedHook?.(),
  onLiveArtifact: (artifact) => onLiveArtifactHook?.(artifact),
});

const pane = useWorkspacePane({
  currentConv: chat.currentConv,
  ensureConversation: chat.ensureConversation,
});

onConvActivatedHook = () => {
  pane.resetRightPaneConversationData();
  if (pane.rightPaneOpen.value) {
    void pane.syncRightPaneForCurrentConversation();
  }
};

onLiveArtifactHook = (artifact) => {
  if (pane.rightPaneOpen.value) {
    void pane.handleLiveArtifactArrived(artifact);
  }
};

// ==================== Route-Driven Navigation ====================
function openSkillsView() {
  composerRef.value?.closeMenus();
  if (route.name !== 'skills') {
    void router.push({ name: 'skills' });
  }
  void chat.loadSkills();
}

function openConnectorsView() {
  composerRef.value?.closeMenus();
  if (route.name !== 'connectors') {
    void router.push({ name: 'connectors' });
  }
  void chat.loadMcpConnectors();
}

function backToChatView() {
  const convId = chat.currentConv.value?.id;
  if (convId) {
    void router.push({ name: 'chat', params: { id: convId } });
  } else {
    void router.push({ name: 'chat-home' });
  }
}

async function handleSelectConversation(id: string) {
  const ok = await chat.selectConversation(id);
  if (ok && (route.name !== 'chat' || route.params.id !== id)) {
    void router.push({ name: 'chat', params: { id } });
  }
}

async function handleCreateConversation() {
  const created = await chat.handleNewConversation();
  void router.push({ name: 'chat', params: { id: created.id } });
}

async function handleDeleteConv(id: string) {
  const nextId = await chat.handleDeleteConversation(id);
  if (nextId && activeMainView.value === 'chat' && route.params.id !== nextId) {
    void router.replace({ name: 'chat', params: { id: nextId } });
  }
}

function handleTrySkillFromCenter(prompt: string, slug?: string) {
  if (slug) {
    const matched = chat.installedSkills.value.find((s) => s.slug === slug);
    if (matched) chat.selectComposerSkill(matched);
  }
  chat.inputText.value = prompt;
  backToChatView();
  nextTick(() => {
    composerRef.value?.focus();
  });
}

function handleUseConnectorFromCenter(connector: McpConnectorSummary) {
  chat.selectComposerConnector(connector);
  backToChatView();
  nextTick(() => {
    composerRef.value?.focus();
  });
}

async function handleFileInputChange(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = input.files;
  if (!files || files.length === 0) return;
  await chat.uploadFiles(Array.from(files), pendingAutoHintAfterUpload.value);
  pendingAutoHintAfterUpload.value = '';
  input.value = '';
}

function askRevisionOnArtifact(art: GeneratedArtifact) {
  const typeLabel =
    art.artifactType === 'requirement-docx'
      ? '需求规格说明书'
      : art.artifactType === 'diagram-bundle'
        ? '架构/UML图集'
        : 'COSMIC结果表';
  chat.inputText.value = `针对刚生成的${typeLabel} ${art.fileName}（v${art.version}），请帮我做如下修改：`;
  composerRef.value?.focus();
}

function askDiagramRevision(d: DiagramArtifactEntry) {
  chat.inputText.value = `请修改图表 [${d.diagramId}]《${d.title}》：`;
  composerRef.value?.focus();
}

async function handleModelSaved(modelId: string) {
  await chat.loadModels();
  chat.selectedModelId.value = modelId;
  void chat.refreshHealth();
}

async function handleModelDeleted() {
  await chat.loadModels();
}

// Keep browser back/forward navigation synced with active conversation
watch(
  () => [route.name, route.params.id] as const,
  ([name, id]) => {
    if (name === 'skills') {
      void chat.loadSkills();
    } else if (name === 'connectors') {
      void chat.loadMcpConnectors();
    } else if (name === 'chat' && typeof id === 'string' && id && id !== chat.currentConv.value?.id) {
      if (chat.conversations.value.some((c) => c.id === id)) {
        void chat.selectConversation(id);
      }
    }
  },
);

onMounted(async () => {
  await Promise.all([
    chat.loadModels(),
    chat.loadConversations(),
    chat.loadSkills(),
    chat.loadMcpConnectors(),
    chat.refreshHealth(),
  ]);

  const requestedId = typeof route.params.id === 'string' ? route.params.id : '';
  if (requestedId && chat.conversations.value.some((c) => c.id === requestedId)) {
    await chat.selectConversation(requestedId);
    return;
  }

  const isPlatformCenterRoute = route.name === 'skills' || route.name === 'connectors';
  if (chat.conversations.value.length > 0) {
    const firstId = chat.conversations.value[0].id;
    await chat.selectConversation(firstId);
    if (!isPlatformCenterRoute) {
      void router.replace({ name: 'chat', params: { id: firstId } });
    }
  } else {
    const created = await chat.handleNewConversation();
    if (!isPlatformCenterRoute) {
      void router.replace({ name: 'chat', params: { id: created.id } });
    }
  }
});
</script>

<template>
  <div class="studio-layout">
    <!-- Global Non-Blocking Toast Stack -->
    <ToastHost />

    <!-- Hidden Global File Input -->
    <input
      ref="fileInputEl"
      type="file"
      :accept="fileInputAccept"
      multiple
      style="display: none"
      @change="handleFileInputChange"
    />

    <!-- Left Sidebar -->
    <StudioSidebar
      :collapsed="sidebarCollapsed"
      :active-main-view="activeMainView"
      :enabled-skills-count="chat.enabledSkillsCount.value"
      :enabled-connectors-count="chat.enabledConnectorsCount.value"
      :conversations="chat.conversations.value"
      :current-conv-id="chat.currentConv.value?.id"
      :streaming-conv-ids="chat.streamingConvIds.value"
      :global-token-usage="chat.globalTokenUsage.value"
      :health="chat.health.value"
      @toggle-sidebar="toggleSidebar"
      @new-conversation="handleCreateConversation"
      @open-skills="openSkillsView"
      @open-connectors="openConnectorsView"
      @select-conversation="handleSelectConversation"
      @rename-conversation="chat.handleRenameConversation"
      @toggle-pin="chat.handleTogglePinConversation"
      @delete-conversation="handleDeleteConv"
      @open-token-modal="showTokenModal = true"
      @open-runtime-modal="showRuntimeModal = true"
    />

    <!-- Main Workspace (Chat or Platform Centers) -->
    <main class="main-area">
      <SkillsWorkspace
        v-if="activeMainView === 'skills'"
        :installed="chat.installedSkills.value"
        :recommended="chat.recommendedSkills.value"
        :loading="chat.skillsLoading.value"
        :sidebar-collapsed="sidebarCollapsed"
        :selected-model-id="chat.selectedModelId.value"
        @back-to-chat="backToChatView"
        @toggle-sidebar="toggleSidebar"
        @refresh="chat.loadSkills"
        @try-skill="handleTrySkillFromCenter"
      />

      <ConnectorsWorkspace
        v-else-if="activeMainView === 'connectors'"
        :connectors="chat.mcpConnectors.value"
        :recommended="chat.recommendedMcpTemplates.value"
        :loading="chat.mcpLoading.value"
        :sidebar-collapsed="sidebarCollapsed"
        @back-to-chat="backToChatView"
        @toggle-sidebar="toggleSidebar"
        @refresh="
          chat.loadMcpConnectors();
          chat.refreshHealth();
        "
        @use-connector="handleUseConnectorFromCenter"
      />

      <template v-else>
        <ChatTopbar
          :sidebar-collapsed="sidebarCollapsed"
          :current-conv="chat.currentConv.value"
          :total-session-assets-count="chat.totalSessionAssetsCount.value"
          :workspace-pane-open="pane.rightPaneOpen.value"
          @toggle-sidebar="toggleSidebar"
          @rename-title="
            (title) =>
              chat.currentConv.value &&
              chat.handleRenameConversation(chat.currentConv.value.id, title)
          "
          @open-token-modal="showTokenModal = true"
          @toggle-workspace-pane="pane.toggleWorkspacePane"
          @open-model-modal="showModelModal = true"
        />

        <!-- Split Workspace Body: Chat Pane (Left) + Resizable Artifact Workspace (Right) -->
        <div
          class="chat-split-body"
          :class="{
            'split-open': pane.rightPaneOpen.value,
            'split-maximized': pane.rightPaneOpen.value && pane.rightPaneMaximized.value,
          }"
        >
          <div v-show="!(pane.rightPaneOpen.value && pane.rightPaneMaximized.value)" class="chat-pane">
            <div ref="chatScrollEl" class="chat-scroll" @scroll="handleChatScroll">
              <ChatMessageList
                :conv-id="chat.currentConv.value?.id || ''"
                :messages="chat.currentConv.value?.messages || []"
                :has-requirement-doc="chat.hasRequirementDoc.value"
                :is-streaming="chat.isStreaming.value"
                :is-uploading="chat.isUploading.value"
                :submitted-card-ids="chat.submittedCardIds.value"
                :template-sync-map="chat.reqTemplateSyncMap.value"
                :replying-permission-ids="chat.replyingPermissionIds.value"
                @trigger-file-select="triggerFileSelect"
                @attach-sample-excel="chat.handleAttachSampleExcel"
                @submit-form="chat.handleSubmitConfigForm"
                @option-click="chat.handleOptionItemClick"
                @reply-permission="chat.handleReplyPermission"
                @preview-artifact="pane.openArtifactPreview"
                @ask-revision="askRevisionOnArtifact"
                @quick-prompt="chat.applyQuickPrompt"
                @fullscreen-diagram="pane.openDiagramInPane"
                @ask-diagram-revision="askDiagramRevision"
                @open-token-modal="showTokenModal = true"
                @retry-user-message="chat.retryUserMessage"
                @regenerate-assistant-message="chat.regenerateAssistantMessage"
              />
            </div>

            <button
              v-if="showScrollBottomBtn"
              type="button"
              class="scroll-bottom-btn"
              title="回到底部"
              @click="scrollToBottom(true)"
            >
              <span v-if="chat.isStreaming.value" class="live-dot"></span>
              <SvgIcon name="arrow-down" :size="15" />
            </button>

            <ChatComposer
              ref="composerRef"
              v-model="chat.inputText.value"
              v-model:selected-model-id="chat.selectedModelId.value"
              :has-messages="Boolean(chat.currentConv.value?.messages?.length)"
              :quick-prompt-chips="chat.quickPromptChips.value"
              :selected-skills="chat.selectedComposerSkills.value"
              :selected-connectors="chat.selectedComposerConnectors.value"
              :pending-attachments="chat.pendingAttachments.value"
              :installed-skills="chat.installedSkills.value"
              :mcp-connectors="chat.mcpConnectors.value"
              :models="chat.models.value"
              :is-streaming="chat.isStreaming.value"
              :is-uploading="chat.isUploading.value"
              @apply-quick-prompt="(p) => chat.applyQuickPrompt(p)"
              @drop-files="(files) => chat.uploadFiles(files)"
              @trigger-file-select="(accept) => triggerFileSelect(accept)"
              @toggle-skill="chat.toggleComposerSkill"
              @select-skill="chat.selectComposerSkill"
              @remove-skill="chat.removeComposerSkill"
              @toggle-connector="chat.toggleComposerConnector"
              @remove-connector="chat.removeComposerConnector"
              @remove-attachment="chat.removePendingAttachment"
              @open-skills-view="openSkillsView"
              @open-connectors-view="openConnectorsView"
              @open-model-modal="showModelModal = true"
              @open-assets-modal="pane.openAssetsDrawer"
              @new-conversation="handleCreateConversation"
              @send="chat.handleSend"
              @abort="chat.handleAbort"
            />
          </div>

          <div
            v-if="pane.rightPaneOpen.value && !pane.rightPaneMaximized.value"
            class="split-resizer"
            :class="{ active: pane.isResizingRightPane.value }"
            title="拖动调节右侧产物区宽度"
            @mousedown="pane.startResizeRightPane"
          ></div>

          <WorkspaceSplitPane
            v-if="pane.rightPaneOpen.value"
            :style="
              pane.rightPaneMaximized.value
                ? undefined
                : { width: `${pane.rightPaneWidth.value}px` }
            "
            :conv-id="chat.currentConv.value?.id || ''"
            :active-tab="pane.rightPaneTab.value"
            :maximized="pane.rightPaneMaximized.value"
            :is-streaming="chat.isStreaming.value"
            :artifacts="chat.currentConv.value?.artifacts || []"
            :active-preview-artifact="pane.activePreviewArtifact.value"
            :preview-loading="pane.previewLoading.value"
            :excel-data="pane.previewExcelData.value"
            :doc-data="pane.previewDocData.value"
            :active-diagram="pane.activeDiagram.value"
            :all-diagrams="pane.allSessionDiagrams.value"
            :assets="pane.workspaceAssets.value"
            :assets-loading="pane.assetsLoading.value"
            @update:active-tab="pane.handleRightPaneTabChange"
            @toggle-maximize="pane.rightPaneMaximized.value = !pane.rightPaneMaximized.value"
            @close="pane.closeRightPane"
            @select-artifact-preview="pane.openArtifactPreview"
            @select-diagram="pane.openDiagramInPane"
            @select-diagram-by-id="pane.openDiagramByIdInPane"
            @ask-revision="askRevisionOnArtifact"
            @ask-diagram-revision="askDiagramRevision"
            @quick-prompt="(p, auto) => chat.applyQuickPrompt(p, Boolean(auto))"
            @trigger-file-select="(accept) => triggerFileSelect(accept)"
            @refresh-assets="pane.refreshWorkspaceAssets"
          />

          <div v-if="pane.isResizingRightPane.value" class="split-drag-shield"></div>
        </div>
      </template>
    </main>

    <!-- Modals (Settings & Diagnostics) -->
    <ModelConfigModal
      :visible="showModelModal"
      :models="chat.models.value"
      :selected-model-id="chat.selectedModelId.value"
      :opencode-serve-url="chat.health.value?.settings?.opencodeServeUrl || 'http://127.0.0.1:4096'"
      @close="showModelModal = false"
      @saved="handleModelSaved"
      @deleted="handleModelDeleted"
    />

    <RuntimeModal
      :visible="showRuntimeModal"
      :health="chat.health.value"
      :enabled-skills-count="chat.enabledSkillsCount.value"
      :enabled-connectors-count="chat.enabledConnectorsCount.value"
      @close="showRuntimeModal = false"
      @refresh-health="chat.refreshHealth"
      @open-skills="openSkillsView"
      @open-connectors="openConnectorsView"
    />

    <TokenUsageModal
      :visible="showTokenModal"
      :conversation="chat.currentConv.value"
      @close="showTokenModal = false"
    />
  </div>
</template>
