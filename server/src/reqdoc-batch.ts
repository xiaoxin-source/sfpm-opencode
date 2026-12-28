import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildUpstreamChatCompletionsUrl } from './opencode-bridge.js';
import { reqSaveSections, reqValidate } from './reqdoc-picture-engine.js';
import type { PlannedDocSection, RequirementBlueprint, RequirementDocMode } from './types.js';

export interface BatchGenerateReqSectionsParams {
  /** 并发推理路数，默认 6（范围 1-32） */
  concurrency?: number;
  /** 每批同时撰写的章节数，默认 4（范围 1-10，短小精悍不超时） */
  batchSize?: number;
  /** 是否覆盖已有正文的章节，默认 false（仅撰写尚未生成正文的章节，支持断点续跑） */
  overwriteExisting?: boolean;
  /** 可选覆盖 LLM Base URL */
  llmBaseUrl?: string;
  /** 可选覆盖 API Key */
  apiKey?: string;
  /** 可选覆盖模型 ID */
  model?: string;
  /** 单次 HTTP 请求硬超时毫秒数，默认 120000 */
  requestTimeoutMs?: number;
  /** 流式静默超时毫秒数，默认 45000 */
  idleTimeoutMs?: number;
}

export interface BatchGenerateReqSectionsResult {
  status: 'PASS' | 'FAIL';
  totalGenerateSections: number;
  writtenSections: number;
  skippedExistingSections: number;
  totalBatches: number;
  concurrency: number;
  batchSize: number;
  llmRequestCount: number;
  retriedSectionCount: number;
  elapsedMs: number;
  validationErrors: string[];
}

