import type { DiagramSyntax } from './diagram-svg';

export interface ModelProfileDto {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  hasApiKey: boolean;
  modelId: string;
  isDefault?: boolean;
}

export interface TokenUsageSummary {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens?: number;
  requestCount: number;
  estimated?: boolean;
}

export interface UploadedAttachment {
  id: string;
  originalName: string;
  storedName: string;
  relativePath: string;
  sizeBytes: number;
  uploadedAt: string;
  fileKind?: 'excel' | 'docx-template';
}

export interface CosmicStats {
  inputRowCount: number;
  outputRowCount: number;
  functionalProcessCount: number;
  totalCfp: number;
  moveCounts: { E: number; R: number; W: number; X: number };
  validationPassed: boolean;
  errorCount: number;
  warningCount: number;
}

export interface RequirementDocStats {
  docMode: 'doc1' | 'doc2';
  totalSections: number;
  generatedSections: number;
  embeddedDiagramCount: number;
  totalWords: number;
  templateUsed: string;
  sourceExcelName: string;
  validationPassed: boolean;
}

export interface DiagramArtifactEntry {
  diagramId: string;
  kind: 'ARCHITECTURE' | 'USE_CASE' | 'SEQUENCE';
  title: string;
  titlePath: string[];
  diagramSyntax: DiagramSyntax;
  diagramCode: string;
  revisionNo: number;
}

export interface DiagramBundleStats {
  totalDiagrams: number;
  architectureCount: number;
  useCaseCount: number;
  sequenceCount: number;
  sourceExcelName: string;
  items: DiagramArtifactEntry[];
}

export interface GeneratedArtifact {
  id: string;
  artifactType?: 'cosmic-excel' | 'requirement-docx' | 'diagram-bundle';
  fileName: string;
  relativePath: string;
  version: number;
  createdAt: string;
  note?: string;
  stats?: CosmicStats;
  docStats?: RequirementDocStats;
  diagramStats?: DiagramBundleStats;
}

export interface InteractiveOptionItem {
  label: string;
  description?: string;
  replyText?: string;
  action?: 'send-reply' | 'upload-excel' | 'upload-docx' | 'attach-sample-docx';
  primary?: boolean;
}

export interface ReqDocConfigFormSpec {
  excelPath: string;
  excelFileName: string;
  isFromSessionCosmic?: boolean;
  sourceCosmicVersion?: number;
  totalRows: number;
  allHeaders: string[];
  hasUploadedTemplate: boolean;
  selectedTemplatePath: string;
  docMode: 'doc1' | 'doc2';
  titleHeaders: string[];
  generateLevels: number[];
  generateHeaders: string[];
  displayHeaders: string[];
  targetWordCount: number;
  startHeadingLevel?: number;
  autoNumberHeadings?: boolean;
  includeDocumentTitle?: boolean;
  activeDiagramCount?: number;
  includeDiagrams?: boolean;
}

export interface DiagramConfigFormSpec {
  excelPath: string;
  excelFileName: string;
  isFromSessionCosmic?: boolean;
  sourceCosmicVersion?: number;
  totalRows: number;
  allHeaders: string[];
  hasRequirementDoc: boolean;
  latestRequirementDocName?: string;
  requirementDocSections?: Array<{
    sectionId: string;
    numberLabel: string;
    title: string;
    titlePath: string[];
  }>;
  includeArchitecture: boolean;
  architectureSyntax: 'html' | 'architecture-json';
  architectureFields?: string[];
  architecturePrompt?: string;
  includeUseCase: boolean;
  useCaseGroupByHeader?: string;
  useCaseReferenceFields?: string[];
  useCasePrompt?: string;
  includeSequence: boolean;
  sequenceGroupByHeader?: string;
  sequenceReferenceFields?: string[];
  sequencePrompt?: string;
  groupByHeader: string;
  actorField: string;
  maxDiagrams: number;
  embedIntoRequirementDoc: boolean;
  architectureInsertMode: 'TOP' | 'CHAPTER';
  architectureInsertTarget?: string;
}

export interface InteractiveOptionCard {
  id: string;
  title: string;
  description?: string;
  options: InteractiveOptionItem[];
  reqDocForm?: ReqDocConfigFormSpec;
  diagramForm?: DiagramConfigFormSpec;
}

