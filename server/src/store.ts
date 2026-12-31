import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { McpManager } from './mcp-manager.js';
import { SkillManager } from './skill-manager.js';
import type {
  ConversationRecord,
  GeneratedArtifact,
  InteractiveOptionCard,
  ModelProfile,
  TokenUsageSummary,
} from './types.js';

export interface StudioSettings {
  opencodeServeUrl: string;
  opencodeServeUsername?: string;
  opencodeServePassword?: string;
}

export function emptyTokenUsage(): TokenUsageSummary {
  return {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    requestCount: 0,
    estimated: false,
  };
}

export class StudioStore {
  public readonly dataDir: string;
  public readonly workspacesDir: string;
  public readonly opencodeDepsSeedDir: string;
  public readonly assetsDir: string;
  public readonly skillManager: SkillManager;
  public readonly mcpManager: McpManager;
  private readonly settingsPath: string;
  private readonly modelsPath: string;
  private readonly conversationsPath: string;

  private settings: StudioSettings;
  private models: ModelProfile[] = [];
  private conversations: ConversationRecord[] = [];
  private workspaceConfigSignatures = new Map<string, string>();

  constructor(public readonly serverRootDir: string) {
    this.dataDir = path.join(serverRootDir, 'data');
    this.workspacesDir = path.join(this.dataDir, 'workspaces');
    this.opencodeDepsSeedDir = path.join(this.dataDir, 'opencode-deps-seed');
    this.assetsDir = path.resolve(serverRootDir, '..', 'opencode-assets');
    this.settingsPath = path.join(this.dataDir, 'settings.json');
    this.modelsPath = path.join(this.dataDir, 'models.json');
    this.conversationsPath = path.join(this.dataDir, 'conversations.json');

    fs.mkdirSync(this.workspacesDir, { recursive: true });

    this.settings = this.loadSettings();
    this.models = this.loadModels();
    this.conversations = this.loadConversations();
    this.skillManager = new SkillManager(this.dataDir, this.assetsDir);
    this.mcpManager = new McpManager(this.dataDir, serverRootDir);
  }

