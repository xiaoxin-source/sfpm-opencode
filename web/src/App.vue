<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { marked } from 'marked';
import {
  streamChatTurn,
  studioApi,
  type ChatMessageRecord,
  type ConversationDetail,
  type ConversationSummary,
  type DiagramArtifactEntry,
  type DiagramConfigFormSpec,
  type GeneratedArtifact,
  type HealthResponse,
  type InteractiveOptionCard,
  type InteractiveOptionItem,
  type ModelProfileDto,
  type RecommendedSkillItem,
  type ReqDocConfigFormSpec,
  type SelectedSkillRef,
  type SkillRecordSummary,
  type TokenUsageSummary,
  type TraceEventItem,
  type TraceProgressInfo,
  type UploadedAttachment,
  type WorkspaceAssetsSummary,
} from './api';
import { renderOfflineDiagramSvg } from './diagram-svg';
import SkillsWorkspace from './components/SkillsWorkspace.vue';
import SvgIcon from './components/SvgIcon.vue';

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
const showModelMenu = ref(false);
const modelMenuEl = ref<HTMLElement | null>(null);
const activeMainView = ref<'chat' | 'skills'>('chat');
const installedSkills = ref<SkillRecordSummary[]>([]);
const recommendedSkills = ref<RecommendedSkillItem[]>([]);
const skillsLoading = ref(false);
const showPlusMenu = ref(false);
const showSkillSubmenu = ref(false);
const skillPickerQuery = ref('');
const plusMenuEl = ref<HTMLElement | null>(null);
const skillSearchInputEl = ref<HTMLInputElement | null>(null);
const selectedComposerSkills = ref<SelectedSkillRef[]>([]);
const enabledInstalledSkills = computed(() => installedSkills.value.filter((s) => s.enabled));
const enabledSkillsCount = computed(() => enabledInstalledSkills.value.length);
const disabledSkillsCount = computed(() => installedSkills.value.length - enabledInstalledSkills.value.length);
const filteredPickerSkills = computed(() => {
  const kw = skillPickerQuery.value.trim().toLowerCase();
  if (!kw) return enabledInstalledSkills.value;
  return enabledInstalledSkills.value.filter((s) =>
    `${s.displayName} ${s.slug} ${s.description} ${(s.tags || []).join(' ')}`.toLowerCase().includes(kw),
  );
});
const selectedModelObj = computed(
  () => models.value.find((m) => m.id === selectedModelId.value) || models.value[0] || null,
);
function selectModelFromMenu(id: string) {
  selectedModelId.value = id;
  showModelMenu.value = false;
}
function closePlusMenu() {
  showPlusMenu.value = false;
  showSkillSubmenu.value = false;
  skillPickerQuery.value = '';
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
function isComposerSkillSelected(slug: string): boolean {
  return selectedComposerSkills.value.some((s) => s.slug === slug);
}
function selectSkillForComposer(skill: SkillRecordSummary) {
  const existsIdx = selectedComposerSkills.value.findIndex((s) => s.slug === skill.slug);
  if (existsIdx >= 0) {
    selectedComposerSkills.value.splice(existsIdx, 1);
  } else {
    selectedComposerSkills.value.push({ slug: skill.slug, displayName: skill.displayName });
  }
  closePlusMenu();
  nextTick(() => {
    textareaEl.value?.focus();
  });
}
function removeComposerSkill(slug: string) {
  selectedComposerSkills.value = selectedComposerSkills.value.filter((s) => s.slug !== slug);
}
function getSkillAvatarLetter(slug: string): string {
  const clean = (slug || 'S').trim();
  return clean.charAt(0).toUpperCase() || 'S';
}
function getSkillAvatarTone(category: string): string {
  const map: Record<string, string> = {
    requirement: 'tone-rose',
    engineering: 'tone-indigo',
    quality: 'tone-emerald',
    office: 'tone-amber',
    custom: 'tone-slate',
  };
  return map[category] || 'tone-slate';
}
function handleGlobalDocClick(e: MouseEvent) {
  if (showModelMenu.value && modelMenuEl.value && !modelMenuEl.value.contains(e.target as Node)) {
    showModelMenu.value = false;
  }
  if (showPlusMenu.value && plusMenuEl.value && !plusMenuEl.value.contains(e.target as Node)) {
    closePlusMenu();
  }
}
// Track streaming/running state per conversation ID so single-tab multi-session switching never collides
const streamingConvIds = ref<Record<string, boolean>>({});
const activeSseConvIds = new Set<string>();
const isStreaming = computed(() => Boolean(currentConv.value && streamingConvIds.value[currentConv.value.id]));
let backgroundPollTimer: ReturnType<typeof setInterval> | null = null;
let backgroundPollConvId: string | null = null;
const isUploading = ref(false);
const isDragging = ref(false);

const inputText = ref('');
const pendingAttachments = ref<UploadedAttachment[]>([]);
const expandedTraces = ref<Record<string, boolean>>({});
const showCodeForDiagram = ref<Record<string, boolean>>({});
const chatScrollEl = ref<HTMLElement | null>(null);
const fileInputEl = ref<HTMLInputElement | null>(null);
const fileInputAccept = ref('.xlsx,.xls,.docx');
const pendingAutoHintAfterUpload = ref('');
const textareaEl = ref<HTMLTextAreaElement | null>(null);

// Sidebar collapse, search, inline rename, scroll-to-bottom, copy, and ZIP export states
const sidebarCollapsed = ref(
  typeof window !== 'undefined' && window.localStorage.getItem('sfpm_sidebar_collapsed') === '1',
);
const convSearchQuery = ref('');
const renamingConvId = ref<string | null>(null);
const renameDraft = ref('');
const editingTopTitle = ref(false);
const topTitleDraft = ref('');
const showScrollBottomBtn = ref(false);
const copiedMsgId = ref<string | null>(null);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;

// Model Modal State
const showModelModal = ref(false);
const opencodeUrlInput = ref('http://127.0.0.1:4096');
const editingModel = ref<{
  id?: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  isDefault: boolean;
}>({
  name: '',
  baseUrl: '',
  apiKey: '',
  modelId: '',
  isDefault: true,
});
const modelTestStatus = ref<string>('');
const modelTesting = ref(false);

// Runtime & Token & Assets Modals
const showRuntimeModal = ref(false);
const showTokenModal = ref(false);
const showAssetsModal = ref(false);
const workspaceAssets = ref<WorkspaceAssetsSummary | null>(null);
const assetsDiagExpanded = ref(false);
const assetsDiagKindFilter = ref<'ALL' | 'ARCHITECTURE' | 'USE_CASE' | 'SEQUENCE'>('ALL');
const assetsDiagSearch = ref('');
const assetsDiagPage = ref(1);
const ASSETS_DIAG_PAGE_SIZE = 12;

const assetsDiagSorted = computed(() => {
  const list = workspaceAssets.value?.activeDiagrams || [];
  const order: Record<string, number> = { ARCHITECTURE: 0, USE_CASE: 1, SEQUENCE: 2 };
  return [...list].sort((a, b) => {
    const ka = order[a.kind] ?? 9;
    const kb = order[b.kind] ?? 9;
    if (ka !== kb) return ka - kb;
    return a.diagramId.localeCompare(b.diagramId, 'zh-CN', { numeric: true });
  });
});

const assetsDiagCounts = computed(() => {
  const list = assetsDiagSorted.value;
  return {
    total: list.length,
    arch: list.filter((d) => d.kind === 'ARCHITECTURE').length,
    uc: list.filter((d) => d.kind === 'USE_CASE').length,
    seq: list.filter((d) => d.kind === 'SEQUENCE').length,
  };
});

const assetsDiagFiltered = computed(() => {
  const kw = assetsDiagSearch.value.trim().toLowerCase();
  return assetsDiagSorted.value.filter((d) => {
    if (assetsDiagKindFilter.value !== 'ALL' && d.kind !== assetsDiagKindFilter.value) return false;
    if (kw && !`${d.diagramId} ${d.title}`.toLowerCase().includes(kw)) return false;
    return true;
  });
});

const assetsDiagTotalPages = computed(() =>
  Math.max(1, Math.ceil(assetsDiagFiltered.value.length / ASSETS_DIAG_PAGE_SIZE)),
);

const assetsDiagPaged = computed(() => {
  const p = Math.min(assetsDiagPage.value, assetsDiagTotalPages.value);
  const start = (p - 1) * ASSETS_DIAG_PAGE_SIZE;
  return assetsDiagFiltered.value.slice(start, start + ASSETS_DIAG_PAGE_SIZE);
});

// Multi-Type Preview Modal (Excel / Docx / Single Fullscreen Diagram)
const showPreviewModal = ref(false);
const previewLoading = ref(false);
const previewFilter = ref('');
const previewExcelData = ref<{
  artifact: GeneratedArtifact;
  sheetName: string;
  headers: string[];
  totalRows: number;
  rows: Array<Record<string, string>>;
} | null>(null);

const previewDocData = ref<{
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
} | null>(null);

const fullscreenDiagram = ref<DiagramArtifactEntry | null>(null);

const filteredPreviewRows = computed(() => {
  if (!previewExcelData.value) return [];
  const kw = previewFilter.value.trim().toLowerCase();
  if (!kw) return previewExcelData.value.rows;
  return previewExcelData.value.rows.filter((r) =>
    Object.values(r).some((v) => String(v || '').toLowerCase().includes(kw)),
  );
});

const filteredDocSections = computed(() => {
  if (!previewDocData.value) return [];
  const kw = previewFilter.value.trim().toLowerCase();
  if (!kw) return previewDocData.value.sections;
  return previewDocData.value.sections.filter((s) =>
    `${s.numberLabel} ${s.title} ${s.content}`.toLowerCase().includes(kw),
  );
});

const turnTokenRows = computed(() => {
  const msgs = currentConv.value?.messages || [];
  const rows: Array<{
    turnIndex: number;
    userPrompt: string;
    modelName: string;
    createdAt: string;
    usage: TokenUsageSummary;
  }> = [];
  let lastUserText = '';
  let turnIdx = 0;
  for (const m of msgs) {
    if (m.role === 'user') {
      lastUserText = m.content;
    } else if (m.role === 'assistant') {
      turnIdx++;
      rows.push({
        turnIndex: turnIdx,
        userPrompt: lastUserText.slice(0, 48) + (lastUserText.length > 48 ? '…' : ''),
        modelName: m.modelDisplayName || m.modelProfileId || '-',
        createdAt: m.createdAt,
        usage: m.tokenUsage || {
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          requestCount: 0,
        },
      });
    }
  }
  return rows;
});

const totalSessionAssetsCount = computed(() => {
  if (!currentConv.value) return 0;
  return (currentConv.value.uploads?.length || 0) + (currentConv.value.artifacts?.length || 0);
});

const filteredConversations = computed(() => {
  const kw = convSearchQuery.value.trim().toLowerCase();
  if (!kw) return conversations.value;
  return conversations.value.filter((c) => {
    const stageText = [
      c.stages?.cosmic ? 'cosmic 功能点 excel' : '',
      c.stages?.reqDoc ? '需求文档 word docx' : '',
      c.stages?.diagrams ? '架构图 用例图 时序图 uml' : '',
    ].join(' ');
    return `${c.title} ${stageText}`.toLowerCase().includes(kw);
  });
});


const quickPromptChips = computed(() => {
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

  const chips: Array<{ icon: string; label: string; prompt: string }> = [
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
      prompt: '请帮我审查当前 COSMIC 结果表，找出高度重复的功能过程与同义数据组，给出精简合并建议并导出新版',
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

function startSidebarRename(c: ConversationSummary, ev?: Event) {
  ev?.stopPropagation();
  renamingConvId.value = c.id;
  renameDraft.value = c.title;
  nextTick(() => {
    const el = document.querySelector<HTMLInputElement>('.conv-rename-input');
    el?.focus();
    el?.select();
  });
}

function cancelSidebarRename() {
  renamingConvId.value = null;
  renameDraft.value = '';
}

async function commitSidebarRename(convId: string) {
  if (renamingConvId.value !== convId) return;
  const nextTitle = renameDraft.value.trim();
  const existing = conversations.value.find((c) => c.id === convId);
  renamingConvId.value = null;
  if (!nextTitle || (existing && nextTitle === existing.title)) return;
  try {
    await studioApi.updateConversation(convId, { title: nextTitle });
    if (existing) existing.title = nextTitle;
    if (currentConv.value?.id === convId) {
      currentConv.value.title = nextTitle;
    }
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  }
}

function startTopTitleRename() {
  if (!currentConv.value) return;
  editingTopTitle.value = true;
  topTitleDraft.value = currentConv.value.title;
  nextTick(() => {
    const el = document.querySelector<HTMLInputElement>('.topbar-rename-input');
    el?.focus();
    el?.select();
  });
}

function cancelTopTitleRename() {
  editingTopTitle.value = false;
  topTitleDraft.value = '';
}

async function commitTopTitleRename() {
  if (!editingTopTitle.value || !currentConv.value) return;
  const convId = currentConv.value.id;
  const nextTitle = topTitleDraft.value.trim();
  editingTopTitle.value = false;
  if (!nextTitle || nextTitle === currentConv.value.title) return;
  try {
    await studioApi.updateConversation(convId, { title: nextTitle });
    currentConv.value.title = nextTitle;
    const item = conversations.value.find((c) => c.id === convId);
    if (item) item.title = nextTitle;
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  }
}

async function togglePinConversation(c: ConversationSummary, ev: Event) {
  ev.stopPropagation();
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

async function copyMessageText(msgId: string, text: string) {
  const content = String(text || '');
  if (!content) return;
  let copied = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(content);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) {
    const ta = document.createElement('textarea');
    ta.value = content;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      copied = true;
    } catch {
      copied = false;
    } finally {
      document.body.removeChild(ta);
    }
  }
  if (copied) {
    copiedMsgId.value = msgId;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      if (copiedMsgId.value === msgId) copiedMsgId.value = null;
    }, 1800);
  }
}

function cleanDisplayFileName(raw?: string): string {
  if (!raw) return '';
  const base = String(raw).split(/[\\/]/).pop() || String(raw);
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) {
    return base.replace(/_(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,9}$/i, '');
  }
  const stem = base.slice(0, dotIdx);
  const ext = base.slice(dotIdx);
  const cleanStem = stem.replace(/_(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,9}$/i, '');
  return `${cleanStem || stem}${ext}`;
}

async function retryUserMessage(userMsg: ChatMessageRecord) {
  if (isStreaming.value || !currentConv.value) return;
  const text = (userMsg.content || '').trim();
  const reattachIds = (userMsg.attachments || [])
    .map((a) => a.id)
    .filter((id) => currentConv.value?.uploads.some((u) => u.id === id));
  if (!text && reattachIds.length === 0) return;
  await sendPromptTurn(text, reattachIds, userMsg.hiddenContext);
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

function renderMarkdown(md: string): string {
  if (!md) return '';
  return marked.parse(md, { async: false }) as string;
}

function formatTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours(),
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatRelativeTime(iso: string): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  const d = new Date(iso);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatCompactTokens(n?: number): string {
  const val = Number(n || 0);
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 10_000) return `${(val / 1_000).toFixed(1)}K`;
  return val.toLocaleString();
}