function resolveLlmConfig(
  workspaceDir: string,
  params: BatchGenerateReqSectionsParams,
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
      // Ignore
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

function buildStaticReqSystemPrompt(params: {
  docMode: RequirementDocMode;
  blueprint: RequirementBlueprint | null;
  validationFields: string[];
}): string {
  const { docMode, blueprint, validationFields } = params;
  const lines: string[] = [
    '你是资深的软件工程需求规格说明书撰写专家。请根据输入的章节骨架与原始业务需求记录，撰写严谨、流畅、可直接用于评审交付的中文需求规格章节正文。',
    '',
    '【核心写作规范（必须严格遵守）】',
  ];

  if (docMode === 'doc2') {
    lines.push(
      `1. 当前为 Doc2（规约必填要素重写模式）：每个章节必须完整覆盖以下必填规约要素标题：${validationFields.join('、') || '功能概述、输入要求、处理逻辑、输出要求、异常处理'}。`,
      '2. 使用规范的纯文本分段与要素小标题（如“【功能概述】：...”），严禁输出 Markdown 代码块围栏 ``` 或占位符 {{items}}。',
    );
  } else {
    lines.push(
      '1. 当前为 Doc1（章节业务综述模式）：每节正文必须以 `【功能描述】：` 开头，结合该节全部 sourceRecords 用自然流畅的纯业务与系统工程语言阐述业务目标、适用角色、触发条件、核心校验与业务处理流程、关键数据与输出价值。',
      '2. 严禁在正文中裸露 `(E)`、`(R)`、`(W)`、`(X)`、`E-R-X`、`CFP` 等 COSMIC 内部度量符号，也不要画 Markdown 表格（展示明细列表已由系统自动挂载），严禁输出 Markdown 代码块围栏 ``` 或 `{{items}}` 占位符。',
    );
  }

  lines.push(
    '3. 字数控制：贴近每节指定的 `targetWordCount`（至少不少于 60 字），不空洞灌水、不遗漏关键业务场景。',
    '4. 严禁重复输出章节编号和章节大标题（Word 导出器会自动生成章节标题）。',
  );

  if (blueprint) {
    lines.push('', '【全书统一架构与术语蓝图（请全书严格保持角色与术语一致）】');
    if (blueprint.systemPositioning) lines.push(`系统定位：${blueprint.systemPositioning}`);
    if (blueprint.standardActors?.length) lines.push(`标准角色：${blueprint.standardActors.join('、')}`);
    if (blueprint.writingTone) lines.push(`写作基调：${blueprint.writingTone}`);
    if (blueprint.domainTerminology?.length) {
      for (const t of blueprint.domainTerminology.slice(0, 50)) {
        lines.push(`- ${t.term}：${t.definition}`);
      }
    }
  }

  lines.push(
    '',
    '【严格分段输出协议（必须遵守，禁止输出任何开场白或总结）】',
    '对输入的每一个 sectionId，按以下固定定界符格式输出：',
    '===SECTION:<sectionId>===',
    '<该章节纯净正文内容>',
    '===END===',
    '',
    '【输出示例】',
    '===SECTION:sec_0003===',
    '【功能描述】：本功能用于支持系统管理员对企业端口白名单进行全生命周期维护。当管理员提交新增或变更申请后，系统首先核验端口归属与签名合规性，确认无冲突后完成持久化登记并反馈处理结果，保障业务短信通道安全可控。',
    '===END===',
  );

  return lines.join('\n');
}

function buildReqBatchUserPrompt(sections: PlannedDocSection[], retryErrors?: string[]): string {
  const payload = sections.map((s) => ({
    sectionId: s.sectionId,
    numberLabel: s.numberLabel,
    title: s.title,
    titlePath: s.titlePath,
    targetWordCount: s.targetWordCount,
    ...(s.validationFields?.length ? { validationFields: s.validationFields } : {}),
    sourceRecords: s.sourceRecords,
  }));

  const header = `请按 ===SECTION:<sectionId>=== ... ===END=== 格式撰写以下 ${sections.length} 个章节（必须完整覆盖：${sections.map((s) => s.sectionId).join(', ')}）：`;
  if (retryErrors && retryErrors.length > 0) {
    return `${header}\n\n【注意：上一次生成存在以下校验问题，本次必须逐一修正】\n${retryErrors.map((e) => `- ${e}`).join('\n')}\n\n${JSON.stringify(payload, null, 2)}`;
  }
  return `${header}\n${JSON.stringify(payload, null, 2)}`;
}

export function parseReqBatchOutput(rawText: string): Map<string, string> {
  const result = new Map<string, string>();
  if (!rawText || !rawText.trim()) return result;

  // Primary: delimiter format ===SECTION:sec_xxxx=== ... ===END===
  const blockRegex = /===\s*SECTION\s*[:：]\s*([a-zA-Z0-9_-]+)\s*===\s*\r?\n?([\s\S]*?)(?====\s*END\s*===|===\s*SECTION\s*[:：]|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRegex.exec(rawText)) !== null) {
    const id = m[1].trim();
    const content = m[2]
      .replace(/```(?:[a-zA-Z0-9_-]+)?\s*\r?\n?/g, '')
      .replace(/```/g, '')
      .trim();
    if (id && content) {
      result.set(id, content);
    }
  }
  if (result.size > 0) return result;

  // Fallback: JSON array or { items: [...] }
  const cleaned = rawText
    .replace(/^```(?:json)?\s*\r?\n?/i, '')
    .replace(/\r?\n?```$/i, '')
    .trim();
  if (cleaned.startsWith('[') || cleaned.startsWith('{')) {
    try {
      const parsed = JSON.parse(cleaned);
      const arr: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
      for (const it of arr) {
        if (typeof it?.sectionId === 'string' && typeof it?.content === 'string' && it.content.trim()) {
          result.set(it.sectionId.trim(), it.content.trim());
        }
      }
    } catch {
      // Ignore
    }
  }
  return result;
}

