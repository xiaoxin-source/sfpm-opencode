<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import {
  streamChatTurn,
  studioApi,
  type ChatMessageRecord,
  type ConversationDetail,
  type ConversationSummary,
  type DiagramArtifactEntry,
  type GeneratedArtifact,
  type HealthResponse,
  type InteractiveOptionItem,
  type ModelProfileDto,
  type RecommendedSkillItem,
  type SelectedSkillRef,
  type SkillRecordSummary,
  type TokenUsageSummary,
  type TraceEventItem,
  type UploadedAttachment,
  type WorkspaceAssetsSummary,
} from './api';
import ArtifactPreviewModal, {
  type PreviewDocData,
  type PreviewExcelData,
} from './components/ArtifactPreviewModal.vue';
import AssetsModal from './components/AssetsModal.vue';
import ChatComposer, { type QuickPromptChip } from './components/ChatComposer.vue';
import ChatMessageList from './components/ChatMessageList.vue';
import ChatTopbar from './components/ChatTopbar.vue';
import FullscreenDiagramModal from './components/FullscreenDiagramModal.vue';
import ModelConfigModal from './components/ModelConfigModal.vue';
import RuntimeModal from './components/RuntimeModal.vue';
import SkillsWorkspace from './components/SkillsWorkspace.vue';
import StudioSidebar from './components/StudioSidebar.vue';
import SvgIcon from './components/SvgIcon.vue';
import TokenUsageModal from './components/TokenUsageModal.vue';

// Core workspace data
const health = ref<HealthResponse | null>(null);
const models = ref<ModelProfileDto[]>([]);
const conversations = ref<ConversationSummary[]>([]);
const globalTokenUsage = ref<TokenUsageSummary>({
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  requestCount: 0,
});
const currentConv = ref<ConversationDetail | null>(null);
const selectedModelId = ref<string>('');
const activeMainView = ref<'chat' | 'skills'>('chat');

// Skills center state
const installedSkills = ref<SkillRecordSummary[]>([]);
const recommendedSkills = ref<RecommendedSkillItem[]>([]);
const skillsLoading = ref(false);
const selectedComposerSkills = ref<SelectedSkillRef[]>([]);
const enabledSkillsCount = computed(
  () => installedSkills.value.filter((s) => s.enabled).length,
);

// Per-conversation streaming & background sync state
const streamingConvIds = ref<Record<string, boolean>>({});
const activeSseConvIds = new Set<string>();
const isStreaming = computed(() =>
  Boolean(currentConv.value && streamingConvIds.value[currentConv.value.id]),
);
let backgroundPollTimer: ReturnType<typeof setInterval> | null = null;
let backgroundPollConvId: string | null = null;
let selectConversationSeq = 0;

// Composer & file upload state
const isUploading = ref(false);
const inputText = ref('');
const pendingAttachments = ref<UploadedAttachment[]>([]);
const chatScrollEl = ref<HTMLElement | null>(null);
const fileInputEl = ref<HTMLInputElement | null>(null);
const fileInputAccept = ref('.xlsx,.xls,.docx');
const pendingAutoHintAfterUpload = ref('');
const composerRef = ref<InstanceType<typeof ChatComposer> | null>(null);
const showScrollBottomBtn = ref(false);

// Inline config form sync flags
const submittedCardIds = ref<Record<string, boolean>>({});
const reqTemplateSyncMap = ref<Record<string, number>>({});

// Sidebar collapse state
const sidebarCollapsed = ref(
  typeof window !== 'undefined' && window.localStorage.getItem('sfpm_sidebar_collapsed') === '1',
);

// Modal states
const showModelModal = ref(false);
const showRuntimeModal = ref(false);
const showTokenModal = ref(false);
const showAssetsModal = ref(false);
const workspaceAssets = ref<WorkspaceAssetsSummary | null>(null);

const showPreviewModal = ref(false);
const previewLoading = ref(false);
const previewExcelData = ref<PreviewExcelData | null>(null);
const previewDocData = ref<PreviewDocData | null>(null);
const fullscreenDiagram = ref<DiagramArtifactEntry | null>(null);

const totalSessionAssetsCount = computed(() => {
  if (!currentConv.value) return 0;
  return (currentConv.value.uploads?.length || 0) + (currentConv.value.artifacts?.length || 0);
});