function getConversationTooltip(c: ConversationSummary): string {
  const parts: string[] = [c.title, `更新于 ${formatTime(c.updatedAt)}`];
  const stages: string[] = [];
  if (c.stages?.cosmic) stages.push('COSMIC');
  if (c.stages?.reqDoc) stages.push('需求文档');
  if (c.stages?.diagrams) stages.push('架构图/UML');
  if (stages.length) parts.push(`已产出: ${stages.join(' / ')}`);
  if (c.totalTokenUsage?.totalTokens) {
    parts.push(`消耗: ${c.totalTokenUsage.totalTokens.toLocaleString()} tokens`);
  }
  return parts.join(' · ');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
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

async function refreshHealth() {
  try {
    health.value = await studioApi.getHealth();
    if (health.value.settings?.opencodeServeUrl) {
      opencodeUrlInput.value = health.value.settings.opencodeServeUrl;
    }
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

function openSkillsView() {
  activeMainView.value = 'skills';
  closePlusMenu();
  void loadSkills();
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
    textareaEl.value?.focus();
  });
}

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

let selectConversationSeq = 0;

async function selectConversation(id: string) {
  activeMainView.value = 'chat';
  const reqSeq = ++selectConversationSeq;
  stopBackgroundPoll();
  const res = await studioApi.getConversation(id);
  if (reqSeq !== selectConversationSeq) return;
  currentConv.value = res.conversation;
  if (res.isRunning) {
    streamingConvIds.value[id] = true;
    // Live-sync background conversation progress (text, traces, dual-layer progress bar, artifacts, tokens)
    startBackgroundPoll(id);
  } else {
    delete streamingConvIds.value[id];
  }
  pendingAttachments.value = [];
  if (res.conversation.selectedModelId && models.value.some((m) => m.id === res.conversation.selectedModelId)) {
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

async function handleDeleteConversation(id: string, ev: Event) {
  ev.stopPropagation();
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

async function openAssetsDrawer() {
  const convId = await ensureConversation();
  showAssetsModal.value = true;
  assetsDiagKindFilter.value = 'ALL';
  assetsDiagSearch.value = '';
  assetsDiagPage.value = 1;
  const res = await studioApi.getWorkspaceAssets(convId);
  workspaceAssets.value = res.assets;
  assetsDiagExpanded.value = (res.assets.activeDiagrams?.length || 0) <= 12;
}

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

async function handleDrop(ev: DragEvent) {
  isDragging.value = false;
  const files = ev.dataTransfer?.files;
  if (!files || files.length === 0) return;
  await uploadFiles(Array.from(files));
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

    // Only bind a Word template (.docx) in-place into the latest ReqDoc form when NO new Excel was uploaded alongside it
    const latestReqFormCard = [...(currentConv.value?.messages || [])]
      .reverse()
      .find((m) => m.optionCard?.reqDocForm)?.optionCard;

    if (uploadedDocxList.length > 0 && uploadedExcelList.length === 0 && latestReqFormCard?.reqDocForm) {
      const latestDocx = uploadedDocxList[uploadedDocxList.length - 1];
      latestReqFormCard.reqDocForm.hasUploadedTemplate = true;
      latestReqFormCard.reqDocForm.selectedTemplatePath = latestDocx.relativePath;
      const draft = getReqFormDraft(latestReqFormCard);
      draft.useBuiltinTemplate = false;
      draft.autoNumberHeadings = false;
      draft.includeDocumentTitle = false;
      if (pendingAttachments.value.length === 0) {
        return;
      }
    } else if (uploadedDocxList.length > 0) {
      for (const att of uploadedDocxList) {
        pendingAttachments.value.push(att);
      }
    }

    if (customHint) {
      inputText.value = customHint;
    } else if (!inputText.value.trim()) {
      const hasDocx = pendingAttachments.value.some((a) => a.fileKind === 'docx-template' || a.originalName.endsWith('.docx'));
      const hasExcel = pendingAttachments.value.some((a) => a.fileKind === 'excel' || /\.xlsx?$/i.test(a.originalName));
      if (hasDocx && hasExcel) {
        inputText.value = '我已上传数据 Excel 和 Word 模板，请先探查字段并展示需求规格说明书配置表单供我确认（先不要直接生成）';
      } else if (hasDocx) {
        inputText.value = '我已上传 Word 需求文档模板，请先展示需求规格说明书配置表单供我确认参数（先不要直接生成）';
      } else {
        inputText.value = '请帮我把这个 Excel 进行 COSMIC 功能点生成（默认按第 2-7 列生成）';
      }
    }
    textareaEl.value?.focus();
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
    textareaEl.value?.focus();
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
    const latestReqFormCard = [...(currentConv.value?.messages || [])]
      .reverse()
      .find((m) => m.optionCard?.reqDocForm)?.optionCard;
    if (latestReqFormCard?.reqDocForm) {
      latestReqFormCard.reqDocForm.hasUploadedTemplate = true;
      latestReqFormCard.reqDocForm.selectedTemplatePath = res.attachment.relativePath;
      const draft = getReqFormDraft(latestReqFormCard);
      draft.useBuiltinTemplate = false;
      draft.autoNumberHeadings = false;
      draft.includeDocumentTitle = false;
      return;
    }
    pendingAttachments.value.push(res.attachment);
    if (autoSendReply) {
      inputText.value = autoSendReply;
      await handleSend();
    } else {
      if (!inputText.value.trim()) {
        inputText.value = '我已载入标准 Word 需求模板，请先展示需求规格说明书配置表单供我确认参数（先不要直接生成）';
      }
      textareaEl.value?.focus();
    }
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  } finally {
    isUploading.value = false;
  }
}

interface ReqFormLevelDraft {
  header: string;
  enabled: boolean;
  generateHeaders: string[];
  wordCount: number;
}

interface ReqFormDraft {
  docMode: 'doc1' | 'doc2';
  useBuiltinTemplate: boolean;
  levels: ReqFormLevelDraft[];
  displayHeaders: string[];
  startHeadingLevel: 1 | 2 | 3;
  autoNumberHeadings: boolean;
  includeDocumentTitle: boolean;
  includeDiagrams: boolean;
}

const reqFormDrafts = ref<Record<string, ReqFormDraft>>({});
const submittedCardIds = ref<Record<string, boolean>>({});

function isStaleConfigCard(cardId: string, kind: 'reqDocForm' | 'diagramForm'): boolean {
  const msgs = currentConv.value?.messages || [];
  let latestCardId = '';
  for (const m of msgs) {
    if (m.optionCard && m.optionCard[kind]) {
      latestCardId = m.optionCard.id;
    }
  }
  return Boolean(latestCardId && latestCardId !== cardId);
}

function getReqFormDraft(card: InteractiveOptionCard): ReqFormDraft {
  const spec = card.reqDocForm!;
  if (!reqFormDrafts.value[card.id]) {
    const genLevelSet = new Set(
      spec.generateLevels && spec.generateLevels.length > 0
        ? spec.generateLevels
        : [Math.max(1, spec.titleHeaders.length)],
    );
    const titleSet = new Set(spec.titleHeaders);
    const nonTitleDefaults = spec.generateHeaders.filter((h) => !titleSet.has(h));
    const fallbackGen = nonTitleDefaults.length > 0 ? nonTitleDefaults : spec.allHeaders.filter((h) => !titleSet.has(h)).slice(0, 2);

    reqFormDrafts.value[card.id] = {
      docMode: spec.docMode || 'doc1',
      useBuiltinTemplate: !spec.hasUploadedTemplate,
      levels: spec.titleHeaders.map((h, i) => ({
        header: h,
        enabled: genLevelSet.has(i + 1),
        generateHeaders: [...fallbackGen],
        wordCount: spec.targetWordCount || 250,
      })),
      displayHeaders: [...(spec.displayHeaders || [])],
      startHeadingLevel: (spec.startHeadingLevel === 2 || spec.startHeadingLevel === 3 ? spec.startHeadingLevel : 1),
      autoNumberHeadings: spec.autoNumberHeadings !== undefined ? Boolean(spec.autoNumberHeadings) : !spec.hasUploadedTemplate,
      includeDocumentTitle: spec.includeDocumentTitle !== undefined ? Boolean(spec.includeDocumentTitle) : !spec.hasUploadedTemplate,
      includeDiagrams: Boolean(spec.includeDiagrams),
    };
  }
  return reqFormDrafts.value[card.id];
}

function getReqFormRemainingHeaders(spec: ReqDocConfigFormSpec, draft: ReqFormDraft): string[] {
  const chosenTitles = new Set(draft.levels.map((l) => l.header));
  return spec.allHeaders.filter((h) => !chosenTitles.has(h));
}

function addReqFormLevel(card: InteractiveOptionCard) {
  const spec = card.reqDocForm!;
  const draft = getReqFormDraft(card);
  const remaining = getReqFormRemainingHeaders(spec, draft);
  if (remaining.length === 0) return;
  draft.levels.push({
    header: remaining[0],
    enabled: true,
    generateHeaders: remaining.slice(1, 3),
    wordCount: spec.targetWordCount || 250,
  });
}

function removeReqFormLevel(card: InteractiveOptionCard, idx: number) {
  const draft = getReqFormDraft(card);
  if (draft.levels.length <= 1) return;
  draft.levels.splice(idx, 1);
}

function toggleChipInList(list: string[], value: string) {
  const i = list.indexOf(value);
  if (i >= 0) list.splice(i, 1);
  else list.push(value);
}

async function submitReqDocConfigForm(card: InteractiveOptionCard) {
  if (isStreaming.value || isUploading.value || !card.reqDocForm) return;
  const spec = card.reqDocForm;
  const draft = getReqFormDraft(card);

  const titleHeaders = draft.levels.map((l) => l.header).filter(Boolean);
  if (titleHeaders.length === 0) {
    alert('请至少选择一个标题列');
    return;
  }
  const seenHeaders = new Set<string>();
  for (const h of titleHeaders) {
    if (seenHeaders.has(h)) {
      alert(`标题层级中重复选择了「${h}」，请为不同级别选择不同的列名后再提交。`);
      return;
    }
    seenHeaders.add(h);
  }
  let generateLevels = draft.levels
    .map((l, idx) => (l.enabled ? idx + 1 : -1))
    .filter((n) => n > 0);
  if (generateLevels.length === 0 && draft.levels.length > 0) {
    generateLevels = [draft.levels.length];
    draft.levels[draft.levels.length - 1].enabled = true;
  }

  const levelGenerateHeaders: Record<string, string[]> = {};
  const levelWordCounts: Record<string, number> = {};
  const unionGenHeaders = new Set<string>();
  draft.levels.forEach((l, idx) => {
    if (!l.enabled) return;
    const lvKey = String(idx + 1);
    if (l.generateHeaders.length > 0) {
      levelGenerateHeaders[lvKey] = [...l.generateHeaders];
      l.generateHeaders.forEach((h) => unionGenHeaders.add(h));
    }
    levelWordCounts[lvKey] = Math.max(80, Math.min(1200, Number(l.wordCount) || 250));
  });

  const templatePath =
    !draft.useBuiltinTemplate && spec.hasUploadedTemplate && spec.selectedTemplatePath
      ? spec.selectedTemplatePath
      : 'builtin';

  const leafWords = levelWordCounts[String(generateLevels[generateLevels.length - 1])] || spec.targetWordCount || 250;
  const includeDiagrams = Boolean((spec.activeDiagramCount || 0) > 0 && draft.includeDiagrams);
  const configPayload = {
    excelPath: spec.excelPath,
    templatePath,
    docMode: draft.docMode,
    titleHeaders,
    generateLevels,
    generateHeaders: Array.from(unionGenHeaders),
    levelGenerateHeaders,
    levelWordCounts,
    displayHeaders: draft.docMode === 'doc1' ? [...draft.displayHeaders] : [],
    targetWordCount: leafWords,
    startHeadingLevel: draft.startHeadingLevel,
    autoNumberHeadings: draft.autoNumberHeadings,
    includeDocumentTitle: draft.includeDocumentTitle,
    includeDiagrams,
  };

  const levelSummary = draft.levels
    .map(
      (l, idx) =>
        `${idx + 1}级「${l.header}」(${l.enabled ? `开启生成，依据: ${l.generateHeaders.join('、') || '默认'}，约${l.wordCount}字` : '仅作目录标题'})`,
    )
    .join('；');

  const displayExcelName = cleanDisplayFileName(spec.excelFileName || spec.excelPath);
  const displayTemplateName =
    templatePath === 'builtin' ? '系统内置标准模板' : cleanDisplayFileName(templatePath);

  const visibleText =
    `已确认需求规格说明书生成配置：\n` +
    `- 数据源：${displayExcelName}\n` +
    `- Word 模板：${displayTemplateName}\n` +
    `- 文档模式：${draft.docMode.toUpperCase()}｜起始标题：${draft.startHeadingLevel}级标题｜自动编号：${draft.autoNumberHeadings ? '是' : '否'}｜顶部主标题：${draft.includeDocumentTitle ? '是' : '否'}\n` +
    `- 标题与生成开关：${levelSummary}\n` +
    `- 末级展示字段：${draft.displayHeaders.join('、') || '无'}\n` +
    `- 嵌入已有图表：${includeDiagrams ? `是（嵌入本会话已有 ${spec.activeDiagramCount} 张架构图/UML）` : '否（仅导出纯需求规格说明书 Word）'}`;

  const hiddenContext =
    `用户已在前端表单确认需求规格说明书参数，请直接按以下精确参数调用 req_plan_sections 并立即开始生成（无需再次确认）：\n` +
    `\`\`\`json\n${JSON.stringify(configPayload)}\n\`\`\``;

  submittedCardIds.value[card.id] = true;
  await sendPromptTurn(visibleText, [], hiddenContext);
}

interface DiagramFormDraft {
  includeArchitecture: boolean;
  architectureSyntax: 'html' | 'architecture-json';
  architectureFields: string[];
  architecturePrompt: string;
  includeUseCase: boolean;
  useCaseGroupByHeader: string;
  useCaseReferenceFields: string[];
  useCasePrompt: string;
  includeSequence: boolean;
  sequenceGroupByHeader: string;
  sequenceReferenceFields: string[];
  sequencePrompt: string;
  groupByHeader: string;
  actorField: string;
  moduleFilterKeyword: string;
  maxDiagrams: number;
  embedIntoRequirementDoc: boolean;
  architectureInsertMode: 'TOP' | 'CHAPTER' | 'TARGET';
  architectureInsertTarget: string;
}

const diagramFormDrafts = ref<Record<string, DiagramFormDraft>>({});

function getDiagramFormDraft(card: InteractiveOptionCard): DiagramFormDraft {
  const spec = card.diagramForm!;
  if (!diagramFormDrafts.value[card.id]) {
    const allHeaders = Array.isArray(spec.allHeaders) ? spec.allHeaders : [];
    const defaultGroup = spec.groupByHeader || allHeaders[0] || '二级模块';
    const defaultArchFields =
      Array.isArray(spec.architectureFields) && spec.architectureFields.length > 0
        ? [...spec.architectureFields]
        : ['一级模块', '二级模块', '三级模块'].filter((h) => allHeaders.includes(h));
    const defaultUcRef =
      Array.isArray(spec.useCaseReferenceFields) && spec.useCaseReferenceFields.length > 0
        ? [...spec.useCaseReferenceFields]
        : ['功能用户', '功能用户需求', '功能过程'].filter((h) => allHeaders.includes(h));
    const defaultSeqRef =
      Array.isArray(spec.sequenceReferenceFields) && spec.sequenceReferenceFields.length > 0
        ? [...spec.sequenceReferenceFields]
        : ['功能用户', '功能过程', '子过程描述', '数据移动类型', '数据组'].filter((h) => allHeaders.includes(h));

    diagramFormDrafts.value[card.id] = {
      includeArchitecture: spec.includeArchitecture !== false,
      architectureSyntax: spec.architectureSyntax || 'html',
      architectureFields:
        defaultArchFields.length > 0 ? defaultArchFields : allHeaders.slice(0, Math.min(3, allHeaders.length)),
      architecturePrompt: spec.architecturePrompt || '',
      includeUseCase: Boolean(spec.includeUseCase),
      useCaseGroupByHeader: spec.useCaseGroupByHeader || defaultGroup,
      useCaseReferenceFields: defaultUcRef,
      useCasePrompt: spec.useCasePrompt || '',
      includeSequence: Boolean(spec.includeSequence),
      sequenceGroupByHeader: spec.sequenceGroupByHeader || defaultGroup,
      sequenceReferenceFields: defaultSeqRef,
      sequencePrompt: spec.sequencePrompt || '',
      groupByHeader: defaultGroup,
      actorField: spec.actorField || '功能用户',
      moduleFilterKeyword: '',
      maxDiagrams: spec.maxDiagrams ?? 0,
      embedIntoRequirementDoc: Boolean(spec.embedIntoRequirementDoc && spec.hasRequirementDoc),
      architectureInsertMode: spec.architectureInsertTarget
        ? 'TARGET'
        : spec.architectureInsertMode || 'TOP',
      architectureInsertTarget:
        spec.architectureInsertTarget ||
        (spec.requirementDocSections?.[0]
          ? `${spec.requirementDocSections[0].numberLabel} ${spec.requirementDocSections[0].title}`
          : ''),
    };
  }
  return diagramFormDrafts.value[card.id];
}

function toggleDiagramDraftField(list: string[], field: string, minOne = false) {
  const idx = list.indexOf(field);
  if (idx >= 0) {
    if (minOne && list.length <= 1) return;
    list.splice(idx, 1);
  } else {
    list.push(field);
  }
}

async function submitDiagramConfigForm(card: InteractiveOptionCard) {
  if (isStreaming.value || isUploading.value || !card.diagramForm) return;
  const spec = card.diagramForm;
  const draft = getDiagramFormDraft(card);

  if (!draft.includeArchitecture && !draft.includeUseCase && !draft.includeSequence) {
    alert('请至少勾选一种要生成的图表类型（系统功能架构图 / 业务用例图 / 业务时序图）');
    return;
  }

  if (
    spec.hasRequirementDoc &&
    draft.embedIntoRequirementDoc &&
    draft.architectureInsertMode === 'TARGET' &&
    !draft.architectureInsertTarget.trim()
  ) {
    alert('请选择或输入功能架构图要插入的目标章节标题');
    return;
  }

  const chosenKinds = [
    ...(draft.includeArchitecture
      ? [`系统功能架构图(${draft.architectureSyntax === 'html' ? '1280×720 HTML卡片' : '标准4层结构图'})`]
      : []),
    ...(draft.includeUseCase ? ['业务用例图(PlantUML)'] : []),
    ...(draft.includeSequence ? ['业务时序图(PlantUML)'] : []),
  ];

  const normalizedMax = Math.max(0, Math.min(500, Math.floor(Number(draft.maxDiagrams) || 0)));
  const insertModeForBackend: 'TOP' | 'CHAPTER' =
    draft.architectureInsertMode === 'TOP' ? 'TOP' : 'CHAPTER';
  const insertTarget =
    draft.architectureInsertMode === 'TARGET' ? draft.architectureInsertTarget.trim() : '';

  const payload = {
    excelPath: spec.excelPath,
    includeArchitecture: draft.includeArchitecture,
    architectureSyntax: draft.architectureSyntax,
    ...(draft.includeArchitecture && draft.architectureFields.length > 0
      ? { architectureFields: draft.architectureFields }
      : {}),
    ...(draft.includeArchitecture && draft.architecturePrompt.trim()
      ? { architecturePrompt: draft.architecturePrompt.trim() }
      : {}),
    includeUseCase: draft.includeUseCase,
    ...(draft.includeUseCase ? { useCaseGroupByHeader: draft.useCaseGroupByHeader } : {}),
    ...(draft.includeUseCase && draft.useCaseReferenceFields.length > 0
      ? { useCaseReferenceFields: draft.useCaseReferenceFields }
      : {}),
    ...(draft.includeUseCase && draft.useCasePrompt.trim()
      ? { useCasePrompt: draft.useCasePrompt.trim() }
      : {}),
    includeSequence: draft.includeSequence,
    ...(draft.includeSequence ? { sequenceGroupByHeader: draft.sequenceGroupByHeader } : {}),
    ...(draft.includeSequence && draft.sequenceReferenceFields.length > 0
      ? { sequenceReferenceFields: draft.sequenceReferenceFields }
      : {}),
    ...(draft.includeSequence && draft.sequencePrompt.trim()
      ? { sequencePrompt: draft.sequencePrompt.trim() }
      : {}),
    groupByHeader: draft.useCaseGroupByHeader || draft.sequenceGroupByHeader || draft.groupByHeader,
    actorField: draft.actorField,
    maxDiagrams: normalizedMax,
    embedIntoRequirementDoc: Boolean(spec.hasRequirementDoc && draft.embedIntoRequirementDoc),
    architectureInsertMode: insertModeForBackend,
    ...(insertTarget ? { architectureInsertTarget: insertTarget } : {}),
  };

  const detailLines: string[] = [
    `- 数据源：${cleanDisplayFileName(spec.excelFileName || spec.excelPath)}`,
    `- 生成图种：${chosenKinds.join('、')}`,
  ];
  if (draft.includeArchitecture) {
    detailLines.push(
      `- 功能架构图字段：${draft.architectureFields.join(' → ') || '默认标题列'}${draft.architecturePrompt.trim() ? `｜自定义要求：${draft.architecturePrompt.trim()}` : ''}`,
    );
  }
  if (draft.includeUseCase) {
    detailLines.push(
      `- 用例图切图列：${draft.useCaseGroupByHeader}｜参考字段：${draft.useCaseReferenceFields.join('、') || '全行字段'}${draft.useCasePrompt.trim() ? `｜自定义要求：${draft.useCasePrompt.trim()}` : ''}`,
    );
  }
  if (draft.includeSequence) {
    detailLines.push(
      `- 时序图切图列：${draft.sequenceGroupByHeader}｜参考字段：${draft.sequenceReferenceFields.join('、') || '全行字段'}${draft.sequencePrompt.trim() ? `｜自定义要求：${draft.sequencePrompt.trim()}` : ''}`,
    );
  }
  detailLines.push(
    `- 角色列：${draft.actorField}｜生成张数：${normalizedMax === 0 ? '全量生成（不限张数）' : `最多 ${normalizedMax} 张`}`,
  );
  detailLines.push(
    `- 嵌入需求文档：${
      payload.embedIntoRequirementDoc
        ? insertTarget
          ? `是（架构图插入目标章节：${insertTarget}）`
          : `是（架构图位置：${insertModeForBackend}）`
        : '否（仅生成审图卡片）'
    }`,
  );

  const visibleText = `已确认架构图与 UML 制图配置：\n${detailLines.join('\n')}`;
  const hiddenContext =
    `用户已在前端表单确认架构图与 UML 制图参数，请直接按以下精确配置调用 pic_plan_tasks 并立即开始生成（无需再次确认）：\n` +
    `\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``;

  submittedCardIds.value[card.id] = true;
  await sendPromptTurn(visibleText, [], hiddenContext);
}

async function handleOptionItemClick(opt: InteractiveOptionItem) {
  if (isStreaming.value || isUploading.value) return;
  const action = opt.action || 'send-reply';
  if (action === 'upload-excel') {
    triggerFileSelect(
      '.xlsx,.xls',
      opt.replyText || '我已重新上传数据源 Excel，请先探查该表表头并重新展示配置表单供我确认（先不要直接生成）',
    );
    return;
  }
  if (action === 'upload-docx') {
    triggerFileSelect('.docx', opt.replyText || '我已上传 Word 模板文件，请先展示需求文档配置表单供我确认参数（先不要直接生成）');
    return;
  }
  if (action === 'attach-sample-docx') {
    await handleAttachSampleDocx(opt.replyText || '我已载入系统内置标准 Word 模板，请先展示需求文档配置表单供我确认参数（先不要直接生成）');
    return;
  }
  await sendPromptTurn(opt.replyText || opt.label, []);
}

function removePendingAttachment(id: string) {
  pendingAttachments.value = pendingAttachments.value.filter((a) => a.id !== id);
}

function toggleTrace(msgId: string) {
  expandedTraces.value[msgId] = !isTraceExpanded(msgId);
}

function isTraceExpanded(msgId: string, msgStatus?: string): boolean {
  if (msgId in expandedTraces.value) return expandedTraces.value[msgId];
  return msgStatus === 'streaming';
}

function getActiveBatchProgress(msg: ChatMessageRecord): TraceProgressInfo | null {
  if (msg.role !== 'assistant' || msg.status !== 'streaming' || !msg.traces?.length) return null;
  for (let i = msg.traces.length - 1; i >= 0; i--) {
    const tr = msg.traces[i];
    if (tr.status === 'running' && tr.progress) {
      return tr.progress;
    }
  }
  return null;
}

function getActiveRunningTrace(msg: ChatMessageRecord): TraceEventItem | null {
  if (msg.role !== 'assistant' || msg.status !== 'streaming' || !msg.traces?.length) return null;
  for (let i = msg.traces.length - 1; i >= 0; i--) {
    const tr = msg.traces[i];
    if (tr.status === 'running') return tr;
  }
  return null;
}

function applyQuickPrompt(prompt: string, autoSend = false) {
  if (autoSend) {
    if (isStreaming.value || isUploading.value) return;
    sendPromptTurn(prompt, []);
  } else {
    inputText.value = prompt;
    textareaEl.value?.focus();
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
  textareaEl.value?.focus();
}

function askDiagramRevision(d: DiagramArtifactEntry) {
  inputText.value = `请修改图表 [${d.diagramId}]《${d.title}》：`;
  textareaEl.value?.focus();
}

function toggleDiagramCode(diagramKey: string) {
  showCodeForDiagram.value[diagramKey] = !showCodeForDiagram.value[diagramKey];
}

// Diagram bundle pagination & search (prevents DOM lag when rendering 50-500+ diagrams)
interface DiagramViewFilterState {
  kind: 'ALL' | 'ARCHITECTURE' | 'USE_CASE' | 'SEQUENCE';
  keyword: string;
  page: number;
  pageSize: number;
  loadingAll?: boolean;
}
const diagramFilterStates = ref<Record<string, DiagramViewFilterState>>({});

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
  const items = art.diagramStats?.items || [];
  const st = getDiagramFilterState(art.id);
  const kw = st.keyword.trim().toLowerCase();
  return items.filter((d) => {
    if (st.kind !== 'ALL' && d.kind !== st.kind) return false;
    if (kw && !`${d.title} ${d.diagramId} ${(d.titlePath || []).join('/')}`.toLowerCase().includes(kw)) return false;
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
  if (!currentConv.value || !art.diagramStats) return;
  const st = getDiagramFilterState(art.id);
  if (st.loadingAll) return;
  st.loadingAll = true;
  try {
    const res = await studioApi.previewArtifact(currentConv.value.id, art.id);
    const full = (res as any)?.diagramPreview;
    if (full && Array.isArray(full.items)) {
      art.diagramStats = full;
    }
  } catch (err) {
    alert(`加载全部图表失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    st.loadingAll = false;
  }
}

async function handleSend() {
  if (isStreaming.value || isUploading.value) return;
  const text = inputText.value.trim();
  if (!text && pendingAttachments.value.length === 0 && selectedComposerSkills.value.length === 0) return;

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
    openModelModal();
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
          expandedTraces.value[assistantMessage.id] = true;
          scrollToBottom(true);
        }
        loadConversations();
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
        if (isViewingThisConv() && currentConv.value && !currentConv.value.artifacts.some((a) => a.id === artifact.id)) {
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
          expandedTraces.value[assistantMessage.id] = false;
        }
        if (isViewingThisConv() && currentConv.value) {
          currentConv.value.totalTokenUsage = totalTokenUsage;
          scrollToBottom(true);
        }
        if (backgroundPollConvId === convId) stopBackgroundPoll();
        loadConversations();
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

function handleKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    handleSend();
  } else if (ev.key === 'Backspace' && !inputText.value && selectedComposerSkills.value.length > 0) {
    selectedComposerSkills.value.pop();
  }
}

