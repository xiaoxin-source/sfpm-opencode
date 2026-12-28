import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
  public readonly assetsDir: string;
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
    this.assetsDir = path.resolve(serverRootDir, '..', 'opencode-assets');
    this.settingsPath = path.join(this.dataDir, 'settings.json');
    this.modelsPath = path.join(this.dataDir, 'models.json');
    this.conversationsPath = path.join(this.dataDir, 'conversations.json');

    fs.mkdirSync(this.workspacesDir, { recursive: true });

    this.settings = this.loadSettings();
    this.models = this.loadModels();
    this.conversations = this.loadConversations();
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
    return [...this.conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getConversation(id: string): ConversationRecord | undefined {
    return this.conversations.find((c) => c.id === id);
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

  /**
   * 准备或同步某个对话的专属 OpenCode 工作区：
   * - AGENTS.md
   * - 3 套领域 Skills (cosmic-methodology / requirement-doc / picture-general)
   * - 7 个自定义 Agents (1 个项目交付主控 sfpm-orchestrator + 3 支专业子智能体分队)
   * - sfpm-suite 本地 MCP Server（24 个确定性原子工具）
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

    for (const skillName of ['cosmic-methodology', 'requirement-doc', 'picture-general']) {
      const skillSrc = path.join(this.assetsDir, 'skills', skillName, 'SKILL.md');
      if (fs.existsSync(skillSrc)) {
        const destDir = path.join(wsDir, '.opencode', 'skills', skillName);
        fs.mkdirSync(destDir, { recursive: true });
        fs.copyFileSync(skillSrc, path.join(destDir, 'SKILL.md'));
      }
    }

    const mcpEntryJs = path.join(this.serverRootDir, 'dist', 'src', 'mcp-cosmic-server.js');
    const modelsMap: Record<string, { name: string }> = {};
    for (const m of this.models) {
      modelsMap[m.id] = { name: `${m.name} (${m.modelId})` };
    }
    const defaultModel = this.getModel();

    const subagentToolPolicy = {
      write: false,
      edit: false,
      bash: false,
      task: false,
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
      },
      agent: {
        'sfpm-orchestrator': {
          mode: 'primary',
          description: 'SFPM 项目交付主控智能体：统筹 COSMIC 度量、需求规格说明书与架构/UML图生成及跨阶段资产衔接',
          prompt: this.readAgentPrompt('sfpm-orchestrator.md'),
          tools: {
            write: false,
            edit: false,
            bash: false,
          },
        },
        'cosmic-architect': {
          mode: 'subagent',
          description: 'COSMIC 全局总设计师：通览全表目录树，建立全局标准数据组词表与拆解蓝图',
          prompt: this.readAgentPrompt('cosmic-architect.md'),
          tools: subagentToolPolicy,
        },
        'cosmic-builder': {
          mode: 'subagent',
          description: 'COSMIC 拆解工程师：专注单批或小表的高精度 E/R/W/X 子过程拆解与强校验闭环',
          prompt: this.readAgentPrompt('cosmic-builder.md'),
          tools: subagentToolPolicy,
        },
        'cosmic-reviewer': {
          mode: 'subagent',
          description: 'COSMIC 质检去重官：跨模块近似重复功能过程审查与同义数据组收敛',
          prompt: this.readAgentPrompt('cosmic-reviewer.md'),
          tools: subagentToolPolicy,
        },
        'req-architect': {
          mode: 'subagent',
          description: '需求文档总架构师：统一全书系统定位、标准角色称呼、领域术语与写作基调',
          prompt: this.readAgentPrompt('req-architect.md'),
          tools: subagentToolPolicy,
        },
        'req-writer': {
          mode: 'subagent',
          description: '需求文档撰写工程师：按批次撰写 Doc1/Doc2 专业需求规格章节正文并强校验闭环',
          prompt: this.readAgentPrompt('req-writer.md'),
          tools: subagentToolPolicy,
        },
        'diagram-designer': {
          mode: 'subagent',
          description: '系统架构与 UML 制图专家：绘制或修订 HTML 1280×720 架构图、PlantUML 用例图与时序图并防溢出强校验',
          prompt: this.readAgentPrompt('diagram-designer.md'),
          tools: subagentToolPolicy,
        },
      },
      permission: {
        '*': 'allow',
        external_directory: 'deny',
        doom_loop: 'deny',
      },
    };

    const configStr = JSON.stringify(opencodeConfig, null, 2);
    const sig = crypto.createHash('sha256').update(configStr).digest('hex');
    const cfgPath = path.join(wsDir, 'opencode.json');
    const prevSig = this.workspaceConfigSignatures.get(convId);
    const existingDiskSig = fs.existsSync(cfgPath)
      ? crypto.createHash('sha256').update(fs.readFileSync(cfgPath, 'utf8')).digest('hex')
      : '';

    const configChanged = existingDiskSig !== '' && existingDiskSig !== sig;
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
