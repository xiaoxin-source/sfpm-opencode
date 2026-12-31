export const COSMIC_TEMPLATE_14_HEADERS = [
  '修订标识',
  '子系统',
  '一级模块',
  '二级模块',
  '三级模块',
  '功能用户',
  '功能用户需求',
  '触发条件',
  '功能过程',
  '子过程描述',
  '数据移动类型',
  '数据组',
  '数据属性',
  'COSMIC功能点数',
] as const;

export const COSMIC_CORE_13_HEADERS = [
  '子系统',
  '一级模块',
  '二级模块',
  '三级模块',
  '功能用户',
  '功能用户需求',
  '触发条件',
  '功能过程',
  '子过程描述',
  '数据移动类型',
  '数据组',
  '数据属性',
  'COSMIC功能点数',
] as const;

export const COSMIC_DEFAULT_INPUT_6_HEADERS = [
  '子系统',
  '一级模块',
  '二级模块',
  '三级模块',
  '功能用户',
  '功能用户需求',
] as const;

export const COSMIC_GENERATED_7_HEADERS = [
  '触发条件',
  '功能过程',
  '子过程描述',
  '数据移动类型',
  '数据组',
  '数据属性',
  'COSMIC功能点数',
] as const;

export type CosmicMoveType = 'E' | 'R' | 'W' | 'X';

