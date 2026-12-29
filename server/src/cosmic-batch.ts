import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  loadInputRows,
  saveCosmicRows,
  validateCosmic,
  type SubProcessInputItem,
} from './cosmic-engine.js';
import { buildUpstreamChatCompletionsUrl } from './opencode-bridge.js';
import type { CosmicBlueprint, CosmicMoveType, CosmicSourceRow, CosmicStats } from './types.js';

const VALID_MOVES = new Set<string>(['E', 'R', 'W', 'X']);
const MAX_CACHE_ENTRIES = 30000;

export type CachedSubProcessTemplate = Omit<SubProcessInputItem, 'sequenceNumber'>;

interface CacheEntryRecord {
  items: CachedSubProcessTemplate[];
  updatedAt: number;
}

interface CacheFilePayload {
  version: 1;
  entries: Record<string, CacheEntryRecord>;
}

export interface BatchGenerateParams {
  /** 并发请求路数，默认 6（范围 1-32，兼顾吞吐与内网代理/账号限流稳定） */
  concurrency?: number;
  /** 每批处理的需求行数，默认 8（范围 2-40，配合紧凑管道符协议单批仅约 1K 输出，20-35 秒即返回，不撞长超时） */
  batchSize?: number;
  /** 单批最大输入字符数兜底，默认 3500（防止超长单行需求撑爆单批输出） */
  maxBatchChars?: number;
  /** 单批纯需求描述字数上限，默认 1000（动态分批：短需求跑满 8 行/批，300 字以上长复杂需求自动缩至 3-4 行/批） */
  maxBatchReqChars?: number;
  /** 当源表第 2-7 列存在空列（如功能用户或功能用户需求为空）且用户允许 AI 补全时设为 true */
  fillEmptySourceColumns?: boolean;
  /** 拆解移动类型口径：'full-erwx'（默认，每功能过程完整拆齐 E+R+W+X 4步对齐评审基准）或 'semantic'（按语义 2-4 步） */
  movementMode?: 'full-erwx' | 'semantic';
  /** 可选附加拆解口径要求（如“查询类仅拆 E+R+X”） */
  customInstruction?: string;
  /** 是否跳过本地行级增量缓存强制重跑，默认 false */
  bypassCache?: boolean;
  /** 可选覆盖 LLM Base URL（默认自动走本会话 /llm-proxy/conv/<convId>/v1 代理以自动继承模型配置与实时 Token 统计） */
  llmBaseUrl?: string;
  /** 可选覆盖 API Key */
  apiKey?: string;
  /** 可选覆盖模型 ID */
  model?: string;
  /** 可选指定缓存文件路径（主要用于隔离测试） */
  cacheFilePath?: string;
  /** 单次 HTTP 请求硬超时毫秒数，默认 180000 (3 分钟) */
  requestTimeoutMs?: number;
  /** 流式响应静默断流超时毫秒数，默认 60000 (连续 60 秒无新 token 吐出才超时中断) */
  idleTimeoutMs?: number;
}

export interface BatchGenerateResult {
  status: 'PASS' | 'FAIL';
  savedTo: string;
  totalInputRows: number;
  totalOutputRows: number;
  totalCfp: number;
  cacheHitRows: number;
  inRunDedupHitRows: number;
  llmGeneratedRows: number;
  totalBatches: number;
  concurrency: number;
  batchSize: number;
  llmRequestCount: number;
  retriedRowCount: number;
  elapsedMs: number;
  rowsPerSecond: number;
  normalizedDataGroupCount: number;
  normalizedDataGroupSamples: string[];
  cacheFilePath: string;
  validationStats: CosmicStats;
  validationErrors: string[];
  validationWarnings: string[];
}

