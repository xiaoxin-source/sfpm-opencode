import { computed, onUnmounted, ref } from 'vue';
import {
  streamChatTurn,
  studioApi,
  type ChatMessageRecord,
  type ConversationDetail,
  type ConversationSummary,
  type GeneratedArtifact,
  type HealthResponse,
  type InteractiveOptionItem,
  type McpConnectorSummary,
  type ModelProfileDto,
  type PermissionApprovalItem,
  type PermissionReplyDecision,
  type RecommendedMcpTemplate,
  type RecommendedSkillItem,
  type SelectedConnectorRef,
  type SelectedSkillRef,
  type SkillRecordSummary,
  type TokenUsageSummary,
  type TraceEventItem,
  type UploadedAttachment,
} from '../api';
import type { QuickPromptChip } from '../components/ChatComposer.vue';
import { toast } from './useToast';

export interface ChatWorkspaceHooks {
  onScrollToBottom: (force?: boolean) => void;
  onFocusComposer: () => void;
  onOpenModelModal: () => void;
  onTriggerFileSelect: (accept?: string, autoPromptHint?: string) => void;
  onConversationActivated?: (convId: string) => void;
  onLiveArtifact?: (artifact: GeneratedArtifact) => void;
}

export function useChatWorkspace(hooks: ChatWorkspaceHooks) {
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

  // Skills state
  const installedSkills = ref<SkillRecordSummary[]>([]);
  const recommendedSkills = ref<RecommendedSkillItem[]>([]);
  const skillsLoading = ref(false);
  const selectedComposerSkills = ref<SelectedSkillRef[]>([]);
  const enabledSkillsCount = computed(
    () => installedSkills.value.filter((s) => s.enabled).length,
  );

  // MCP Connectors state
  const mcpConnectors = ref<McpConnectorSummary[]>([]);
  const recommendedMcpTemplates = ref<RecommendedMcpTemplate[]>([]);
  const mcpLoading = ref(false);
  const selectedComposerConnectors = ref<SelectedConnectorRef[]>([]);
  const enabledConnectorsCount = computed(
    () => mcpConnectors.value.filter((c) => c.enabled).length,
  );

  // Per-conversation streaming & background sync
  const streamingConvIds = ref<Record<string, boolean>>({});
  const activeSseConvIds = new Set<string>();
  const isStreaming = computed(() =>
    Boolean(currentConv.value && streamingConvIds.value[currentConv.value.id]),
  );
  let backgroundPollTimer: ReturnType<typeof setInterval> | null = null;
  let backgroundPollConvId: string | null = null;
  let selectConversationSeq = 0;

  // Input & attachments
  const isUploading = ref(false);
  const inputText = ref('');
  const pendingAttachments = ref<UploadedAttachment[]>([]);
  const submittedCardIds = ref<Record<string, boolean>>({});
  const reqTemplateSyncMap = ref<Record<string, number>>({});
  const replyingPermissionIds = ref<Record<string, boolean>>({});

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
        prompt:
          '请将当前工作区全部确认好的架构图和 UML 图高清嵌入最新需求规格说明书，导出含图终版 Word',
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

  async function loadMcpConnectors() {
    mcpLoading.value = true;
    try {
      const res = await studioApi.listMcpConnectors();
      mcpConnectors.value = res.connectors;
      recommendedMcpTemplates.value = res.recommended;
      const enabledIds = new Set(res.connectors.filter((c) => c.enabled).map((c) => c.id));
      selectedComposerConnectors.value = selectedComposerConnectors.value.filter((c) =>
        enabledIds.has(c.id),
      );
    } catch {
      // Non-fatal
    } finally {
      mcpLoading.value = false;
    }
  }

  // ==================== MCP Connector Selection ====================
  function toggleComposerConnector(connector: McpConnectorSummary) {
    const idx = selectedComposerConnectors.value.findIndex((c) => c.id === connector.id);
    if (idx >= 0) {
      selectedComposerConnectors.value.splice(idx, 1);
    } else {
      selectedComposerConnectors.value.push({
        id: connector.id,
        displayName: connector.displayName,
      });
    }
  }

  function selectComposerConnector(connector: McpConnectorSummary) {
    if (!selectedComposerConnectors.value.some((c) => c.id === connector.id)) {
      selectedComposerConnectors.value.push({
        id: connector.id,
        displayName: connector.displayName,
      });
    }
  }

  function removeComposerConnector(id: string) {
    selectedComposerConnectors.value = selectedComposerConnectors.value.filter((c) => c.id !== id);
  }

  // ==================== Skills Selection ====================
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

  // ==================== Conversation Lifecycle ====================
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
        hooks.onScrollToBottom(false);
      } catch {
        // Transient poll failure; retry next tick
      }
    }, 1400);
  }

  async function selectConversation(id: string): Promise<boolean> {
    const reqSeq = ++selectConversationSeq;
    stopBackgroundPoll();
    try {
      const res = await studioApi.getConversation(id);
      if (reqSeq !== selectConversationSeq) return false;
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
      hooks.onConversationActivated?.(id);
      hooks.onScrollToBottom(true);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  async function handleNewConversation(): Promise<ConversationDetail> {
    stopBackgroundPoll();
    const res = await studioApi.createConversation(selectedModelId.value);
    await loadConversations();
    currentConv.value = res.conversation;
    pendingAttachments.value = [];
    inputText.value = '';
    hooks.onConversationActivated?.(res.conversation.id);
    return res.conversation;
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
      toast.error(err instanceof Error ? err.message : String(err));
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
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteConversation(id: string): Promise<string | null> {
    try {
      await studioApi.deleteConversation(id);
      await loadConversations();
      if (currentConv.value?.id === id) {
        if (conversations.value.length > 0) {
          await selectConversation(conversations.value[0].id);
          return conversations.value[0].id;
        }
        const created = await handleNewConversation();
        return created.id;
      }
      return currentConv.value?.id || null;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  async function ensureConversation(): Promise<string> {
    if (currentConv.value) return currentConv.value.id;
    const created = await handleNewConversation();
    return created.id;
  }

  // ==================== File Uploads & Templates ====================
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

      if (uploadedDocxList.length > 0 && uploadedExcelList.length === 0) {
        const latestDocx = uploadedDocxList[uploadedDocxList.length - 1];
        if (bindTemplateToLatestReqForm(latestDocx.relativePath)) {
          toast.success('已为当前需求文档配置表单绑定自定义 Word 模板');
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
      hooks.onFocusComposer();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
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
      hooks.onFocusComposer();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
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
        toast.success('已载入标准 Word 需求模板');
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
        hooks.onFocusComposer();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      isUploading.value = false;
    }
  }

  function removePendingAttachment(id: string) {
    pendingAttachments.value = pendingAttachments.value.filter((a) => a.id !== id);
  }

  // ==================== Chat Turns & SSE Streaming ====================
  async function sendPromptTurn(
    text: string,
    attachmentIds: string[] = [],
    hiddenContext?: string,
    selectedSkillSlugs: string[] = [],
    selectedConnectorIds: string[] = [],
  ) {
    if (isStreaming.value || isUploading.value) return;
    if (
      !text &&
      attachmentIds.length === 0 &&
      selectedSkillSlugs.length === 0 &&
      selectedConnectorIds.length === 0
    ) {
      return;
    }
    if (models.value.length === 0) {
      toast.warning('当前尚未配置可用的大模型，请先完成模型配置');
      hooks.onOpenModelModal();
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
            : selectedSkillSlugs.length > 0
              ? '请使用我选择的技能协助完成任务'
              : '请使用我选择的连接器协助完成任务'),
        hiddenContext,
        modelId: selectedModelId.value,
        attachmentIds,
        selectedSkillSlugs,
        selectedConnectorIds,
        onInit: ({ userMessage, assistantMessage, conversationTitle }) => {
          if (isViewingThisConv() && currentConv.value) {
            currentConv.value.title = conversationTitle;
            currentConv.value.messages.push(userMessage, assistantMessage);
            activeAssistantMsg = currentConv.value.messages[currentConv.value.messages.length - 1];
            hooks.onScrollToBottom(true);
          }
          void loadConversations();
        },
        onDelta: ({ fullText }) => {
          const msg = findLiveAssistantMsg();
          if (msg) {
            msg.content = fullText;
            hooks.onScrollToBottom(false);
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
          hooks.onScrollToBottom(false);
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
            hooks.onScrollToBottom(true);
            hooks.onLiveArtifact?.(artifact);
          }
        },
        onOptions: ({ optionCard }) => {
          const msg = findLiveAssistantMsg();
          if (msg) {
            msg.optionCard = optionCard;
            hooks.onScrollToBottom(true);
          }
        },
        onPermission: ({ permission }: { permission: PermissionApprovalItem }) => {
          const msg = findLiveAssistantMsg();
          if (!msg) return;
          const list = msg.pendingPermissions || [];
          const idx = list.findIndex((p) => p.requestId === permission.requestId);
          if (idx >= 0) list[idx] = permission;
          else list.push(permission);
          msg.pendingPermissions = [...list];
          hooks.onScrollToBottom(true);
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
            hooks.onScrollToBottom(true);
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
        toast.error(err instanceof Error ? err.message : String(err));
      }
    } finally {
      activeSseConvIds.delete(convId);
      delete streamingConvIds.value[convId];
      if (backgroundPollConvId === convId) stopBackgroundPoll();
      await loadConversations();
    }
  }

  async function handleSend() {
    if (isStreaming.value || isUploading.value) return;
    const text = inputText.value.trim();
    if (
      !text &&
      pendingAttachments.value.length === 0 &&
      selectedComposerSkills.value.length === 0 &&
      selectedComposerConnectors.value.length === 0
    ) {
      return;
    }
    const attachmentIds = pendingAttachments.value.map((a) => a.id);
    const selectedSkillSlugs = selectedComposerSkills.value.map((s) => s.slug);
    const selectedConnectorIds = selectedComposerConnectors.value.map((c) => c.id);
    inputText.value = '';
    pendingAttachments.value = [];
    selectedComposerSkills.value = [];
    selectedComposerConnectors.value = [];
    await sendPromptTurn(text, attachmentIds, undefined, selectedSkillSlugs, selectedConnectorIds);
  }

  async function handleAbort() {
    if (!currentConv.value) return;
    try {
      await studioApi.abortTurn(currentConv.value.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleReplyPermission(
    requestId: string,
    decision: PermissionReplyDecision,
    reason?: string,
  ) {
    if (!currentConv.value || replyingPermissionIds.value[requestId]) return;
    replyingPermissionIds.value = { ...replyingPermissionIds.value, [requestId]: true };
    try {
      const res = await studioApi.replyPermission(currentConv.value.id, requestId, decision, reason);
      if (res.permission && currentConv.value) {
        for (let i = currentConv.value.messages.length - 1; i >= 0; i--) {
          const list = currentConv.value.messages[i].pendingPermissions;
          if (!list?.length) continue;
          const idx = list.findIndex((p) => p.requestId === requestId);
          if (idx >= 0) {
            list[idx] = res.permission;
            currentConv.value.messages[i].pendingPermissions = [...list];
            break;
          }
        }
      }
      if (decision === 'reject') {
        toast.info('已拒绝该外部操作，智能体将收到反馈并调整处理方式');
      } else if (decision === 'always') {
        toast.success('已设为本会话始终允许，正在继续执行');
      } else {
        toast.success('已允许本次执行，正在继续');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      replyingPermissionIds.value = { ...replyingPermissionIds.value, [requestId]: false };
    }
  }

  async function handleSubmitConfigForm(
    visibleText: string,
    hiddenContext: string,
    cardId: string,
  ) {
    submittedCardIds.value[cardId] = true;
    await sendPromptTurn(visibleText, [], hiddenContext);
  }

  async function handleOptionItemClick(opt: InteractiveOptionItem) {
    if (isStreaming.value || isUploading.value) return;
    const action = opt.action || 'send-reply';
    if (action === 'upload-excel') {
      hooks.onTriggerFileSelect(
        '.xlsx,.xls',
        opt.replyText ||
          '我已重新上传数据源 Excel，请先探查该表表头并重新展示配置表单供我确认（先不要直接生成）',
      );
      return;
    }
    if (action === 'upload-docx') {
      hooks.onTriggerFileSelect(
        '.docx',
        opt.replyText ||
          '我已上传 Word 模板文件，请先展示需求文档配置表单供我确认参数（先不要直接生成）',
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
      hooks.onFocusComposer();
    }
  }

  async function retryUserMessage(userMsg: ChatMessageRecord) {
    if (isStreaming.value || !currentConv.value) return;
    const text = (userMsg.content || '').trim();
    const reattachIds = (userMsg.attachments || [])
      .map((a) => a.id)
      .filter((id) => currentConv.value?.uploads.some((u) => u.id === id));
    const reselectSkillSlugs = (userMsg.selectedSkills || []).map((s) => s.slug);
    const reselectConnectorIds = (userMsg.selectedConnectors || []).map((c) => c.id);
    if (
      !text &&
      reattachIds.length === 0 &&
      reselectSkillSlugs.length === 0 &&
      reselectConnectorIds.length === 0
    ) {
      return;
    }
    await sendPromptTurn(
      text,
      reattachIds,
      userMsg.hiddenContext,
      reselectSkillSlugs,
      reselectConnectorIds,
    );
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

  onUnmounted(() => {
    stopBackgroundPoll();
  });

  return {
    health,
    models,
    conversations,
    globalTokenUsage,
    currentConv,
    selectedModelId,
    installedSkills,
    recommendedSkills,
    skillsLoading,
    selectedComposerSkills,
    enabledSkillsCount,
    mcpConnectors,
    recommendedMcpTemplates,
    mcpLoading,
    selectedComposerConnectors,
    enabledConnectorsCount,
    streamingConvIds,
    isStreaming,
    isUploading,
    inputText,
    pendingAttachments,
    submittedCardIds,
    reqTemplateSyncMap,
    replyingPermissionIds,
    totalSessionAssetsCount,
    hasRequirementDoc,
    quickPromptChips,
    refreshHealth,
    loadModels,
    loadConversations,
    loadSkills,
    loadMcpConnectors,
    toggleComposerSkill,
    selectComposerSkill,
    removeComposerSkill,
    toggleComposerConnector,
    selectComposerConnector,
    removeComposerConnector,
    selectConversation,
    handleNewConversation,
    handleRenameConversation,
    handleTogglePinConversation,
    handleDeleteConversation,
    ensureConversation,
    uploadFiles,
    handleAttachSampleExcel,
    handleAttachSampleDocx,
    removePendingAttachment,
    sendPromptTurn,
    handleSend,
    handleAbort,
    handleReplyPermission,
    handleSubmitConfigForm,
    handleOptionItemClick,
    applyQuickPrompt,
    retryUserMessage,
    regenerateAssistantMessage,
  };
}