// Model Config Modal handlers
function openModelModal(profile?: ModelProfileDto) {
  modelTestStatus.value = '';
  if (profile) {
    editingModel.value = {
      id: profile.id,
      name: profile.name,
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      modelId: profile.modelId,
      isDefault: Boolean(profile.isDefault),
    };
  } else {
    const cur = models.value.find((m) => m.id === selectedModelId.value) || models.value[0];
    if (cur) {
      editingModel.value = {
        id: cur.id,
        name: cur.name,
        baseUrl: cur.baseUrl,
        apiKey: cur.apiKey,
        modelId: cur.modelId,
        isDefault: Boolean(cur.isDefault),
      };
    } else {
      resetNewModelForm();
    }
  }
  showModelModal.value = true;
}

function resetNewModelForm() {
  modelTestStatus.value = '';
  editingModel.value = {
    id: undefined,
    name: '',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    modelId: 'deepseek-chat',
    isDefault: models.value.length === 0,
  };
}

async function handleSaveModel() {
  try {
    const res = await studioApi.saveModel(editingModel.value);
    await studioApi.updateSettings(opencodeUrlInput.value);
    await loadModels();
    selectedModelId.value = res.model.id;
    editingModel.value.id = res.model.id;
    modelTestStatus.value = '模型配置已保存';
    refreshHealth();
  } catch (err) {
    modelTestStatus.value = `保存失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

async function handleDeleteModel(id: string) {
  try {
    await studioApi.deleteModel(id);
    await loadModels();
    resetNewModelForm();
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
  }
}

async function handleTestModel() {
  modelTesting.value = true;
  modelTestStatus.value = '正在测试模型连通性...';
  try {
    const res = await studioApi.testModel({
      id: editingModel.value.id,
      baseUrl: editingModel.value.baseUrl,
      apiKey: editingModel.value.apiKey,
      modelId: editingModel.value.modelId,
    });
    if (res.ok) {
      if (res.supportsTools) {
        modelTestStatus.value = `连通正常 (${res.latencyMs} ms) · 已验证支持 Function Calling 工具调用`;
      } else {
        modelTestStatus.value = `基础对话连通 (${res.latencyMs} ms)，但工具调用检测异常：${res.toolsWarning || '可能不支持 Function Calling'}`;
      }
    } else {
      modelTestStatus.value = `连通失败 (${res.latencyMs} ms): ${res.error}`;
    }
  } catch (err) {
    modelTestStatus.value = `请求异常: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    modelTesting.value = false;
  }
}