function normalizePipeLine(raw: string): string {
  return raw
    .trim()
    .replace(/^[-*•]\s+/, '')
    .replace(/^\d+\.\s+(?=[#ERWXerwx@])/, '')
    .replace(/｜/g, '|');
}

function normalizeAttributes(raw: string): string {
  const parts = raw
    .split(/[、,，;；/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.join('、');
}

/**
 * 解析紧凑两级管道符 DSL（同时兼容 JSON 数组兜底）：
 *
 * 标准格式：
 * #101|触发条件|功能过程名称
 * @FILL|功能用户=系统管理员|功能用户需求=管理员新增并保存白名单配置   <-- 可选，仅补全源表空列时输出
 * E|接收白名单新增请求|端口白名单新增请求|端口号、IP地址、生效时间
 * R|读取端口白名单核验重复|端口白名单|端口号、IP地址、状态
 * W|保存新增端口白名单|端口白名单|端口号、IP地址、生效时间、创建人
 * X|返回新增处理结果|操作结果响应|状态码、提示信息
 */
export function parseCosmicPipeDsl(rawText: string): Map<number, SubProcessInputItem[]> {
  const result = new Map<number, SubProcessInputItem[]>();
  if (!rawText || !rawText.trim()) return result;

  // Strip markdown code fences if present
  const cleaned = rawText
    .replace(/```(?:[a-zA-Z0-9_-]+)?\s*\r?\n?/g, '')
    .replace(/```/g, '')
    .trim();

  // Fallback: if the model emitted a JSON array instead of Pipe DSL
  if (cleaned.startsWith('[') || (cleaned.startsWith('{') && cleaned.includes('"sequenceNumber"'))) {
    try {
      const parsed = JSON.parse(cleaned);
      const arr: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
      for (const it of arr) {
        const seq = Number(it?.sequenceNumber);
        if (!Number.isInteger(seq) || seq <= 0) continue;
        const move = String(it?.dataMovementType || '')
          .trim()
          .toUpperCase();
        if (!VALID_MOVES.has(move)) continue;
        const list = result.get(seq) || [];
        list.push({
          sequenceNumber: seq,
          subsystem: it.subsystem ? String(it.subsystem).trim() : undefined,
          moduleL1: it.moduleL1 ? String(it.moduleL1).trim() : undefined,
          moduleL2: it.moduleL2 ? String(it.moduleL2).trim() : undefined,
          moduleL3: it.moduleL3 ? String(it.moduleL3).trim() : undefined,
          functionalUser: it.functionalUser ? String(it.functionalUser).trim() : undefined,
          functionalUserRequirement: it.functionalUserRequirement
            ? String(it.functionalUserRequirement).trim()
            : undefined,
          triggerCondition: String(it.triggerCondition || '').trim(),
          functionalProcess: String(it.functionalProcess || '').trim(),
          subProcessDesc: String(it.subProcessDesc || '').trim(),
          dataMovementType: move,
          dataGroup: String(it.dataGroup || '').trim(),
          dataAttributes: normalizeAttributes(String(it.dataAttributes || '')),
          cfp: '1',
        });
        result.set(seq, list);
      }
      if (result.size > 0) return result;
    } catch {
      // Fall through to line-by-line DSL parsing
    }
  }

  let currentSeq: number | null = null;
  let currentTrigger = '';
  let currentProcess = '';
  let currentFill: Partial<
    Pick<
      SubProcessInputItem,
      'subsystem' | 'moduleL1' | 'moduleL2' | 'moduleL3' | 'functionalUser' | 'functionalUserRequirement'
    >
  > = {};

  const lines = cleaned.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = normalizePipeLine(rawLine);
    if (!line || line.startsWith('//')) continue;

    if (!line.includes('|')) continue;
    const cols = line.split('|').map((c) => c.trim());
    if (cols.length < 2) continue;

    const head = cols[0];

    // 1. Sequence Process Header: #101|触发条件|功能过程  (also accepts [#101], 序号101, or bare 101)
    const seqMatch = head.match(/^\[?(?:#|序号\s*)?(\d+)\]?$/);
    if (seqMatch && cols.length >= 3 && !VALID_MOVES.has(head.toUpperCase())) {
      currentSeq = Number(seqMatch[1]);
      currentTrigger = cols[1] || '';
      currentProcess = cols[2] || '';
      currentFill = {};
      // Support inline optional @FILL pairs in 4th+ columns if model placed them on header line
      for (let i = 3; i < cols.length; i++) {
        applyFillPair(cols[i], currentFill);
      }
      continue;
    }

    // 2. Optional @FILL directive for blank source columns
    if (/^@?FILL$/i.test(head) || head === '补全') {
      if (currentSeq !== null) {
        for (let i = 1; i < cols.length; i++) {
          applyFillPair(cols[i], currentFill);
        }
        // Backfill already parsed items of currentSeq if @FILL appeared after movement lines
        const existing = result.get(currentSeq);
        if (existing) {
          for (const item of existing) {
            Object.assign(item, currentFill);
          }
        }
      }
      continue;
    }

    // 3. Movement Line: E|子过程描述|数据组|数据属性
    const moveCandidate = head.toUpperCase();
    if (VALID_MOVES.has(moveCandidate) && currentSeq !== null && cols.length >= 4) {
      const subProcessDesc = cols[1] || '';
      const dataGroup = (cols[2] || '').replace(/(?:数据表|库表|接口报文|JSON报文|JSON)$/i, '').trim() || cols[2] || '';
      const dataAttributes = normalizeAttributes(cols[3] || '');

      const list = result.get(currentSeq) || [];
      list.push({
        sequenceNumber: currentSeq,
        ...currentFill,
        triggerCondition: currentTrigger,
        functionalProcess: currentProcess,
        subProcessDesc,
        dataMovementType: moveCandidate as CosmicMoveType,
        dataGroup,
        dataAttributes,
        cfp: '1',
      });
      result.set(currentSeq, list);
      continue;
    }

    // 4. Flat 7-column pipe fallback: #101|触发条件|功能过程|E|子过程描述|数据组|数据属性
    if (seqMatch && cols.length >= 7 && VALID_MOVES.has(cols[3].toUpperCase())) {
      const seq = Number(seqMatch[1]);
      currentSeq = seq;
      currentTrigger = cols[1] || '';
      currentProcess = cols[2] || '';
      const list = result.get(seq) || [];
      list.push({
        sequenceNumber: seq,
        triggerCondition: currentTrigger,
        functionalProcess: currentProcess,
        dataMovementType: cols[3].toUpperCase() as CosmicMoveType,
        subProcessDesc: cols[4] || '',
        dataGroup: cols[5] || '',
        dataAttributes: normalizeAttributes(cols[6] || ''),
        cfp: '1',
      });
      result.set(seq, list);
    }
  }

  return result;
}

function applyFillPair(
  pairStr: string,
  target: Partial<
    Pick<
      SubProcessInputItem,
      'subsystem' | 'moduleL1' | 'moduleL2' | 'moduleL3' | 'functionalUser' | 'functionalUserRequirement'
    >
  >,
): void {
  const idx = pairStr.search(/[=:：]/);
  if (idx <= 0) return;
  const key = pairStr.slice(0, idx).trim();
  const val = pairStr.slice(idx + 1).trim();
  if (!val) return;
  if (key === '子系统' || key === 'subsystem') target.subsystem = val;
  else if (key === '一级模块' || key === 'moduleL1') target.moduleL1 = val;
  else if (key === '二级模块' || key === 'moduleL2') target.moduleL2 = val;
  else if (key === '三级模块' || key === 'moduleL3') target.moduleL3 = val;
  else if (key === '功能用户' || key === 'functionalUser') target.functionalUser = val;
  else if (key === '功能用户需求' || key === '需求描述' || key === 'functionalUserRequirement') {
    target.functionalUserRequirement = val;
  }
}

/**
 * 对单条输入序号的拆解结果执行本地 0-Token 确定性 COSMIC 规则校验
 */
export function validateSingleSequenceItems(
  src: CosmicSourceRow,
  items: SubProcessInputItem[] | undefined,
  fillEmptySourceColumns = false,
  requireFullErwx = false,
): { ok: boolean; errors: string[] } {
  const seq = src.sequenceNumber;
  if (!items || items.length === 0) {
    return { ok: false, errors: [`#${seq} 漏行：未输出任何子过程`] };
  }

  const errors: string[] = [];
  if (items.length < 2) {
    errors.push(`#${seq} 子过程总数仅 ${items.length} 条（至少需要 2 条，含 E 与 R/W/X）`);
  }

  const byProcess = new Map<string, SubProcessInputItem[]>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const move = String(it.dataMovementType || '')
      .trim()
      .toUpperCase();
    if (!it.triggerCondition?.trim()) errors.push(`#${seq} 第${i + 1}条缺少触发条件`);
    if (!it.functionalProcess?.trim()) errors.push(`#${seq} 第${i + 1}条缺少功能过程名称`);
    if (!it.subProcessDesc?.trim()) errors.push(`#${seq} 第${i + 1}条缺少子过程描述`);
    if (!VALID_MOVES.has(move)) errors.push(`#${seq} 第${i + 1}条移动类型「${move}」非法（仅限 E/R/W/X）`);
    if (!it.dataGroup?.trim()) errors.push(`#${seq} 第${i + 1}条缺少数据组`);
    if (!it.dataAttributes?.trim()) errors.push(`#${seq} 第${i + 1}条缺少数据属性`);

    if (fillEmptySourceColumns) {
      if (!(src.data['功能用户'] || '').trim() && !(it.functionalUser || '').trim()) {
        errors.push(`#${seq} 源表功能用户为空，需通过 @FILL|功能用户=... 补全`);
      }
      if (!(src.data['功能用户需求'] || '').trim() && !(it.functionalUserRequirement || '').trim()) {
        errors.push(`#${seq} 源表功能用户需求为空，需通过 @FILL|功能用户需求=... 补全`);
      }
    }

    const fp = (it.functionalProcess || '').trim() || '__EMPTY__';
    const arr = byProcess.get(fp) || [];
    arr.push(it);
    byProcess.set(fp, arr);
  }

  for (const [fp, fpItems] of byProcess.entries()) {
    if (fp === '__EMPTY__') continue;
    const moves = fpItems.map((x) => String(x.dataMovementType || '').trim().toUpperCase());
    if (!moves.includes('E')) {
      errors.push(`#${seq} 功能过程「${fp}」缺少触发进入移动 E`);
    }
    if (fpItems.length < 2) {
      errors.push(`#${seq} 功能过程「${fp}」仅 1 个子过程（至少需 2 个数据移动）`);
    }
    const seenExact = new Set<string>();
    const seenMoveType = new Set<string>();
    for (const x of fpItems) {
      const m = String(x.dataMovementType || '').trim().toUpperCase();
      if (VALID_MOVES.has(m)) {
        if (seenMoveType.has(m)) {
          errors.push(`#${seq} 功能过程「${fp}」中数据移动类型「${m}」重复出现（同一功能过程内 E/R/W/X 每种类型最多只能出现 1 次）`);
        }
        seenMoveType.add(m);
      }
      const k = `${m}::${(x.dataGroup || '').trim()}::${(x.subProcessDesc || '').trim()}`;
      if (seenExact.has(k)) {
        errors.push(`#${seq} 功能过程「${fp}」存在完全重复子过程 (${k})`);
      }
      seenExact.add(k);
    }
    if (requireFullErwx) {
      const missingMoves = (['E', 'R', 'W', 'X'] as const).filter((m) => !seenMoveType.has(m));
      if (missingMoves.length > 0) {
        errors.push(
          `#${seq} 功能过程「${fp}」缺少移动类型 ${missingMoves.join('/')}（当前完整四步口径要求每功能过程拆齐 E+R+W+X 共 4 条子过程）`,
        );
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function loadBlueprintIfExists(workspaceDir: string): CosmicBlueprint | null {
  const p = path.join(workspaceDir, 'state', 'blueprint.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as CosmicBlueprint;
  } catch {
    return null;
  }
}

function computeBlueprintFingerprint(
  bp: CosmicBlueprint | null,
  customInstruction: string,
  movementMode: 'full-erwx' | 'semantic' = 'full-erwx',
): string {
  const raw = JSON.stringify({
    mode: movementMode,
    groups: bp ? bp.standardDataGroups.map((g) => g.name.trim()).sort() : [],
    rules: bp ? (bp.granularityRules || []).map((r) => r.trim()) : [],
    custom: customInstruction.trim(),
  });
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

export function computeRowCacheKey(
  row: CosmicSourceRow,
  blueprintFingerprint: string,
  fillEmptySourceColumns: boolean,
): string {
  const sortedEntries = Object.entries(row.data)
    .map(([k, v]) => [k.trim(), String(v ?? '').trim()] as const)
    .sort((a, b) => a[0].localeCompare(b[0]));
  const payload = JSON.stringify({
    v: 2,
    bp: blueprintFingerprint,
    fill: fillEmptySourceColumns ? 1 : 0,
    data: sortedEntries,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function resolveDefaultCacheFilePath(workspaceDir: string, explicitPath?: string): string {
  if (explicitPath) return path.resolve(explicitPath);
  if (process.env.SFPM_CACHE_FILE) return path.resolve(process.env.SFPM_CACHE_FILE);
  if (process.env.SFPM_DATA_DIR) {
    return path.join(path.resolve(process.env.SFPM_DATA_DIR), 'cache', 'cosmic_batch_cache_v1.json');
  }
  return path.join(path.resolve(workspaceDir), 'state', 'cosmic_batch_cache_v1.json');
}

export class CosmicRowHashCache {
  private readonly filePath: string;
  private entries: Record<string, CacheEntryRecord> = {};
  private pendingWrites: Record<string, CacheEntryRecord> = {};

  constructor(filePath: string) {
    this.filePath = filePath;
    this.load();
  }

  getPath(): string {
    return this.filePath;
  }

  private readDiskEntries(): Record<string, CacheEntryRecord> {
    if (!fs.existsSync(this.filePath)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<CacheFilePayload>;
      if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
        return parsed.entries;
      }
    } catch {
      // Ignore transient partial read
    }
    return {};
  }

  private load(): void {
    this.entries = this.readDiskEntries();
  }

  get(key: string, seq: number): SubProcessInputItem[] | null {
    const hit = this.entries[key];
    if (!hit || !Array.isArray(hit.items) || hit.items.length === 0) return null;
    return hit.items.map((tpl) => ({
      ...tpl,
      sequenceNumber: seq,
    }));
  }

  set(key: string, items: SubProcessInputItem[]): void {
    const stripped: CachedSubProcessTemplate[] = items.map(({ sequenceNumber: _seq, ...rest }) => ({
      ...rest,
    }));
    const rec: CacheEntryRecord = {
      items: stripped,
      updatedAt: Date.now(),
    };
    this.entries[key] = rec;
    this.pendingWrites[key] = rec;
  }

  /**
   * 读-合并-原子写盘：多会话同时跑 COSMIC 批量生成时，先读取最新磁盘缓存再合并本进程增量写入，
   * 最后通过临时文件 + renameSync 原子替换，确保跨会话缓存互不覆盖、不损坏 JSON。
   */
  flush(): void {
    const pendingKeys = Object.keys(this.pendingWrites);
    if (pendingKeys.length === 0) return;

    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const merged: Record<string, CacheEntryRecord> = { ...this.readDiskEntries() };
    for (const k of pendingKeys) {
      const localRec = this.pendingWrites[k];
      const diskRec = merged[k];
      if (!diskRec || localRec.updatedAt >= diskRec.updatedAt) {
        merged[k] = localRec;
      }
    }

    const keys = Object.keys(merged);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys
        .sort((a, b) => (merged[a]?.updatedAt || 0) - (merged[b]?.updatedAt || 0))
        .slice(0, keys.length - MAX_CACHE_ENTRIES)
        .forEach((k) => {
          delete merged[k];
        });
    }

    const payload: CacheFilePayload = {
      version: 1,
      entries: merged,
    };
    const serialized = JSON.stringify(payload);
    const tmpFile = `${this.filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, serialized, 'utf8');
    try {
      fs.renameSync(tmpFile, this.filePath);
    } catch {
      // Windows brief lock fallback
      fs.writeFileSync(this.filePath, serialized, 'utf8');
      try {
        fs.unlinkSync(tmpFile);
      } catch {}
    }

    this.entries = merged;
    this.pendingWrites = {};
  }
}

/**
 * 构建 100% 静态的 System Prompt（不含任何批次号或动态时间戳），
 * 确保多批次高并发时 100% 命中 DeepSeek Prefix Cache / vLLM KV Cache！
 */
export function buildBatchSystemPrompt(params: {
  blueprint: CosmicBlueprint | null;
  fillEmptySourceColumns: boolean;
  movementMode?: 'full-erwx' | 'semantic';
  customInstruction?: string;
}): string {
  const { blueprint, fillEmptySourceColumns, customInstruction } = params;
  const movementMode = params.movementMode ?? 'full-erwx';

  const movementRuleLines =
    movementMode === 'full-erwx'
      ? [
          '2. 功能过程完整性与完整四步口径（硬性红线）：每个功能过程名称须贴合业务语义且完整，由外部触发事件启动，【必须完整拆齐 E + R + W + X 共 4 个子过程】，且同一功能过程内每种数据移动类型（E / R / W / X）精确出现 1 次：',
          '   - E（进入）：接收外部功能用户/上游模块提交的完整业务请求或触发输入；',
          '   - R（读取）：读取目标业务持久化配置、主数据、局数据或规则数据执行校验/匹配；',
          '   - W（写入）：持久化保存本次处理/查询/鉴权结果记录、业务状态更新或处理流水；',
          '   - X（退出）：向接收方功能用户/上游模块返回处理结果、查询应答或结果队列；',
          '   - 严禁省略 W 或 R，严禁在同一功能过程内出现多个 R、多个 W、多个 E 或多个 X。',
        ]
      : [
          '2. 功能过程完整性与移动类型唯一性（硬性红线）：每个功能过程名称须为动宾结构，由外部触发事件启动，包含 2-4 个子过程：必须含 1 个 E（进入）+ 至少 1 个 R/W/X，且【同一功能过程内每种数据移动类型 E / R / W / X 最多只能出现 1 次】！',
          '   - 严禁在同一个功能过程内出现多个 R、多个 W、多个 E 或多个 X；',
          '   - 查询/核验/鉴权类典型为 E + R + X（3 条）；新增/修改/删除/办理类典型为 E + R + W + X（4 条）或 E + W + X（3 条）。',
        ];

  const lines: string[] = [
    '你是 COSMIC v4.0+ 软件功能规模度量专家。请将输入的每条软件功能需求拆解为高质量、评审级标准 COSMIC 数据移动子过程。',
    '',
    '【核心度量铁律】',
    '1. 零漏行：输入的每个 #序号 都必须输出拆解结果。',
    ...movementRuleLines,
    '3. 同模块功能过程名称唯一性（硬性红线）：同一三级模块下的不同需求，其「功能过程」名称必须显式保留协议、省内外、普通短信/长短信等关键业务区分词，严禁不同需求生成相同的「功能过程」名称！',
    '4. 数据组按子业务域精准命名（严禁跨子业务串味）：',
    '   - 每个子过程的「数据组」必须是贴合当前子业务与移动方向的单一业务实体（如 `端口白名单鉴权请求`、`端口白名单配置数据`、`端口白名单鉴权结果记录`、`端口白名单鉴权结果反馈`、`EC业务查询结果响应`、`SI订购业务结果队列`、`科学封堵鉴权结果反馈`）；',
    '   - 严禁把某个子模块的数据组名（如“封堵鉴权结果”）硬套到其他不相关子业务模块（如白名单/EC/SI 查询）上；',
    '   - 严禁带“表/库表/JSON报文”等物理实现后缀，严禁把两个独立实体用“和/及”硬拼。',
    '5. 子过程描述与数据属性厚度要求：',
    '   - 「子过程描述」须饱满具体（约 18-36 字），写明具体的发起/接收对象、业务操作与目标数据对象；',
    '   - 「数据属性」须写出 **6-10 个** 贴合当前业务领域与通信协议的具象业务字段（中文顿号“、”分隔，如消息流水号、源端口号、目的号码、协议类型、签名内容、生效时间、失效时间、响应码、处理时间等），避免过于笼统单薄。',
  ];

  if (blueprint) {
    lines.push(
      '',
      '【全表领域蓝图与参考标准数据组（同一实体优先复用标准名；若蓝图词表未涵盖当前子业务的专属请求/结果实体，请按当前子业务精准命名，严禁跨子业务乱套）】',
    );
    if (blueprint.domainSummary) {
      lines.push(`系统定位：${blueprint.domainSummary}`);
    }
    if (blueprint.functionalUsers?.length) {
      lines.push(`标准功能用户：${blueprint.functionalUsers.join('、')}`);
    }
    if (blueprint.standardDataGroups?.length) {
      for (const g of blueprint.standardDataGroups.slice(0, 120)) {
        const avoid = g.synonymsToAvoid?.length ? `（禁用同义词：${g.synonymsToAvoid.join('/')}）` : '';
        lines.push(`- ${g.name}：${g.description}｜典型属性：${g.sampleAttributes}${avoid}`);
      }
    }
    if (blueprint.granularityRules?.length) {
      lines.push(`拆解粒度约定：${blueprint.granularityRules.join('；')}`);
    }
  }

  if (customInstruction?.trim()) {
    lines.push('', `【用户附加口径要求】`, customInstruction.trim());
  }

  lines.push(
    '',
    '【极致紧凑管道符输出协议（严格遵守，禁止输出 Markdown 解释、前言或总结）】',
    '每条需求先输出 1 行过程头：`#序号|触发条件|功能过程名称`',
  );

  if (fillEmptySourceColumns) {
    lines.push(
      '若该行源输入缺少[功能用户]或[需求描述]，紧跟 1 行补全指令：`@FILL|功能用户=角色名|功能用户需求=完整业务需求描述`',
    );
  }

  lines.push(
    '随后每行输出 1 个子过程：`移动类型(E/R/W/X)|子过程描述|数据组|数据属性1、数据属性2、...（6-10个）`',
    '（若单条需求确含多个独立功能过程，可为同一 #序号 连续输出多组过程头与子过程）',
    '',
    '【输出示例】',
    '#101|行业核心程序发起端口白名单鉴权请求时|处理本地EC通过CMPP20协议下发短信的端口白名单鉴权请求',
    ...(fillEmptySourceColumns
      ? ['@FILL|功能用户=发起者：行业核心程序；接收者：端口白名单鉴权模块|功能用户需求=行业核心程序向端口白名单鉴权模块发起端口白名单鉴权请求']
      : []),
    'E|接收行业核心程序提交的CMPP20端口白名单鉴权请求|端口白名单鉴权请求|鉴权请求标识、消息流水号、EC编码、源端口号、目的号码、协议类型、短信签名内容、请求时间',
    'R|读取登记端口白名单配置数据执行子端口与签名合法性匹配|端口白名单配置数据|白名单记录标识、EC编码、端口编码、允许短信签名、白名单状态、生效时间、失效时间、配置更新时间',
    'W|持久化保存本次端口白名单鉴权处理结果与状态记录|端口白名单鉴权结果记录|鉴权结果记录标识、鉴权请求标识、端口编码、鉴权结论、失败原因分类、处理节点标识、处理完成时间',
    'X|向行业核心程序返回端口白名单鉴权结果与放行结论|端口白名单鉴权结果反馈|鉴权请求标识、响应状态码、端口白名单鉴权结论、允许下发标识、拒绝下发原因、响应时间',
  );

  return lines.join('\n');
}

function formatCompactInputRow(row: CosmicSourceRow): string {
  const modPath = [row.data['子系统'], row.data['一级模块'], row.data['二级模块'], row.data['三级模块']]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join('/');
  const user = (row.data['功能用户'] || '').trim().replace(/\r?\n+/g, '；') || '(待补全用户)';
  const req = (row.data['功能用户需求'] || '').trim().replace(/\r?\n+/g, ' ') || '(待根据模块名补全需求描述)';

  // Include any non-standard extra columns if user selected custom columns
  const stdSet = new Set(['子系统', '一级模块', '二级模块', '三级模块', '功能用户', '功能用户需求']);
  const extras = Object.entries(row.data)
    .filter(([k, v]) => !stdSet.has(k) && String(v || '').trim() !== '')
    .map(([k, v]) => `${k}:${String(v).trim().replace(/\r?\n+/g, ' ')}`)
    .join('；');

  return `#${row.sequenceNumber} | 模块:${modPath || '默认模块'} | 用户:${user} | 需求:${req}${extras ? ` | 补充:${extras}` : ''}`;
}

function buildBatchUserPrompt(rows: CosmicSourceRow[], retryFeedback?: string[]): string {
  const header = `请严格按管道符协议拆解以下 ${rows.length} 条需求（必须完整覆盖序号：${rows.map((r) => `#${r.sequenceNumber}`).join(', ')}，只输出协议内容）：`;
  const body = rows.map(formatCompactInputRow).join('\n');
  if (retryFeedback && retryFeedback.length > 0) {
    return `${header}\n\n【注意：上一次输出存在以下校验问题，本次必须修正】\n${retryFeedback.join('\n')}\n\n${body}`;
  }
  return `${header}\n${body}`;
}

export function groupRowsIntoModuleBatches(
  rows: CosmicSourceRow[],
  batchSize: number,
  maxBatchChars: number,
  maxBatchReqChars = 1000,
): CosmicSourceRow[][] {
  const grouped = new Map<string, CosmicSourceRow[]>();
  for (const r of rows) {
    const modKey =
      [r.data['子系统'], r.data['一级模块'], r.data['二级模块']]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join(' / ') || '默认模块';
    const list = grouped.get(modKey) || [];
    list.push(r);
    grouped.set(modKey, list);
  }

  const batches: CosmicSourceRow[][] = [];
  let current: CosmicSourceRow[] = [];
  let currentChars = 0;
  let currentReqChars = 0;

  for (const modRows of grouped.values()) {
    for (const r of modRows) {
      const lineLen = formatCompactInputRow(r).length;
      const reqLen = Math.max(20, (r.data['功能用户需求'] || '').trim().length);
      if (
        current.length > 0 &&
        (current.length >= batchSize ||
          currentChars + lineLen > maxBatchChars ||
          currentReqChars + reqLen > maxBatchReqChars)
      ) {
        batches.push(current);
        current = [];
        currentChars = 0;
        currentReqChars = 0;
      }
      current.push(r);
      currentChars += lineLen;
      currentReqChars += reqLen;
    }
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

const GENERIC_GROUP_SUFFIX_RE = /(?:信息|记录|数据|明细|列表|台账|档案|内容|资料)$/;

/**
 * 确定性防撞名护栏：若同一末级模块内有多个不同 sequenceNumber 产出了完全相同的「功能过程」名称
 * （例如「普通短信」与「长短信」都被命名为「发起科学封堵鉴权」），自动结合原始「功能用户需求」
 * 差异词予以区分，防止下游需求文档按功能过程去重时丢失条目或造成图文矛盾。
 */
export function disambiguateSameModuleFunctionalProcesses(
  items: SubProcessInputItem[],
  sourceRows: CosmicSourceRow[],
): number {
  const srcMap = new Map<number, CosmicSourceRow>();
  for (const r of sourceRows) {
    srcMap.set(r.sequenceNumber, r);
  }

  // Group distinct sequenceNumbers by (leafModulePath, functionalProcess)
  const bucketMap = new Map<string, Set<number>>();
  for (const it of items) {
    const src = srcMap.get(it.sequenceNumber);
    if (!src) continue;
    const modKey = [src.data['子系统'], src.data['一级模块'], src.data['二级模块'], src.data['三级模块']]
      .map((s) => (s || '').trim())
      .join('||');
    const fp = (it.functionalProcess || '').trim();
    if (!fp) continue;
    const key = `${modKey}:::${fp}`;
    const seqs = bucketMap.get(key) || new Set<number>();
    seqs.add(it.sequenceNumber);
    bucketMap.set(key, seqs);
  }

  let fixedSeqCount = 0;
  for (const [key, seqSet] of bucketMap.entries()) {
    if (seqSet.size <= 1) continue;
    const origFp = key.split(':::')[1] || '';
    const seqList = Array.from(seqSet);
    const furs = seqList.map((seq) => (srcMap.get(seq)?.data['功能用户需求'] || '').trim());
    // Only disambiguate when the underlying requirements actually differ
    if (new Set(furs.filter(Boolean)).size <= 1) continue;

    // Compute longest common prefix & suffix among distinct FURs to extract concise differentiating phrase
    const validFurs = furs.filter(Boolean);
    let prefixLen = 0;
    while (
      validFurs.every((f) => f.length > prefixLen && f[prefixLen] === validFurs[0][prefixLen])
    ) {
      prefixLen++;
    }
    let suffixLen = 0;
    while (
      validFurs.every(
        (f) =>
          f.length - suffixLen > prefixLen &&
          f[f.length - 1 - suffixLen] === validFurs[0][validFurs[0].length - 1 - suffixLen],
      )
    ) {
      suffixLen++;
    }

    const newFpBySeq = new Map<number, string>();
    for (let i = 0; i < seqList.length; i++) {
      const seq = seqList[i];
      const fur = furs[i];
      if (!fur) continue;
      const diffCore = fur.slice(prefixLen, fur.length - suffixLen).trim();
      let candidate = '';
      if (diffCore.length >= 2 && diffCore.length <= 18 && !origFp.includes(diffCore)) {
        candidate = `${origFp}（${diffCore}）`;
      } else if (fur.length <= 42) {
        candidate = fur;
      } else {
        candidate = `${origFp}（${fur.slice(0, 18)}）`;
      }
      if (candidate && candidate !== origFp) {
        newFpBySeq.set(seq, candidate);
      }
    }

    if (newFpBySeq.size > 0) {
      for (const it of items) {
        if ((it.functionalProcess || '').trim() === origFp && newFpBySeq.has(it.sequenceNumber)) {
          it.functionalProcess = newFpBySeq.get(it.sequenceNumber)!;
        }
      }
      fixedSeqCount += newFpBySeq.size;
    }
  }
  return fixedSeqCount;
}

/**
 * 全表 0-Token 自动同义数据组收敛：
 * 1) 优先按 blueprint.json 的 standardDataGroups 与 synonymsToAvoid 映射统一标准名；
 * 2) 对全表内并存的“实体X”与“实体X信息/记录/数据”，自动收敛到规范词（且确保不引入同过程内重复子过程）。
 */
export function normalizeSynonymDataGroups(
  items: SubProcessInputItem[],
  blueprint: CosmicBlueprint | null,
): { normalizedCount: number; samples: string[] } {
  const synonymToCanonical = new Map<string, string>();
  const blueprintCanonicals = new Set<string>();

  if (blueprint?.standardDataGroups) {
    for (const g of blueprint.standardDataGroups) {
      const canonical = (g.name || '').trim();
      if (!canonical) continue;
      blueprintCanonicals.add(canonical);
      for (const syn of g.synonymsToAvoid || []) {
        const s = (syn || '').trim();
        if (s && s !== canonical) {
          synonymToCanonical.set(s, canonical);
        }
      }
      // Also map suffixed variants of blueprint canonical names (e.g. "登记端口白名单信息" -> "登记端口白名单")
      const base = canonical.replace(GENERIC_GROUP_SUFFIX_RE, '');
      if (base.length >= 2) {
        for (const suf of ['信息', '记录', '数据', '台账', '明细']) {
          const variant = `${base}${suf}`;
          if (variant !== canonical && !blueprintCanonicals.has(variant)) {
            synonymToCanonical.set(variant, canonical);
          }
        }
      }
    }
  }

  // Count exact group frequencies across the full table
  const freq = new Map<string, number>();
  for (const it of items) {
    const dg = (it.dataGroup || '').trim();
    if (dg) freq.set(dg, (freq.get(dg) || 0) + 1);
  }

  // Auto-converge co-occurring "实体X" + "实体X信息/记录/数据" when base "实体X" itself appears in the table
  for (const dg of freq.keys()) {
    if (synonymToCanonical.has(dg) || blueprintCanonicals.has(dg)) continue;
    const stripped = dg.replace(GENERIC_GROUP_SUFFIX_RE, '');
    if (stripped.length >= 2 && stripped !== dg && freq.has(stripped)) {
      synonymToCanonical.set(dg, stripped);
    }
  }

  if (synonymToCanonical.size === 0) {
    return { normalizedCount: 0, samples: [] };
  }

  // Track existing (seq::fp::move::group::desc) to guarantee rename never introduces a duplicate subprocess
  const existingKeys = new Set<string>();
  for (const it of items) {
    existingKeys.add(
      `${it.sequenceNumber}::${(it.functionalProcess || '').trim()}::${String(it.dataMovementType || '').toUpperCase()}::${(it.dataGroup || '').trim()}::${(it.subProcessDesc || '').trim()}`,
    );
  }

  let normalizedCount = 0;
  const sampleSet = new Set<string>();

  for (const it of items) {
    const oldDg = (it.dataGroup || '').trim();
    const targetDg = synonymToCanonical.get(oldDg);
    if (!targetDg || targetDg === oldDg) continue;

    const oldKey = `${it.sequenceNumber}::${(it.functionalProcess || '').trim()}::${String(it.dataMovementType || '').toUpperCase()}::${oldDg}::${(it.subProcessDesc || '').trim()}`;
    const newKey = `${it.sequenceNumber}::${(it.functionalProcess || '').trim()}::${String(it.dataMovementType || '').toUpperCase()}::${targetDg}::${(it.subProcessDesc || '').trim()}`;
    if (existingKeys.has(newKey)) continue;

    existingKeys.delete(oldKey);
    existingKeys.add(newKey);
    it.dataGroup = targetDg;
    normalizedCount++;
    if (sampleSet.size < 12) {
      sampleSet.add(`${oldDg} -> ${targetDg}`);
    }
  }

  return { normalizedCount, samples: Array.from(sampleSet) };
}

function resolveLlmConfig(
  workspaceDir: string,
  params: BatchGenerateParams,
): { endpointUrl: string; apiKey: string; model: string } {
  let baseUrl = (params.llmBaseUrl || process.env.SFPM_LLM_PROXY_BASE_URL || '').trim();
  let apiKey = (params.apiKey || process.env.SFPM_LLM_PROXY_API_KEY || 'sfpm-studio-local-proxy').trim();
  let model = (params.model || process.env.SFPM_LLM_MODEL || '').trim();

  const ocConfigPath = path.join(workspaceDir, 'opencode.json');
  if ((!baseUrl || !model) && fs.existsSync(ocConfigPath)) {
    try {
      const oc = JSON.parse(fs.readFileSync(ocConfigPath, 'utf8')) as any;
      const providerOpts = oc?.provider?.['sfpm-models']?.options;
      if (!baseUrl && providerOpts?.baseURL) {
        baseUrl = String(providerOpts.baseURL).trim();
      }
      if (!params.apiKey && providerOpts?.apiKey) {
        apiKey = String(providerOpts.apiKey).trim();
      }
      if (!model && typeof oc?.model === 'string') {
        model = oc.model.replace(/^sfpm-models\//, '').trim();
      }
    } catch {
      // Ignore malformed opencode.json
    }
  }

  if (!baseUrl) {
    throw new Error(
      '未找到可用的模型代理地址（SFPM_LLM_PROXY_BASE_URL 或 opencode.json），请确认会话工作区已初始化或传入 llmBaseUrl',
    );
  }
  if (!model) {
    model = 'default-llm';
  }

  return {
    endpointUrl: buildUpstreamChatCompletionsUrl(baseUrl),
    apiKey,
    model,
  };
}

class BatchTimeoutError extends Error {
  readonly isTimeout = true;
  constructor(message: string) {
    super(message);
    this.name = 'BatchTimeoutError';
  }
}

class UserAbortError extends Error {
  readonly isUserAbort = true;
  constructor(message = '用户已手动停止本次批量生成任务') {
    super(message);
    this.name = 'UserAbortError';
  }
}

function isUserAbortErr(err: unknown): boolean {
  return err instanceof UserAbortError || (err instanceof Error && err.name === 'UserAbortError');
}

function isAbortFlagTriggered(abortFlagPath: string, runStartedAtMs: number): boolean {
  try {
    if (!fs.existsSync(abortFlagPath)) return false;
    const raw = fs.readFileSync(abortFlagPath, 'utf8').trim();
    const ts = Number(raw);
    if (Number.isFinite(ts) && ts > 0) {
      return ts >= runStartedAtMs - 1500;
    }
    return fs.statSync(abortFlagPath).mtimeMs >= runStartedAtMs - 1500;
  } catch {
    return false;
  }
}

function isTimeoutErr(err: unknown): boolean {
  if (isUserAbortErr(err)) return false;
  if (err instanceof BatchTimeoutError) return true;
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /abort|timeout|timed out/i.test(msg);
}

/**
 * 走流式 SSE（stream: true）调用大模型并带「静默断流检测 + 硬超时」：
 * - 只要模型还在持续吐字（含 reasoning_content），绝不误杀；
 * - 连续 idleTimeoutMs（默认 45s）无字节到达则及时中断；
 * - 遇到超时绝不原地重试 3 次，而是立刻抛出 BatchTimeoutError 交由上层自动对半拆批！
 * - 同时向下兼容直接返回 application/json 非流式响应的代理或测试桩。
 */
async function callBatchChatCompletion(params: {
  endpointUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs: number;
  idleTimeoutMs: number;
  isAborted?: () => boolean;
  onStreamProgress?: (stats: { sequencesSeen: number; chars: number }) => void;
}): Promise<string> {
  const maxTransientAttempts = 2;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxTransientAttempts; attempt++) {
    if (params.isAborted?.()) {
      throw new UserAbortError();
    }
    const controller = new AbortController();
    let timedOutReason = '';
    let abortedByUser = false;
    const hardTimer = setTimeout(() => {
      timedOutReason = `总耗时超过 ${Math.round(params.timeoutMs / 1000)}s`;
      controller.abort();
    }, params.timeoutMs);

    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timedOutReason = `连续 ${Math.round(params.idleTimeoutMs / 1000)}s 未收到模型输出（静默超时）`;
        controller.abort();
      }, params.idleTimeoutMs);
    };

    const abortPollTimer = params.isAborted
      ? setInterval(() => {
          if (params.isAborted?.()) {
            abortedByUser = true;
            controller.abort();
          }
        }, 350)
      : null;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
      };
      if (params.apiKey) {
        headers['Authorization'] = `Bearer ${params.apiKey}`;
      }

      resetIdleTimer();
      const resp = await fetch(params.endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: params.model,
          stream: true,
          temperature: 0.2,
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errBody = await resp.text();
        const retryable = resp.status === 429 || resp.status >= 500;
        if (retryable && attempt < maxTransientAttempts) {
          await new Promise((r) => setTimeout(r, 900 * attempt));
          continue;
        }
        throw new Error(`LLM HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
      }

      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/event-stream') && resp.body) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let sseBuf = '';
        let contentAcc = '';
        let reasoningChars = 0;
        let lineScanPos = 0;
        const seenSeqSet = new Set<string>();
        let lastProgressEmitAt = 0;

        const maybeEmitProgress = (force = false) => {
          if (!params.onStreamProgress) return;
          // Scan newly completed lines in contentAcc for #seq| headers
          let nlIdx = contentAcc.indexOf('\n', lineScanPos);
          while (nlIdx >= 0) {
            const line = contentAcc.slice(lineScanPos, nlIdx).trim();
            lineScanPos = nlIdx + 1;
            const m = line.match(/^(?:[-*•]\s+)?\[?(?:#|序号\s*)?(\d+)\]?\s*[|｜]/);
            if (m) seenSeqSet.add(m[1]);
            nlIdx = contentAcc.indexOf('\n', lineScanPos);
          }
          const now = Date.now();
          if (force || now - lastProgressEmitAt >= 600) {
            lastProgressEmitAt = now;
            params.onStreamProgress({
              sequencesSeen: seenSeqSet.size,
              chars: contentAcc.length + reasoningChars,
            });
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            resetIdleTimer();
            sseBuf += decoder.decode(value, { stream: true });
            const lines = sseBuf.split(/\r?\n/);
            sseBuf = lines.pop() || '';
            for (const rawLine of lines) {
              const trimmed = rawLine.trim();
              if (!trimmed.startsWith('data:')) continue;
              const payload = trimmed.slice(5).trim();
              if (!payload || payload === '[DONE]') continue;
              try {
                const obj = JSON.parse(payload);
                const delta = obj?.choices?.[0]?.delta;
                if (typeof delta?.content === 'string') {
                  contentAcc += delta.content;
                }
                if (typeof delta?.reasoning_content === 'string') {
                  reasoningChars += delta.reasoning_content.length;
                }
                const msgContent = obj?.choices?.[0]?.message?.content;
                if (!delta && typeof msgContent === 'string') {
                  contentAcc += msgContent;
                }
              } catch {
                // Ignore partial/keepalive SSE chunk
              }
            }
            maybeEmitProgress(false);
          }
        }
        maybeEmitProgress(true);
        if (contentAcc.trim()) return contentAcc;
        throw new Error('LLM 流式响应结束但正文内容为空');
      }

      // Non-stream JSON response fallback
      const rawText = await resp.text();
      resetIdleTimer();
      const json = JSON.parse(rawText) as any;
      const content = json?.choices?.[0]?.message?.content;
      if (typeof content === 'string' && content.trim()) {
        return content;
      }
      if (Array.isArray(content)) {
        const joined = content
          .map((part: any) => (typeof part === 'string' ? part : part?.text || ''))
          .join('');
        if (joined.trim()) return joined;
      }
      throw new Error(`LLM 返回内容为空: ${rawText.slice(0, 240)}`);
    } catch (err) {
      if (abortedByUser || params.isAborted?.()) {
        throw new UserAbortError();
      }
      if (timedOutReason || isTimeoutErr(err)) {
        // Timeout must NOT be retried 3x on the same oversized batch; fail fast so caller halves the batch!
        throw new BatchTimeoutError(timedOutReason || (err instanceof Error ? err.message : String(err)));
      }
      lastErr = err;
      if (attempt < maxTransientAttempts) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
        continue;
      }
    } finally {
      clearTimeout(hardTimer);
      if (idleTimer) clearTimeout(idleTimer);
      if (abortPollTimer) clearInterval(abortPollTimer);
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function runConcurrentPool<T>(
  items: T[],
  concurrency: number,
  workerFn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const actualWorkers = Math.max(1, Math.min(concurrency, items.length));
  const runners = Array.from({ length: actualWorkers }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      await workerFn(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

/**
 * COSMIC 并发批量生成引擎：
 * - 行级 SHA-256 指纹增量缓存（断点续跑与改表重传直接复用未改动行）
 * - 同批次内相同内容去重复用（1 次推理多行共享）
 * - 100% 静态前缀 System Prompt（命中模型服务端 Prefix Cache / KV Cache）
 * - 紧凑两级管道符协议（减少约 70% JSON 冗余输出，单批高效稳定）
 * - 异步并发任务池 + 失败行微批自动重跑 + 全表规则校验落盘
 */
export async function batchGenerateCosmic(
  workspaceDir: string,
  params: BatchGenerateParams = {},
): Promise<BatchGenerateResult> {
  const startedAt = Date.now();
  const sourceRows = loadInputRows(workspaceDir);
  if (sourceRows.length === 0) {
    throw new Error('state/input_rows.json 中没有待拆解的输入行，请先调用 excel_extract_rows');
  }

  const concurrency = Math.max(1, Math.min(32, Math.floor(params.concurrency ?? 6)));
  const batchSize = Math.max(2, Math.min(40, Math.floor(params.batchSize ?? 8)));
  const maxBatchChars = Math.max(1200, Math.min(25000, Math.floor(params.maxBatchChars ?? 3500)));
  const maxBatchReqChars = Math.max(400, Math.min(12000, Math.floor(params.maxBatchReqChars ?? 1000)));
  const fillEmptySourceColumns = Boolean(params.fillEmptySourceColumns);
  const customInstruction = (params.customInstruction || '').trim();
  const explicitSemantic =
    params.movementMode === 'semantic' ||
    /(?:只需|仅拆|只拆|按国际标准).*(?:E\+R\+X|2-4|不拆W|不计W)/i.test(customInstruction);
  const movementMode: 'full-erwx' | 'semantic' = explicitSemantic ? 'semantic' : (params.movementMode ?? 'full-erwx');
  const requireFullErwx = movementMode === 'full-erwx';
  const bypassCache = Boolean(params.bypassCache);
  const timeoutMs = Math.max(15000, params.requestTimeoutMs ?? 180000);
  const idleTimeoutMs = Math.max(10000, params.idleTimeoutMs ?? 60000);
  const runId = `batch_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const abortFlagPath = path.join(workspaceDir, 'state', 'abort.flag');
  const checkAborted = () => isAbortFlagTriggered(abortFlagPath, startedAt);

  const blueprint = loadBlueprintIfExists(workspaceDir);
  const bpFingerprint = computeBlueprintFingerprint(blueprint, customInstruction, movementMode);
  const cachePath = resolveDefaultCacheFilePath(workspaceDir, params.cacheFilePath);
  const rowCache = new CosmicRowHashCache(cachePath);

  const acceptedBySeq = new Map<number, SubProcessInputItem[]>();
  const keyBySeq = new Map<number, string>();
  const duplicateFollowersByKey = new Map<string, CosmicSourceRow[]>();
  const uniqueUncachedRows: CosmicSourceRow[] = [];

  let cacheHitRows = 0;
  let inRunDedupHitRows = 0;

  // Step 1: Check persistent row-level hash cache & deduplicate identical uncached rows within the same run
  const seenUncachedKey = new Set<string>();
  for (const row of sourceRows) {
    const key = computeRowCacheKey(row, bpFingerprint, fillEmptySourceColumns);
    keyBySeq.set(row.sequenceNumber, key);

    if (!bypassCache) {
      const cached = rowCache.get(key, row.sequenceNumber);
      if (cached) {
        const check = validateSingleSequenceItems(row, cached, fillEmptySourceColumns, requireFullErwx);
        if (check.ok) {
          acceptedBySeq.set(row.sequenceNumber, cached);
          cacheHitRows++;
          continue;
        }
      }
    }

    if (seenUncachedKey.has(key)) {
      const followers = duplicateFollowersByKey.get(key) || [];
      followers.push(row);
      duplicateFollowersByKey.set(key, followers);
      inRunDedupHitRows++;
    } else {
      seenUncachedKey.add(key);
      uniqueUncachedRows.push(row);
    }
  }

  let llmRequestCount = 0;
  let retriedRowCount = 0;
  let completedChars = 0;
  let chunkSeqId = 0;
  const inFlightChunks = new Map<number, { rowsSeen: number; chars: number }>();
  let lastProgressWriteAt = 0;
  const stateDir = path.join(workspaceDir, 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const progressPath = path.join(stateDir, 'batch_progress.json');

  const writeProgress = (
    phase: string,
    totalBatches: number,
    completedBatches: number,
    note?: string,
    throttled = false,
  ) => {
    const now = Date.now();
    if (throttled && now - lastProgressWriteAt < 800) return;
    lastProgressWriteAt = now;
    try {
      let inFlightRows = 0;
      let inFlightChars = 0;
      for (const st of inFlightChunks.values()) {
        inFlightRows += st.rowsSeen;
        inFlightChars += st.chars;
      }
      const streamingSequences = Math.min(sourceRows.length, acceptedBySeq.size + inFlightRows);
      fs.writeFileSync(
        progressPath,
        JSON.stringify(
          {
            runId,
            startedAtMs: startedAt,
            phase,
            note: note || '',
            totalInputRows: sourceRows.length,
            completedSequences: acceptedBySeq.size,
            streamingSequences,
            inFlightBatches: inFlightChunks.size,
            concurrency,
            streamingChars: completedChars + inFlightChars,
            cacheHitRows,
            inRunDedupHitRows,
            totalBatches,
            completedBatches,
            llmRequestCount,
            retriedRowCount,
            elapsedMs: now - startedAt,
            updatedAt: new Date(now).toISOString(),
          },
          null,
          2,
        ),
        'utf8',
      );
    } catch {
      // Non-fatal progress write
    }
  };

  let totalBatches = 0;

  if (uniqueUncachedRows.length > 0) {
    const llmCfg = resolveLlmConfig(workspaceDir, params);
    const systemPrompt = buildBatchSystemPrompt({
      blueprint,
      fillEmptySourceColumns,
      movementMode,
      customInstruction,
    });

    const batches = groupRowsIntoModuleBatches(uniqueUncachedRows, batchSize, maxBatchChars, maxBatchReqChars);
    totalBatches = batches.length;
    let completedBatches = 0;

    const failedMap = new Map<number, { row: CosmicSourceRow; errors: string[] }>();

    const acceptValidatedRow = (row: CosmicSourceRow, items: SubProcessInputItem[]) => {
      acceptedBySeq.set(row.sequenceNumber, items);
      const key = keyBySeq.get(row.sequenceNumber)!;
      rowCache.set(key, items);

      // Propagate immediately to any in-run identical follower rows
      const followers = duplicateFollowersByKey.get(key);
      if (followers && followers.length > 0) {
        for (const fRow of followers) {
          const cloned = items.map((it) => ({ ...it, sequenceNumber: fRow.sequenceNumber }));
          acceptedBySeq.set(fRow.sequenceNumber, cloned);
        }
      }
    };

    writeProgress('running_primary_batches', totalBatches, 0);

    // Helper: process one batch; if it hits a timeout and has > 2 rows, auto-halve instead of blind retrying!
    const processPrimaryChunk = async (chunkRows: CosmicSourceRow[], depth = 0): Promise<void> => {
      if (checkAborted()) return;
      const userPrompt = buildBatchUserPrompt(chunkRows);
      let rawOutput = '';
      const cid = ++chunkSeqId;
      inFlightChunks.set(cid, { rowsSeen: 0, chars: 0 });
      writeProgress('running_primary_batches', totalBatches, completedBatches, undefined, true);
      try {
        llmRequestCount++;
        rawOutput = await callBatchChatCompletion({
          ...llmCfg,
          systemPrompt,
          userPrompt,
          timeoutMs,
          idleTimeoutMs,
          isAborted: checkAborted,
          onStreamProgress: ({ sequencesSeen, chars }) => {
            inFlightChunks.set(cid, { rowsSeen: Math.min(chunkRows.length, sequencesSeen), chars });
            writeProgress('running_primary_batches', totalBatches, completedBatches, undefined, true);
          },
        });
        completedChars += rawOutput.length;
      } catch (err) {
        inFlightChunks.delete(cid);
        if (isUserAbortErr(err) || checkAborted()) {
          return;
        }
        if (isTimeoutErr(err) && chunkRows.length >= 4 && depth < 2) {
          const mid = Math.ceil(chunkRows.length / 2);
          writeProgress(
            'running_primary_batches',
            totalBatches,
            completedBatches,
            `单批 ${chunkRows.length} 行响应偏慢，自动对半拆分为 ${mid}+${chunkRows.length - mid} 行加速`,
          );
          await Promise.all([
            processPrimaryChunk(chunkRows.slice(0, mid), depth + 1),
            processPrimaryChunk(chunkRows.slice(mid), depth + 1),
          ]);
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        for (const r of chunkRows) {
          failedMap.set(r.sequenceNumber, { row: r, errors: [`请求异常: ${msg}`] });
        }
        return;
      } finally {
        inFlightChunks.delete(cid);
      }

      const parsedMap = parseCosmicPipeDsl(rawOutput);
      for (const r of chunkRows) {
        const seqItems = parsedMap.get(r.sequenceNumber);
        const check = validateSingleSequenceItems(r, seqItems, fillEmptySourceColumns, requireFullErwx);
        if (check.ok && seqItems) {
          acceptValidatedRow(r, seqItems);
          failedMap.delete(r.sequenceNumber);
        } else {
          failedMap.set(r.sequenceNumber, { row: r, errors: check.errors });
        }
      }
    };

    // Step 2: Primary high-concurrency Worker Pool
    await runConcurrentPool(batches, concurrency, async (batchRows) => {
      if (checkAborted()) return;
      await processPrimaryChunk(batchRows, 0);
      if (checkAborted()) return;
      completedBatches++;
      if (completedBatches % 4 === 0) {
        rowCache.flush();
      }
      writeProgress('running_primary_batches', totalBatches, completedBatches);
    });

    if (checkAborted()) {
      rowCache.flush();
      writeProgress('aborted', totalBatches, completedBatches, '用户已手动停止本次 COSMIC 批量生成（已完成行已自动写入缓存）');
      throw new UserAbortError('用户已手动停止本次 COSMIC 批量生成任务（已完成行已写入增量缓存，下次可直接断点续跑）');
    }

    // Step 3: Targeted micro-batch retries for failed rows (up to 2 rounds, 3 rows then 1 row)
    for (let retryRound = 1; retryRound <= 2 && failedMap.size > 0 && !checkAborted(); retryRound++) {
      const pendingFailures = Array.from(failedMap.values());
      if (retryRound === 1) {
        retriedRowCount = pendingFailures.length;
      }
      const retryBatchSize = retryRound === 1 ? 3 : 1;
      const retryBatches: Array<Array<{ row: CosmicSourceRow; errors: string[] }>> = [];
      for (let i = 0; i < pendingFailures.length; i += retryBatchSize) {
        retryBatches.push(pendingFailures.slice(i, i + retryBatchSize));
      }

      let retryCompleted = 0;
      writeProgress(
        `retry_round_${retryRound}`,
        totalBatches,
        completedBatches,
        `第 ${retryRound} 轮失败行重跑 0/${retryBatches.length}`,
      );

      await runConcurrentPool(retryBatches, concurrency, async (chunk) => {
        if (checkAborted()) return;
        const chunkRows = chunk.map((c) => c.row);
        const feedback = chunk.flatMap((c) => c.errors.slice(0, 3));
        const userPrompt = buildBatchUserPrompt(chunkRows, feedback);
        const cid = ++chunkSeqId;
        inFlightChunks.set(cid, { rowsSeen: 0, chars: 0 });
        try {
          llmRequestCount++;
          const rawOutput = await callBatchChatCompletion({
            ...llmCfg,
            systemPrompt,
            userPrompt,
            timeoutMs,
            idleTimeoutMs,
            isAborted: checkAborted,
            onStreamProgress: ({ sequencesSeen, chars }) => {
              inFlightChunks.set(cid, { rowsSeen: Math.min(chunkRows.length, sequencesSeen), chars });
              writeProgress(
                `retry_round_${retryRound}`,
                totalBatches,
                completedBatches,
                `第 ${retryRound} 轮失败行重跑 ${retryCompleted}/${retryBatches.length}`,
                true,
              );
            },
          });
          completedChars += rawOutput.length;
          const parsedMap = parseCosmicPipeDsl(rawOutput);
          for (const item of chunk) {
            const seqItems = parsedMap.get(item.row.sequenceNumber);
            const check = validateSingleSequenceItems(item.row, seqItems, fillEmptySourceColumns, requireFullErwx);
            if (check.ok && seqItems) {
              acceptValidatedRow(item.row, seqItems);
              failedMap.delete(item.row.sequenceNumber);
            } else {
              failedMap.set(item.row.sequenceNumber, { row: item.row, errors: check.errors });
            }
          }
        } catch (err) {
          if (isUserAbortErr(err) || checkAborted()) {
            return;
          }
          const msg = err instanceof Error ? err.message : String(err);
          for (const item of chunk) {
            failedMap.set(item.row.sequenceNumber, { row: item.row, errors: [`重试请求失败: ${msg}`] });
          }
        } finally {
          inFlightChunks.delete(cid);
          retryCompleted++;
          rowCache.flush();
          if (!checkAborted()) {
            writeProgress(
              `retry_round_${retryRound}`,
              totalBatches,
              completedBatches,
              `第 ${retryRound} 轮失败行重跑 ${retryCompleted}/${retryBatches.length}`,
            );
          }
        }
      });
    }

    rowCache.flush();

    if (checkAborted()) {
      writeProgress('aborted', totalBatches, completedBatches, '用户已手动停止本次 COSMIC 批量生成（已完成行已自动写入缓存）');
      throw new UserAbortError('用户已手动停止本次 COSMIC 批量生成任务（已完成行已写入增量缓存，下次可直接断点续跑）');
    }

    if (failedMap.size > 0) {
      const sampleErrs = Array.from(failedMap.values())
        .slice(0, 8)
        .map((f) => f.errors.join('；'))
        .join(' | ');
      throw new Error(
        `COSMIC 并发批量生成在 2 轮重试后仍有 ${failedMap.size}/${sourceRows.length} 行未通过校验（已完成的行已自动写入增量缓存，可直接再次调用断点续跑）。错误详情：${sampleErrs}`,
      );
    }
  }

  // Step 4: Assemble all items in deterministic sequence order, disambiguate same-module colliding FPs, auto-normalize synonyms, save & validate
  const allItems: SubProcessInputItem[] = [];
  for (const row of sourceRows) {
    const seqItems = acceptedBySeq.get(row.sequenceNumber);
    if (seqItems) {
      allItems.push(...seqItems);
    }
  }

  disambiguateSameModuleFunctionalProcesses(allItems, sourceRows);
  const normResult = normalizeSynonymDataGroups(allItems, blueprint);
  const saved = saveCosmicRows(workspaceDir, { items: allItems });
  const validation = validateCosmic(workspaceDir);
  const elapsedMs = Math.max(1, Date.now() - startedAt);
  const rowsPerSecond = Number(((sourceRows.length / elapsedMs) * 1000).toFixed(2));

  writeProgress('completed', totalBatches, totalBatches);

  return {
    status: validation.status,
    savedTo: saved.savedTo,
    totalInputRows: sourceRows.length,
    totalOutputRows: saved.rowCount,
    totalCfp: validation.stats.totalCfp,
    cacheHitRows,
    inRunDedupHitRows,
    llmGeneratedRows: uniqueUncachedRows.length,
    totalBatches,
    concurrency,
    batchSize,
    llmRequestCount,
    retriedRowCount,
    elapsedMs,
    rowsPerSecond,
    normalizedDataGroupCount: normResult.normalizedCount,
    normalizedDataGroupSamples: normResult.samples,
    cacheFilePath: rowCache.getPath(),
    validationStats: validation.stats,
    validationErrors: validation.errors,
    validationWarnings: validation.warnings,
  };
}