export interface TraceProgressInfo {
  taskTitle?: string;
  unitLabel?: string;
  phase: string;
  totalRows: number;
  completedRows: number;
  streamingRows: number;
  completedPercent: number;
  streamingPercent: number;
  totalBatches: number;
  completedBatches: number;
  inFlightBatches: number;
  concurrency?: number;
  cacheHitRows: number;
  llmRequestCount: number;
  streamingChars: number;
  elapsedSec: number;
  note?: string;
}

export interface TraceEventItem {
  id: string;
  kind: 'tool' | 'subagent' | 'reasoning' | 'status';
  title: string;
  agent?: string;
  toolName?: string;
  status: 'running' | 'completed' | 'error';
  inputPreview?: string;
  outputPreview?: string;
  progress?: TraceProgressInfo;
  startedAt: number;
  finishedAt?: number;
}

export interface SelectedSkillRef {
  slug: string;
  displayName: string;
}

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  hiddenContext?: string;
  createdAt: string;
  modelProfileId?: string;
  modelDisplayName?: string;
  attachments?: UploadedAttachment[];
  selectedSkills?: SelectedSkillRef[];
  traces?: TraceEventItem[];
  artifacts?: GeneratedArtifact[];
  optionCard?: InteractiveOptionCard;
  tokenUsage?: TokenUsageSummary;
  status?: 'streaming' | 'completed' | 'error' | 'aborted';
  error?: string;
}

export interface ConversationStages {
  cosmic: boolean;
  reqDoc: boolean;
  diagrams: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
  selectedModelId?: string;
  messageCount: number;
  artifactCount: number;
  stages?: ConversationStages;
  totalTokenUsage: TokenUsageSummary;
  isRunning: boolean;
}

export interface ConversationDetail {
  id: string;
  title: string;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
  opencodeSessionId?: string;
  selectedModelId?: string;
  uploads: UploadedAttachment[];
  artifacts: GeneratedArtifact[];
  messages: ChatMessageRecord[];
  totalTokenUsage: TokenUsageSummary;
}

export interface WorkspaceAssetsSummary {
  uploadedExcels: Array<{ fileName: string; relativePath: string; sizeBytes: number }>;
  uploadedWordTemplates: Array<{ fileName: string; relativePath: string; sizeBytes: number }>;
  generatedCosmicExcels: Array<{
    id: string;
    version: number;
    fileName: string;
    relativePath: string;
    totalCfp?: number;
    inputRowCount?: number;
  }>;
  generatedRequirementDocs: Array<{
    id: string;
    version: number;
    fileName: string;
    relativePath: string;
    docStats?: RequirementDocStats;
  }>;
  activeDiagrams: Array<{
    diagramId: string;
    kind: string;
    title: string;
    diagramSyntax: string;
    revisionNo: number;
  }>;
  staleDownstreamWarnings: string[];
}

export interface HealthResponse {
  ok: boolean;
  settings: { opencodeServeUrl: string };
  opencode: {
    healthy: boolean;
    version?: string;
    error?: string;
    agents?: Array<{ name: string; mode: string; description?: string }>;
    mcpServers?: Record<string, { status: string; error?: string }>;
    skills?: Array<{ name: string; description?: string }>;
  };
}

export type SkillCategory = 'requirement' | 'engineering' | 'quality' | 'office' | 'custom';
export type SkillSource = 'builtin' | 'recommended' | 'custom' | 'imported';
export type SkillSafetyLevel = 'safe' | 'caution' | 'warning';

export interface SkillSafetyReport {
  level: SkillSafetyLevel;
  findings: string[];
  fileCount: number;
  hasScripts: boolean;
}

export interface SkillCompanionFile {
  relativePath: string;
  sizeBytes: number;
}

export interface SkillRecordSummary {
  slug: string;
  displayName: string;
  description: string;
  category: SkillCategory;
  tags: string[];
  icon: string;
  source: SkillSource;
  builtIn: boolean;
  enabled: boolean;
  version: string;
  safety: SkillSafetyReport;
  companionFiles: SkillCompanionFile[];
  samplePrompt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SkillRecordDetail extends SkillRecordSummary {
  content: string;
  body: string;
}

export interface RecommendedSkillItem {
  slug: string;
  displayName: string;
  description: string;
  category: SkillCategory;
  tags: string[];
  icon: string;
  version: string;
  samplePrompt: string;
  installed: boolean;
  content: string;
  body: string;
  safety: SkillSafetyReport;
}

export interface ParsedSkillUploadPreview {
  slug: string;
  displayName: string;
  description: string;
  category: SkillCategory;
  tags: string[];
  content: string;
  body: string;
  companionFiles: Array<{ relativePath: string; sizeBytes: number; base64?: string }>;
  safety: SkillSafetyReport;
  existsAlready: boolean;
  isBuiltInConflict: boolean;
}

export interface AiSkillDraft {
  slug: string;
  displayName: string;
  description: string;
  category: SkillCategory;
  tags: string[];
  samplePrompt: string;
  body: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as any)?.error || `请求失败 (HTTP ${res.status})`);
  }
  return data as T;
}