const hasRequirementDoc = computed(() =>
  Boolean(currentConv.value?.artifacts?.some((a) => a.artifactType === 'requirement-docx')),
);

const quickPromptChips = computed<QuickPromptChip[]>(() => {
  const arts = currentConv.value?.artifacts || [];
  const hasCosmic = arts.some(
    (a) => a.artifactType === 'cosmic-excel' || (!a.artifactType && a.fileName.endsWith('.xlsx')),
  );
  const hasReqDoc = arts.some(
    (a) => a.artifactType === 'requirement-docx' || a.fileName.endsWith('.docx'),
  );
  const hasDiagrams = arts.some(
    (a) => a.artifactType === 'diagram-bundle' || a.fileName.endsWith('.html'),
  );

  const chips: QuickPromptChip[] = [
    {
      icon: 'table',
      label: 'COSMIC 度量',
      prompt: '请帮我把这个 Excel 进行 COSMIC 生成（默认按第 2-7 列生成）',
    },
    {
      icon: 'file-text',
      label: '生成需求文档',
      prompt: '我想生成需求规格说明书，请检查当前会话文件并向我确认生成字段与模板配置',
    },
    {
      icon: 'network',
      label: '架构图 / UML',
      prompt: '请帮我生成系统功能架构图、业务用例图和时序图，先向我确认画图范围',
    },
  ];
  if (hasCosmic) {
    chips.push({
      icon: 'search',
      label: '查重合并功能过程',
      prompt:
        '请帮我审查当前 COSMIC 结果表，找出高度重复的功能过程与同义数据组，给出精简合并建议并导出新版',
    });
  }
  if (hasDiagrams && hasReqDoc) {
    chips.push({
      icon: 'layers',
      label: '全部图嵌入最新 Word',
      prompt: '请将当前工作区全部确认好的架构图和 UML 图高清嵌入最新需求规格说明书，导出含图终版 Word',
    });
  } else if (hasCosmic || hasReqDoc) {
    chips.push({
      icon: 'pencil',
      label: '局部修改并重导',
      prompt: '请对刚才生成结果的指定模块做局部修改（我将补充具体行号/章节）并重新导出新版文件：',
    });
  }
  return chips;
});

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

// ==================== Data Loading ====================
async function refreshHealth() {
  try {
    health.value = await studioApi.getHealth();
  } catch {
    health.value = null;
  }
}

async function loadModels() {
  const res = await studioApi.listModels();
  models.value = res.models;
  if (!selectedModelId.value || !models.value.some((m) => m.id === selectedModelId.value)) {
    const def = models.value.find((m) => m.isDefault) || models.value[0];
    selectedModelId.value = def?.id || '';
  }
}

async function loadConversations() {
  const res = await studioApi.listConversations();
  conversations.value = res.conversations;
  if (res.globalTokenUsage) {
    globalTokenUsage.value = res.globalTokenUsage;
  }
}

async function loadSkills() {
  skillsLoading.value = true;
  try {
    const res = await studioApi.listSkills();
    installedSkills.value = res.installed;
    recommendedSkills.value = res.recommended;
  } catch {
    // Non-fatal
  } finally {
    skillsLoading.value = false;
  }
}

// ==================== Skills Navigation & Selection ====================
function openSkillsView() {
  activeMainView.value = 'skills';
  composerRef.value?.closeMenus();
  void loadSkills();
}

function toggleComposerSkill(skill: SkillRecordSummary) {
  const existsIdx = selectedComposerSkills.value.findIndex((s) => s.slug === skill.slug);
  if (existsIdx >= 0) {
    selectedComposerSkills.value.splice(existsIdx, 1);
  } else {
    selectedComposerSkills.value.push({ slug: skill.slug, displayName: skill.displayName });
  }
}

function selectComposerSkill(skill: SkillRecordSummary) {
  if (!selectedComposerSkills.value.some((s) => s.slug === skill.slug)) {
    selectedComposerSkills.value.push({ slug: skill.slug, displayName: skill.displayName });
  }
}

function removeComposerSkill(slug: string) {
  selectedComposerSkills.value = selectedComposerSkills.value.filter((s) => s.slug !== slug);
}