async function openArtifactPreview(artifact: GeneratedArtifact) {
  if (!currentConv.value) return;
  showPreviewModal.value = true;
  previewLoading.value = true;
  previewFilter.value = '';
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
  document.addEventListener('click', handleGlobalDocClick);
  await Promise.all([loadModels(), loadConversations(), loadSkills(), refreshHealth()]);
  if (conversations.value.length > 0) {
    await selectConversation(conversations.value[0].id);
  } else {
    await handleNewConversation();
  }
});

onUnmounted(() => {
  document.removeEventListener('click', handleGlobalDocClick);
  stopBackgroundPoll();
});
</script>

<template>
  <div class="studio-layout">
    <!-- Left Sidebar (Antigravity / Claude Minimal Light Style) -->
    <aside class="sidebar" :class="{ collapsed: sidebarCollapsed }">
      <div class="sidebar-top">
        <div class="sidebar-brand">
          <div class="brand-mark" aria-hidden="true">S</div>
          <span class="brand-name">SFPM</span>
          <span class="brand-tag">Studio</span>
        </div>
        <button
          type="button"
          class="icon-btn"
          title="收起侧栏"
          @click="toggleSidebar"
        >
          <SvgIcon name="panel-left" :size="16" />
        </button>
      </div>

      <button type="button" class="new-chat-btn" @click="handleNewConversation">
        <SvgIcon name="plus" :size="15" />
        <span>新建会话</span>
      </button>

      <div class="sidebar-workspace-nav">
        <button
          type="button"
          class="sidebar-nav-btn"
          :class="{ active: activeMainView === 'skills' }"
          @click="openSkillsView"
        >
          <span class="sidebar-nav-left">
            <SvgIcon name="book" :size="15" />
            <span>技能库</span>
          </span>
          <span class="sidebar-nav-badge tabular" title="当前已启用技能数">
            {{ enabledSkillsCount }}
          </span>
        </button>
      </div>

      <div class="sidebar-search-wrap">
        <SvgIcon name="search" :size="14" class="sidebar-search-icon" />
        <input
          v-model="convSearchQuery"
          type="text"
          class="sidebar-search-input"
          placeholder="搜索会话..."
        />
        <button
          v-if="convSearchQuery"
          type="button"
          class="sidebar-search-clear"
          title="清空搜索"
          @click="convSearchQuery = ''"
        >
          <SvgIcon name="x" :size="13" />
        </button>
      </div>

      <div class="sidebar-section-label">会话列表</div>

      <div class="conv-list">
        <div
          v-for="c in filteredConversations"
          :key="c.id"
          class="conv-item"
          :class="{ active: currentConv?.id === c.id, pinned: c.pinned }"
          :title="getConversationTooltip(c)"
          @click="selectConversation(c.id)"
        >
          <input
            v-if="renamingConvId === c.id"
            v-model="renameDraft"
            type="text"
            class="conv-rename-input"
            maxlength="120"
            @click.stop
            @keydown.enter.prevent="commitSidebarRename(c.id)"
            @keydown.esc.prevent="cancelSidebarRename"
            @blur="commitSidebarRename(c.id)"
          />
          <template v-else>
            <div
              class="conv-item-left"
              @dblclick.stop="startSidebarRename(c, $event)"
            >
              <SvgIcon v-if="c.pinned" name="pin" :size="12" class="conv-pin-icon" />
              <span class="conv-item-title">{{ c.title }}</span>
            </div>

            <div class="conv-item-right">
              <span
                v-if="c.stages && (c.stages.cosmic || c.stages.reqDoc || c.stages.diagrams)"
                class="stage-dots"
                aria-hidden="true"
              >
                <span v-if="c.stages.cosmic" class="stage-dot dot-cosmic" title="COSMIC"></span>
                <span v-if="c.stages.reqDoc" class="stage-dot dot-req" title="需求文档"></span>
                <span v-if="c.stages.diagrams" class="stage-dot dot-diag" title="架构图/UML"></span>
              </span>
              <span v-if="c.isRunning || streamingConvIds[c.id]" class="conv-running-tag">
                <span class="live-dot"></span>
              </span>
              <span v-else class="conv-item-time">{{ formatRelativeTime(c.updatedAt) }}</span>
            </div>
          </template>

          <div class="conv-item-actions" @click.stop>
            <button
              type="button"
              class="conv-act-btn"
              :class="{ 'pin-active': c.pinned }"
              :title="c.pinned ? '取消置顶' : '置顶会话'"
              @click="togglePinConversation(c, $event)"
            >
              <SvgIcon name="pin" :size="13" />
            </button>
            <button
              type="button"
              class="conv-act-btn"
              title="重命名会话"
              @click="startSidebarRename(c, $event)"
            >
              <SvgIcon name="pencil" :size="13" />
            </button>
            <button
              type="button"
              class="conv-act-btn danger"
              title="删除对话"
              @click="handleDeleteConversation(c.id, $event)"
            >
              <SvgIcon name="trash" :size="13" />
            </button>
          </div>
        </div>

        <div v-if="filteredConversations.length === 0" class="sidebar-empty-hint">
          {{ convSearchQuery ? '没有匹配的会话' : '暂无会话' }}
        </div>
      </div>

      <div class="sidebar-footer">
        <div
          class="sidebar-foot-row"
          :title="`累计输入 ${(globalTokenUsage.promptTokens || 0).toLocaleString()} · 输出 ${(globalTokenUsage.completionTokens || 0).toLocaleString()} · 共 ${globalTokenUsage.requestCount || 0} 次请求`"
          @click="currentConv && (showTokenModal = true)"
        >
          <span class="foot-left">
            <SvgIcon name="activity" :size="14" />
            <span>累计用量</span>
          </span>
          <span class="foot-right tabular">{{ formatCompactTokens(globalTokenUsage.totalTokens) }}</span>
        </div>

        <div class="sidebar-foot-row" @click="showRuntimeModal = true">
          <span class="foot-left">
            <span
              class="status-dot"
              :class="health?.opencode?.healthy ? 'online' : 'offline'"
            ></span>
            <span>
              OpenCode {{ health?.opencode?.healthy ? `v${health?.opencode?.version || ''}` : '未连接' }}
            </span>
          </span>
          <span class="foot-right">
            <span>7 Agents</span>
            <SvgIcon name="chevron-right" :size="13" />
          </span>
        </div>
      </div>
    </aside>

    <!-- Main Workspace (Chat or WorkBuddy-Style Skills Center) -->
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
      <header class="topbar">
        <div class="topbar-left">
          <button
            v-if="sidebarCollapsed"
            type="button"
            class="icon-btn"
            title="展开左侧会话栏"
            @click="toggleSidebar"
          >
            <SvgIcon name="panel-left" :size="16" />
          </button>

          <div class="conv-heading-wrap">
            <input
              v-if="editingTopTitle"
              v-model="topTitleDraft"
              type="text"
              class="topbar-rename-input"
              maxlength="120"
              @keydown.enter.prevent="commitTopTitleRename"
              @keydown.esc.prevent="cancelTopTitleRename"
              @blur="commitTopTitleRename"
            />
            <template v-else>
              <div
                class="conv-heading editable"
                title="双击重命名当前会话"
                @dblclick="startTopTitleRename"
              >
                {{ currentConv?.title || '新会话' }}
              </div>
              <button
                v-if="currentConv"
                type="button"
                class="topbar-edit-btn"
                title="重命名当前会话"
                @click="startTopTitleRename"
              >
                <SvgIcon name="pencil" :size="13" />
              </button>
            </template>
          </div>
        </div>

        <div class="topbar-right">
          <button
            v-if="currentConv"
            type="button"
            class="topbar-pill-btn tabular"
            :title="`本对话 Token 明细 · 输入 ${(currentConv.totalTokenUsage?.promptTokens || 0).toLocaleString()} · 输出 ${(currentConv.totalTokenUsage?.completionTokens || 0).toLocaleString()} · ${currentConv.totalTokenUsage?.requestCount || 0} 次调用`"
            @click="showTokenModal = true"
          >
            <SvgIcon name="activity" :size="14" />
            <span>{{ formatCompactTokens(currentConv.totalTokenUsage?.totalTokens) }} tokens</span>
          </button>

          <button
            type="button"
            class="topbar-pill-btn"
            title="查看本会话已上传的文件与各阶段产出物"
            @click="openAssetsDrawer"
          >
            <SvgIcon name="folder" :size="14" />
            <span>资产</span>
            <span v-if="totalSessionAssetsCount > 0" class="count-pill tabular">{{ totalSessionAssetsCount }}</span>
          </button>

          <button
            type="button"
            class="icon-btn"
            title="模型与服务配置"
            @click="openModelModal()"
          >
            <SvgIcon name="settings" :size="16" />
          </button>
        </div>
      </header>

      <!-- Messages Scroll -->
      <div ref="chatScrollEl" class="chat-scroll" @scroll="handleChatScroll">
        <div class="chat-container" :class="{ 'is-empty': !currentConv?.messages?.length }">
          <!-- Minimalist Empty Welcome State -->
          <div v-if="!currentConv?.messages?.length" class="welcome-stage">
            <h1 class="welcome-title">准备开始哪项需求交付？</h1>
            <p class="welcome-desc">
              上传 Excel 需求清单或 Word 模板，在同一会话内完成 COSMIC 度量、需求文档与架构图交付。
            </p>

            <div class="welcome-entry-grid">
              <button
                type="button"
                class="welcome-entry-card"
                @click="triggerFileSelect('.xlsx,.xls')"
              >
                <div class="entry-icon-wrap">
                  <SvgIcon name="table" :size="18" />
                </div>
                <div class="entry-title">COSMIC 功能点度量</div>
                <div class="entry-sub">上传需求 Excel，自动拆解功能过程与 CFP 点数</div>
              </button>

              <button
                type="button"
                class="welcome-entry-card"
                @click="
                  triggerFileSelect(
                    '.xlsx,.xls,.docx',
                    '我想生成软件需求规格说明书，请帮我检查已上传文件并推荐生成字段与配置',
                  )
                "
              >
                <div class="entry-icon-wrap">
                  <SvgIcon name="file-text" :size="18" />
                </div>
                <div class="entry-title">需求规格说明书</div>
                <div class="entry-sub">自定义 Word 模板保真套打，支持 Doc1 / Doc2</div>
              </button>

              <button
                type="button"
                class="welcome-entry-card"
                @click="
                  triggerFileSelect(
                    '.xlsx,.xls',
                    '我想基于上传的 Excel 生成系统功能架构图、用例图和时序图，请帮我确认生成配置',
                  )
                "
              >
                <div class="entry-icon-wrap">
                  <SvgIcon name="network" :size="18" />
                </div>
                <div class="entry-title">架构图与 UML 制图</div>
                <div class="entry-sub">批量生成架构图、用例图与标准 UML 2.5 时序图</div>
              </button>
            </div>

            <button type="button" class="welcome-sample-link" @click="handleAttachSampleExcel">
              <SvgIcon name="sparkle" :size="14" />
              <span>载入标准 14 列示例 Excel 体验全链路</span>
            </button>
          </div>

          <!-- Conversation Messages -->
          <div
            v-for="msg in currentConv?.messages || []"
            :key="msg.id"
            class="msg-row"
            :class="msg.role"
          >
            <div class="msg-bubble">
              <div v-if="msg.role === 'assistant'" class="msg-header">
                <span class="msg-author">
                  <span class="author-mark" aria-hidden="true">S</span>
                  <strong>SFPM</strong>
                  <span v-if="msg.modelDisplayName" class="author-model">{{ msg.modelDisplayName }}</span>
                </span>
                <span class="msg-status-meta">
                  <span v-if="msg.status === 'streaming'" class="streaming-badge">
                    <span class="live-dot"></span>
                    <span>编排与生成中</span>
                  </span>
                </span>
              </div>

              <!-- User Selected Skills & Attachments -->
              <div v-if="msg.selectedSkills?.length" class="user-selected-skills">
                <div
                  v-for="sk in msg.selectedSkills"
                  :key="sk.slug"
                  class="msg-skill-chip"
                  :title="sk.slug"
                >
                  <SvgIcon name="skill-wand" :size="13" />
                  <span>{{ sk.displayName }}</span>
                </div>
              </div>

              <div v-if="msg.attachments?.length" class="user-attachments">
                <div v-for="att in msg.attachments" :key="att.id" class="file-chip">
                  <SvgIcon :name="att.fileKind === 'docx-template' ? 'file-text' : 'table'" :size="13" />
                  <span>{{ att.originalName }}</span>
                  <span class="file-chip-size">{{ formatBytes(att.sizeBytes) }}</span>
                </div>
              </div>

              <!-- OpenCode Agent & MCP Tool Orchestration Trace -->
              <div v-if="msg.role === 'assistant' && msg.traces?.length" class="trace-panel">
                <div class="trace-summary" @click="toggleTrace(msg.id)">
                  <span class="trace-summary-left">
                    <SvgIcon name="terminal" :size="13" />
                    <span>
                      执行步骤（{{ msg.traces.length }} 步
                      <template v-if="msg.traces.some((t) => t.kind === 'subagent')">
                        · {{ msg.traces.filter((t) => t.kind === 'subagent').length }} 次子任务
                      </template>
                      ）
                    </span>
                  </span>
                  <span class="trace-toggle-text">
                    <span>{{ isTraceExpanded(msg.id, msg.status) ? '收起' : '展开' }}</span>
                    <SvgIcon :name="isTraceExpanded(msg.id, msg.status) ? 'chevron-up' : 'chevron-down'" :size="13" />
                  </span>
                </div>

                <div v-if="isTraceExpanded(msg.id, msg.status)" class="trace-list">
                  <div
                    v-for="tr in msg.traces"
                    :key="tr.id"
                    class="trace-item"
                    :class="tr.status"
                  >
                    <div class="trace-item-head">
                      <span class="trace-item-title">
                        <SvgIcon v-if="tr.status === 'running'" name="loader" :size="13" class="spin" />
                        <SvgIcon v-else-if="tr.status === 'completed'" name="check-circle" :size="13" class="icon-ok" />
                        <SvgIcon v-else name="x-circle" :size="13" class="icon-err" />
                        <span>{{ tr.title }}</span>
                      </span>
                      <span v-if="tr.finishedAt" class="trace-duration tabular">
                        {{ ((tr.finishedAt - tr.startedAt) / 1000).toFixed(1) }}s
                      </span>
                    </div>
                    <div v-if="tr.inputPreview" class="trace-item-detail">
                      入参: {{ tr.inputPreview }}
                    </div>
                    <div v-if="tr.outputPreview" class="trace-item-detail">
                      返回: {{ tr.outputPreview }}
                    </div>
                  </div>
                </div>
              </div>

              <!-- Message Content -->
              <div v-if="msg.role === 'user'" class="user-msg-text">{{ msg.content }}</div>
              <div
                v-else
                class="markdown-body"
                v-html="renderMarkdown(msg.content || (msg.status === 'streaming' ? '正在调度工具与处理中…' : ''))"
              ></div>

              <!-- Live Batch Generation Progress Bar -->
              <div v-if="getActiveBatchProgress(msg)" class="live-progress-card">
                <div class="live-progress-head">
                  <span class="live-progress-title">
                    <SvgIcon name="loader" :size="14" class="spin" />
                    <span>
                      {{
                        getActiveBatchProgress(msg)!.phase.startsWith('retry_round_')
                          ? `${getActiveBatchProgress(msg)!.taskTitle || 'COSMIC 并发批量生成'}失败重试中`
                          : `${getActiveBatchProgress(msg)!.taskTitle || 'COSMIC 并发批量生成'}中`
                      }}
                    </span>
                  </span>
                  <span class="live-progress-pct tabular">
                    {{
                      Math.max(
                        getActiveBatchProgress(msg)!.completedPercent,
                        getActiveBatchProgress(msg)!.streamingPercent,
                      )
                    }}% · {{ getActiveBatchProgress(msg)!.elapsedSec }}s
                  </span>
                </div>
                <div class="live-progress-track">
                  <div
                    class="live-progress-bar-stream"
                    :style="{ width: Math.max(4, getActiveBatchProgress(msg)!.streamingPercent) + '%' }"
                  ></div>
                  <div
                    class="live-progress-bar-done"
                    :style="{ width: getActiveBatchProgress(msg)!.completedPercent + '%' }"
                  ></div>
                </div>
                <div class="live-progress-meta tabular">
                  <span>
                    已校验
                    <strong>{{ getActiveBatchProgress(msg)!.completedRows }}/{{ getActiveBatchProgress(msg)!.totalRows }}</strong>
                    {{ getActiveBatchProgress(msg)!.unitLabel || '行' }}
                  </span>
                  <span v-if="getActiveBatchProgress(msg)!.streamingRows > getActiveBatchProgress(msg)!.completedRows">
                    流式接收
                    <strong>{{ getActiveBatchProgress(msg)!.streamingRows }}/{{ getActiveBatchProgress(msg)!.totalRows }}</strong>
                    {{ getActiveBatchProgress(msg)!.unitLabel || '行' }}
                  </span>
                  <span v-if="(getActiveBatchProgress(msg)!.unitLabel || '行') === '行'">
                    批次
                    <strong>{{ getActiveBatchProgress(msg)!.completedBatches }}/{{ getActiveBatchProgress(msg)!.totalBatches }}</strong>
                  </span>
                  <span v-if="getActiveBatchProgress(msg)!.inFlightBatches > 0">
                    并发 <strong>{{ getActiveBatchProgress(msg)!.inFlightBatches }}</strong> 路
                  </span>
                  <span v-if="getActiveBatchProgress(msg)!.streamingChars > 0">
                    已输出 <strong>{{ getActiveBatchProgress(msg)!.streamingChars.toLocaleString() }}</strong> 字
                  </span>
                  <span v-if="getActiveBatchProgress(msg)!.cacheHitRows > 0">
                    缓存命中 <strong>{{ getActiveBatchProgress(msg)!.cacheHitRows }}</strong> {{ getActiveBatchProgress(msg)!.unitLabel || '行' }}
                  </span>
                </div>
                <div v-if="getActiveBatchProgress(msg)!.note" class="live-progress-note">
                  {{ getActiveBatchProgress(msg)!.note }}
                </div>
              </div>
              <div
                v-else-if="msg.role === 'assistant' && msg.status === 'streaming' && getActiveRunningTrace(msg)"
                class="live-running-hint"
              >
                <SvgIcon name="loader" :size="13" class="spin" />
                <span>正在执行：{{ getActiveRunningTrace(msg)!.title }}</span>
              </div>

              <div
                v-if="msg.error && msg.status === 'error'"
                class="msg-error-banner"
              >
                <SvgIcon name="alert" :size="14" />
                <span>{{ msg.error }}</span>
              </div>

              <!-- Interactive Option Confirmation Card -->
              <div v-if="msg.optionCard" class="option-card">
                <div class="option-card-title">
                  <SvgIcon name="sliders" :size="14" />
                  <span>{{ msg.optionCard.title }}</span>
                </div>
                <div v-if="msg.optionCard.description" class="option-card-desc">
                  {{ msg.optionCard.description }}
                </div>

                <!-- Inline Visual Requirement Doc Config Form -->
                <div v-if="msg.optionCard.reqDocForm" class="reqform-box">
                  <div
                    v-if="isStaleConfigCard(msg.optionCard.id, 'reqDocForm')"
                    class="stale-inline-hint"
                  >
                    提示：这是较早的历史配置表单，对话下方已有更新的配置卡片，建议优先在最新表单中操作。
                  </div>
                  <div class="reqform-meta-bar">
                    <span class="reqform-badge">
                      <SvgIcon name="table" :size="13" />
                      <span>数据源：<strong>{{ msg.optionCard.reqDocForm.excelFileName }}</strong>
                      <template v-if="msg.optionCard.reqDocForm.isFromSessionCosmic">
                        （本会话 COSMIC v{{ msg.optionCard.reqDocForm.sourceCosmicVersion }}）
                      </template>
                      · {{ msg.optionCard.reqDocForm.totalRows }} 行</span>
                    </span>
                    <span class="reqform-badge">
                      <SvgIcon name="file-text" :size="13" />
                      <span>模板：
                      <strong v-if="msg.optionCard.reqDocForm.hasUploadedTemplate && !getReqFormDraft(msg.optionCard).useBuiltinTemplate">
                        {{
                          msg.optionCard.reqDocForm.selectedTemplatePath
                            ? cleanDisplayFileName(msg.optionCard.reqDocForm.selectedTemplatePath)
                            : '已上传模板'
                        }}
                      </strong>
                      <strong v-else>系统内置标准模板</strong></span>
                      <button
                        type="button"
                        class="reqform-link-btn"
                        :disabled="isStreaming"
                        @click="triggerFileSelect('.docx', '')"
                      >
                        {{ msg.optionCard.reqDocForm.hasUploadedTemplate ? '更换模板' : '上传自定义模板' }}
                      </button>
                      <button
                        v-if="msg.optionCard.reqDocForm.hasUploadedTemplate"
                        type="button"
                        class="reqform-link-btn"
                        :disabled="isStreaming"
                        @click="getReqFormDraft(msg.optionCard).useBuiltinTemplate = !getReqFormDraft(msg.optionCard).useBuiltinTemplate"
                      >
                        {{ getReqFormDraft(msg.optionCard).useBuiltinTemplate ? '改用已上传模板' : '改用内置模板' }}
                      </button>
                    </span>
                  </div>

                  <!-- Doc Mode Toggle -->
                  <div class="reqform-section">
                    <div class="reqform-label">文档生成模式</div>
                    <div class="reqform-mode-row">
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getReqFormDraft(msg.optionCard).docMode === 'doc1' }"
                        @click="getReqFormDraft(msg.optionCard).docMode = 'doc1'"
                      >
                        Doc1（章节业务综述 + 末级明细表）
                      </button>
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getReqFormDraft(msg.optionCard).docMode === 'doc2' }"
                        @click="getReqFormDraft(msg.optionCard).docMode = 'doc2'"
                      >
                        Doc2（规约必填要素重写模式）
                      </button>
                    </div>
                  </div>

                  <!-- Title Levels & Per-Level Independent Generation Switches -->
                  <div class="reqform-section">
                    <div class="reqform-label">标题字段与各级「启动生成模块」开关（至少保留 1 级）</div>
                    <div
                      v-for="(lv, lvIdx) in getReqFormDraft(msg.optionCard).levels"
                      :key="lvIdx"
                      class="reqform-level-group"
                    >
                      <div class="reqform-level-head">
                        <span class="reqform-level-tag">{{ lvIdx + 1 }}级标题</span>
                        <select v-model="lv.header" class="reqform-select">
                          <option
                            v-for="h in msg.optionCard.reqDocForm.allHeaders"
                            :key="h"
                            :value="h"
                          >
                            {{ h }}
                          </option>
                        </select>
                        <button
                          type="button"
                          class="reqform-del-btn"
                          :disabled="getReqFormDraft(msg.optionCard).levels.length <= 1"
                          title="删除该标题级别"
                          @click="removeReqFormLevel(msg.optionCard, lvIdx)"
                        >
                          <SvgIcon name="trash" :size="13" />
                        </button>
                      </div>

                      <div class="reqform-toggle-card" :class="{ enabled: lv.enabled }">
                        <div class="reqform-toggle-row" @click="lv.enabled = !lv.enabled">
                          <span class="reqform-toggle-title">
                            {{ lvIdx + 1 }}级标题「{{ lv.header }}」启动生成模块
                          </span>
                          <span class="reqform-switch" :class="{ on: lv.enabled }">
                            <span class="reqform-switch-label">{{ lv.enabled ? '开' : '关' }}</span>
                            <span class="reqform-switch-dot"></span>
                          </span>
                        </div>

                        <div v-if="lv.enabled" class="reqform-toggle-body">
                          <div class="reqform-hint">
                            摘要部分生成所需依据（点击多选，用于生成该级【功能描述】）：
                          </div>
                          <div class="reqform-chip-wrap">
                            <button
                              v-for="col in getReqFormRemainingHeaders(msg.optionCard.reqDocForm, getReqFormDraft(msg.optionCard))"
                              :key="col"
                              type="button"
                              class="reqform-chip"
                              :class="{ active: lv.generateHeaders.includes(col) }"
                              @click="toggleChipInList(lv.generateHeaders, col)"
                            >
                              {{ col }}
                            </button>
                          </div>
                          <div class="reqform-wordcount-row">
                            <label>功能描述字数（约）：</label>
                            <input
                              v-model.number="lv.wordCount"
                              type="number"
                              min="80"
                              max="1200"
                              step="10"
                              class="reqform-num-input"
                            />
                            <span style="font-size: 12px; color: #64748b">字（范围 80-1200）</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      class="btn btn-sm"
                      style="margin-top: 4px"
                      :disabled="getReqFormRemainingHeaders(msg.optionCard.reqDocForm, getReqFormDraft(msg.optionCard)).length === 0"
                      @click="addReqFormLevel(msg.optionCard)"
                    >
                      + 添加标题级别
                    </button>
                  </div>

                  <!-- Display Columns for Leaf Level (Doc1) -->
                  <div v-if="getReqFormDraft(msg.optionCard).docMode === 'doc1'" class="reqform-section">
                    <div class="reqform-label">生成文档内容部分（可选，按最小标题级在 Word 表格中展示字段）</div>
                    <div class="reqform-chip-wrap">
                      <button
                        v-for="col in getReqFormRemainingHeaders(msg.optionCard.reqDocForm, getReqFormDraft(msg.optionCard))"
                        :key="col"
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getReqFormDraft(msg.optionCard).displayHeaders.includes(col) }"
                        @click="toggleChipInList(getReqFormDraft(msg.optionCard).displayHeaders, col)"
                      >
                        {{ col }}
                      </button>
                    </div>
                  </div>

                  <!-- Word Outline & Heading Formatting Controls (aligns with native template / existing doc insertion) -->
                  <div class="reqform-section">
                    <div class="reqform-label">Word 标题排版选项（上传模板时默认原包保真，可自由调节）</div>
                    <div class="reqform-chip-wrap" style="align-items: center; gap: 8px">
                      <button
                        v-for="lv in [1, 2, 3] as const"
                        :key="lv"
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getReqFormDraft(msg.optionCard).startHeadingLevel === lv }"
                        @click="getReqFormDraft(msg.optionCard).startHeadingLevel = lv"
                      >
                        从 {{ lv }} 级标题起步{{ lv === 2 ? '（适配并入大文档）' : '' }}
                      </button>
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getReqFormDraft(msg.optionCard).autoNumberHeadings }"
                        @click="getReqFormDraft(msg.optionCard).autoNumberHeadings = !getReqFormDraft(msg.optionCard).autoNumberHeadings"
                      >
                        标题自动编号 (1 / 1.1)：{{ getReqFormDraft(msg.optionCard).autoNumberHeadings ? '开' : '关' }}
                      </button>
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getReqFormDraft(msg.optionCard).includeDocumentTitle }"
                        @click="getReqFormDraft(msg.optionCard).includeDocumentTitle = !getReqFormDraft(msg.optionCard).includeDocumentTitle"
                      >
                        顶部文档大标题：{{ getReqFormDraft(msg.optionCard).includeDocumentTitle ? '开' : '关' }}
                      </button>
                    </div>
                  </div>

                  <!-- Optional Embed Existing Diagrams Toggle (only shown when session already has diagrams, default OFF) -->
                  <div
                    v-if="(msg.optionCard.reqDocForm.activeDiagramCount || 0) > 0"
                    class="reqform-toggle-card"
                    :class="{ enabled: getReqFormDraft(msg.optionCard).includeDiagrams }"
                  >
                    <div
                      class="reqform-toggle-row"
                      @click="getReqFormDraft(msg.optionCard).includeDiagrams = !getReqFormDraft(msg.optionCard).includeDiagrams"
                    >
                      <span class="reqform-toggle-title">
                        同时嵌入本会话已有的 {{ msg.optionCard.reqDocForm.activeDiagramCount }} 张架构图/UML（默认关，导出纯需求文档）
                      </span>
                      <span
                        class="reqform-switch"
                        :class="{ on: getReqFormDraft(msg.optionCard).includeDiagrams }"
                      >
                        <span class="reqform-switch-label">
                          {{ getReqFormDraft(msg.optionCard).includeDiagrams ? '开' : '关' }}
                        </span>
                        <span class="reqform-switch-dot"></span>
                      </span>
                    </div>
                  </div>

                  <div class="reqform-submit-row">
                    <button
                      type="button"
                      class="btn btn-primary"
                      :disabled="isStreaming || isUploading"
                      @click="submitReqDocConfigForm(msg.optionCard)"
                    >
                      <SvgIcon :name="submittedCardIds[msg.optionCard.id] ? 'check' : 'arrow-right'" :size="14" />
                      <span>
                        {{
                          submittedCardIds[msg.optionCard.id]
                            ? '已提交此配置（调整后可再次生成）'
                            : '按以上配置立即生成需求文档'
                        }}
                      </span>
                    </button>
                  </div>
                </div>

                <!-- Inline Visual Architecture & UML Diagram Config Form -->
                <div v-if="msg.optionCard.diagramForm" class="reqform-box">
                  <div
                    v-if="isStaleConfigCard(msg.optionCard.id, 'diagramForm')"
                    class="stale-inline-hint"
                  >
                    提示：这是较早的历史画图配置表单，对话下方已有更新的配置卡片，建议优先在最新表单中操作。
                  </div>
                  <div class="reqform-meta-bar">
                    <span class="reqform-badge">
                      <SvgIcon name="table" :size="13" />
                      <span>数据源：<strong>{{ msg.optionCard.diagramForm.excelFileName }}</strong>
                      <template v-if="msg.optionCard.diagramForm.isFromSessionCosmic">
                        （本会话 COSMIC v{{ msg.optionCard.diagramForm.sourceCosmicVersion }}）
                      </template>
                      · {{ msg.optionCard.diagramForm.totalRows }} 行</span>
                    </span>
                    <span v-if="msg.optionCard.diagramForm.hasRequirementDoc" class="reqform-badge">
                      <SvgIcon name="file-text" :size="13" />
                      <span>已检测到需求文档：<strong>{{ msg.optionCard.diagramForm.latestRequirementDocName }}</strong></span>
                    </span>
                  </div>

                  <!-- Diagram Kinds Multi-Select -->
                  <div class="reqform-section">
                    <div class="reqform-label">选择要生成的图表类型（可多选，至少选 1 项）</div>
                    <div class="reqform-chip-wrap">
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFormDraft(msg.optionCard).includeArchitecture }"
                        @click="getDiagramFormDraft(msg.optionCard).includeArchitecture = !getDiagramFormDraft(msg.optionCard).includeArchitecture"
                      >
                        <SvgIcon v-if="getDiagramFormDraft(msg.optionCard).includeArchitecture" name="check" :size="12" />
                        <span>系统功能架构图</span>
                      </button>
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFormDraft(msg.optionCard).includeUseCase }"
                        @click="getDiagramFormDraft(msg.optionCard).includeUseCase = !getDiagramFormDraft(msg.optionCard).includeUseCase"
                      >
                        <SvgIcon v-if="getDiagramFormDraft(msg.optionCard).includeUseCase" name="check" :size="12" />
                        <span>业务用例图 (PlantUML)</span>
                      </button>
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFormDraft(msg.optionCard).includeSequence }"
                        @click="getDiagramFormDraft(msg.optionCard).includeSequence = !getDiagramFormDraft(msg.optionCard).includeSequence"
                      >
                        <SvgIcon v-if="getDiagramFormDraft(msg.optionCard).includeSequence" name="check" :size="12" />
                        <span>业务时序图 (PlantUML)</span>
                      </button>
                    </div>
                  </div>

                  <!-- 1. Architecture Diagram Detailed Config -->
                  <div v-if="getDiagramFormDraft(msg.optionCard).includeArchitecture" class="reqform-section diag-subpanel">
                    <div class="reqform-label">1. 系统功能架构图配置</div>
                    <div class="reqform-mode-row" style="margin-bottom: 10px">
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFormDraft(msg.optionCard).architectureSyntax === 'html' }"
                        @click="getDiagramFormDraft(msg.optionCard).architectureSyntax = 'html'"
                      >
                        1280×720 HTML 分层卡片（推荐）
                      </button>
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFormDraft(msg.optionCard).architectureSyntax === 'architecture-json' }"
                        @click="getDiagramFormDraft(msg.optionCard).architectureSyntax = 'architecture-json'"
                      >
                        标准 4 层结构图 (SVG)
                      </button>
                    </div>
                    <div class="reqform-hint" style="margin-bottom: 6px">
                      参与绘制的字段（可多选，按勾选顺序组织层级）：
                      <strong>{{ getDiagramFormDraft(msg.optionCard).architectureFields.join(' → ') || '默认标题列' }}</strong>
                    </div>
                    <div class="reqform-chip-wrap" style="margin-bottom: 10px">
                      <button
                        v-for="h in msg.optionCard.diagramForm.allHeaders"
                        :key="'arch_' + h"
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFormDraft(msg.optionCard).architectureFields.includes(h) }"
                        @click="toggleDiagramDraftField(getDiagramFormDraft(msg.optionCard).architectureFields, h, true)"
                      >
                        <SvgIcon v-if="getDiagramFormDraft(msg.optionCard).architectureFields.includes(h)" name="check" :size="12" />
                        <span>{{ h }}</span>
                      </button>
                    </div>
                    <div class="reqform-field">
                      <label class="reqform-hint">功能架构图自定义要求（可选，留空按默认规范）：</label>
                      <input
                        v-model="getDiagramFormDraft(msg.optionCard).architecturePrompt"
                        type="text"
                        class="reqform-select"
                        placeholder="例如：深蓝政务风、按业务域分三列布局、突出核心模块"
                      />
                    </div>
                  </div>

                  <!-- 2. Use-Case Diagram Detailed Config -->
                  <div v-if="getDiagramFormDraft(msg.optionCard).includeUseCase" class="reqform-section diag-subpanel">
                    <div class="reqform-label">2. 业务用例图配置 (PlantUML)</div>
                    <div class="reqform-grid-2" style="margin-bottom: 10px">
                      <div class="reqform-field">
                        <label class="reqform-hint">用例图切图模块列：</label>
                        <select v-model="getDiagramFormDraft(msg.optionCard).useCaseGroupByHeader" class="reqform-select">
                          <option v-for="h in msg.optionCard.diagramForm.allHeaders" :key="'uc_grp_' + h" :value="h">
                            {{ h }}
                          </option>
                        </select>
                      </div>
                      <div class="reqform-field">
                        <label class="reqform-hint">角色 (Actor) 提取列：</label>
                        <select v-model="getDiagramFormDraft(msg.optionCard).actorField" class="reqform-select">
                          <option v-for="h in msg.optionCard.diagramForm.allHeaders" :key="'uc_act_' + h" :value="h">
                            {{ h }}
                          </option>
                        </select>
                      </div>
                    </div>
                    <div class="reqform-hint" style="margin-bottom: 6px">用例图参考字段（可多选，留空则传入整行字段）：</div>
                    <div class="reqform-chip-wrap" style="margin-bottom: 10px">
                      <button
                        v-for="h in msg.optionCard.diagramForm.allHeaders"
                        :key="'uc_ref_' + h"
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFormDraft(msg.optionCard).useCaseReferenceFields.includes(h) }"
                        @click="toggleDiagramDraftField(getDiagramFormDraft(msg.optionCard).useCaseReferenceFields, h)"
                      >
                        <SvgIcon v-if="getDiagramFormDraft(msg.optionCard).useCaseReferenceFields.includes(h)" name="check" :size="12" />
                        <span>{{ h }}</span>
                      </button>
                    </div>
                    <div class="reqform-field">
                      <label class="reqform-hint">业务用例图自定义要求（可选）：</label>
                      <input
                        v-model="getDiagramFormDraft(msg.optionCard).useCasePrompt"
                        type="text"
                        class="reqform-select"
                        placeholder="例如：合并查询类用例、标出 include/extend 关系、用例名称精简在 8 字以内"
                      />
                    </div>
                  </div>

                  <!-- 3. Sequence Diagram Detailed Config -->
                  <div v-if="getDiagramFormDraft(msg.optionCard).includeSequence" class="reqform-section diag-subpanel">
                    <div class="reqform-label">3. 业务时序图配置 (PlantUML)</div>
                    <div class="reqform-grid-2" style="margin-bottom: 10px">
                      <div class="reqform-field">
                        <label class="reqform-hint">时序图切图模块列：</label>
                        <select v-model="getDiagramFormDraft(msg.optionCard).sequenceGroupByHeader" class="reqform-select">
                          <option v-for="h in msg.optionCard.diagramForm.allHeaders" :key="'seq_grp_' + h" :value="h">
                            {{ h }}
                          </option>
                        </select>
                      </div>
                      <div v-if="!getDiagramFormDraft(msg.optionCard).includeUseCase" class="reqform-field">
                        <label class="reqform-hint">角色 (Actor) 提取列：</label>
                        <select v-model="getDiagramFormDraft(msg.optionCard).actorField" class="reqform-select">
                          <option v-for="h in msg.optionCard.diagramForm.allHeaders" :key="'seq_act_' + h" :value="h">
                            {{ h }}
                          </option>
                        </select>
                      </div>
                    </div>
                    <div class="reqform-hint" style="margin-bottom: 6px">时序图参考字段（可多选，留空则传入整行字段）：</div>
                    <div class="reqform-chip-wrap" style="margin-bottom: 10px">
                      <button
                        v-for="h in msg.optionCard.diagramForm.allHeaders"
                        :key="'seq_ref_' + h"
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFormDraft(msg.optionCard).sequenceReferenceFields.includes(h) }"
                        @click="toggleDiagramDraftField(getDiagramFormDraft(msg.optionCard).sequenceReferenceFields, h)"
                      >
                        <SvgIcon v-if="getDiagramFormDraft(msg.optionCard).sequenceReferenceFields.includes(h)" name="check" :size="12" />
                        <span>{{ h }}</span>
                      </button>
                    </div>
                    <div class="reqform-field">
                      <label class="reqform-hint">业务时序图自定义要求（可选）：</label>
                      <input
                        v-model="getDiagramFormDraft(msg.optionCard).sequencePrompt"
                        type="text"
                        class="reqform-select"
                        placeholder="例如：补充异常分支 alt/else、明确外部网关和数据库交互步骤"
                      />
                    </div>
                  </div>

                  <!-- 4. Max Diagrams Range -->
                  <div class="reqform-section">
                    <label class="reqform-hint">生成张数范围（默认全量生成，支持数十至数百张并发批量出图）：</label>
                    <div class="reqform-chip-list" style="align-items: center; margin-top: 6px">
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: (getDiagramFormDraft(msg.optionCard).maxDiagrams || 0) === 0 }"
                        @click="getDiagramFormDraft(msg.optionCard).maxDiagrams = 0"
                      >
                        全量生成（不限张数）
                      </button>
                      <button
                        type="button"
                        class="reqform-chip"
                        :class="{ active: (getDiagramFormDraft(msg.optionCard).maxDiagrams || 0) > 0 }"
                        @click="
                          if ((getDiagramFormDraft(msg.optionCard).maxDiagrams || 0) === 0)
                            getDiagramFormDraft(msg.optionCard).maxDiagrams = 20;
                        "
                      >
                        限制张数上限
                      </button>
                      <input
                        v-if="(getDiagramFormDraft(msg.optionCard).maxDiagrams || 0) > 0"
                        v-model.number="getDiagramFormDraft(msg.optionCard).maxDiagrams"
                        type="number"
                        min="1"
                        max="500"
                        class="reqform-num-input"
                        style="width: 96px"
                      />
                      <span
                        v-if="(getDiagramFormDraft(msg.optionCard).maxDiagrams || 0) > 0"
                        class="reqform-hint"
                      >
                        张（1-500）
                      </span>
                    </div>
                  </div>

                  <!-- Optional Embed into Word Toggle -->
                  <div
                    v-if="msg.optionCard.diagramForm.hasRequirementDoc"
                    class="reqform-toggle-card"
                    :class="{ enabled: getDiagramFormDraft(msg.optionCard).embedIntoRequirementDoc }"
                  >
                    <div
                      class="reqform-toggle-row"
                      @click="getDiagramFormDraft(msg.optionCard).embedIntoRequirementDoc = !getDiagramFormDraft(msg.optionCard).embedIntoRequirementDoc"
                    >
                      <span class="reqform-toggle-title">
                        画完后自动高清嵌入当前需求规格说明书 Word
                      </span>
                      <span
                        class="reqform-switch"
                        :class="{ on: getDiagramFormDraft(msg.optionCard).embedIntoRequirementDoc }"
                      >
                        <span class="reqform-switch-label">
                          {{ getDiagramFormDraft(msg.optionCard).embedIntoRequirementDoc ? '开' : '关' }}
                        </span>
                        <span class="reqform-switch-dot"></span>
                      </span>
                    </div>
                    <div v-if="getDiagramFormDraft(msg.optionCard).embedIntoRequirementDoc" class="reqform-toggle-body">
                      <div class="reqform-hint">功能架构图在 Word 中的插入位置：</div>
                      <div class="reqform-mode-row" style="flex-wrap: wrap">
                        <button
                          type="button"
                          class="reqform-chip"
                          :class="{ active: getDiagramFormDraft(msg.optionCard).architectureInsertMode === 'TOP' }"
                          @click="getDiagramFormDraft(msg.optionCard).architectureInsertMode = 'TOP'"
                        >
                          总体功能架构设计章置顶 (TOP)
                        </button>
                        <button
                          type="button"
                          class="reqform-chip"
                          :class="{ active: getDiagramFormDraft(msg.optionCard).architectureInsertMode === 'CHAPTER' }"
                          @click="getDiagramFormDraft(msg.optionCard).architectureInsertMode = 'CHAPTER'"
                        >
                          按对应业务章节自动匹配 (CHAPTER)
                        </button>
                        <button
                          type="button"
                          class="reqform-chip"
                          :class="{ active: getDiagramFormDraft(msg.optionCard).architectureInsertMode === 'TARGET' }"
                          @click="getDiagramFormDraft(msg.optionCard).architectureInsertMode = 'TARGET'"
                        >
                          指定目标章节后插入
                        </button>
                      </div>
                      <div
                        v-if="getDiagramFormDraft(msg.optionCard).architectureInsertMode === 'TARGET'"
                        class="reqform-field"
                        style="margin-top: 8px"
                      >
                        <label class="reqform-hint">选择要插入的目标章节：</label>
                        <select
                          v-if="msg.optionCard.diagramForm.requirementDocSections?.length"
                          v-model="getDiagramFormDraft(msg.optionCard).architectureInsertTarget"
                          class="reqform-select"
                        >
                          <option
                            v-for="sec in msg.optionCard.diagramForm.requirementDocSections"
                            :key="sec.sectionId"
                            :value="`${sec.numberLabel} ${sec.title}`"
                          >
                            {{ sec.numberLabel }} {{ sec.title }}
                          </option>
                        </select>
                        <input
                          v-else
                          v-model="getDiagramFormDraft(msg.optionCard).architectureInsertTarget"
                          type="text"
                          class="reqform-select"
                          placeholder="输入目标章节标题，如：总体架构设计"
                        />
                      </div>
                    </div>
                  </div>

                  <div class="reqform-submit-row">
                    <button
                      type="button"
                      class="btn btn-primary"
                      :disabled="isStreaming || isUploading"
                      @click="submitDiagramConfigForm(msg.optionCard)"
                    >
                      <SvgIcon :name="submittedCardIds[msg.optionCard.id] ? 'check' : 'arrow-right'" :size="14" />
                      <span>
                        {{
                          submittedCardIds[msg.optionCard.id]
                            ? '已提交此配置（调整后可再次生成）'
                            : '按以上配置立即生成架构图 / UML'
                        }}
                      </span>
                    </button>
                  </div>
                </div>

                <div v-if="msg.optionCard.options?.length" class="option-btn-grid">
                  <button
                    v-for="(opt, oIdx) in msg.optionCard.options"
                    :key="oIdx"
                    class="option-btn"
                    :class="{ primary: opt.primary && !msg.optionCard.reqDocForm && !msg.optionCard.diagramForm }"
                    :disabled="isStreaming"
                    @click="handleOptionItemClick(opt)"
                  >
                    <span>{{ opt.label }}</span>
                    <span v-if="opt.description" class="option-btn-sub">{{ opt.description }}</span>
                  </button>
                </div>
              </div>

              <!-- Multi-Type Generated Artifact Cards -->
              <template v-for="art in msg.artifacts || []" :key="art.id">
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
                      :href="studioApi.getArtifactDownloadUrl(currentConv!.id, art.id)"
                      style="text-decoration: none"
                    >
                      <SvgIcon name="download" :size="13" />
                      <span>下载 Excel</span>
                    </a>
                    <button class="btn btn-sm" @click="openArtifactPreview(art)">
                      <SvgIcon name="eye" :size="13" />
                      <span>在线预览</span>
                    </button>
                    <button class="btn btn-sm" @click="askRevisionOnArtifact(art)">
                      <SvgIcon name="message" :size="13" />
                      <span>提修改意见</span>
                    </button>
                    <button
                      class="btn btn-sm btn-ghost-link"
                      :disabled="isStreaming"
                      @click="
                        applyQuickPrompt(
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
                        applyQuickPrompt(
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
                      :href="studioApi.getArtifactDownloadUrl(currentConv!.id, art.id)"
                      style="text-decoration: none"
                    >
                      <SvgIcon name="download" :size="13" />
                      <span>下载 Word (.docx)</span>
                    </a>
                    <button class="btn btn-sm" @click="openArtifactPreview(art)">
                      <SvgIcon name="eye" :size="13" />
                      <span>在线预览</span>
                    </button>
                    <button class="btn btn-sm" @click="askRevisionOnArtifact(art)">
                      <SvgIcon name="message" :size="13" />
                      <span>修改章节</span>
                    </button>
                    <button
                      class="btn btn-sm btn-ghost-link"
                      :disabled="isStreaming"
                      @click="
                        applyQuickPrompt(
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
                  v-else-if="art.artifactType === 'diagram-bundle' && art.diagramStats"
                  class="artifact-card diagram-card"
                >
                  <div class="artifact-top">
                    <div class="artifact-title">
                      <span class="artifact-icon-badge"><SvgIcon name="network" :size="15" /></span>
                      <span>系统架构与 UML 审图台（共 {{ art.diagramStats.totalDiagrams }} 张）</span>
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
                    v-if="art.diagramStats.totalDiagrams > 6 || art.diagramStats.items.length > 6"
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
                        全部 ({{ art.diagramStats.items.length }})
                      </button>
                      <button
                        v-if="art.diagramStats.architectureCount > 0"
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFilterState(art.id).kind === 'ARCHITECTURE' }"
                        @click="
                          getDiagramFilterState(art.id).kind = 'ARCHITECTURE';
                          getDiagramFilterState(art.id).page = 1;
                        "
                      >
                        架构图 ({{ art.diagramStats.architectureCount }})
                      </button>
                      <button
                        v-if="art.diagramStats.useCaseCount > 0"
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFilterState(art.id).kind === 'USE_CASE' }"
                        @click="
                          getDiagramFilterState(art.id).kind = 'USE_CASE';
                          getDiagramFilterState(art.id).page = 1;
                        "
                      >
                        用例图 ({{ art.diagramStats.useCaseCount }})
                      </button>
                      <button
                        v-if="art.diagramStats.sequenceCount > 0"
                        type="button"
                        class="reqform-chip"
                        :class="{ active: getDiagramFilterState(art.id).kind === 'SEQUENCE' }"
                        @click="
                          getDiagramFilterState(art.id).kind = 'SEQUENCE';
                          getDiagramFilterState(art.id).page = 1;
                        "
                      >
                        时序图 ({{ art.diagramStats.sequenceCount }})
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
                        v-if="art.diagramStats.totalDiagrams > art.diagramStats.items.length"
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
                              : `加载全部 ${art.diagramStats.totalDiagrams} 张`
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
                          <button class="btn btn-sm" @click="fullscreenDiagram = diag">
                            <SvgIcon name="maximize" :size="13" />
                            <span>放大</span>
                          </button>
                          <button
                            class="btn btn-sm"
                            @click="toggleDiagramCode(`${art.id}_${diag.diagramId}`)"
                          >
                            <SvgIcon name="code" :size="13" />
                            <span>{{ showCodeForDiagram[`${art.id}_${diag.diagramId}`] ? '渲染图' : '源码' }}</span>
                          </button>
                          <button class="btn btn-sm" @click="askDiagramRevision(diag)">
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
                      :href="studioApi.getArtifactDownloadUrl(currentConv!.id, art.id)"
                      style="text-decoration: none"
                    >
                      <SvgIcon name="download" :size="13" />
                      <span>下载离线图集 (.html)</span>
                    </a>
                    <button
                      v-if="currentConv?.artifacts?.some((a) => a.artifactType === 'requirement-docx')"
                      class="btn btn-sm btn-ghost-link"
                      :disabled="isStreaming"
                      @click="
                        applyQuickPrompt(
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

              <!-- Unified Subtle Message Footer (Token Summary + Copy / Retry / Regenerate) -->
              <div
                v-if="msg.role === 'user' || (msg.role === 'assistant' && msg.status !== 'streaming')"
                class="msg-footer-bar"
              >
                <button
                  v-if="msg.role === 'assistant' && (msg.tokenUsage?.totalTokens || msg.tokenUsage?.requestCount)"
                  type="button"
                  class="msg-token-inline tabular"
                  :title="`输入 ${(msg.tokenUsage?.promptTokens || 0).toLocaleString()} · 输出 ${(msg.tokenUsage?.completionTokens || 0).toLocaleString()}${msg.tokenUsage?.cacheReadTokens ? ` · 缓存命中 ${msg.tokenUsage.cacheReadTokens.toLocaleString()}` : ''} · 调用 ${msg.tokenUsage?.requestCount || 0} 次`"
                  @click="showTokenModal = true"
                >
                  <span>{{ (msg.tokenUsage?.totalTokens || 0).toLocaleString() }} tokens</span>
                  <span class="dot-sep">·</span>
                  <span>{{ msg.tokenUsage?.requestCount || 0 }} 次调用</span>
                  <template v-if="msg.tokenUsage?.cacheReadTokens">
                    <span class="dot-sep">·</span>
                    <span class="cache-hit-text">缓存 {{ formatCompactTokens(msg.tokenUsage.cacheReadTokens) }}</span>
                  </template>
                </button>
                <span v-else></span>

                <div class="msg-actions-group">
                  <button
                    v-if="msg.content"
                    type="button"
                    class="msg-act-btn"
                    :title="copiedMsgId === msg.id ? '已复制' : '复制内容'"
                    @click="copyMessageText(msg.id, msg.content)"
                  >
                    <SvgIcon :name="copiedMsgId === msg.id ? 'check' : 'copy'" :size="13" />
                    <span>{{ copiedMsgId === msg.id ? '已复制' : '复制' }}</span>
                  </button>
                  <button
                    v-if="msg.role === 'user'"
                    type="button"
                    class="msg-act-btn"
                    :disabled="isStreaming"
                    title="重新发送这条消息"
                    @click="retryUserMessage(msg)"
                  >
                    <SvgIcon name="rotate-ccw" :size="13" />
                    <span>重试</span>
                  </button>
                  <button
                    v-else
                    type="button"
                    class="msg-act-btn"
                    :disabled="isStreaming"
                    title="使用当前选中的模型重新生成本轮回复"
                    @click="regenerateAssistantMessage(msg)"
                  >
                    <SvgIcon name="rotate-ccw" :size="13" />
                    <span>重新生成</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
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

      <!-- Floating Unified Chat Composer (Claude / Antigravity Style) -->
      <div class="composer-wrap">
        <div v-if="currentConv?.messages?.length" class="quick-strip">
          <button
            v-for="chip in quickPromptChips"
            :key="chip.label"
            type="button"
            class="prompt-chip"
            @click="applyQuickPrompt(chip.prompt)"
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
            v-if="selectedComposerSkills.length > 0 || pendingAttachments.length > 0"
            class="pending-files"
          >
            <div
              v-for="sk in selectedComposerSkills"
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
                @click="removeComposerSkill(sk.slug)"
              >
                <SvgIcon name="x" :size="12" />
              </button>
            </div>

            <div v-for="att in pendingAttachments" :key="att.id" class="pending-pill">
              <SvgIcon :name="att.fileKind === 'docx-template' ? 'file-text' : 'table'" :size="13" />
              <span>{{ att.originalName }}</span>
              <span class="pending-size">{{ formatBytes(att.sizeBytes) }}</span>
              <button type="button" title="移除附件" @click="removePendingAttachment(att.id)">
                <SvgIcon name="x" :size="12" />
              </button>
            </div>
          </div>

          <textarea
            ref="textareaEl"
            v-model="inputText"
            class="composer-textarea"
            placeholder="输入需求指令，或拖拽 Excel (.xlsx) / Word 模板 (.docx) 到此处..."
            @keydown="handleKeydown"
          ></textarea>

          <div class="composer-toolbar">
            <div class="composer-tools-left">
              <input
                ref="fileInputEl"
                type="file"
                :accept="fileInputAccept"
                multiple
                style="display: none"
                @change="handleFileInputChange"
              />

              <!-- WorkBuddy-style "+" Cascading Menu (添加文件 + 技能选择子菜单) -->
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
                      triggerFileSelect('.xlsx,.xls,.docx');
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
                        :class="{ selected: isComposerSkillSelected(sk.slug) }"
                        @click="selectSkillForComposer(sk)"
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
                          v-if="isComposerSkillSelected(sk.slug)"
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
                        @click="openSkillsView"
                      >
                        <SvgIcon name="settings" :size="14" />
                        <span>管理技能</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Custom Model Popover Selector (replaces native <select>) -->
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
                        openModelModal();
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
                @click="handleAbort"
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
                  (!inputText.trim() && pendingAttachments.length === 0 && selectedComposerSkills.length === 0)
                "
                @click="handleSend"
              >
                <SvgIcon name="arrow-up" :size="16" :stroke-width="2" />
              </button>
            </div>
          </div>
        </div>
      </div>
      </template>
    </main>

    <!-- Workspace Assets & Lineage Drawer Modal -->
    <div v-if="showAssetsModal" class="modal-backdrop" @click.self="showAssetsModal = false">
      <div class="modal-card wide" style="max-width: 860px">
        <div class="modal-header">
          <span class="modal-title-row">
            <SvgIcon name="folder" :size="16" />
            <span>本会话工作区文件资产与上下游台账</span>
          </span>
          <button class="icon-btn" title="关闭" @click="showAssetsModal = false">
            <SvgIcon name="x" :size="16" />
          </button>
        </div>
        <div class="modal-body">
          <div
            v-for="(warn, wIdx) in workspaceAssets?.staleDownstreamWarnings || []"
            :key="wIdx"
            class="stale-alert"
          >
            <SvgIcon name="alert" :size="15" />
            <span>{{ warn }}</span>
            <button
              class="btn btn-sm"
              style="margin-left: auto"
              @click="
                showAssetsModal = false;
                applyQuickPrompt('上游 COSMIC 数据已更新，请帮我同步更新刚才的需求规格说明书和相关图表', true);
              "
            >
              一键同步刷新
            </button>
          </div>

          <div class="asset-group">
            <div class="asset-group-title">
              1. 已上传源文件（Excel {{ workspaceAssets?.uploadedExcels.length || 0 }} 份 · Word 模板
              {{ workspaceAssets?.uploadedWordTemplates.length || 0 }} 份）
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap">
              <span
                v-for="f in workspaceAssets?.uploadedExcels || []"
                :key="f.relativePath"
                class="msg-token-pill"
              >
                <SvgIcon name="table" :size="12" />
                <span>{{ cleanDisplayFileName(f.fileName) }} ({{ formatBytes(f.sizeBytes) }})</span>
              </span>
              <span
                v-for="f in workspaceAssets?.uploadedWordTemplates || []"
                :key="f.relativePath"
                class="msg-token-pill"
              >
                <SvgIcon name="file-text" :size="12" />
                <span>{{ cleanDisplayFileName(f.fileName) }} ({{ formatBytes(f.sizeBytes) }})</span>
              </span>
              <span
                v-if="!workspaceAssets?.uploadedExcels.length && !workspaceAssets?.uploadedWordTemplates.length"
                class="muted-empty"
              >
                暂无上传文件
              </span>
            </div>
            <div style="margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap">
              <button class="btn btn-sm" @click="showAssetsModal = false; triggerFileSelect('.xlsx,.xls')">
                <SvgIcon name="plus" :size="13" />
                <span>上传 Excel</span>
              </button>
              <button class="btn btn-sm" @click="showAssetsModal = false; triggerFileSelect('.docx')">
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
              2. 已生成的 COSMIC 结果表（{{ workspaceAssets?.generatedCosmicExcels.length || 0 }} 个版本）
            </div>
            <div v-for="c in workspaceAssets?.generatedCosmicExcels || []" :key="c.id" class="asset-file-row">
              <SvgIcon name="table" :size="14" />
              <span><strong>v{{ c.version }}</strong> · {{ c.fileName }}（{{ c.totalCfp }} CFP）</span>
              <a
                :href="studioApi.getArtifactDownloadUrl(currentConv!.id, c.id)"
                class="asset-download-link"
              >
                下载
              </a>
            </div>
            <div v-if="!workspaceAssets?.generatedCosmicExcels.length" class="muted-empty">
              尚未生成 COSMIC 结果
            </div>
          </div>

          <div class="asset-group">
            <div class="asset-group-title">
              3. 已生成的需求规格说明书 Word（{{ workspaceAssets?.generatedRequirementDocs.length || 0 }} 个版本）
            </div>
            <div v-for="d in workspaceAssets?.generatedRequirementDocs || []" :key="d.id" class="asset-file-row">
              <SvgIcon name="file-text" :size="14" />
              <span><strong>v{{ d.version }}</strong> · {{ d.fileName }}（{{ d.docStats?.totalSections }} 节 · 嵌图
              {{ d.docStats?.embeddedDiagramCount }} 张）</span>
              <a
                :href="studioApi.getArtifactDownloadUrl(currentConv!.id, d.id)"
                class="asset-download-link"
              >
                下载
              </a>
            </div>
            <div v-if="!workspaceAssets?.generatedRequirementDocs.length" class="muted-empty">
              尚未生成需求文档
            </div>
          </div>

          <div class="asset-group" style="margin-bottom: 0">
            <div class="asset-group-title" style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap">
              <span>4. 当前工作区架构图与 UML 设计图（{{ assetsDiagCounts.total }} 张）</span>
              <button
                v-if="assetsDiagCounts.total > 0"
                type="button"
                class="btn btn-sm"
                @click="assetsDiagExpanded = !assetsDiagExpanded"
              >
                {{ assetsDiagExpanded ? '收起明细列表' : `展开明细列表与检索（${assetsDiagCounts.total} 张）` }}
              </button>
            </div>

            <div v-if="assetsDiagCounts.total > 0" style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px">
              <span v-if="assetsDiagCounts.arch > 0" class="msg-token-pill">
                功能架构图：<strong>{{ assetsDiagCounts.arch }}</strong> 张
              </span>
              <span v-if="assetsDiagCounts.uc > 0" class="msg-token-pill">
                业务用例图：<strong>{{ assetsDiagCounts.uc }}</strong> 张
              </span>
              <span v-if="assetsDiagCounts.seq > 0" class="msg-token-pill">
                业务时序图：<strong>{{ assetsDiagCounts.seq }}</strong> 张
              </span>
            </div>

            <template v-if="assetsDiagCounts.total > 0 && assetsDiagExpanded">
              <div style="display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-bottom: 8px">
                <button
                  type="button"
                  class="reqform-chip"
                  :class="{ active: assetsDiagKindFilter === 'ALL' }"
                  @click="assetsDiagKindFilter = 'ALL'; assetsDiagPage = 1"
                >
                  全部 ({{ assetsDiagCounts.total }})
                </button>
                <button
                  v-if="assetsDiagCounts.arch > 0"
                  type="button"
                  class="reqform-chip"
                  :class="{ active: assetsDiagKindFilter === 'ARCHITECTURE' }"
                  @click="assetsDiagKindFilter = 'ARCHITECTURE'; assetsDiagPage = 1"
                >
                  架构图 ({{ assetsDiagCounts.arch }})
                </button>
                <button
                  v-if="assetsDiagCounts.uc > 0"
                  type="button"
                  class="reqform-chip"
                  :class="{ active: assetsDiagKindFilter === 'USE_CASE' }"
                  @click="assetsDiagKindFilter = 'USE_CASE'; assetsDiagPage = 1"
                >
                  用例图 ({{ assetsDiagCounts.uc }})
                </button>
                <button
                  v-if="assetsDiagCounts.seq > 0"
                  type="button"
                  class="reqform-chip"
                  :class="{ active: assetsDiagKindFilter === 'SEQUENCE' }"
                  @click="assetsDiagKindFilter = 'SEQUENCE'; assetsDiagPage = 1"
                >
                  时序图 ({{ assetsDiagCounts.seq }})
                </button>
                <input
                  v-model="assetsDiagSearch"
                  type="text"
                  class="reqform-select"
                  style="width: 210px; padding: 4px 8px; font-size: 12px"
                  placeholder="按图表 ID 或名称搜索..."
                  @input="assetsDiagPage = 1"
                />
              </div>

              <div style="display: flex; gap: 6px; flex-wrap: wrap">
                <span v-for="dg in assetsDiagPaged" :key="dg.diagramId" class="msg-token-pill">
                  <SvgIcon name="network" :size="12" />
                  <span>[{{ dg.diagramId }}] {{ dg.title }} (v{{ dg.revisionNo }})</span>
                </span>
                <span v-if="assetsDiagPaged.length === 0" class="muted-empty">
                  无匹配的设计图
                </span>
              </div>

              <div
                v-if="assetsDiagTotalPages > 1"
                class="assets-pager-row tabular"
              >
                <span>共 {{ assetsDiagFiltered.length }} 张 · 第 {{ Math.min(assetsDiagPage, assetsDiagTotalPages) }} / {{ assetsDiagTotalPages }} 页（每页 {{ ASSETS_DIAG_PAGE_SIZE }} 张）</span>
                <div style="display: flex; gap: 6px">
                  <button
                    type="button"
                    class="btn btn-sm"
                    :disabled="assetsDiagPage <= 1"
                    @click="assetsDiagPage = Math.max(1, assetsDiagPage - 1)"
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    :disabled="assetsDiagPage >= assetsDiagTotalPages"
                    @click="assetsDiagPage = Math.min(assetsDiagTotalPages, assetsDiagPage + 1)"
                  >
                    下一页
                  </button>
                </div>
              </div>
            </template>

            <span v-if="assetsDiagCounts.total === 0" class="muted-empty">
              尚未生成设计图
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- Model Configuration Modal -->
    <div v-if="showModelModal" class="modal-backdrop" @click.self="showModelModal = false">
      <div class="modal-card">
        <div class="modal-header">
          <span class="modal-title-row">
            <SvgIcon name="settings" :size="16" />
            <span>模型配置与管理（OpenAI 兼容接口）</span>
          </span>
          <button class="icon-btn" title="关闭" @click="showModelModal = false">
            <SvgIcon name="x" :size="16" />
          </button>
        </div>
        <div class="modal-body">
          <div style="margin-bottom: 16px">
            <div
              style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px"
            >
              <strong style="font-size: 13px">已配置的模型列表</strong>
              <button class="btn btn-sm" @click="resetNewModelForm">
                <SvgIcon name="plus" :size="13" />
                <span>新增模型</span>
              </button>
            </div>
            <div style="display: flex; flex-wrap: wrap; gap: 8px">
              <button
                v-for="m in models"
                :key="m.id"
                type="button"
                class="reqform-chip"
                :class="{ active: editingModel.id === m.id }"
                @click="openModelModal(m)"
              >
                <span>{{ m.name }} ({{ m.modelId }})</span>
                <span v-if="m.isDefault" style="opacity: 0.8">[默认]</span>
              </button>
            </div>
          </div>

          <div class="form-grid">
            <div class="form-field">
              <label>显示名称</label>
              <input v-model="editingModel.name" placeholder="如 DeepSeek V3 / Qwen-Plus" />
            </div>
            <div class="form-field">
              <label>上游模型标识 (Model ID)</label>
              <input v-model="editingModel.modelId" placeholder="如 deepseek-chat / qwen-plus / gpt-4o" />
            </div>
            <div class="form-field full">
              <label>API Base URL (OpenAI 兼容地址)</label>
              <input v-model="editingModel.baseUrl" placeholder="如 https://api.deepseek.com/v1" />
            </div>
            <div class="form-field full">
              <label>API Key</label>
              <input
                v-model="editingModel.apiKey"
                type="password"
                placeholder="输入 API Key（已保存时显示 ********）"
              />
            </div>
            <div class="form-field full">
              <label style="display: inline-flex; align-items: center; gap: 6px; cursor: pointer">
                <input v-model="editingModel.isDefault" type="checkbox" style="height: auto" />
                设为新建对话的默认模型
              </label>
            </div>
            <div class="form-field full" style="border-top: 1px solid var(--border); padding-top: 12px">
              <label>本地 OpenCode Serve 地址</label>
              <input v-model="opencodeUrlInput" placeholder="http://127.0.0.1:4096" />
            </div>
          </div>

          <div v-if="modelTestStatus" class="model-test-status">
            {{ modelTestStatus }}
          </div>

          <div style="margin-top: 16px; display: flex; justify-content: space-between; gap: 10px">
            <div>
              <button
                v-if="editingModel.id && models.length > 1"
                class="btn btn-danger"
                @click="handleDeleteModel(editingModel.id)"
              >
                删除此模型
              </button>
            </div>
            <div style="display: flex; gap: 8px">
              <button class="btn" :disabled="modelTesting" @click="handleTestModel">
                <SvgIcon name="plug" :size="14" />
                <span>{{ modelTesting ? '测试中...' : '测试连通性' }}</span>
              </button>
              <button class="btn btn-primary" @click="handleSaveModel">保存配置</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- OpenCode Runtime & Agent Orchestration Inspector Modal -->
    <div v-if="showRuntimeModal" class="modal-backdrop" @click.self="showRuntimeModal = false">
      <div class="modal-card">
        <div class="modal-header">
          <span class="modal-title-row">
            <SvgIcon name="cpu" :size="16" />
            <span>OpenCode 运行态与编排拓扑</span>
          </span>
          <button class="icon-btn" title="关闭" @click="showRuntimeModal = false">
            <SvgIcon name="x" :size="16" />
          </button>
        </div>
        <div class="modal-body" style="font-size: 13.5px; line-height: 1.65">
          <div style="margin-bottom: 14px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
            <strong>OpenCode Serve 状态：</strong>
            <span v-if="health?.opencode?.healthy" style="color: var(--success); font-weight: 600">
              在线 (v{{ health.opencode.version }})
            </span>
            <span v-else style="color: var(--danger); font-weight: 600">
              离线 ({{ health?.opencode?.error || '请运行 start-opencode-serve.ps1 启动 :4096' }})
            </span>
            <button class="btn btn-sm" @click="refreshHealth">刷新状态</button>
          </div>

          <div style="margin-bottom: 14px">
            <strong>已注入的自定义 Agents（1 主控 + 3 支专业分队）：</strong>
            <ul class="runtime-ul">
              <li v-for="ag in health?.opencode?.agents || []" :key="ag.name">
                <code>{{ ag.name }}</code> ({{ ag.mode }}) — {{ ag.description }}
              </li>
            </ul>
          </div>

          <div style="margin-bottom: 14px">
            <strong>已挂载的 MCP Server：</strong>
            <ul class="runtime-ul">
              <li v-for="(st, name) in health?.opencode?.mcpServers || {}" :key="name">
                <code>{{ name }}</code> — 状态: <strong>{{ st.status }}</strong>
              </li>
            </ul>
          </div>

          <div>
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
              <strong>已加载的领域 Skills（当前启用 {{ enabledSkillsCount }} 项）：</strong>
              <button
                type="button"
                class="btn btn-sm"
                @click="
                  showRuntimeModal = false;
                  openSkillsView();
                "
              >
                <SvgIcon name="book" :size="13" />
                <span>管理技能库</span>
              </button>
            </div>
            <ul class="runtime-ul">
              <li v-for="sk in health?.opencode?.skills || []" :key="sk.name">
                <code>{{ sk.name }}</code> — {{ sk.description }}
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>

    <!-- Per-Conversation Token Usage Breakdown Modal -->
    <div v-if="showTokenModal && currentConv" class="modal-backdrop" @click.self="showTokenModal = false">
      <div class="modal-card wide" style="max-width: 900px">
        <div class="modal-header">
          <span class="modal-title-row">
            <SvgIcon name="activity" :size="16" />
            <span>Token 消耗明细 — {{ currentConv.title }}</span>
          </span>
          <button class="icon-btn" title="关闭" @click="showTokenModal = false">
            <SvgIcon name="x" :size="16" />
          </button>
        </div>
        <div class="modal-body">
          <div class="token-kpi-grid tabular">
            <div class="token-kpi-card">
              <div class="token-kpi-label">本对话总消耗 (Total)</div>
              <div class="token-kpi-val">
                {{ (currentConv.totalTokenUsage?.totalTokens || 0).toLocaleString() }}
              </div>
            </div>
            <div class="token-kpi-card">
              <div class="token-kpi-label">输入累计 (Prompt)</div>
              <div class="token-kpi-val">
                {{ (currentConv.totalTokenUsage?.promptTokens || 0).toLocaleString() }}
              </div>
            </div>
            <div class="token-kpi-card">
              <div class="token-kpi-label">输出累计 (Completion)</div>
              <div class="token-kpi-val">
                {{ (currentConv.totalTokenUsage?.completionTokens || 0).toLocaleString() }}
              </div>
            </div>
            <div class="token-kpi-card">
              <div class="token-kpi-label">缓存命中 / LLM 调用次数</div>
              <div class="token-kpi-val" style="font-size: 17px">
                {{ (currentConv.totalTokenUsage?.cacheReadTokens || 0).toLocaleString() }} /
                {{ currentConv.totalTokenUsage?.requestCount || 0 }} 次
              </div>
            </div>
          </div>

          <div class="preview-table-wrap">
            <table class="preview-table tabular">
              <thead>
                <tr>
                  <th style="min-width: 64px">轮次</th>
                  <th>用户指令摘要</th>
                  <th style="min-width: 140px">使用模型</th>
                  <th style="min-width: 95px">输入 Token</th>
                  <th style="min-width: 95px">输出 Token</th>
                  <th style="min-width: 95px">缓存命中</th>
                  <th style="min-width: 85px">调用次数</th>
                  <th style="min-width: 105px">本轮总 Token</th>
                </tr>
              </thead>
              <tbody>
                <tr v-if="!turnTokenRows.length">
                  <td colspan="8" style="text-align: center; color: var(--text-muted); padding: 20px">
                    当前对话尚未产生大模型调用
                  </td>
                </tr>
                <tr v-for="tr in turnTokenRows" :key="tr.turnIndex">
                  <td>第 {{ tr.turnIndex }} 轮</td>
                  <td>{{ tr.userPrompt || '-' }}</td>
                  <td>{{ tr.modelName }}</td>
                  <td>{{ (tr.usage.promptTokens || 0).toLocaleString() }}</td>
                  <td>{{ (tr.usage.completionTokens || 0).toLocaleString() }}</td>
                  <td>{{ (tr.usage.cacheReadTokens || 0).toLocaleString() }}</td>
                  <td>{{ tr.usage.requestCount || 0 }} 次</td>
                  <td>
                    <strong>{{ (tr.usage.totalTokens || 0).toLocaleString() }}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>

    <!-- Excel / Word Document Online Preview Modal -->
    <div v-if="showPreviewModal" class="modal-backdrop" @click.self="showPreviewModal = false">
      <div class="modal-card wide">
        <div class="modal-header">
          <span v-if="previewExcelData" class="modal-title-row">
            <SvgIcon name="table" :size="16" />
            <span>Excel 在线预览：{{ previewExcelData.artifact.fileName }}（共 {{ previewExcelData.totalRows }} 行）</span>
          </span>
          <span v-else-if="previewDocData" class="modal-title-row">
            <SvgIcon name="file-text" :size="16" />
            <span>Word 章节与表格预览：{{ previewDocData.artifact.fileName }}（共 {{ previewDocData.totalSections }} 节）</span>
          </span>
          <span v-else>在线预览</span>
          <div style="display: flex; gap: 8px; align-items: center">
            <input
              v-model="previewFilter"
              placeholder="输入关键词筛选..."
              class="modal-search-input"
            />
            <button class="icon-btn" title="关闭" @click="showPreviewModal = false">
              <SvgIcon name="x" :size="16" />
            </button>
          </div>
        </div>
        <div class="modal-body">
          <div v-if="previewLoading" style="padding: 30px; text-align: center; color: var(--text-muted)">
            正在加载预览数据...
          </div>

          <!-- Excel Table Preview -->
          <div v-else-if="previewExcelData" class="preview-table-wrap">
            <table class="preview-table">
              <thead>
                <tr>
                  <th style="min-width: 50px">#</th>
                  <th v-for="h in previewExcelData.headers" :key="h">{{ h }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, idx) in filteredPreviewRows" :key="idx">
                  <td class="tabular">{{ idx + 1 }}</td>
                  <td v-for="h in previewExcelData.headers" :key="h">{{ row[h] }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Requirement Docx Structured Preview -->
          <div v-else-if="previewDocData" style="max-height: 68vh; overflow-y: auto">
            <div v-for="sec in filteredDocSections" :key="sec.sectionId" class="doc-section-card">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px">
                <strong :style="{ fontSize: `${Math.max(14, 18 - sec.level)}px`, color: 'var(--text-primary)' }">
                  {{ sec.numberLabel }} {{ sec.title }}
                </strong>
                <button
                  class="btn btn-sm"
                  @click="
                    showPreviewModal = false;
                    applyQuickPrompt(`请修改需求文档第 ${sec.numberLabel} 节《${sec.title}》（${sec.sectionId}）：`);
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

    <!-- Fullscreen Single Diagram Review Modal -->
    <div v-if="fullscreenDiagram" class="modal-backdrop" @click.self="fullscreenDiagram = null">
      <div class="modal-card wide" style="max-width: 1340px">
        <div class="modal-header">
          <span class="modal-title-row">
            <SvgIcon name="maximize" :size="16" />
            <span>全屏审图：[{{ fullscreenDiagram.diagramId }}] {{ fullscreenDiagram.title }} (v{{ fullscreenDiagram.revisionNo }})</span>
          </span>
          <div style="display: flex; gap: 8px; align-items: center">
            <button
              class="btn btn-primary btn-sm"
              @click="
                askDiagramRevision(fullscreenDiagram);
                fullscreenDiagram = null;
              "
            >
              <SvgIcon name="message" :size="13" />
              <span>针对此图提修改意见</span>
            </button>
            <button class="icon-btn" title="关闭" @click="fullscreenDiagram = null">
              <SvgIcon name="x" :size="16" />
            </button>
          </div>
        </div>
        <div class="modal-body" style="background: var(--bg-subtle); text-align: center; overflow: auto">
          <iframe
            v-if="fullscreenDiagram.diagramSyntax === 'html'"
            style="width: 1280px; height: 720px; border: 1px solid var(--border); border-radius: 8px; background: #fff"
            sandbox="allow-same-origin"
            :srcdoc="fullscreenDiagram.diagramCode"
          ></iframe>
          <div
            v-else
            style="background: #fff; padding: 16px; border-radius: 8px; border: 1px solid var(--border); display: inline-block; min-width: 80%"
            v-html="renderOfflineDiagramSvg(fullscreenDiagram.diagramSyntax, fullscreenDiagram.diagramCode)"
          ></div>
        </div>
      </div>
    </div>
  </div>
</template>