export interface ModelProfile {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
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

export type AttachmentKind = 'excel' | 'docx-template';

export interface UploadedAttachment {
  id: string;
  originalName: string;
  storedName: string;
  relativePath: string;
  sizeBytes: number;
  uploadedAt: string;
  fileKind?: AttachmentKind;
}

export interface CosmicStats {
  inputRowCount: number;
  outputRowCount: number;
  functionalProcessCount: number;
  totalCfp: number;
  moveCounts: Record<CosmicMoveType, number>;
  validationPassed: boolean;
  errorCount: number;
  warningCount: number;
}

export type RequirementDocMode = 'doc1' | 'doc2';

export interface RequirementDocStats {
  docMode: RequirementDocMode;
  totalSections: number;
  generatedSections: number;
  embeddedDiagramCount: number;
  totalWords: number;
  templateUsed: string;
  sourceExcelName: string;
  validationPassed: boolean;
}

export type DiagramKind = 'ARCHITECTURE' | 'USE_CASE' | 'SEQUENCE';
export type DiagramSyntax = 'html' | 'architecture-json' | 'plantuml' | 'plantuml-sequence';

export interface DiagramRevisionEntry {
  revisionNo: number;
  feedback?: string;
  diagramSyntax: DiagramSyntax;
  diagramCode: string;
  createdAt: string;
}

export interface DiagramItemRecord {
  diagramId: string;
  kind: DiagramKind;
  sortOrder: number;
  title: string;
  titlePath: string[];
  diagramSyntax: DiagramSyntax;
  diagramCode: string;
  revisionNo: number;
  lastFeedback?: string;
  revisions: DiagramRevisionEntry[];
  updatedAt: string;
}

export interface DiagramBundleStats {
  totalDiagrams: number;
  architectureCount: number;
  useCaseCount: number;
  sequenceCount: number;
  sourceExcelName: string;
  items: Array<{
    diagramId: string;
    kind: DiagramKind;
    title: string;
    titlePath: string[];
    diagramSyntax: DiagramSyntax;
    diagramCode: string;
    revisionNo: number;
  }>;
}

export type ArtifactType = 'cosmic-excel' | 'requirement-docx' | 'diagram-bundle';

export interface ArtifactSourceLineage {
  sourceExcelPath?: string;
  sourceCosmicArtifactId?: string;
  sourceCosmicVersion?: number;
  templateDocxPath?: string;
}

export interface GeneratedArtifact {
  id: string;
  artifactType?: ArtifactType;
  fileName: string;
  relativePath: string;
  version: number;
  createdAt: string;
  note?: string;
  lineage?: ArtifactSourceLineage;
  /** COSMIC Excel 专属统计 */
  stats?: CosmicStats;
  /** 需求规格说明书 Word 专属统计 */
  docStats?: RequirementDocStats;
  /** 架构图与 UML 图表集专属统计与源码 */
  diagramStats?: DiagramBundleStats;
}

export interface InteractiveOptionItem {
  label: string;
  description?: string;
  /** 点击该选项后直接发送给智能体的确认文本（当 action 为 send-reply 或未设时） */
  replyText?: string;
  /** 可选特殊前端动作：直接唤起上传 Excel 或上传 Word 模板对话框 */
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
  docMode: RequirementDocMode;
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
  /** 各可选切图列对应的去重模块分组数（供前端表单实时动态计算预估图表张数） */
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
  /** 可选：需求规格说明书气泡内联可视化点选配置表单 */
  reqDocForm?: ReqDocConfigFormSpec;
  /** 可选：系统架构图与 UML 图气泡内联可视化点选配置表单 */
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

export interface SelectedConnectorRef {
  id: string;
  displayName: string;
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
  /** 可选内部结构化指令（如表单 JSON 参数），仅传给后台智能体，不在前端用户气泡中展示 */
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

export interface ConversationRecord {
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

export interface CosmicSourceRow {
  sequenceNumber: number;
  excelRowNumber: number;
  data: Record<string, string>;
  lockedFields: string[];
}

export interface CosmicResultRow {
  rowIndex: number;
  sequenceNumber: number;
  sort: number;
  data: Record<string, string>;
}

export interface CosmicBlueprint {
  domainSummary: string;
  functionalUsers: string[];
  standardDataGroups: Array<{
    name: string;
    description: string;
    sampleAttributes: string;
    synonymsToAvoid?: string[];
  }>;
  granularityRules: string[];
  createdAt: string;
}

export interface RequirementBlueprint {
  systemPositioning: string;
  standardActors: string[];
  domainTerminology: Array<{ term: string; definition: string }>;
  writingTone: string;
  createdAt: string;
}

export interface PlannedDocSection {
  sectionId: string;
  level: number;
  numberLabel: string;
  title: string;
  titlePath: string[];
  generateEnabled: boolean;
  targetWordCount: number;
  validationFields: string[];
  content: string;
  displayRows: Array<Record<string, string>>;
  sourceRecords: Array<Record<string, string>>;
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

export type McpTransportType = 'remote' | 'local';
export type McpToolPolicy = 'allow' | 'ask' | 'deny';
export type McpConnectorCategory =
  | 'builtin'
  | 'collaboration'
  | 'engineering'
  | 'data'
  | 'browser'
  | 'custom';
export type McpConnectorSource = 'builtin' | 'recommended' | 'custom' | 'imported';

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSummary?: string;
  readOnlyHint?: boolean;
}

export interface McpConnectorTestResult {
  ok: boolean;
  testedAt: string;
  latencyMs: number;
  serverName?: string;
  serverVersion?: string;
  tools: McpToolInfo[];
  error?: string;
}

export interface McpConnectorLastTest {
  ok: boolean;
  testedAt: string;
  latencyMs: number;
  toolCount: number;
  serverName?: string;
  serverVersion?: string;
  error?: string;
}

export interface McpConnectorSummary {
  id: string;
  displayName: string;
  description: string;
  category: McpConnectorCategory;
  source: McpConnectorSource;
  transport: McpTransportType;
  enabled: boolean;
  builtIn: boolean;
  tags: string[];
  url?: string;
  headers?: Record<string, string>;
  secretHeaderKeys?: string[];
  command?: string[];
  environment?: Record<string, string>;
  secretEnvKeys?: string[];
  timeoutMs: number;
  /** 外部连接器写/未知操作默认权限策略（默认 ask：调用前人工弹窗确认） */
  defaultWritePolicy: McpToolPolicy;
  /** 逐工具三态权限覆盖（allow=自动允许 / ask=需人工确认 / deny=禁用） */
  toolPolicies: Record<string, McpToolPolicy>;
  disabledTools: string[];
  discoveredTools: McpToolInfo[];
  lastTest?: McpConnectorLastTest;
  createdAt: string;
  updatedAt: string;
}

export interface RecommendedMcpTemplate {
  id: string;
  displayName: string;
  description: string;
  category: McpConnectorCategory;
  transport: McpTransportType;
  tags: string[];
  url?: string;
  headers?: Record<string, string>;
  command?: string[];
  environment?: Record<string, string>;
  timeoutMs: number;
  setupHint: string;
  installed: boolean;
}