function handleTrySkillFromCenter(prompt: string, slug?: string) {
  activeMainView.value = 'chat';
  if (slug) {
    const matched = installedSkills.value.find((s) => s.slug === slug);
    if (matched && !selectedComposerSkills.value.some((s) => s.slug === matched.slug)) {
      selectedComposerSkills.value.push({ slug: matched.slug, displayName: matched.displayName });
    }
  }
  inputText.value = prompt;
  nextTick(() => {
    composerRef.value?.focus();
  });
}

// ==================== Conversation Management ====================
function stopBackgroundPoll() {
  if (backgroundPollTimer) {
    clearInterval(backgroundPollTimer);
    backgroundPollTimer = null;
  }
  backgroundPollConvId = null;
}

function startBackgroundPoll(convId: string) {
  stopBackgroundPoll();
  backgroundPollConvId = convId;
  backgroundPollTimer = setInterval(async () => {
    if (currentConv.value?.id !== convId) {
      stopBackgroundPoll();
      return;
    }
    try {
      const res = await studioApi.getConversation(convId);
      if (currentConv.value?.id !== convId) {
        stopBackgroundPoll();
        return;
      }
      currentConv.value = res.conversation;
      if (res.isRunning) {
        streamingConvIds.value[convId] = true;
      } else {
        delete streamingConvIds.value[convId];
        stopBackgroundPoll();
        await loadConversations();
      }
      scrollToBottom(false);
    } catch {
      // Transient poll failure; retry next tick
    }
  }, 1400);
}

async function selectConversation(id: string) {
  activeMainView.value = 'chat';
  const reqSeq = ++selectConversationSeq;
  stopBackgroundPoll();
  const res = await studioApi.getConversation(id);
  if (reqSeq !== selectConversationSeq) return;
  currentConv.value = res.conversation;
  if (res.isRunning) {
    streamingConvIds.value[id] = true;
    startBackgroundPoll(id);
  } else {
    delete streamingConvIds.value[id];
  }
  pendingAttachments.value = [];
  if (
    res.conversation.selectedModelId &&
    models.value.some((m) => m.id === res.conversation.selectedModelId)
  ) {
    selectedModelId.value = res.conversation.selectedModelId;
  }
  await scrollToBottom(true);
}

async function handleNewConversation() {
  activeMainView.value = 'chat';
  stopBackgroundPoll();
  const res = await studioApi.createConversation(selectedModelId.value);
  await loadConversations();
  currentConv.value = res.conversation;
  pendingAttachments.value = [];
  inputText.value = '';
}

async function handleRenameConversation(convId: string, nextTitle: string) {
  try {
    await studioApi.updateConversation(convId, { title: nextTitle });
    const existing = conversations.value.find((c) => c.id === convId);
    if (existing) existing.title = nextTitle;
    if (currentConv.value?.id === convId) {
      currentConv.value.title = nextTitle;
    }
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  }
}

async function handleTogglePinConversation(c: ConversationSummary) {
  try {
    const nextPinned = !c.pinned;
    await studioApi.updateConversation(c.id, { pinned: nextPinned });
    if (currentConv.value?.id === c.id) {
      currentConv.value.pinned = nextPinned;
    }
    await loadConversations();
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  }
}

async function handleDeleteConversation(id: string) {
  await studioApi.deleteConversation(id);
  await loadConversations();
  if (currentConv.value?.id === id) {
    if (conversations.value.length > 0) {
      await selectConversation(conversations.value[0].id);
    } else {
      await handleNewConversation();
    }
  }
}

async function ensureConversation(): Promise<string> {
  if (currentConv.value) return currentConv.value.id;
  const res = await studioApi.createConversation(selectedModelId.value);
  currentConv.value = res.conversation;
  await loadConversations();
  return res.conversation.id;
}

// ==================== File Upload & Templates ====================
function triggerFileSelect(accept = '.xlsx,.xls,.docx', autoPromptHint = '') {
  fileInputAccept.value = accept;
  pendingAutoHintAfterUpload.value = autoPromptHint;
  nextTick(() => fileInputEl.value?.click());
}

async function handleFileInputChange(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const files = input.files;
  if (!files || files.length === 0) return;
  await uploadFiles(Array.from(files), pendingAutoHintAfterUpload.value);
  pendingAutoHintAfterUpload.value = '';
  input.value = '';
}

