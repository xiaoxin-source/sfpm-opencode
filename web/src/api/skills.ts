import type {
  AiSkillDraft,
  ParsedSkillUploadPreview,
  RecommendedSkillItem,
  SkillCategory,
  SkillRecordDetail,
  SkillRecordSummary,
} from '../types';
import { requestJson, uploadBinary } from './client';

export const skillsApi = {
  listSkills: () =>
    requestJson<{ installed: SkillRecordSummary[]; recommended: RecommendedSkillItem[] }>(
      '/api/skills',
    ),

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
    requestJson<{ skill: SkillRecordDetail }>(
      `/api/skills/${encodeURIComponent(slug)}/duplicate`,
      {
        method: 'POST',
        body: JSON.stringify(displayName ? { displayName } : {}),
      },
    ),

  installRecommendedSkill: (slug: string) =>
    requestJson<{ skill: SkillRecordDetail }>(
      `/api/skills/recommended/${encodeURIComponent(slug)}/install`,
      { method: 'POST', body: '{}' },
    ),

  async uploadSkillPreview(file: File): Promise<ParsedSkillUploadPreview> {
    const data = await uploadBinary<{ preview: ParsedSkillUploadPreview }>(
      '/api/skills/upload-preview',
      file,
      '解析技能包失败',
    );
    return data.preview;
  },

  draftSkillWithAi: (input: { requirement: string; category?: string; modelId?: string }) =>
    requestJson<{ draft: AiSkillDraft }>('/api/skills/ai-draft', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getSkillExportUrl: (slug: string) => `/api/skills/${encodeURIComponent(slug)}/export`,
};
