import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {
  McpConnectorCategory,
  McpConnectorLastTest,
  McpConnectorSource,
  McpConnectorSummary,
  McpConnectorTestResult,
  McpToolInfo,
  McpToolPolicy,
  McpTransportType,
  RecommendedMcpTemplate,
} from './types.js';

export const BUILTIN_SFPM_MCP_ID = 'sfpm-suite';
export const MASKED_MCP_SECRET = '********';

interface PersistedMcpConnector {
  id: string;
  displayName: string;
  description: string;
  category: McpConnectorCategory;
  source: McpConnectorSource;
  transport: McpTransportType;
  enabled: boolean;
  tags: string[];
  url?: string;
  headers?: Record<string, string>;
  command?: string[];
  environment?: Record<string, string>;
  timeoutMs: number;
  defaultWritePolicy?: McpToolPolicy;
  toolPolicies?: Record<string, McpToolPolicy>;
  disabledTools: string[];
  discoveredTools: McpToolInfo[];
  lastTest?: McpConnectorLastTest;
  createdAt: string;
  updatedAt: string;
}

interface McpRegistryFile {
  version: number;
  connectors: PersistedMcpConnector[];
}

export interface UpsertMcpConnectorInput {
  id?: string;
  displayName: string;
  description?: string;
  category?: McpConnectorCategory;
  source?: McpConnectorSource;
  transport: McpTransportType;
  enabled?: boolean;
  tags?: string[];
  url?: string;
  headers?: Record<string, string>;
  command?: string[];
  environment?: Record<string, string>;
  timeoutMs?: number;
  defaultWritePolicy?: McpToolPolicy;
  toolPolicies?: Record<string, McpToolPolicy>;
  disabledTools?: string[];
  discoveredTools?: McpToolInfo[];
  lastTest?: McpConnectorLastTest;
}

const BUILTIN_SFPM_TOOLS: McpToolInfo[] = [
  { name: 'workspace_list_assets', description: '盘点当前会话全部文件资产与上下游版本状态', readOnlyHint: true },
  { name: 'ui_present_options', description: '向对话区推送快捷确认卡或可视化参数配置表单', readOnlyHint: false },
  { name: 'excel_inspect', description: '探查上传 Excel 的 Sheet、表头、空列、脏行与规模', readOnlyHint: true },
  { name: 'excel_extract_rows', description: '展开合并单元格并提取 COSMIC 源需求行与目录骨架', readOnlyHint: false },
  { name: 'cosmic_create_from_text', description: '从自然语言口述需求直接创建结构化输入行', readOnlyHint: false },
  { name: 'cosmic_import_existing', description: '导入已有或半成品 8-14 列 COSMIC 拆分表', readOnlyHint: false },
  { name: 'cosmic_save_blueprint', description: '保存全表标准数据组词表与拆解粒度蓝图', readOnlyHint: false },
  { name: 'cosmic_batch_generate', description: '高并发批量生成全表 COSMIC 子过程与强校验', readOnlyHint: false },
  { name: 'cosmic_split_batches', description: '按模块层级拆分 COSMIC 输入批次', readOnlyHint: false },
  { name: 'cosmic_save_rows', description: '保存单批或全表 COSMIC 拆解子过程行', readOnlyHint: false },
  { name: 'cosmic_merge_batches', description: '合并所有 COSMIC 分批拆解结果', readOnlyHint: false },
  { name: 'cosmic_validate', description: '执行 COSMIC 国际规范与源列防篡改强校验', readOnlyHint: true },
  { name: 'cosmic_find_duplicates', description: '扫描跨模块近似重复功能过程与同义数据组', readOnlyHint: true },
  { name: 'cosmic_query_rows', description: '按序号、行号或关键词查询当前 COSMIC 结果行', readOnlyHint: true },
  { name: 'cosmic_patch_rows', description: '对 COSMIC 结果执行原子级局部修改', readOnlyHint: false },
  { name: 'excel_export_cosmic', description: '按标准 14 列模板样式导出新版 COSMIC Excel', readOnlyHint: false },
  { name: 'req_inspect_and_recommend', description: '分析 Excel 表头与模板状态并推荐需求文档参数', readOnlyHint: true },
  { name: 'req_plan_sections', description: '按配置规划需求规格说明书章节骨架与撰写批次', readOnlyHint: false },
  { name: 'req_save_blueprint', description: '保存全书角色称呼、术语表与写作基调蓝图', readOnlyHint: false },
  { name: 'req_batch_generate', description: '高并发批量撰写全书 Doc1/Doc2 章节正文', readOnlyHint: false },
  { name: 'req_save_sections', description: '保存或局部覆盖指定需求文档章节正文', readOnlyHint: false },
  { name: 'req_validate', description: '校验需求文档章节完整性与规约要素规范', readOnlyHint: true },
  { name: 'req_query_sections', description: '按章节号或关键词检索当前需求文档正文', readOnlyHint: true },
  { name: 'req_export_docx', description: '原包克隆套打模板导出需求规格说明书 Word', readOnlyHint: false },
  { name: 'pic_plan_tasks', description: '规划功能架构图、用例图与时序图绘制任务包', readOnlyHint: false },
  { name: 'pic_batch_generate', description: '并发批量生成并离线强校验全部设计图表', readOnlyHint: false },
  { name: 'pic_save_diagram', description: '保存或按审图意见修订单张图表源码', readOnlyHint: false },
  { name: 'pic_query_diagrams', description: '查询已生成的图表清单与完整源码', readOnlyHint: true },
  { name: 'pic_publish_bundle', description: '发布在线审图卡片并可选高清嵌入 Word 文档', readOnlyHint: false },
];