export const studioApi = {
  getHealth: () => requestJson<HealthResponse>('/api/health'),

  updateSettings: (opencodeServeUrl: string) =>
    requestJson<{ ok: boolean; opencodeServeUrl: string }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ opencodeServeUrl }),
    }),

  listModels: () => requestJson<{ models: ModelProfileDto[] }>('/api/models'),

  saveModel: (input: {
    id?: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    modelId: string;
    isDefault?: boolean;
  }) =>
    requestJson<{ model: ModelProfileDto }>('/api/models', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  deleteModel: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/models/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  testModel: (input: { id?: string; baseUrl: string; apiKey: string; modelId: string }) =>
    requestJson<{
      ok: boolean;
      latencyMs: number;
      replyPreview?: string;
      supportsTools?: boolean;
      toolsWarning?: string;
      error?: string;
    }>('/api/models/test', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listConversations: () =>
    requestJson<{ conversations: ConversationSummary[]; globalTokenUsage: TokenUsageSummary }>(
      '/api/conversations',
    ),

  createConversation: (selectedModelId?: string) =>
    requestJson<{ conversation: ConversationDetail }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ selectedModelId }),
    }),

  getConversation: (id: string) =>
    requestJson<{ conversation: ConversationDetail; isRunning: boolean }>(
      `/api/conversations/${encodeURIComponent(id)}`,
    ),

  getWorkspaceAssets: (id: string) =>
    requestJson<{ assets: WorkspaceAssetsSummary }>(
      `/api/conversations/${encodeURIComponent(id)}/assets`,
    ),

  deleteConversation: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  updateConversation: (id: string, patch: { title?: string; pinned?: boolean }) =>
    requestJson<{ conversation: ConversationDetail; stages: ConversationStages }>(
      `/api/conversations/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    ),

  async uploadFile(convId: string, file: File): Promise<UploadedAttachment> {
    const buf = await file.arrayBuffer();
    const res = await fetch(`/api/conversations/${encodeURIComponent(convId)}/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
      },
      body: buf,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as any)?.error || `上传失败 (HTTP ${res.status})`);
    }
    return (data as { attachment: UploadedAttachment }).attachment;
  },

  attachSampleExcel: (convId: string) =>
    requestJson<{ attachment: UploadedAttachment }>(
      `/api/conversations/${encodeURIComponent(convId)}/attach-sample`,
      { method: 'POST', body: '{}' },
    ),

  attachSampleDocx: (convId: string) =>
    requestJson<{ attachment: UploadedAttachment }>(
      `/api/conversations/${encodeURIComponent(convId)}/attach-sample-docx`,
      { method: 'POST', body: '{}' },
    ),

  abortTurn: (convId: string) =>
    requestJson<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(convId)}/abort`, {
      method: 'POST',
      body: '{}',
    }),

  previewArtifact: (convId: string, artifactId: string, limit = 150) =>
    requestJson<{
      artifact: GeneratedArtifact;
      preview?: {
        sheetName: string;
        headers: string[];
        totalRows: number;
        rows: Array<Record<string, string>>;
      };
      docPreview?: {
        totalSections: number;
        sections: Array<{
          sectionId: string;
          numberLabel: string;
          level: number;
          title: string;
          content: string;
          displayRows: Array<Record<string, string>>;
        }>;
      };
      diagramPreview?: DiagramBundleStats;
    }>(
      `/api/conversations/${encodeURIComponent(convId)}/artifacts/${encodeURIComponent(artifactId)}/preview?limit=${limit}`,
    ),

  getArtifactDownloadUrl: (convId: string, artifactId: string) =>
    `/api/conversations/${encodeURIComponent(convId)}/artifacts/${encodeURIComponent(artifactId)}/download`,

  // ==================== Skill Library APIs ====================
  listSkills: () =>
    requestJson<{ installed: SkillRecordSummary[]; recommended: RecommendedSkillItem[] }>('/api/skills'),

  getSkillDetail: (slug: string) =>
    requestJson<{ skill: SkillRecordDetail }>(`/api/skills/${encodeURIComponent(slug)}`),

  saveSkill: (input: {
    slug?: string;
    displayName: string;
    description: string;
    category?: SkillCategory;
    tags?: string[];
    icon?: string;
    version?: string;
    samplePrompt?: string;
    body?: string;
    content?: string;
    source?: 'custom' | 'imported' | 'recommended';
    enabled?: boolean;
    companionFiles?: Array<{ relativePath: string; base64?: string; text?: string }>;
  }) =>
    requestJson<{ skill: SkillRecordDetail }>('/api/skills', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  toggleSkill: (slug: string, enabled: boolean) =>
    requestJson<{ skill: SkillRecordSummary }>(`/api/skills/${encodeURIComponent(slug)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),

  deleteSkill: (slug: string) =>
    requestJson<{ ok: boolean }>(`/api/skills/${encodeURIComponent(slug)}`, {
      method: 'DELETE',
    }),

  duplicateSkill: (slug: string, displayName?: string) =>
    requestJson<{ skill: SkillRecordDetail }>(`/api/skills/${encodeURIComponent(slug)}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(displayName ? { displayName } : {}),
    }),

  installRecommendedSkill: (slug: string) =>
    requestJson<{ skill: SkillRecordDetail }>(
      `/api/skills/recommended/${encodeURIComponent(slug)}/install`,
      { method: 'POST', body: '{}' },
    ),

  async uploadSkillPreview(file: File): Promise<ParsedSkillUploadPreview> {
    const buf = await file.arrayBuffer();
    const res = await fetch('/api/skills/upload-preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
      },
      body: buf,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as any)?.error || `解析技能包失败 (HTTP ${res.status})`);
    }
    return (data as { preview: ParsedSkillUploadPreview }).preview;
  },

  draftSkillWithAi: (input: { requirement: string; category?: string; modelId?: string }) =>
    requestJson<{ draft: AiSkillDraft }>('/api/skills/ai-draft', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getSkillExportUrl: (slug: string) => `/api/skills/${encodeURIComponent(slug)}/export`,
};

export async function streamChatTurn(params: {
  convId: string;
  text: string;
  hiddenContext?: string;
  modelId?: string;
  attachmentIds?: string[];
  selectedSkillSlugs?: string[];
  onInit: (payload: {
    userMessage: ChatMessageRecord;
    assistantMessage: ChatMessageRecord;
    conversationTitle: string;
  }) => void;
  onDelta: (payload: { delta: string; fullText: string }) => void;
  onTrace: (payload: { trace: TraceEventItem }) => void;
  onArtifact: (payload: { artifact: GeneratedArtifact }) => void;
  onOptions?: (payload: { optionCard: InteractiveOptionCard }) => void;
  onUsage?: (payload: {
    messageTokenUsage: TokenUsageSummary;
    totalTokenUsage: TokenUsageSummary;
  }) => void;
  onDone: (payload: {
    assistantMessage: ChatMessageRecord;
    totalTokenUsage: TokenUsageSummary;
  }) => void;
  onError: (payload: { error: string; assistantMessage?: ChatMessageRecord }) => void;
}): Promise<void> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(params.convId)}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: params.text,
      ...(params.hiddenContext ? { hiddenContext: params.hiddenContext } : {}),
      modelId: params.modelId,
      attachmentIds: params.attachmentIds,
      ...(params.selectedSkillSlugs?.length ? { selectedSkillSlugs: params.selectedSkillSlugs } : {}),
    }),
  });

  if (!res.ok || !res.body) {
    const errObj = await res.json().catch(() => ({}));
    throw new Error((errObj as any)?.error || `请求对话失败 (HTTP ${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() || '';

    for (const block of blocks) {
      if (!block.trim()) continue;
      let eventName = 'message';
      let dataStr = '';
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (eventName === 'init') params.onInit(parsed);
        else if (eventName === 'delta') params.onDelta(parsed);
        else if (eventName === 'trace') params.onTrace(parsed);
        else if (eventName === 'artifact') params.onArtifact(parsed);
        else if (eventName === 'options') params.onOptions?.(parsed);
        else if (eventName === 'usage') params.onUsage?.(parsed);
        else if (eventName === 'done') params.onDone(parsed);
        else if (eventName === 'error') params.onError(parsed);
      } catch {
        // Ignore malformed SSE block
      }
    }
  }
}