function validateSingleSectionContent(
  sec: PlannedDocSection,
  content: string | undefined,
  docMode: RequirementDocMode,
): { ok: boolean; errors: string[] } {
  const label = `${sec.sectionId}(${sec.numberLabel} ${sec.title})`;
  const txt = (content || '').trim();
  const errors: string[] = [];
  if (!txt) {
    return { ok: false, errors: [`${label}: 未输出章节正文`] };
  }
  if (txt.includes('```')) errors.push(`${label}: 正文中不得包含 Markdown 代码块围栏 \`\`\``);
  if (txt.includes('{{items}}')) errors.push(`${label}: 正文中残留 {{items}} 占位符`);
  if (txt.length < 40) errors.push(`${label}: 正文过短（仅 ${txt.length} 字），请充实业务流程细节`);
  if (docMode === 'doc2' && Array.isArray(sec.validationFields) && sec.validationFields.length > 0) {
    for (const vf of sec.validationFields) {
      if (!txt.includes(vf)) {
        errors.push(`${label}: Doc2 模式下缺少必填规约要素标题「${vf}」`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

class ReqTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReqTimeoutError';
  }
}

class ReqUserAbortError extends Error {
  readonly isUserAbort = true;
  constructor(message = '用户已手动停止本次需求文档批量撰写任务') {
    super(message);
    this.name = 'ReqUserAbortError';
  }
}

function isReqUserAbortErr(err: unknown): boolean {
  return err instanceof ReqUserAbortError || (err instanceof Error && err.name === 'ReqUserAbortError');
}

function isReqAbortFlagTriggered(abortFlagPath: string, runStartedAtMs: number): boolean {
  try {
    if (!fs.existsSync(abortFlagPath)) return false;
    const raw = fs.readFileSync(abortFlagPath, 'utf8').trim();
    const ts = Number(raw);
    if (Number.isFinite(ts) && ts > 0) return ts >= runStartedAtMs - 1500;
    return fs.statSync(abortFlagPath).mtimeMs >= runStartedAtMs - 1500;
  } catch {
    return false;
  }
}

function isReqTimeoutErr(err: unknown): boolean {
  if (isReqUserAbortErr(err)) return false;
  if (err instanceof ReqTimeoutError) return true;
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /abort|timeout|timed out/i.test(msg);
}

async function callReqChatCompletion(params: {
  endpointUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs: number;
  idleTimeoutMs: number;
  isAborted?: () => boolean;
  onStreamProgress?: (stats: { sectionsSeen: number; chars: number }) => void;
}): Promise<string> {
  if (params.isAborted?.()) {
    throw new ReqUserAbortError();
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
      timedOutReason = `连续 ${Math.round(params.idleTimeoutMs / 1000)}s 未收到模型输出`;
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
    const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' };
    if (params.apiKey) headers['Authorization'] = `Bearer ${params.apiKey}`;

    resetIdleTimer();
    const resp = await fetch(params.endpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: params.model,
        stream: true,
        temperature: 0.3,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errBody = await resp.text();
      throw new Error(`LLM HTTP ${resp.status}: ${errBody.slice(0, 260)}`);
    }

    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/event-stream') && resp.body) {
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';
      let contentAcc = '';
      let reasoningChars = 0;
      let lastEmitAt = 0;

      const emit = (force = false) => {
        if (!params.onStreamProgress) return;
        const now = Date.now();
        if (!force && now - lastEmitAt < 650) return;
        lastEmitAt = now;
        const matches = contentAcc.match(/===\s*SECTION\s*[:：]\s*[a-zA-Z0-9_-]+\s*===/gi);
        params.onStreamProgress({
          sectionsSeen: matches ? matches.length : 0,
          chars: contentAcc.length + reasoningChars,
        });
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
              if (typeof delta?.content === 'string') contentAcc += delta.content;
              if (typeof delta?.reasoning_content === 'string') reasoningChars += delta.reasoning_content.length;
              const msgContent = obj?.choices?.[0]?.message?.content;
              if (!delta && typeof msgContent === 'string') contentAcc += msgContent;
            } catch {
              // Ignore
            }
          }
          emit(false);
        }
      }
      emit(true);
      if (contentAcc.trim()) return contentAcc;
      throw new Error('LLM 流式响应结束但章节正文为空');
    }

    const rawText = await resp.text();
    resetIdleTimer();
    const json = JSON.parse(rawText) as any;
    const content = json?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) return content;
    throw new Error(`LLM 返回章节正文为空: ${rawText.slice(0, 200)}`);
  } catch (err) {
    if (abortedByUser || params.isAborted?.()) {
      throw new ReqUserAbortError();
    }
    if (timedOutReason || isReqTimeoutErr(err)) {
      throw new ReqTimeoutError(timedOutReason || (err instanceof Error ? err.message : String(err)));
    }
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(hardTimer);
    if (idleTimer) clearTimeout(idleTimer);
    if (abortPollTimer) clearInterval(abortPollTimer);
  }
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const workers = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) break;
        await fn(items[idx]);
      }
    }),
  );
}