const RECOMMENDED_MCP_CATALOG: Array<Omit<RecommendedMcpTemplate, 'installed'>> = [
  {
    id: 'http-custom-mcp',
    displayName: '通用远程 HTTP / SSE 连接器',
    description: '接入公司自建或第三方标准 Streamable HTTP / SSE 协议 MCP 服务，支持自定义请求头鉴权。',
    category: 'custom',
    transport: 'remote',
    tags: ['HTTP', 'SSE', '企业内网', '通用接入'],
    url: 'http://127.0.0.1:8080/mcp',
    headers: {
      Authorization: 'Bearer your-token',
    },
    timeoutMs: 20000,
    setupHint: '填入内网 MCP 服务地址及鉴权 Header（无鉴权可删除 Authorization 行），点击「测试连通」即可自动拉取全部可用工具。',
  },
  {
    id: 'gitlab-mcp',
    displayName: 'GitLab 代码与需求库',
    description: '连接企业 GitLab 实例，查询项目仓库、Issue、合并请求（MR）与变更记录，辅助需求评审与技术方案撰写。',
    category: 'engineering',
    transport: 'local',
    tags: ['GitLab', '研发协同', 'Issue', 'MR'],
    command: ['npx', '-y', '@modelcontextprotocol/server-gitlab'],
    environment: {
      GITLAB_API_URL: 'https://gitlab.example.com/api/v4',
      GITLAB_PERSONAL_ACCESS_TOKEN: '',
    },
    timeoutMs: 25000,
    setupHint: '填写企业内网 GitLab API 地址与只读/读写 Personal Access Token（需服务端已安装 Node/npx）。',
  },
  {
    id: 'github-mcp',
    displayName: 'GitHub 仓库与 Issue',
    description: '检索 GitHub 仓库代码、Issue、Pull Request 与发布记录，支持自动汇总迭代变更和研发周报。',
    category: 'engineering',
    transport: 'remote',
    tags: ['GitHub', '代码库', 'PR', 'Issue'],
    url: 'https://api.githubcopilot.com/mcp/',
    headers: {
      Authorization: 'Bearer ghp_your_token',
    },
    timeoutMs: 20000,
    setupHint: '填入 GitHub Personal Access Token，若需只读访问可在连通后关闭写入类工具。',
  },
  {
    id: 'postgres-readonly',
    displayName: 'PostgreSQL 数据库查询',
    description: '以只读方式探查表结构、字段注释与业务统计数据，直接支撑数据模型设计、COSMIC 数据属性梳理与接口规格编写。',
    category: 'data',
    transport: 'local',
    tags: ['PostgreSQL', '表结构', '只读查询', '数据建模'],
    command: ['npx', '-y', '@modelcontextprotocol/server-postgres', 'postgresql://readonly:password@127.0.0.1:5432/mydb'],
    environment: {},
    timeoutMs: 20000,
    setupHint: '强烈建议仅配置数据库只读账号连接串，避免误写入生产数据。',
  },
  {
    id: 'feishu-docs',
    displayName: '飞书文档与知识库',
    description: '连接飞书开放平台 MCP，读取飞书云文档、Wiki 知识库与多维表格内容，辅助需求输入整理与评审纪要沉淀。',
    category: 'collaboration',
    transport: 'remote',
    tags: ['飞书', '云文档', 'Wiki', '办公协同'],
    url: 'http://127.0.0.1:8787/mcp',
    headers: {
      Authorization: 'Bearer your-feishu-mcp-token',
    },
    timeoutMs: 25000,
    setupHint: '指向团队部署的飞书 MCP 网关地址并填入鉴权令牌。',
  },
  {
    id: 'context7-docs',
    displayName: 'Context7 技术文档查询',
    description: '实时检索主流开源框架与 SDK 的最新官方文档和代码示例，降低架构设计与技术方案中的版本误差。',
    category: 'engineering',
    transport: 'remote',
    tags: ['技术文档', 'SDK', '架构设计'],
    url: 'https://mcp.context7.com/mcp',
    headers: {},
    timeoutMs: 20000,
    setupHint: '外网可直连测试，若处于纯内网环境请改为公司代理地址。',
  },
];

export function normalizeMcpToolPolicy(raw?: string, fallback: McpToolPolicy = 'ask'): McpToolPolicy {
  if (raw === 'allow' || raw === 'ask' || raw === 'deny') return raw;
  return fallback;
}

function normalizeToolPoliciesMap(
  rawPolicies?: Record<string, string>,
  disabledTools?: string[],
): Record<string, McpToolPolicy> {
  const out: Record<string, McpToolPolicy> = {};
  if (rawPolicies && typeof rawPolicies === 'object') {
    for (const [toolName, policy] of Object.entries(rawPolicies)) {
      const k = String(toolName || '').trim();
      if (!k) continue;
      if (policy === 'allow' || policy === 'ask' || policy === 'deny') {
        out[k] = policy;
      }
    }
  }
  for (const name of disabledTools || []) {
    const k = String(name || '').trim();
    if (k && !out[k]) {
      out[k] = 'deny';
    }
  }
  return out;
}