function bindTemplateToLatestReqForm(docxPath: string): boolean {
  const latestReqFormCard = [...(currentConv.value?.messages || [])]
    .reverse()
    .find((m) => m.optionCard?.reqDocForm)?.optionCard;
  if (!latestReqFormCard?.reqDocForm) return false;

  latestReqFormCard.reqDocForm.hasUploadedTemplate = true;
  latestReqFormCard.reqDocForm.selectedTemplatePath = docxPath;
  reqTemplateSyncMap.value[latestReqFormCard.id] =
    (reqTemplateSyncMap.value[latestReqFormCard.id] || 0) + 1;
  return true;
}

async function uploadFiles(files: File[], customHint = '') {
  isUploading.value = true;
  try {
    const convId = await ensureConversation();
    const uploadedDocxList: UploadedAttachment[] = [];
    const uploadedExcelList: UploadedAttachment[] = [];
    for (const f of files) {
      const att = await studioApi.uploadFile(convId, f);
      if (currentConv.value && !currentConv.value.uploads.some((u) => u.id === att.id)) {
        currentConv.value.uploads.push(att);
      }
      if (att.fileKind === 'docx-template' || att.originalName.toLowerCase().endsWith('.docx')) {
        uploadedDocxList.push(att);
      } else {
        uploadedExcelList.push(att);
        pendingAttachments.value.push(att);
      }
    }

    // Bind Word template in-place into the latest ReqDoc form when NO new Excel was uploaded alongside it
    if (uploadedDocxList.length > 0 && uploadedExcelList.length === 0) {
      const latestDocx = uploadedDocxList[uploadedDocxList.length - 1];
      if (bindTemplateToLatestReqForm(latestDocx.relativePath)) {
        if (pendingAttachments.value.length === 0) return;
      } else {
        for (const att of uploadedDocxList) {
          pendingAttachments.value.push(att);
        }
      }
    } else if (uploadedDocxList.length > 0) {
      for (const att of uploadedDocxList) {
        pendingAttachments.value.push(att);
      }
    }

    if (customHint) {
      inputText.value = customHint;
    } else if (!inputText.value.trim()) {
      const hasDocx = pendingAttachments.value.some(
        (a) => a.fileKind === 'docx-template' || a.originalName.endsWith('.docx'),
      );
      const hasExcel = pendingAttachments.value.some(
        (a) => a.fileKind === 'excel' || /\.xlsx?$/i.test(a.originalName),
      );
      if (hasDocx && hasExcel) {
        inputText.value =
          '我已上传数据 Excel 和 Word 模板，请先探查字段并展示需求规格说明书配置表单供我确认（先不要直接生成）';
      } else if (hasDocx) {
        inputText.value =
          '我已上传 Word 需求文档模板，请先展示需求规格说明书配置表单供我确认参数（先不要直接生成）';
      } else {
        inputText.value = '请帮我把这个 Excel 进行 COSMIC 功能点生成（默认按第 2-7 列生成）';
      }
    }
    composerRef.value?.focus();
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  } finally {
    isUploading.value = false;
  }
}

async function handleAttachSampleExcel() {
  isUploading.value = true;
  try {
    const convId = await ensureConversation();
    const res = await studioApi.attachSampleExcel(convId);
    pendingAttachments.value.push(res.attachment);
    if (currentConv.value) currentConv.value.uploads.push(res.attachment);
    if (!inputText.value.trim()) {
      inputText.value = '请帮我把这份示例 Excel 进行 COSMIC 功能点生成';
    }
    composerRef.value?.focus();
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  } finally {
    isUploading.value = false;
  }
}

async function handleAttachSampleDocx(autoSendReply?: string) {
  isUploading.value = true;
  try {
    const convId = await ensureConversation();
    const res = await studioApi.attachSampleDocx(convId);
    if (currentConv.value && !currentConv.value.uploads.some((u) => u.id === res.attachment.id)) {
      currentConv.value.uploads.push(res.attachment);
    }
    if (bindTemplateToLatestReqForm(res.attachment.relativePath)) {
      return;
    }
    pendingAttachments.value.push(res.attachment);
    if (autoSendReply) {
      inputText.value = autoSendReply;
      await handleSend();
    } else {
      if (!inputText.value.trim()) {
        inputText.value =
          '我已载入标准 Word 需求模板，请先展示需求规格说明书配置表单供我确认参数（先不要直接生成）';
      }
      composerRef.value?.focus();
    }
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  } finally {
    isUploading.value = false;
  }
}

