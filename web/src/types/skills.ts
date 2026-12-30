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

export interface SelectedSkillRef {
  slug: string;
  displayName: string;
}