export function resolveEffectiveMcpToolPolicy(
  tool: McpToolInfo,
  defaultWritePolicy: McpToolPolicy,
  toolPolicies: Record<string, McpToolPolicy>,
  disabledTools: string[],
): McpToolPolicy {
  const explicit = toolPolicies[tool.name];
  if (explicit) return explicit;
  if (disabledTools.includes(tool.name)) return 'deny';
  if (tool.readOnlyHint === true) return 'allow';
  return defaultWritePolicy;
}

export function isSensitiveMcpKey(key: string): boolean {
  return /token|secret|key|pass|auth|cookie|credential|private/i.test(key);
}

function isSensitiveMcpValue(val: string): boolean {
  return /^(?:Bearer|Basic|Token)\s+\S+/i.test(val.trim());
}

export function normalizeMcpConnectorId(raw: string): string {
  const normalized = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return normalized;
}

export function normalizeMcpCategory(raw?: string): McpConnectorCategory {
  if (
    raw === 'builtin' ||
    raw === 'collaboration' ||
    raw === 'engineering' ||
    raw === 'data' ||
    raw === 'browser' ||
    raw === 'custom'
  ) {
    return raw;
  }
  return 'custom';
}

function inferReadOnlyHint(toolName: string, explicit?: boolean): boolean | undefined {
  if (typeof explicit === 'boolean') return explicit;
  const lower = toolName.toLowerCase();
  if (
    /(?:^|_|-)(?:delete|remove|drop|destroy|write|create|update|patch|put|post|edit|modify|set|send|publish|merge|exec|run|execute|insert|upsert)(?:$|_|-)/.test(
      lower,
    )
  ) {
    return false;
  }
  if (
    /(?:^|_|-)(?:get|list|read|search|query|find|fetch|inspect|describe|show|check|validate|status|info|count|view)(?:$|_|-)/.test(
      lower,
    )
  ) {
    return true;
  }
  return undefined;
}

function summarizeInputSchema(inputSchema: unknown): string | undefined {
  if (!inputSchema || typeof inputSchema !== 'object') return undefined;
  const props = (inputSchema as { properties?: Record<string, unknown> }).properties;
  if (!props || typeof props !== 'object') return undefined;
  const keys = Object.keys(props);
  if (keys.length === 0) return undefined;
  const requiredSet = new Set(
    Array.isArray((inputSchema as { required?: unknown[] }).required)
      ? ((inputSchema as { required?: unknown[] }).required as string[])
      : [],
  );
  return keys
    .slice(0, 8)
    .map((k) => (requiredSet.has(k) ? `${k}*` : k))
    .join(', ');
}

function cleanStringRecord(input?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input)) {
    const key = String(k || '').trim();
    if (!key) continue;
    out[key] = String(v ?? '');
  }
  return out;
}

function mergeMaskedRecord(
  incoming: Record<string, string> | undefined,
  existing: Record<string, string> | undefined,
): Record<string, string> {
  const cleaned = cleanStringRecord(incoming);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(cleaned)) {
    if (v === MASKED_MCP_SECRET && existing && existing[k] !== undefined) {
      out[k] = existing[k];
    } else {
      out[k] = v;
    }
  }
  return out;
}

function maskRecordForPublic(record?: Record<string, string>): {
  masked: Record<string, string>;
  secretKeys: string[];
} {
  const masked: Record<string, string> = {};
  const secretKeys: string[] = [];
  if (!record) return { masked, secretKeys };
  for (const [k, v] of Object.entries(record)) {
    if (v && (isSensitiveMcpKey(k) || isSensitiveMcpValue(v))) {
      masked[k] = MASKED_MCP_SECRET;
      secretKeys.push(k);
    } else {
      masked[k] = v;
    }
  }
  return { masked, secretKeys };
}

function validateRemoteUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('远程 MCP 服务地址 (URL) 不能为空');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('远程 MCP 服务地址格式无效，请填写合法的 http:// 或 https:// 地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('远程 MCP 服务地址仅支持 http:// 或 https:// 协议');
  }
  return parsed.toString();
}