function removePendingAttachment(id: string) {
  pendingAttachments.value = pendingAttachments.value.filter((a) => a.id !== id);
}

// ==================== Chat Turn & Option Cards ====================
async function handleSubmitConfigForm(visibleText: string, hiddenContext: string, cardId: string) {
  submittedCardIds.value[cardId] = true;
  await sendPromptTurn(visibleText, [], hiddenContext);
}

async function handleOptionItemClick(opt: InteractiveOptionItem) {
  if (isStreaming.value || isUploading.value) return;
  const action = opt.action || 'send-reply';
  if (action === 'upload-excel') {
    triggerFileSelect(
      '.xlsx,.xls',
      opt.replyText ||
        '我已重新上传数据源 Excel，请先探查该表表头并重新展示配置表单供我确认（先不要直接生成）',
    );
    return;
  }
  if (action === 'upload-docx') {
    triggerFileSelect(
      '.docx',
      opt.replyText || '我已上传 Word 模板文件，请先展示需求文档配置表单供我确认参数（先不要直接生成）',
    );
    return;
  }
  if (action === 'attach-sample-docx') {
    await handleAttachSampleDocx(
      opt.replyText ||
        '我已载入系统内置标准 Word 模板，请先展示需求文档配置表单供我确认参数（先不要直接生成）',
    );
    return;
  }
  await sendPromptTurn(opt.replyText || opt.label, []);
}

function applyQuickPrompt(prompt: string, autoSend = false) {
  if (autoSend) {
    if (isStreaming.value || isUploading.value) return;
    void sendPromptTurn(prompt, []);
  } else {
    inputText.value = prompt;
    composerRef.value?.focus();
  }
}

function askRevisionOnArtifact(art: GeneratedArtifact) {
  const typeLabel =
    art.artifactType === 'requirement-docx'
      ? '需求规格说明书'
      : art.artifactType === 'diagram-bundle'
        ? '架构/UML图集'
        : 'COSMIC结果表';
  inputText.value = `针对刚生成的${typeLabel} ${art.fileName}（v${art.version}），请帮我做如下修改：`;
  composerRef.value?.focus();
}

function askDiagramRevision(d: DiagramArtifactEntry) {
  inputText.value = `请修改图表 [${d.diagramId}]《${d.title}》：`;
  composerRef.value?.focus();
}

async function retryUserMessage(userMsg: ChatMessageRecord) {
  if (isStreaming.value || !currentConv.value) return;
  const text = (userMsg.content || '').trim();
  const reattachIds = (userMsg.attachments || [])
    .map((a) => a.id)
    .filter((id) => currentConv.value?.uploads.some((u) => u.id === id));
  const reselectSkillSlugs = (userMsg.selectedSkills || []).map((s) => s.slug);
  if (!text && reattachIds.length === 0 && reselectSkillSlugs.length === 0) return;
  await sendPromptTurn(text, reattachIds, userMsg.hiddenContext, reselectSkillSlugs);
}

async function regenerateAssistantMessage(assistantMsg: ChatMessageRecord) {
  if (isStreaming.value || !currentConv.value) return;
  const msgs = currentConv.value.messages || [];
  const idx = msgs.findIndex((m) => m.id === assistantMsg.id);
  if (idx <= 0) return;
  for (let i = idx - 1; i >= 0; i--) {
    if (msgs[i].role === 'user') {
      await retryUserMessage(msgs[i]);
      return;
    }
  }
}

async function handleSend() {
  if (isStreaming.value || isUploading.value) return;
  const text = inputText.value.trim();
  if (!text && pendingAttachments.value.length === 0 && selectedComposerSkills.value.length === 0) {
    return;
  }

  const attachmentIds = pendingAttachments.value.map((a) => a.id);
  const selectedSkillSlugs = selectedComposerSkills.value.map((s) => s.slug);
  inputText.value = '';
  pendingAttachments.value = [];
  selectedComposerSkills.value = [];
  await sendPromptTurn(text, attachmentIds, undefined, selectedSkillSlugs);
}

