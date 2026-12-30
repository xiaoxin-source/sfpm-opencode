import type { HealthResponse, ModelProfileDto } from '../types';
import { requestJson } from './client';

export const modelsApi = {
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
};
