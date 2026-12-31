import type { DiagramSyntax } from '../diagram-svg';
import type { SelectedConnectorRef } from './mcp';
import type { TokenUsageSummary } from './models';
import type { SelectedSkillRef } from './skills';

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
  groupCountByHeader?: Record<string, number>;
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

export type PermissionReplyDecision = 'once' | 'always' | 'reject';

export interface PermissionApprovalItem {
  requestId: string;
  sessionId: string;
  permission: string;
  connectorId?: string;
  connectorName?: string;
  toolName: string;
  patterns: string[];
  inputPreview?: string;
  riskLevel: 'high' | 'medium';
  status: 'pending' | 'approved-once' | 'approved-always' | 'rejected' | 'expired';
  rejectReason?: string;
  createdAt: string;
  resolvedAt?: string;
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
  selectedConnectors?: SelectedConnectorRef[];
  traces?: TraceEventItem[];
  artifacts?: GeneratedArtifact[];
  optionCard?: InteractiveOptionCard;
  pendingPermissions?: PermissionApprovalItem[];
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