async function sendPromptTurn(
  text: string,
  attachmentIds: string[] = [],
  hiddenContext?: string,
  selectedSkillSlugs: string[] = [],
) {
  if (isStreaming.value || isUploading.value) return;
  if (!text && attachmentIds.length === 0 && selectedSkillSlugs.length === 0) return;
  if (models.value.length === 0) {
    alert('当前尚未配置可用的大模型，请先完成模型配置。');
    showModelModal.value = true;
    return;
  }

  const convId = await ensureConversation();
  if (streamingConvIds.value[convId]) return;

  stopBackgroundPoll();
  streamingConvIds.value[convId] = true;
  activeSseConvIds.add(convId);

  const isViewingThisConv = () => currentConv.value?.id === convId;
  let activeAssistantMsg: ChatMessageRecord | null = null;
  const findLiveAssistantMsg = (): ChatMessageRecord | null => {
    if (!isViewingThisConv() || !currentConv.value) return null;
    if (activeAssistantMsg && currentConv.value.messages.includes(activeAssistantMsg)) {
      return activeAssistantMsg;
    }
    const last = currentConv.value.messages[currentConv.value.messages.length - 1];
    if (last && last.role === 'assistant') {
      activeAssistantMsg = last;
      return last;
    }
    return null;
  };

  try {
    await streamChatTurn({
      convId,
      text:
        text ||
        (attachmentIds.length > 0
          ? '请处理我上传的文件'
          : '请使用我选择的技能协助完成任务'),
      hiddenContext,
      modelId: selectedModelId.value,
      attachmentIds,
      selectedSkillSlugs,
      onInit: ({ userMessage, assistantMessage, conversationTitle }) => {
        if (isViewingThisConv() && currentConv.value) {
          currentConv.value.title = conversationTitle;
          currentConv.value.messages.push(userMessage, assistantMessage);
          activeAssistantMsg = currentConv.value.messages[currentConv.value.messages.length - 1];
          scrollToBottom(true);
        }
        void loadConversations();
      },
      onDelta: ({ fullText }) => {
        const msg = findLiveAssistantMsg();
        if (msg) {
          msg.content = fullText;
          scrollToBottom(false);
        }
      },
      onTrace: ({ trace }: { trace: TraceEventItem }) => {
        const msg = findLiveAssistantMsg();
        if (!msg) return;
        const list = msg.traces || [];
        const idx = list.findIndex((t) => t.id === trace.id);
        if (idx >= 0) list[idx] = trace;
        else list.push(trace);
        msg.traces = [...list];
        scrollToBottom(false);
      },
      onArtifact: ({ artifact }) => {
        const msg = findLiveAssistantMsg();
        if (msg) {
          const list = msg.artifacts || [];
          if (!list.some((a) => a.id === artifact.id)) {
            msg.artifacts = [...list, artifact];
          }
        }
        if (
          isViewingThisConv() &&
          currentConv.value &&
          !currentConv.value.artifacts.some((a) => a.id === artifact.id)
        ) {
          currentConv.value.artifacts.push(artifact);
          scrollToBottom(true);
        }
      },
      onOptions: ({ optionCard }) => {
        const msg = findLiveAssistantMsg();
        if (msg) {
          msg.optionCard = optionCard;
          scrollToBottom(true);
        }
      },
      onUsage: ({ messageTokenUsage, totalTokenUsage }) => {
        const msg = findLiveAssistantMsg();
        if (msg) {
          msg.tokenUsage = messageTokenUsage;
        }
        if (isViewingThisConv() && currentConv.value) {
          currentConv.value.totalTokenUsage = totalTokenUsage;
        }
        const summaryItem = conversations.value.find((c) => c.id === convId);
        if (summaryItem) {
          summaryItem.totalTokenUsage = totalTokenUsage;
        }
      },
      onDone: ({ assistantMessage, totalTokenUsage }) => {
        const msg = findLiveAssistantMsg();
        if (msg) {
          Object.assign(msg, assistantMessage);
        }
        if (isViewingThisConv() && currentConv.value) {
          currentConv.value.totalTokenUsage = totalTokenUsage;
          scrollToBottom(true);
        }
        if (backgroundPollConvId === convId) stopBackgroundPoll();
        void loadConversations();
      },
      onError: ({ error, assistantMessage }) => {
        const msg = findLiveAssistantMsg();
        if (msg) {
          if (assistantMessage) Object.assign(msg, assistantMessage);
          msg.status = 'error';
          msg.error = error;
        }
      },
    });
  } catch (err) {
    if (isViewingThisConv()) {
      alert(err instanceof Error ? err.message : String(err));
    }
  } finally {
    activeSseConvIds.delete(convId);
    delete streamingConvIds.value[convId];
    if (backgroundPollConvId === convId) stopBackgroundPoll();
    await loadConversations();
  }
}

