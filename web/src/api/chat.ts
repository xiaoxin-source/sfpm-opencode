import type {
  ChatMessageRecord,
  ConversationDetail,
  ConversationStages,
  ConversationSummary,
  DiagramBundleStats,
  GeneratedArtifact,
  InteractiveOptionCard,
  PermissionApprovalItem,
  PermissionReplyDecision,
  TokenUsageSummary,
  TraceEventItem,
  UploadedAttachment,
  WorkspaceAssetsSummary,
} from '../types';
import { requestJson, uploadBinary } from './client';

export const chatApi = {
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
    const data = await uploadBinary<{ attachment: UploadedAttachment }>(
      `/api/conversations/${encodeURIComponent(convId)}/upload`,
      file,
      '上传失败',
    );
    return data.attachment;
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

  replyPermission: (
    convId: string,
    requestId: string,
    reply: PermissionReplyDecision,
    message?: string,
  ) =>
    requestJson<{ ok: boolean; permission: PermissionApprovalItem | null }>(
      `/api/conversations/${encodeURIComponent(convId)}/permissions/${encodeURIComponent(requestId)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({ reply, ...(message ? { message } : {}) }),
      },
    ),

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
};

export async function streamChatTurn(params: {
  convId: string;
  text: string;
  hiddenContext?: string;
  modelId?: string;
  attachmentIds?: string[];
  selectedSkillSlugs?: string[];
  selectedConnectorIds?: string[];
  onInit: (payload: {
    userMessage: ChatMessageRecord;
    assistantMessage: ChatMessageRecord;
    conversationTitle: string;
  }) => void;
  onDelta: (payload: { delta: string; fullText: string }) => void;
  onTrace: (payload: { trace: TraceEventItem }) => void;
  onArtifact: (payload: { artifact: GeneratedArtifact }) => void;
  onOptions?: (payload: { optionCard: InteractiveOptionCard }) => void;
  onPermission?: (payload: { permission: PermissionApprovalItem }) => void;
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
      ...(params.selectedConnectorIds?.length ? { selectedConnectorIds: params.selectedConnectorIds } : {}),
    }),
  });

  if (!res.ok || !res.body) {
    const errObj = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errObj?.error || `请求对话失败 (HTTP ${res.status})`);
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
        else if (eventName === 'permission') params.onPermission?.(parsed);
        else if (eventName === 'usage') params.onUsage?.(parsed);
        else if (eventName === 'done') params.onDone(parsed);
        else if (eventName === 'error') params.onError(parsed);
      } catch {
        // Ignore malformed SSE block
      }
    }
  }
}