/**
 * 需求规格说明书并发批量撰写引擎（支持几十至数百章节大表高效撰写）：
 * - 默认 6 路 SSE 流式并发 × 4 节小批（超时自动对半拆批）；
 * - 100% 静态前缀 System Prompt（自动融合 req_blueprint.json）命中 Prefix Cache；
 * - 实时写入 state/batch_progress.json 驱动前端双层进度条（已完成 X/N 节）；
 * - 逐节校验 + 失败章节微批自动重跑（最多 2 轮）+ 全书 reqValidate 校验落盘。
 */
export async function batchGenerateReqSections(
  workspaceDir: string,
  params: BatchGenerateReqSectionsParams = {},
): Promise<BatchGenerateReqSectionsResult> {
  const startedAt = Date.now();
  const stateDir = path.join(workspaceDir, 'state');
  const sectionsPath = path.join(stateDir, 'req_sections.json');
  if (!fs.existsSync(sectionsPath)) {
    throw new Error('尚未规划需求文档章节，请先调用 req_plan_sections');
  }

  const allSections =
    (JSON.parse(fs.readFileSync(sectionsPath, 'utf8')) as { sections?: PlannedDocSection[] }).sections ?? [];
  const ctxPath = path.join(stateDir, 'req_context.json');
  const ctx = fs.existsSync(ctxPath)
    ? (JSON.parse(fs.readFileSync(ctxPath, 'utf8')) as {
        docMode?: RequirementDocMode;
        validationFields?: string[];
      })
    : {};
  const docMode: RequirementDocMode = ctx.docMode || 'doc1';
  const validationFields = Array.isArray(ctx.validationFields) ? ctx.validationFields : [];

  const bpPath = path.join(stateDir, 'req_blueprint.json');
  const blueprint: RequirementBlueprint | null = fs.existsSync(bpPath)
    ? (JSON.parse(fs.readFileSync(bpPath, 'utf8')) as RequirementBlueprint)
    : null;

  const generateSections = allSections.filter((s) => s.generateEnabled);
  if (generateSections.length === 0) {
    throw new Error('当前规划中没有开启正文生成的章节（generateEnabled=true），请检查 req_plan_sections 配置');
  }

  const overwriteExisting = Boolean(params.overwriteExisting);
  const pendingSections = overwriteExisting
    ? generateSections
    : generateSections.filter((s) => !s.content?.trim());
  const skippedExistingSections = generateSections.length - pendingSections.length;

  const concurrency = Math.max(1, Math.min(32, Math.floor(params.concurrency ?? 6)));
  const batchSize = Math.max(1, Math.min(10, Math.floor(params.batchSize ?? 4)));
  const timeoutMs = Math.max(15000, params.requestTimeoutMs ?? 180000);
  const idleTimeoutMs = Math.max(10000, params.idleTimeoutMs ?? 60000);
  const runId = `req_batch_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const progressPath = path.join(stateDir, 'batch_progress.json');
  const abortFlagPath = path.join(stateDir, 'abort.flag');
  const checkAborted = () => isReqAbortFlagTriggered(abortFlagPath, startedAt);

  const acceptedMap = new Map<string, string>();
  for (const s of generateSections) {
    if (!overwriteExisting && s.content?.trim()) {
      acceptedMap.set(s.sectionId, s.content.trim());
    }
  }

  let llmRequestCount = 0;
  let retriedSectionCount = 0;
  let completedChars = 0;
  let chunkSeq = 0;
  const inFlightChunks = new Map<number, { seen: number; chars: number }>();
  let lastProgressWriteAt = 0;
  let totalBatches = 0;
  let completedBatches = 0;

  const writeProgress = (phase: string, note?: string, throttled = false) => {
    const now = Date.now();
    if (throttled && now - lastProgressWriteAt < 800) return;
    lastProgressWriteAt = now;
    try {
      let activeSeen = 0;
      let activeChars = 0;
      for (const st of inFlightChunks.values()) {
        activeSeen += st.seen;
        activeChars += st.chars;
      }
      const streamingCount = Math.min(generateSections.length, acceptedMap.size + activeSeen);
      fs.writeFileSync(
        progressPath,
        JSON.stringify(
          {
            runId,
            taskKind: 'reqdoc',
            taskTitle: '需求规格说明书并发批量撰写',
            unitLabel: '节',
            toolName: 'req_batch_generate',
            startedAtMs: startedAt,
            phase,
            note: note || '',
            totalInputRows: generateSections.length,
            completedSequences: acceptedMap.size,
            streamingSequences: streamingCount,
            inFlightBatches: inFlightChunks.size,
            concurrency,
            streamingChars: completedChars + activeChars,
            cacheHitRows: skippedExistingSections,
            totalBatches,
            completedBatches,
            llmRequestCount,
            retriedRowCount: retriedSectionCount,
            elapsedMs: now - startedAt,
            updatedAt: new Date(now).toISOString(),
          },
          null,
          2,
        ),
        'utf8',
      );
    } catch {
      // Non-fatal
    }
  };

  if (pendingSections.length > 0) {
    const llmCfg = resolveLlmConfig(workspaceDir, params);
    const systemPrompt = buildStaticReqSystemPrompt({ docMode, blueprint, validationFields });

    const batches: PlannedDocSection[][] = [];
    for (let i = 0; i < pendingSections.length; i += batchSize) {
      batches.push(pendingSections.slice(i, i + batchSize));
    }
    totalBatches = batches.length;

    const failedMap = new Map<string, { sec: PlannedDocSection; errors: string[] }>();

    const processChunk = async (chunkSecs: PlannedDocSection[], depth = 0): Promise<void> => {
      if (checkAborted()) return;
      const cid = ++chunkSeq;
      inFlightChunks.set(cid, { seen: 0, chars: 0 });
      writeProgress('running_primary_batches', undefined, true);
      let rawOut = '';
      try {
        llmRequestCount++;
        rawOut = await callReqChatCompletion({
          ...llmCfg,
          systemPrompt,
          userPrompt: buildReqBatchUserPrompt(chunkSecs),
          timeoutMs,
          idleTimeoutMs,
          isAborted: checkAborted,
          onStreamProgress: ({ sectionsSeen, chars }) => {
            inFlightChunks.set(cid, { seen: Math.min(chunkSecs.length, sectionsSeen), chars });
            writeProgress('running_primary_batches', undefined, true);
          },
        });
        completedChars += rawOut.length;
      } catch (err) {
        inFlightChunks.delete(cid);
        if (isReqUserAbortErr(err) || checkAborted()) {
          return;
        }
        if (isReqTimeoutErr(err) && chunkSecs.length >= 2 && depth < 2) {
          const mid = Math.ceil(chunkSecs.length / 2);
          writeProgress(
            'running_primary_batches',
            `单批 ${chunkSecs.length} 节响应偏慢，自动拆分为 ${mid}+${chunkSecs.length - mid} 节并行加速`,
          );
          await Promise.all([processChunk(chunkSecs.slice(0, mid), depth + 1), processChunk(chunkSecs.slice(mid), depth + 1)]);
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        for (const s of chunkSecs) {
          failedMap.set(s.sectionId, { sec: s, errors: [`请求异常: ${msg}`] });
        }
        return;
      } finally {
        inFlightChunks.delete(cid);
      }

      const parsed = parseReqBatchOutput(rawOut);
      for (const s of chunkSecs) {
        const text = parsed.get(s.sectionId);
        const check = validateSingleSectionContent(s, text, docMode);
        if (check.ok && text) {
          acceptedMap.set(s.sectionId, text);
          failedMap.delete(s.sectionId);
        } else {
          failedMap.set(s.sectionId, { sec: s, errors: check.errors });
        }
      }
    };

    writeProgress('running_primary_batches');

    await runPool(batches, concurrency, async (batchSecs) => {
      if (checkAborted()) return;
      await processChunk(batchSecs, 0);
      if (checkAborted()) return;
      completedBatches++;
      writeProgress('running_primary_batches');
    });

    // Retry failed sections up to 2 rounds (2 sections/batch then 1 section/batch)
    for (let retryRound = 1; retryRound <= 2 && failedMap.size > 0 && !checkAborted(); retryRound++) {
      const pendingFails = Array.from(failedMap.values());
      if (retryRound === 1) retriedSectionCount = pendingFails.length;
      const rSize = retryRound === 1 ? 2 : 1;
      const rBatches: Array<Array<{ sec: PlannedDocSection; errors: string[] }>> = [];
      for (let i = 0; i < pendingFails.length; i += rSize) {
        rBatches.push(pendingFails.slice(i, i + rSize));
      }
      const phase = `retry_round_${retryRound}`;
      let rDone = 0;
      writeProgress(phase, `第 ${retryRound} 轮失败章节重跑 0/${rBatches.length}`);

      await runPool(rBatches, concurrency, async (chunk) => {
        if (checkAborted()) return;
        const secs = chunk.map((c) => c.sec);
        const errs = chunk.flatMap((c) => c.errors.slice(0, 2));
        const cid = ++chunkSeq;
        inFlightChunks.set(cid, { seen: 0, chars: 0 });
        try {
          llmRequestCount++;
          const rawOut = await callReqChatCompletion({
            ...llmCfg,
            systemPrompt,
            userPrompt: buildReqBatchUserPrompt(secs, errs),
            timeoutMs,
            idleTimeoutMs,
            isAborted: checkAborted,
            onStreamProgress: ({ sectionsSeen, chars }) => {
              inFlightChunks.set(cid, { seen: Math.min(secs.length, sectionsSeen), chars });
              writeProgress(phase, `第 ${retryRound} 轮失败章节重跑 ${rDone}/${rBatches.length}`, true);
            },
          });
          completedChars += rawOut.length;
          const parsed = parseReqBatchOutput(rawOut);
          for (const item of chunk) {
            const text = parsed.get(item.sec.sectionId);
            const check = validateSingleSectionContent(item.sec, text, docMode);
            if (check.ok && text) {
              acceptedMap.set(item.sec.sectionId, text);
              failedMap.delete(item.sec.sectionId);
            } else {
              failedMap.set(item.sec.sectionId, { sec: item.sec, errors: check.errors });
            }
          }
        } catch (err) {
          if (isReqUserAbortErr(err) || checkAborted()) return;
          const msg = err instanceof Error ? err.message : String(err);
          for (const item of chunk) {
            failedMap.set(item.sec.sectionId, { sec: item.sec, errors: [`重试异常: ${msg}`] });
          }
        } finally {
          inFlightChunks.delete(cid);
          rDone++;
          if (!checkAborted()) {
            writeProgress(phase, `第 ${retryRound} 轮失败章节重跑 ${rDone}/${rBatches.length}`);
          }
        }
      });
    }

    // Save all accepted sections in one atomic save call (even on abort so completed sections are preserved!)
    const itemsToSave = Array.from(acceptedMap.entries()).map(([sectionId, content]) => ({
      sectionId,
      content,
    }));
    if (itemsToSave.length > 0) {
      reqSaveSections(workspaceDir, { items: itemsToSave });
    }

    if (checkAborted()) {
      writeProgress('aborted', `用户已手动停止撰写（已保存 ${acceptedMap.size} 节，下次可直接断点续写）`);
      throw new ReqUserAbortError(`用户已手动停止本次需求文档批量撰写任务（已保存 ${acceptedMap.size} 节）`);
    }
  }

  const val = reqValidate(workspaceDir);
  writeProgress('completed');

  return {
    status: val.status,
    totalGenerateSections: generateSections.length,
    writtenSections: acceptedMap.size,
    skippedExistingSections,
    totalBatches,
    concurrency,
    batchSize,
    llmRequestCount,
    retriedSectionCount,
    elapsedMs: Math.max(1, Date.now() - startedAt),
    validationErrors: val.errors,
  };
}