async function handleAbort() {
  if (!currentConv.value) return;
  await studioApi.abortTurn(currentConv.value.id);
}

// ==================== Modals & Previews ====================
async function openAssetsDrawer() {
  const convId = await ensureConversation();
  showAssetsModal.value = true;
  const res = await studioApi.getWorkspaceAssets(convId);
  workspaceAssets.value = res.assets;
}

async function handleModelSaved(modelId: string) {
  await loadModels();
  selectedModelId.value = modelId;
  void refreshHealth();
}

async function handleModelDeleted() {
  await loadModels();
}

async function openArtifactPreview(artifact: GeneratedArtifact) {
  if (!currentConv.value) return;
  showPreviewModal.value = true;
  previewLoading.value = true;
  previewExcelData.value = null;
  previewDocData.value = null;
  try {
    const res = await studioApi.previewArtifact(currentConv.value.id, artifact.id, 200);
    if (res.docPreview) {
      previewDocData.value = {
        artifact: res.artifact,
        ...res.docPreview,
      };
    } else if (res.preview) {
      previewExcelData.value = {
        artifact: res.artifact,
        ...res.preview,
      };
    }
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
    showPreviewModal.value = false;
  } finally {
    previewLoading.value = false;
  }
}

onMounted(async () => {
  await Promise.all([loadModels(), loadConversations(), loadSkills(), refreshHealth()]);
  if (conversations.value.length > 0) {
    await selectConversation(conversations.value[0].id);
  } else {
    await handleNewConversation();
  }
});

onUnmounted(() => {
  stopBackgroundPoll();
});
</script>