  private loadSettings(): StudioSettings {
    const defaults: StudioSettings = {
      opencodeServeUrl: process.env.OPENCODE_SERVE_URL || 'http://127.0.0.1:4096',
      opencodeServeUsername: 'opencode',
      opencodeServePassword: process.env.OPENCODE_SERVER_PASSWORD || '',
    };
    if (fs.existsSync(this.settingsPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) as Partial<StudioSettings>;
        return { ...defaults, ...raw };
      } catch {
        return defaults;
      }
    }
    fs.writeFileSync(this.settingsPath, JSON.stringify(defaults, null, 2), 'utf8');
    return defaults;
  }

  private loadModels(): ModelProfile[] {
    if (fs.existsSync(this.modelsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.modelsPath, 'utf8')) as ModelProfile[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch {
        // Fall through
      }
    }

    const now = new Date().toISOString();
    let seeded: ModelProfile | null = null;

    const legacyLabDb = 'G:\\sfpm-opencode-lab\\server\\data\\db.json';
    if (fs.existsSync(legacyLabDb)) {
      try {
        const legacy = JSON.parse(fs.readFileSync(legacyLabDb, 'utf8')) as {
          settings?: { llmBaseUrl?: string; llmApiKey?: string; llmModelId?: string };
        };
        const s = legacy.settings;
        if (s?.llmBaseUrl && s?.llmModelId) {
          seeded = {
            id: 'default-llm',
            name: `${s.llmModelId}（默认）`,
            baseUrl: s.llmBaseUrl,
            apiKey: s.llmApiKey || '',
            modelId: s.llmModelId,
            isDefault: true,
            createdAt: now,
            updatedAt: now,
          };
        }
      } catch {
        seeded = null;
      }
    }

    const initial: ModelProfile[] = seeded
      ? [seeded]
      : [
          {
            id: 'deepseek-chat',
            name: 'DeepSeek V3 (deepseek-chat)',
            baseUrl: 'https://api.deepseek.com/v1',
            apiKey: '',
            modelId: 'deepseek-chat',
            isDefault: true,
            createdAt: now,
            updatedAt: now,
          },
        ];

    fs.writeFileSync(this.modelsPath, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }

  private loadConversations(): ConversationRecord[] {
    if (!fs.existsSync(this.conversationsPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.conversationsPath, 'utf8')) as ConversationRecord[];
      if (!Array.isArray(parsed)) return [];
      for (const conv of parsed) {
        for (const msg of conv.messages || []) {
          if (msg.status === 'streaming') {
            msg.status = 'aborted';
            msg.error = '服务重启，流式响应已中断';
          }
        }
      }
      return parsed;
    } catch {
      return [];
    }
  }

  saveSettings(patch: Partial<StudioSettings>): StudioSettings {
    this.settings = { ...this.settings, ...patch };
    this.writeJsonAtomic(this.settingsPath, this.settings);
    return this.settings;
  }

  getSettings(): StudioSettings {
    return this.settings;
  }

  listModels(): ModelProfile[] {
    return this.models;
  }

  getModel(id?: string): ModelProfile | undefined {
    if (id) {
      const found = this.models.find((m) => m.id === id);
      if (found) return found;
    }
    return this.models.find((m) => m.isDefault) || this.models[0];
  }

  upsertModel(input: {
    id?: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    modelId: string;
    isDefault?: boolean;
  }): ModelProfile {
    const now = new Date().toISOString();
    const cleanId =
      input.id?.trim() ||
      `m_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

    const idx = this.models.findIndex((m) => m.id === cleanId);
    const shouldBeDefault = Boolean(input.isDefault) || this.models.length === 0;
    if (shouldBeDefault) {
      for (const m of this.models) m.isDefault = false;
    }

    let record: ModelProfile;
    if (idx >= 0) {
      const prev = this.models[idx];
      const effectiveKey = input.apiKey === '********' ? prev.apiKey : input.apiKey.trim();
      record = {
        ...prev,
        name: input.name.trim() || input.modelId.trim(),
        baseUrl: input.baseUrl.trim(),
        apiKey: effectiveKey,
        modelId: input.modelId.trim(),
        isDefault: shouldBeDefault ? true : prev.isDefault,
        updatedAt: now,
      };
      this.models[idx] = record;
    } else {
      record = {
        id: cleanId,
        name: input.name.trim() || input.modelId.trim(),
        baseUrl: input.baseUrl.trim(),
        apiKey: input.apiKey.trim(),
        modelId: input.modelId.trim(),
        isDefault: shouldBeDefault,
        createdAt: now,
        updatedAt: now,
      };
      this.models.push(record);
    }

    if (!this.models.some((m) => m.isDefault) && this.models.length > 0) {
      this.models[0].isDefault = true;
    }

    this.writeJsonAtomic(this.modelsPath, this.models);
    return record;
  }

  deleteModel(id: string): boolean {
    if (this.models.length <= 1) {
      throw new Error('至少需要保留 1 个模型配置');
    }
    const before = this.models.length;
    this.models = this.models.filter((m) => m.id !== id);
    if (this.models.length < before) {
      if (!this.models.some((m) => m.isDefault) && this.models.length > 0) {
        this.models[0].isDefault = true;
      }
      this.writeJsonAtomic(this.modelsPath, this.models);
      return true;
    }
    return false;
  }

  listConversations(): ConversationRecord[] {
    return [...this.conversations].sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }

  getConversation(id: string): ConversationRecord | undefined {
    return this.conversations.find((c) => c.id === id);
  }

  updateConversation(
    id: string,
    patch: { title?: string; pinned?: boolean },
  ): ConversationRecord | undefined {
    const conv = this.conversations.find((c) => c.id === id);
    if (!conv) return undefined;
    if (typeof patch.title === 'string') {
      const cleaned = patch.title.trim().slice(0, 120);
      if (cleaned) {
        conv.title = cleaned;
      }
    }
    if (typeof patch.pinned === 'boolean') {
      conv.pinned = patch.pinned;
    }
    this.saveConversations();
    return conv;
  }

  createConversation(params: { title?: string; selectedModelId?: string } = {}): ConversationRecord {
    const now = new Date().toISOString();
    const id = `conv_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const defaultModel = this.getModel(params.selectedModelId);
    const conv: ConversationRecord = {
      id,
      title: params.title?.trim() || '新 SFPM 智能交付会话',
      createdAt: now,
      updatedAt: now,
      selectedModelId: defaultModel?.id,
      uploads: [],
      artifacts: [],
      messages: [],
      totalTokenUsage: emptyTokenUsage(),
    };
    this.conversations.unshift(conv);
    this.saveConversations();
    return conv;
  }

  deleteConversation(id: string): boolean {
    const idx = this.conversations.findIndex((c) => c.id === id);
    if (idx < 0) return false;
    this.conversations.splice(idx, 1);
    this.saveConversations();
    const ws = this.getWorkspaceDir(id);
    if (fs.existsSync(ws)) {
      const linkedNm = path.join(ws, '.opencode', 'node_modules');
      try {
        if (fs.lstatSync(linkedNm).isSymbolicLink()) {
          fs.unlinkSync(linkedNm);
        }
      } catch {
        // Ignore if not present or not a symlink/junction
      }
      try {
        fs.rmSync(ws, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Ignore transient Windows lock
      }
    }
    this.workspaceConfigSignatures.delete(id);
    return true;
  }

  private writeJsonAtomic(filePath: string, payload: unknown): void {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    const serialized = JSON.stringify(payload, null, 2);
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch {
      // Windows fallback when target is briefly locked by antivirus/indexer
      fs.writeFileSync(filePath, serialized, 'utf8');
      try {
        fs.unlinkSync(tmpPath);
      } catch {}
    }
  }

  saveConversations(): void {
    // Keep conversations.json lean: cap inline diagramStats.items at 24 per artifact (full items live in workspace artifacts_manifest.json & state/diagrams.json)
    const compactConvs = this.conversations.map((c) => {
      const trimArt = (a: ConversationRecord['artifacts'][number]) => {
        if (a.artifactType === 'diagram-bundle' && a.diagramStats && a.diagramStats.items.length > 24) {
          return {
            ...a,
            diagramStats: {
              ...a.diagramStats,
              items: a.diagramStats.items.slice(0, 24),
            },
          };
        }
        return a;
      };
      return {
        ...c,
        artifacts: (c.artifacts || []).map(trimArt),
        messages: (c.messages || []).map((m) =>
          m.artifacts?.length ? { ...m, artifacts: m.artifacts.map(trimArt) } : m,
        ),
      };
    });
    this.writeJsonAtomic(this.conversationsPath, compactConvs);
  }

  getWorkspaceDir(convId: string): string {
    const safe = convId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.workspacesDir, safe);
  }

  private readAgentPrompt(fileName: string): string {
    const p = path.join(this.assetsDir, 'agents', fileName);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim() : '';
  }

  private hasValidOpencodeDeps(opencodeDir: string): boolean {
    const pkgPath = path.join(opencodeDir, 'package.json');
    const nmPath = path.join(opencodeDir, 'node_modules');
    if (!fs.existsSync(pkgPath) || !fs.existsSync(nmPath)) return false;
    try {
      if (fs.statSync(pkgPath).size < 2) return false;
      return (
        fs.existsSync(path.join(nmPath, '@opencode-ai', 'plugin')) ||
        fs.existsSync(path.join(nmPath, '@ai-sdk', 'openai-compatible'))
      );
    } catch {
      return false;
    }
  }

  /**
   * 从任意健康会话工作区的 `.opencode` 目录提取一次共享依赖种子到 `server/data/opencode-deps-seed/`，
   * 避免后续新会话在内网/弱网下由 OpenCode 重新联网安装 53MB 依赖导致 `POST /session` 超时卡死。
   */
  captureOpencodeDepsSeedFromWorkspace(wsDir: string): boolean {
    if (this.hasValidOpencodeDeps(this.opencodeDepsSeedDir)) return true;
    const srcDir = path.join(wsDir, '.opencode');
    if (!this.hasValidOpencodeDeps(srcDir)) return false;

    const srcNm = path.join(srcDir, 'node_modules');
    try {
      if (fs.lstatSync(srcNm).isSymbolicLink()) {
        const resolved = fs.realpathSync(srcNm);
        if (path.resolve(resolved) === path.resolve(path.join(this.opencodeDepsSeedDir, 'node_modules'))) {
          return true;
        }
      }
    } catch {
      return false;
    }

    const stageDir = path.join(
      this.dataDir,
      `.opencode-deps-seed.${process.pid}.${crypto.randomBytes(2).toString('hex')}.tmp`,
    );
    try {
      fs.mkdirSync(stageDir, { recursive: true });
      for (const metaFile of ['package.json', 'package-lock.json', 'bun.lock', 'bun.lockb']) {
        const srcMeta = path.join(srcDir, metaFile);
        if (fs.existsSync(srcMeta)) {
          fs.copyFileSync(srcMeta, path.join(stageDir, metaFile));
        }
      }
      fs.cpSync(srcNm, path.join(stageDir, 'node_modules'), { recursive: true, dereference: true });

      if (this.hasValidOpencodeDeps(this.opencodeDepsSeedDir)) {
        fs.rmSync(stageDir, { recursive: true, force: true });
        return true;
      }
      if (fs.existsSync(this.opencodeDepsSeedDir)) {
        fs.rmSync(this.opencodeDepsSeedDir, { recursive: true, force: true });
      }
      fs.renameSync(stageDir, this.opencodeDepsSeedDir);
      return this.hasValidOpencodeDeps(this.opencodeDepsSeedDir);
    } catch {
      try {
        fs.rmSync(stageDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure
      }
      return false;
    }
  }

  private ensureOpencodeDepsSeed(): boolean {
    if (this.hasValidOpencodeDeps(this.opencodeDepsSeedDir)) return true;
    if (!fs.existsSync(this.workspacesDir)) return false;
    try {
      const entries = fs.readdirSync(this.workspacesDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const candidateWs = path.join(this.workspacesDir, entry.name);
        if (this.hasValidOpencodeDeps(path.join(candidateWs, '.opencode'))) {
          if (this.captureOpencodeDepsSeedFromWorkspace(candidateWs)) {
            return true;
          }
        }
      }
    } catch {
      // Ignore scan error
    }
    return false;
  }

  /**
   * 为新会话工作区预置 `.opencode/{package.json, package-lock.json, node_modules}`：
   * 优先通过目录联接（Windows junction）共享 `opencode-deps-seed/node_modules`（<1ms、0 额外磁盘、0 联网）；
   * 若受限文件系统不支持联接则自动回退为本地复制。
   */
  private seedWorkspaceOpencodeDeps(wsDir: string): void {
    const wsOpencodeDir = path.join(wsDir, '.opencode');
    fs.mkdirSync(wsOpencodeDir, { recursive: true });
    if (this.hasValidOpencodeDeps(wsOpencodeDir)) return;
    if (!this.ensureOpencodeDepsSeed()) return;

    try {
      for (const metaFile of ['package.json', 'package-lock.json', 'bun.lock', 'bun.lockb']) {
        const seedMeta = path.join(this.opencodeDepsSeedDir, metaFile);
        const targetMeta = path.join(wsOpencodeDir, metaFile);
        if (fs.existsSync(seedMeta) && !fs.existsSync(targetMeta)) {
          fs.copyFileSync(seedMeta, targetMeta);
        }
      }

      const seedNm = path.join(this.opencodeDepsSeedDir, 'node_modules');
      const targetNm = path.join(wsOpencodeDir, 'node_modules');
      let targetExists = false;
      try {
        const stat = fs.lstatSync(targetNm);
        targetExists = true;
        if (stat.isSymbolicLink()) {
          fs.unlinkSync(targetNm);
          targetExists = false;
        } else {
          fs.rmSync(targetNm, { recursive: true, force: true });
          targetExists = false;
        }
      } catch {
        targetExists = false;
      }

      if (!targetExists) {
        try {
          fs.symlinkSync(seedNm, targetNm, process.platform === 'win32' ? 'junction' : 'dir');
        } catch {
          fs.cpSync(seedNm, targetNm, { recursive: true });
        }
      }
    } catch {
      // Non-fatal: OpenCode can still attempt bootstrap if seeding fails
    }
  }

  /**
   * 准备或同步某个对话的专属 OpenCode 工作区：
   * - AGENTS.md
   * - 3 套领域 Skills (cosmic-methodology / requirement-doc / picture-general)
   * - 7 个自定义 Agents (1 个项目交付主控 sfpm-orchestrator + 3 支专业子智能体分队)
   * - sfpm-suite 本地 MCP Server（29 个确定性工具）
   * - 预置 `.opencode` 共享依赖（免除新会话联网装包超时）
   */
  prepareWorkspace(convId: string, serverBaseUrl: string): { workspaceDir: string; configChanged: boolean } {
    const wsDir = this.getWorkspaceDir(convId);
    const uploadsDir = path.join(wsDir, 'uploads');
    const outputsDir = path.join(wsDir, 'outputs');
    const stateDir = path.join(wsDir, 'state');

    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.mkdirSync(outputsDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });

    const agentsMdSrc = path.join(this.assetsDir, 'AGENTS.md');
    if (fs.existsSync(agentsMdSrc)) {
      fs.copyFileSync(agentsMdSrc, path.join(wsDir, 'AGENTS.md'));
    }

    const { signature: skillsSig } = this.skillManager.syncEnabledSkillsToWorkspace(wsDir);
    const skillsSigPath = path.join(stateDir, 'skills_signature.txt');
    const prevDiskSkillsSig = fs.existsSync(skillsSigPath)
      ? fs.readFileSync(skillsSigPath, 'utf8').trim()
      : '';
    const skillsChanged = prevDiskSkillsSig !== '' && prevDiskSkillsSig !== skillsSig;
    if (prevDiskSkillsSig !== skillsSig) {
      fs.writeFileSync(skillsSigPath, skillsSig, 'utf8');
    }

    this.seedWorkspaceOpencodeDeps(wsDir);

    const mcpEntryJs = path.join(this.serverRootDir, 'dist', 'src', 'mcp-cosmic-server.js');
    const modelsMap: Record<string, { name: string }> = {};
    for (const m of this.models) {
      modelsMap[m.id] = { name: `${m.name} (${m.modelId})` };
    }
    const defaultModel = this.getModel();

    const {
      mcpEntries: externalMcpEntries,
      enabledExternalIds,
      orchestratorDisabledToolRules,
      permissionRules: externalMcpPermissionRules,
    } = this.mcpManager.buildOpencodeExternalMcpBundle();

    // Tighten subagent tool allowlists: disable all external MCPs + wildcard sfpm-suite, then allow only each subagent's exact deterministic tools.
    const externalMcpDenyForSubagent: Record<string, false> = {};
    for (const extId of enabledExternalIds) {
      externalMcpDenyForSubagent[`${extId}_*`] = false;
    }

    const baseSubagentToolPolicy: Record<string, boolean> = {
      write: false,
      edit: false,
      bash: false,
      task: false,
      'sfpm-suite_*': false,
      ...externalMcpDenyForSubagent,
    };

    const makeSubagentTools = (allowedSfpmTools: string[]): Record<string, boolean> => {
      const policy: Record<string, boolean> = { ...baseSubagentToolPolicy };
      for (const toolName of allowedSfpmTools) {
        policy[`sfpm-suite_${toolName}`] = true;
      }
      return policy;
    };

    const opencodeConfig = {
      $schema: 'https://opencode.ai/config.json',
      default_agent: 'sfpm-orchestrator',
      model: `sfpm-models/${defaultModel?.id || 'default-llm'}`,
      provider: {
        'sfpm-models': {
          npm: '@ai-sdk/openai-compatible',
          name: 'SFPM Studio Model Router',
          options: {
            baseURL: `${serverBaseUrl.replace(/\/+$/, '')}/llm-proxy/conv/${encodeURIComponent(convId)}/v1`,
            apiKey: 'sfpm-studio-local-proxy',
          },
          models: modelsMap,
        },
      },
      mcp: {
        'sfpm-suite': {
          type: 'local',
          command: [process.execPath, mcpEntryJs],
          environment: {
            SFPM_WORKSPACE_DIR: wsDir,
            SFPM_LLM_PROXY_BASE_URL: `${serverBaseUrl.replace(/\/+$/, '')}/llm-proxy/conv/${encodeURIComponent(convId)}/v1`,
            SFPM_DATA_DIR: this.dataDir,
          },
          enabled: true,
          timeout: 1800000,
        },
        ...externalMcpEntries,
      },
      agent: {
        'sfpm-orchestrator': {
          mode: 'primary',
          description: 'SFPM 项目交付主控智能体：统筹 COSMIC 度量、需求规格说明书、架构/UML图及外部 MCP 连接器协作',
          prompt: this.readAgentPrompt('sfpm-orchestrator.md'),
          tools: {
            write: false,
            edit: false,
            bash: false,
            ...orchestratorDisabledToolRules,
          },
        },
        'cosmic-architect': {
          mode: 'subagent',
          description: 'COSMIC 全局总设计师：通览全表目录树，建立全局标准数据组词表与拆解蓝图',
          prompt: this.readAgentPrompt('cosmic-architect.md'),
          tools: makeSubagentTools(['cosmic_save_blueprint']),
        },
        'cosmic-builder': {
          mode: 'subagent',
          description: 'COSMIC 拆解工程师：专注单批或小表的高精度 E/R/W/X 子过程拆解与强校验闭环',
          prompt: this.readAgentPrompt('cosmic-builder.md'),
          tools: makeSubagentTools(['cosmic_save_rows', 'cosmic_validate']),
        },
        'cosmic-reviewer': {
          mode: 'subagent',
          description: 'COSMIC 质检去重官：跨模块近似重复功能过程审查与同义数据组收敛',
          prompt: this.readAgentPrompt('cosmic-reviewer.md'),
          tools: makeSubagentTools([
            'cosmic_find_duplicates',
            'cosmic_query_rows',
            'cosmic_patch_rows',
            'cosmic_validate',
          ]),
        },
        'req-architect': {
          mode: 'subagent',
          description: '需求文档总架构师：统一全书系统定位、标准角色称呼、领域术语与写作基调',
          prompt: this.readAgentPrompt('req-architect.md'),
          tools: makeSubagentTools(['req_save_blueprint']),
        },
        'req-writer': {
          mode: 'subagent',
          description: '需求文档撰写工程师：按批次撰写 Doc1/Doc2 专业需求规格章节正文并强校验闭环',
          prompt: this.readAgentPrompt('req-writer.md'),
          tools: makeSubagentTools(['req_save_sections', 'req_validate']),
        },
        'diagram-designer': {
          mode: 'subagent',
          description: '系统架构与 UML 制图专家：绘制或修订 HTML 1280×720 架构图、PlantUML 用例图与时序图并防溢出强校验',
          prompt: this.readAgentPrompt('diagram-designer.md'),
          tools: makeSubagentTools(['pic_query_diagrams', 'pic_save_diagram']),
        },
      },
      permission: {
        '*': 'allow',
        external_directory: 'deny',
        doom_loop: 'deny',
        ...externalMcpPermissionRules,
      },
    };

    const configStr = JSON.stringify(opencodeConfig, null, 2);
    const sig = crypto.createHash('sha256').update(configStr).digest('hex');
    const cfgPath = path.join(wsDir, 'opencode.json');
    const prevSig = this.workspaceConfigSignatures.get(convId);
    const existingDiskSig = fs.existsSync(cfgPath)
      ? crypto.createHash('sha256').update(fs.readFileSync(cfgPath, 'utf8')).digest('hex')
      : '';

    const configChanged = (existingDiskSig !== '' && existingDiskSig !== sig) || skillsChanged;
    if (existingDiskSig !== sig || prevSig !== sig) {
      fs.writeFileSync(cfgPath, configStr, 'utf8');
      this.workspaceConfigSignatures.set(convId, sig);
    }

    return { workspaceDir: wsDir, configChanged };
  }

  readWorkspaceArtifacts(convId: string): GeneratedArtifact[] {
    const manifestPath = path.join(this.getWorkspaceDir(convId), 'state', 'artifacts_manifest.json');
    if (!fs.existsSync(manifestPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { artifacts?: GeneratedArtifact[] };
      return Array.isArray(parsed.artifacts) ? parsed.artifacts : [];
    } catch {
      return [];
    }
  }

  readWorkspaceOptionCards(convId: string): InteractiveOptionCard[] {
    const p = path.join(this.getWorkspaceDir(convId), 'state', 'option_cards.json');
    if (!fs.existsSync(p)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { cards?: InteractiveOptionCard[] };
      return Array.isArray(parsed.cards) ? parsed.cards : [];
    } catch {
      return [];
    }
  }
}