function validateLocalCommand(rawCmd?: string[]): string[] {
  const parts = Array.isArray(rawCmd)
    ? rawCmd.map((p) => String(p ?? '').trim()).filter(Boolean)
    : [];
  if (parts.length === 0) {
    throw new Error('本地 Stdio MCP 启动命令不能为空（例如 npx -y @modelcontextprotocol/server-xxx）');
  }
  return parts;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export async function probeMcpServerTools(params: {
  transport: McpTransportType;
  url?: string;
  headers?: Record<string, string>;
  command?: string[];
  environment?: Record<string, string>;
  timeoutMs?: number;
}): Promise<McpConnectorTestResult> {
  const startedAt = Date.now();
  const testedAt = new Date().toISOString();
  const effectiveTimeout = Math.max(3000, Math.min(30000, Math.floor(params.timeoutMs || 15000)));

  const runWithTransport = async (
    transportFactory: () => StreamableHTTPClientTransport | SSEClientTransport | StdioClientTransport,
  ): Promise<McpConnectorTestResult> => {
    const client = new Client(
      { name: 'sfpm-opencode-studio', version: '1.0.0' },
      { capabilities: {} },
    );
    const transport = transportFactory();
    try {
      await withTimeout(
        client.connect(transport),
        effectiveTimeout,
        `连接 MCP 服务超时（>${Math.round(effectiveTimeout / 1000)}秒）`,
      );
      const listRes = await withTimeout(
        client.listTools(),
        effectiveTimeout,
        `拉取 MCP 工具清单超时（>${Math.round(effectiveTimeout / 1000)}秒）`,
      );
      const serverVersion = client.getServerVersion?.();
      const tools: McpToolInfo[] = (listRes.tools || []).map((t) => ({
        name: t.name,
        description: t.description ? String(t.description).trim() : undefined,
        inputSummary: summarizeInputSchema(t.inputSchema),
        readOnlyHint: inferReadOnlyHint(t.name, t.annotations?.readOnlyHint),
      }));
      return {
        ok: true,
        testedAt,
        latencyMs: Math.max(1, Date.now() - startedAt),
        serverName: serverVersion?.name,
        serverVersion: serverVersion?.version,
        tools,
      };
    } finally {
      await client.close().catch(() => {});
      if ('close' in transport && typeof transport.close === 'function') {
        await transport.close().catch(() => {});
      }
    }
  };

  try {
    if (params.transport === 'remote') {
      const safeUrl = validateRemoteUrl(params.url || '');
      const headers = cleanStringRecord(params.headers);
      try {
        return await runWithTransport(
          () =>
            new StreamableHTTPClientTransport(new URL(safeUrl), {
              requestInit: Object.keys(headers).length > 0 ? { headers } : undefined,
            }),
        );
      } catch (streamErr) {
        // Fallback to legacy SSE MCP transport if Streamable HTTP fails
        try {
          return await runWithTransport(
            () =>
              new SSEClientTransport(new URL(safeUrl), {
                requestInit: Object.keys(headers).length > 0 ? { headers } : undefined,
              }),
          );
        } catch (sseErr) {
          const msgA = streamErr instanceof Error ? streamErr.message : String(streamErr);
          const msgB = sseErr instanceof Error ? sseErr.message : String(sseErr);
          throw new Error(msgA === msgB ? msgA : `${msgA}（SSE 回退亦失败：${msgB}）`);
        }
      }
    }

    const cmdParts = validateLocalCommand(params.command);
    const mergedEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string') mergedEnv[k] = v;
    }
    for (const [k, v] of Object.entries(cleanStringRecord(params.environment))) {
      mergedEnv[k] = v;
    }

    return await runWithTransport(
      () =>
        new StdioClientTransport({
          command: cmdParts[0],
          args: cmdParts.slice(1),
          env: mergedEnv,
          stderr: 'pipe',
        }),
    );
  } catch (err) {
    return {
      ok: false,
      testedAt,
      latencyMs: Math.max(1, Date.now() - startedAt),
      tools: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function parseMcpImportJson(rawJson: string): UpsertMcpConnectorInput[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`JSON 格式解析失败：${err instanceof Error ? err.message : String(err)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请粘贴有效的 JSON 对象（支持 mcpServers / mcp / 单个连接器定义）');
  }

  const root = parsed as Record<string, unknown>;
  let entries: Array<[string, Record<string, unknown>]> = [];

  if (root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)) {
    entries = Object.entries(root.mcpServers as Record<string, Record<string, unknown>>);
  } else if (root.mcp && typeof root.mcp === 'object' && !Array.isArray(root.mcp)) {
    entries = Object.entries(root.mcp as Record<string, Record<string, unknown>>);
  } else if (typeof root.url === 'string' || root.command !== undefined) {
    const id = String(root.id || root.name || 'imported-mcp');
    entries = [[id, root]];
  } else {
    entries = Object.entries(root).filter(
      ([, v]) => Boolean(v && typeof v === 'object' && !Array.isArray(v)),
    ) as Array<[string, Record<string, unknown>]>;
  }

  if (entries.length === 0) {
    throw new Error('未在 JSON 中找到可导入的 MCP 连接器配置（请检查是否包含 mcpServers、mcp、url 或 command 字段）');
  }

  const results: UpsertMcpConnectorInput[] = [];
  for (const [rawKey, cfg] of entries) {
    if (!cfg || typeof cfg !== 'object') continue;
    const id = normalizeMcpConnectorId(String(cfg.id || rawKey));
    if (!id) {
      throw new Error(`连接器标识「${rawKey}」无效，请使用英文、数字、短横线或下划线`);
    }
    if (id === BUILTIN_SFPM_MCP_ID) {
      throw new Error(`标识 "${BUILTIN_SFPM_MCP_ID}" 为系统内置核心引擎保留，无法覆盖`);
    }

    const urlStr = typeof cfg.url === 'string' ? cfg.url.trim() : '';
    const hasCommand =
      (Array.isArray(cfg.command) && cfg.command.length > 0) ||
      (typeof cfg.command === 'string' && cfg.command.trim().length > 0);
    const explicitType = String(cfg.type || '').toLowerCase();
    const transport: McpTransportType =
      explicitType === 'remote' || (urlStr && !hasCommand) ? 'remote' : 'local';

    let command: string[] | undefined;
    if (transport === 'local') {
      if (Array.isArray(cfg.command)) {
        command = cfg.command.map((x) => String(x)).filter(Boolean);
      } else if (typeof cfg.command === 'string' && cfg.command.trim()) {
        const extraArgs = Array.isArray(cfg.args) ? cfg.args.map((x) => String(x)) : [];
        command = [cfg.command.trim(), ...extraArgs];
      }
      validateLocalCommand(command);
    } else {
      validateRemoteUrl(urlStr);
    }

    const headersRaw =
      cfg.headers && typeof cfg.headers === 'object' && !Array.isArray(cfg.headers)
        ? cleanStringRecord(cfg.headers as Record<string, string>)
        : {};
    const envObj = cfg.environment ?? cfg.env;
    const environmentRaw =
      envObj && typeof envObj === 'object' && !Array.isArray(envObj)
        ? cleanStringRecord(envObj as Record<string, string>)
        : {};

    const timeoutVal = Number(cfg.timeout ?? cfg.timeoutMs ?? 20000);
    const timeoutMs = Number.isFinite(timeoutVal)
      ? Math.max(3000, Math.min(300000, Math.floor(timeoutVal)))
      : 20000;

    results.push({
      id,
      displayName: String(cfg.displayName || cfg.name || rawKey).trim() || id,
      description: String(cfg.description || `通过 JSON 导入的 ${transport === 'remote' ? '远程' : '本地'} MCP 连接器`).trim(),
      category: normalizeMcpCategory(typeof cfg.category === 'string' ? cfg.category : undefined),
      source: 'imported',
      transport,
      enabled: cfg.enabled !== false,
      tags: Array.isArray(cfg.tags) ? cfg.tags.map((t) => String(t).trim()).filter(Boolean) : [transport === 'remote' ? 'HTTP/SSE' : 'Stdio'],
      ...(transport === 'remote' ? { url: urlStr, headers: headersRaw } : { command, environment: environmentRaw }),
      timeoutMs,
      disabledTools: Array.isArray(cfg.disabledTools)
        ? cfg.disabledTools.map((t) => String(t).trim()).filter(Boolean)
        : [],
    });
  }

  return results;
}

export class McpManager {
  private readonly registryPath: string;
  private readonly serverRootDir: string;
  private registry: McpRegistryFile;

  constructor(dataDir: string, serverRootDir: string) {
    this.registryPath = path.join(dataDir, 'mcp-connectors.json');
    this.serverRootDir = serverRootDir;
    this.registry = this.loadRegistry();
  }

  private loadRegistry(): McpRegistryFile {
    if (!fs.existsSync(this.registryPath)) {
      return { version: 1, connectors: [] };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.registryPath, 'utf8')) as Partial<McpRegistryFile>;
      return {
        version: 1,
        connectors: Array.isArray(parsed.connectors) ? parsed.connectors : [],
      };
    } catch {
      return { version: 1, connectors: [] };
    }
  }

  private saveRegistry(): void {
    fs.mkdirSync(path.dirname(this.registryPath), { recursive: true });
    const tmp = `${this.registryPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.registry, null, 2), 'utf8');
    fs.renameSync(tmp, this.registryPath);
  }

  private buildBuiltinSummary(): McpConnectorSummary {
    const now = '2026-01-01T00:00:00.000Z';
    return {
      id: BUILTIN_SFPM_MCP_ID,
      displayName: 'SFPM 核心交付引擎 (sfpm-suite)',
      description: '内置 COSMIC 功能点度量、需求规格说明书保真套打与架构/UML 2.5 制图 29 项确定性工程工具，随会话自动挂载。',
      category: 'builtin',
      source: 'builtin',
      transport: 'local',
      enabled: true,
      builtIn: true,
      tags: ['系统核心', 'COSMIC', '需求文档', 'UML 2.5'],
      timeoutMs: 1800000,
      defaultWritePolicy: 'allow',
      toolPolicies: {},
      disabledTools: [],
      discoveredTools: BUILTIN_SFPM_TOOLS,
      lastTest: {
        ok: true,
        testedAt: now,
        latencyMs: 1,
        toolCount: BUILTIN_SFPM_TOOLS.length,
        serverName: 'sfpm-suite',
        serverVersion: '2.0.0',
      },
      createdAt: now,
      updatedAt: now,
    };
  }

  private toPublicSummary(rec: PersistedMcpConnector): McpConnectorSummary {
    const { masked: maskedHeaders, secretKeys: secretHeaderKeys } = maskRecordForPublic(rec.headers);
    const { masked: maskedEnv, secretKeys: secretEnvKeys } = maskRecordForPublic(rec.environment);
    const defaultWritePolicy = normalizeMcpToolPolicy(rec.defaultWritePolicy, 'ask');
    const toolPolicies = normalizeToolPoliciesMap(rec.toolPolicies, rec.disabledTools);
    const disabledTools = [
      ...new Set([
        ...(rec.disabledTools || []),
        ...Object.entries(toolPolicies)
          .filter(([, p]) => p === 'deny')
          .map(([k]) => k),
      ]),
    ];
    return {
      id: rec.id,
      displayName: rec.displayName,
      description: rec.description,
      category: rec.category,
      source: rec.source,
      transport: rec.transport,
      enabled: rec.enabled,
      builtIn: false,
      tags: rec.tags,
      ...(rec.transport === 'remote'
        ? { url: rec.url, headers: maskedHeaders, secretHeaderKeys }
        : { command: rec.command, environment: maskedEnv, secretEnvKeys }),
      timeoutMs: rec.timeoutMs,
      defaultWritePolicy,
      toolPolicies,
      disabledTools,
      discoveredTools: rec.discoveredTools || [],
      lastTest: rec.lastTest,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  listConnectors(): { connectors: McpConnectorSummary[]; recommended: RecommendedMcpTemplate[] } {
    const connectors: McpConnectorSummary[] = [
      this.buildBuiltinSummary(),
      ...this.registry.connectors.map((c) => this.toPublicSummary(c)),
    ];
    const installedIds = new Set(connectors.map((c) => c.id));
    const recommended: RecommendedMcpTemplate[] = RECOMMENDED_MCP_CATALOG.map((tpl) => ({
      ...tpl,
      installed: installedIds.has(tpl.id),
    }));
    return { connectors, recommended };
  }

  getConnectorSummary(id: string): McpConnectorSummary | null {
    const norm = normalizeMcpConnectorId(id);
    if (norm === BUILTIN_SFPM_MCP_ID) return this.buildBuiltinSummary();
    const rec = this.registry.connectors.find((c) => c.id === norm);
    return rec ? this.toPublicSummary(rec) : null;
  }

  upsertConnector(input: UpsertMcpConnectorInput): McpConnectorSummary {
    const id = normalizeMcpConnectorId(input.id || input.displayName);
    if (!id) {
      throw new Error('请填写有效的连接器标识（英文、数字、短横线或下划线）');
    }
    if (id === BUILTIN_SFPM_MCP_ID) {
      throw new Error('内置核心连接器 sfpm-suite 受系统保护，无法修改或覆盖');
    }
    const displayName = String(input.displayName || '').trim() || id;
    const description = String(input.description || '').trim() || `${displayName} 外部 MCP 连接器`;
    const transport: McpTransportType = input.transport === 'local' ? 'local' : 'remote';

    const existing = this.registry.connectors.find((c) => c.id === id);
    const now = new Date().toISOString();

    let url: string | undefined;
    let headers: Record<string, string> | undefined;
    let command: string[] | undefined;
    let environment: Record<string, string> | undefined;

    if (transport === 'remote') {
      url = validateRemoteUrl(input.url || '');
      headers = mergeMaskedRecord(input.headers, existing?.headers);
    } else {
      command = validateLocalCommand(input.command);
      environment = mergeMaskedRecord(input.environment, existing?.environment);
    }

    const timeoutRaw = Number(input.timeoutMs ?? existing?.timeoutMs ?? 20000);
    const timeoutMs = Number.isFinite(timeoutRaw)
      ? Math.max(3000, Math.min(300000, Math.floor(timeoutRaw)))
      : 20000;

    const tags = Array.isArray(input.tags)
      ? [...new Set(input.tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 8)
      : existing?.tags || [transport === 'remote' ? 'HTTP/SSE' : 'Stdio'];

    const defaultWritePolicy = normalizeMcpToolPolicy(
      input.defaultWritePolicy ?? existing?.defaultWritePolicy,
      'ask',
    );
    const incomingPolicies =
      input.toolPolicies !== undefined
        ? normalizeToolPoliciesMap(input.toolPolicies, input.disabledTools)
        : normalizeToolPoliciesMap(existing?.toolPolicies, input.disabledTools ?? existing?.disabledTools);
    const disabledTools = [
      ...new Set(
        Object.entries(incomingPolicies)
          .filter(([, p]) => p === 'deny')
          .map(([k]) => k),
      ),
    ];

    const nextRecord: PersistedMcpConnector = {
      id,
      displayName,
      description,
      category: normalizeMcpCategory(input.category || existing?.category),
      source: input.source || existing?.source || 'custom',
      transport,
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing ? existing.enabled : true,
      tags,
      ...(transport === 'remote' ? { url, headers } : { command, environment }),
      timeoutMs,
      defaultWritePolicy,
      toolPolicies: incomingPolicies,
      disabledTools,
      discoveredTools: input.discoveredTools ?? existing?.discoveredTools ?? [],
      lastTest: input.lastTest ?? existing?.lastTest,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const idx = this.registry.connectors.findIndex((c) => c.id === id);
    if (idx >= 0) {
      this.registry.connectors[idx] = nextRecord;
    } else {
      this.registry.connectors.push(nextRecord);
    }
    this.saveRegistry();
    return this.toPublicSummary(nextRecord);
  }

  toggleConnector(id: string, enabled: boolean): McpConnectorSummary {
    const norm = normalizeMcpConnectorId(id);
    if (norm === BUILTIN_SFPM_MCP_ID) {
      throw new Error('内置核心连接器 sfpm-suite 不可停用');
    }
    const rec = this.registry.connectors.find((c) => c.id === norm);
    if (!rec) {
      throw new Error(`未找到连接器: ${id}`);
    }
    rec.enabled = Boolean(enabled);
    rec.updatedAt = new Date().toISOString();
    this.saveRegistry();
    return this.toPublicSummary(rec);
  }

  updateToolPermissions(
    id: string,
    params: {
      disabledTools?: string[];
      toolPolicies?: Record<string, McpToolPolicy>;
      defaultWritePolicy?: McpToolPolicy;
    },
  ): McpConnectorSummary {
    const norm = normalizeMcpConnectorId(id);
    if (norm === BUILTIN_SFPM_MCP_ID) {
      throw new Error('内置核心连接器 sfpm-suite 不支持修改核心工具权限');
    }
    const rec = this.registry.connectors.find((c) => c.id === norm);
    if (!rec) {
      throw new Error(`未找到连接器: ${id}`);
    }
    if (params.defaultWritePolicy) {
      rec.defaultWritePolicy = normalizeMcpToolPolicy(params.defaultWritePolicy, 'ask');
    }
    if (params.toolPolicies !== undefined) {
      rec.toolPolicies = normalizeToolPoliciesMap(params.toolPolicies);
      rec.disabledTools = Object.entries(rec.toolPolicies)
        .filter(([, p]) => p === 'deny')
        .map(([k]) => k);
    } else if (params.disabledTools !== undefined) {
      const nextDisabled = [...new Set(params.disabledTools.map((t) => String(t).trim()).filter(Boolean))];
      const nextPolicies: Record<string, McpToolPolicy> = { ...(rec.toolPolicies || {}) };
      for (const [k, v] of Object.entries(nextPolicies)) {
        if (v === 'deny' && !nextDisabled.includes(k)) {
          delete nextPolicies[k];
        }
      }
      for (const name of nextDisabled) {
        nextPolicies[name] = 'deny';
      }
      rec.toolPolicies = nextPolicies;
      rec.disabledTools = nextDisabled;
    }
    rec.updatedAt = new Date().toISOString();
    this.saveRegistry();
    return this.toPublicSummary(rec);
  }

  updateDisabledTools(id: string, disabledTools: string[]): McpConnectorSummary {
    return this.updateToolPermissions(id, { disabledTools });
  }

  deleteConnector(id: string): boolean {
    const norm = normalizeMcpConnectorId(id);
    if (norm === BUILTIN_SFPM_MCP_ID) {
      throw new Error('内置核心连接器 sfpm-suite 受系统保护，不可删除');
    }
    const before = this.registry.connectors.length;
    this.registry.connectors = this.registry.connectors.filter((c) => c.id !== norm);
    if (this.registry.connectors.length === before) return false;
    this.saveRegistry();
    return true;
  }

  importFromJson(rawJson: string): McpConnectorSummary[] {
    const parsed = parseMcpImportJson(rawJson);
    return parsed.map((item) => this.upsertConnector(item));
  }

  async testConnector(id: string): Promise<{ result: McpConnectorTestResult; connector: McpConnectorSummary }> {
    const norm = normalizeMcpConnectorId(id);
    if (norm === BUILTIN_SFPM_MCP_ID) {
      const mcpEntryJs = path.join(this.serverRootDir, 'dist', 'src', 'mcp-cosmic-server.js');
      const result = await probeMcpServerTools({
        transport: 'local',
        command: [process.execPath, mcpEntryJs],
        timeoutMs: 12000,
      });
      return { result, connector: this.buildBuiltinSummary() };
    }

    const rec = this.registry.connectors.find((c) => c.id === norm);
    if (!rec) {
      throw new Error(`未找到连接器: ${id}`);
    }

    const result = await probeMcpServerTools({
      transport: rec.transport,
      url: rec.url,
      headers: rec.headers,
      command: rec.command,
      environment: rec.environment,
      timeoutMs: rec.timeoutMs,
    });

    rec.lastTest = {
      ok: result.ok,
      testedAt: result.testedAt,
      latencyMs: result.latencyMs,
      toolCount: result.tools.length,
      serverName: result.serverName,
      serverVersion: result.serverVersion,
      error: result.error,
    };
    if (result.ok) {
      rec.discoveredTools = result.tools;
    }
    rec.updatedAt = new Date().toISOString();
    this.saveRegistry();

    return { result, connector: this.toPublicSummary(rec) };
  }

  async testDraftConnector(input: {
    id?: string;
    transport: McpTransportType;
    url?: string;
    headers?: Record<string, string>;
    command?: string[];
    environment?: Record<string, string>;
    timeoutMs?: number;
  }): Promise<McpConnectorTestResult> {
    const normId = input.id ? normalizeMcpConnectorId(input.id) : '';
    const existing = normId ? this.registry.connectors.find((c) => c.id === normId) : undefined;
    const headers = input.transport === 'remote' ? mergeMaskedRecord(input.headers, existing?.headers) : undefined;
    const environment =
      input.transport === 'local' ? mergeMaskedRecord(input.environment, existing?.environment) : undefined;

    return probeMcpServerTools({
      transport: input.transport,
      url: input.url,
      headers,
      command: input.command,
      environment,
      timeoutMs: input.timeoutMs,
    });
  }

  /**
   * 构造写入 opencode.json 的外部 MCP 配置映射 + 主控禁用工具策略 + 运行时 permission 规则（allow / ask / deny）。
   */
  buildOpencodeExternalMcpBundle(): {
    mcpEntries: Record<string, Record<string, unknown>>;
    enabledExternalIds: string[];
    orchestratorDisabledToolRules: Record<string, false>;
    permissionRules: Record<string, McpToolPolicy>;
  } {
    const mcpEntries: Record<string, Record<string, unknown>> = {};
    const enabledExternalIds: string[] = [];
    const orchestratorDisabledToolRules: Record<string, false> = {};
    const permissionRules: Record<string, McpToolPolicy> = {};

    for (const rec of this.registry.connectors) {
      if (!rec.enabled) continue;
      enabledExternalIds.push(rec.id);

      if (rec.transport === 'remote' && rec.url) {
        const entry: Record<string, unknown> = {
          type: 'remote',
          url: rec.url,
          enabled: true,
          timeout: rec.timeoutMs || 20000,
        };
        if (rec.headers && Object.keys(rec.headers).length > 0) {
          entry.headers = rec.headers;
        }
        mcpEntries[rec.id] = entry;
      } else if (rec.transport === 'local' && rec.command && rec.command.length > 0) {
        const entry: Record<string, unknown> = {
          type: 'local',
          command: rec.command,
          enabled: true,
          timeout: rec.timeoutMs || 20000,
        };
        if (rec.environment && Object.keys(rec.environment).length > 0) {
          entry.environment = rec.environment;
        }
        mcpEntries[rec.id] = entry;
      }

      const defaultWritePolicy = normalizeMcpToolPolicy(rec.defaultWritePolicy, 'ask');
      const policies = normalizeToolPoliciesMap(rec.toolPolicies, rec.disabledTools);
      const disabledList = rec.disabledTools || [];

      // Wildcard fallback for any undiscovered tools on this external connector
      permissionRules[`${rec.id}_*`] = defaultWritePolicy;

      // Per-discovered-tool effective policy (read-only defaults to allow; write/unknown follows defaultWritePolicy)
      const seenTools = new Set<string>();
      for (const tool of rec.discoveredTools || []) {
        seenTools.add(tool.name);
        const eff = resolveEffectiveMcpToolPolicy(tool, defaultWritePolicy, policies, disabledList);
        permissionRules[`${rec.id}_${tool.name}`] = eff;
        if (eff === 'deny') {
          orchestratorDisabledToolRules[`${rec.id}_${tool.name}`] = false;
        }
      }

      // Any explicit policy override for a tool not in discoveredTools
      for (const [toolName, policy] of Object.entries(policies)) {
        if (seenTools.has(toolName)) continue;
        permissionRules[`${rec.id}_${toolName}`] = policy;
        if (policy === 'deny') {
          orchestratorDisabledToolRules[`${rec.id}_${toolName}`] = false;
        }
      }
    }

    return { mcpEntries, enabledExternalIds, orchestratorDisabledToolRules, permissionRules };
  }

  /**
   * 根据 OpenCode 运行时 permission 名（如 demo-gitlab_delete_issue）解析对应的外部连接器与工具信息。
   */
  resolvePermissionTarget(rawPermission: string): {
    connectorId?: string;
    connectorName?: string;
    toolName: string;
    riskLevel: 'high' | 'medium';
  } {
    const clean = String(rawPermission || '').trim();
    const candidates = [...this.registry.connectors].sort((a, b) => b.id.length - a.id.length);
    for (const rec of candidates) {
      const prefix = `${rec.id}_`;
      if (clean.startsWith(prefix)) {
        const toolName = clean.slice(prefix.length) || clean;
        const found = (rec.discoveredTools || []).find((t) => t.name === toolName);
        const readOnly = inferReadOnlyHint(toolName, found?.readOnlyHint);
        return {
          connectorId: rec.id,
          connectorName: rec.displayName,
          toolName,
          riskLevel: readOnly === false ? 'high' : 'medium',
        };
      }
    }
    const readOnly = inferReadOnlyHint(clean);
    return {
      toolName: clean || 'external_action',
      riskLevel: readOnly === false ? 'high' : 'medium',
    };
  }

  /**
   * 返回所有敏感密钥明文值（长度 >= 6），供日志/SSE 执行轨迹脱敏使用，绝不向前端暴露。
   */
  getSecretValuesForRedaction(): string[] {
    const secrets = new Set<string>();
    for (const rec of this.registry.connectors) {
      for (const [k, v] of Object.entries(rec.headers || {})) {
        if (v && (isSensitiveMcpKey(k) || isSensitiveMcpValue(v))) {
          const bare = v.replace(/^(?:Bearer|Basic|Token)\s+/i, '').trim();
          if (v.trim().length >= 6) secrets.add(v.trim());
          if (bare.length >= 6) secrets.add(bare);
        }
      }
      for (const [k, v] of Object.entries(rec.environment || {})) {
        if (v && isSensitiveMcpKey(k) && v.trim().length >= 6) {
          secrets.add(v.trim());
        }
      }
    }
    return Array.from(secrets);
  }
}