<template>
  <div class="studio-layout">
    <!-- Hidden Global File Input (shared across welcome stage, composer, forms & assets drawer) -->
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
      :enabled-skills-count="enabledSkillsCount"
      :conversations="conversations"
      :current-conv-id="currentConv?.id"
      :streaming-conv-ids="streamingConvIds"
      :global-token-usage="globalTokenUsage"
      :health="health"
      @toggle-sidebar="toggleSidebar"
      @new-conversation="handleNewConversation"
      @open-skills="openSkillsView"
      @select-conversation="selectConversation"
      @rename-conversation="handleRenameConversation"
      @toggle-pin="handleTogglePinConversation"
      @delete-conversation="handleDeleteConversation"
      @open-token-modal="showTokenModal = true"
      @open-runtime-modal="showRuntimeModal = true"
    />

    <!-- Main Workspace (Chat or Platform Management Views) -->
    <main class="main-area">
      <SkillsWorkspace
        v-if="activeMainView === 'skills'"
        :installed="installedSkills"
        :recommended="recommendedSkills"
        :loading="skillsLoading"
        :sidebar-collapsed="sidebarCollapsed"
        :selected-model-id="selectedModelId"
        @back-to-chat="activeMainView = 'chat'"
        @toggle-sidebar="toggleSidebar"
        @refresh="loadSkills"
        @try-skill="handleTrySkillFromCenter"
      />

      <template v-else>
        <ChatTopbar
          :sidebar-collapsed="sidebarCollapsed"
          :current-conv="currentConv"
          :total-session-assets-count="totalSessionAssetsCount"
          @toggle-sidebar="toggleSidebar"
          @rename-title="(title) => currentConv && handleRenameConversation(currentConv.id, title)"
          @open-token-modal="showTokenModal = true"
          @open-assets-modal="openAssetsDrawer"
          @open-model-modal="showModelModal = true"
        />

        <!-- Messages Scroll -->
        <div ref="chatScrollEl" class="chat-scroll" @scroll="handleChatScroll">
          <ChatMessageList
            :conv-id="currentConv?.id || ''"
            :messages="currentConv?.messages || []"
            :has-requirement-doc="hasRequirementDoc"
            :is-streaming="isStreaming"
            :is-uploading="isUploading"
            :submitted-card-ids="submittedCardIds"
            :template-sync-map="reqTemplateSyncMap"
            @trigger-file-select="triggerFileSelect"
            @attach-sample-excel="handleAttachSampleExcel"
            @submit-form="handleSubmitConfigForm"
            @option-click="handleOptionItemClick"
            @preview-artifact="openArtifactPreview"
            @ask-revision="askRevisionOnArtifact"
            @quick-prompt="applyQuickPrompt"
            @fullscreen-diagram="(d) => (fullscreenDiagram = d)"
            @ask-diagram-revision="askDiagramRevision"
            @open-token-modal="showTokenModal = true"
            @retry-user-message="retryUserMessage"
            @regenerate-assistant-message="regenerateAssistantMessage"
          />
        </div>

        <!-- Floating Scroll-to-Bottom Button -->
        <button
          v-if="showScrollBottomBtn"
          type="button"
          class="scroll-bottom-btn"
          title="回到底部"
          @click="scrollToBottom(true)"
        >
          <span v-if="isStreaming" class="live-dot"></span>
          <SvgIcon name="arrow-down" :size="15" />
        </button>

        <!-- Floating Unified Chat Composer -->
        <ChatComposer
          ref="composerRef"
          v-model="inputText"
          v-model:selected-model-id="selectedModelId"
          :has-messages="Boolean(currentConv?.messages?.length)"
          :quick-prompt-chips="quickPromptChips"
          :selected-skills="selectedComposerSkills"
          :pending-attachments="pendingAttachments"
          :installed-skills="installedSkills"
          :models="models"
          :is-streaming="isStreaming"
          :is-uploading="isUploading"
          @apply-quick-prompt="(p) => applyQuickPrompt(p)"
          @drop-files="(files) => uploadFiles(files)"
          @trigger-file-select="(accept) => triggerFileSelect(accept)"
          @toggle-skill="toggleComposerSkill"
          @select-skill="selectComposerSkill"
          @remove-skill="removeComposerSkill"
          @remove-attachment="removePendingAttachment"
          @open-skills-view="openSkillsView"
          @open-model-modal="showModelModal = true"
          @open-assets-modal="openAssetsDrawer"
          @new-conversation="handleNewConversation"
          @send="handleSend"
          @abort="handleAbort"
        />
      </template>
    </main>

    <!-- Modals -->
    <AssetsModal
      :visible="showAssetsModal"
      :conv-id="currentConv?.id || ''"
      :assets="workspaceAssets"
      @close="showAssetsModal = false"
      @trigger-file-select="(accept) => triggerFileSelect(accept)"
      @sync-refresh="
        applyQuickPrompt('上游 COSMIC 数据已更新，请帮我同步更新刚才的需求规格说明书和相关图表', true)
      "
    />

    <ModelConfigModal
      :visible="showModelModal"
      :models="models"
      :selected-model-id="selectedModelId"
      :opencode-serve-url="health?.settings?.opencodeServeUrl || 'http://127.0.0.1:4096'"
      @close="showModelModal = false"
      @saved="handleModelSaved"
      @deleted="handleModelDeleted"
    />

    <RuntimeModal
      :visible="showRuntimeModal"
      :health="health"
      :enabled-skills-count="enabledSkillsCount"
      @close="showRuntimeModal = false"
      @refresh-health="refreshHealth"
      @open-skills="openSkillsView"
    />

    <TokenUsageModal
      :visible="showTokenModal"
      :conversation="currentConv"
      @close="showTokenModal = false"
    />

    <ArtifactPreviewModal
      :visible="showPreviewModal"
      :loading="previewLoading"
      :excel-data="previewExcelData"
      :doc-data="previewDocData"
      @close="showPreviewModal = false"
      @revise-section="(prompt) => applyQuickPrompt(prompt)"
    />

    <FullscreenDiagramModal
      :diagram="fullscreenDiagram"
      @close="fullscreenDiagram = null"
      @ask-revision="askDiagramRevision"
    />
  </div>
</template>
