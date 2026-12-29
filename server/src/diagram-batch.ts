import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildUpstreamChatCompletionsUrl } from './opencode-bridge.js';
import { picSaveDiagram } from './reqdoc-picture-engine.js';
import type { DiagramKind, DiagramSyntax } from './types.js';

export interface BatchGenerateDiagramsParams {
  /** 并发推理路数，默认 6（范围 1-32） */
  concurrency?: number;
  /** 可选仅生成指定 diagramIds（不传则生成 state/pic_plan.json 中全部已规划任务） */
  diagramIds?: string[];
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

export interface BatchGenerateDiagramsResult {
  status: 'PASS' | 'PARTIAL';
  totalPlanned: number;
  succeededCount: number;
  failedCount: number;
  failedDiagramIds: string[];
  failedDetails: string[];
  concurrency: number;
  llmRequestCount: number;
  retriedCount: number;
  elapsedMs: number;
  savedDiagramIds: string[];
}

interface PlannedPicTaskEntry {
  diagramId: string;
  kind: DiagramKind;
  diagramSyntax: DiagramSyntax;
  title: string;
  titlePath: string[];
  specFile: string;
}

function resolveLlmConfig(
  workspaceDir: string,
  params: BatchGenerateDiagramsParams,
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

function buildStaticDiagramSystemPrompt(syntax: DiagramSyntax): string {
  if (syntax === 'html') {
    return [
      '你是资深的系统架构图视觉设计师。请根据输入的系统与模块层级数据，直接输出一份纯离线静态 HTML（含内联 <style>）。',
      '',
      '【严格规范（必须 100% 遵守）】',
      '1. 画布尺寸：最外层容器固定 `width: 1280px; height: 720px; box-sizing: border-box; overflow: hidden; padding: 20px 24px;`。',
      '2. 视觉布局：顶部为深蓝渐变主标题横幅（高约 56px）；主体采用 CSS Grid 多列分层卡片，二级模块为浅色圆角分组框，三级功能点采用紧凑横向多列芯片标签（`display: flex; flex-wrap: wrap; gap: 6px;`）。',
      '3. 防溢出与字体安全红线：总 `<li>` 标签数严格 <= 32 个，细碎功能点使用 `<span>` 紧凑芯片横向排列，确保 720px 高度绝不溢出；**严禁在 HTML 中使用任何 Emoji 表情、装饰图标字符（如 ◇、❖、⚙、🚀、🔒 等）**，全部使用纯中英文文字和纯 CSS 色块/边框，防止离线无头截图出现乱码方块。',
      '4. 安全红线：严禁出现 `<script>`、`<link>`、`<iframe>`、`<img>`、`<svg>`、`on*=` 事件、`http://`、`https://`、`@import`、`url(`、`data:`。',
      '5. 输出格式与精简要求：只输出纯 HTML 源码（不要包裹 Markdown 代码围栏或额外解释）；CSS 类名与样式尽量简洁复用，代码总长度控制在 2000-4500 字左右，快速直出。',
    ].join('\n');
  }

  if (syntax === 'architecture-json') {
    return [
      '你是资深的系统功能架构设计师。请根据输入的系统与模块层级数据，输出严格的 4 层功能架构 JSON。',
      '',
      '【严格规范（必须 100% 遵守）】',
      '1. 输出结构必须严格为：',
      '   {"groups":[{"title":"系统总名称","sections":[{"title":"一级业务域","nodes":[{"title":"二级模块","items":["核心功能1","核心功能2"]}]}]}]}',
      '2. `groups` 数组长度必须严格为 1；每个 `node` 内只允许 `title` 和 `items`（字符串数组），禁止在 `nodes` 内再嵌套 `nodes`。',
      '3. 输出格式：只输出合法 JSON 字符串，不要包裹 Markdown 代码围栏，不要输出任何解释文字。',
    ].join('\n');
  }

  if (syntax === 'plantuml-sequence') {
    return [
      '你是资深的 UML 评审级业务时序图设计师。请根据输入的业务模块、功能用户与功能过程清单，输出高度统一、评审级标准的 PlantUML 时序图源码。',
      '',
      '【跨图统一建模与视觉铁律（必须 100% 遵守，确保全套时序图风格完全一致）】',
      '1. 首尾结构：必须以 `@startuml` 开头、以 `@enduml` 结尾，包含 `title <图表标题>`。',
      '2. 参与者数量与类型严格统一（严禁将每个数据表拆成 6 个以上窄列！）：',
      '   - 仅允许使用 `actor`、`participant`、`database` 三种关键字（严禁 `boundary`/`control`/`entity`/`collections`/`queue`）；',
      '   - 每张图固定控制在 **3-4 个参与者**：',
      '     ① 1-2 个 `actor`（直接取自输入「功能用户」中的发起方/参与角色，如 `actor "行业核心程序" as A1`、`actor "端口白名单鉴权模块" as A2`）；',
      '     ② 1 个核心业务处理 `participant`（如 `participant "行业网关" as S1`）；',
      '     ③ 1 个结果/持久化存储 `participant` 或 `database`（如 `participant "结果记录" as DB1`）。',
      '3. 按功能过程强制分段（绝不漏任何一条功能过程，绝不漏入口触发消息！）：',
      '   - 对输入模块中的**每一条去重后的功能过程**，必须先写一行分隔横幅：`== 功能过程1，完整功能过程名称 ==`、`== 功能过程2，... ==`；',
      '   - 每个功能过程区块内严格按 COSMIC 顺序绘制 3-4 步清晰交互：',
      '     - `A1 -> S1 : E 接收xxx请求`（实线，写清发起者到核心服务）；',
      '     - `S1 -> S1 : R 读取xxx配置/规则执行校验`（自调用读取，或 `S1 -> DB1 : R 读取...`）；',
      '     - `S1 -> DB1 : W 保存xxx处理结果记录`（若存在写入移动 W，实线写入存储）；',
      '     - `S1 --> A1 : X 返回xxx处理结果`（虚线返回，严禁把同一个返回拆成两条重复虚线，也严禁把数据库返回错标为 R）。',
      '4. 箭头标签精炼红线（防截断铁律）：',
      '   - 输入中的「数据属性」等详细字段**仅供你理解业务含义，严禁把一长串字段名或括号参数塞进箭头标签里**！',
      '   - 每条箭头消息标签严格控制在 **8-22 个字以内**（格式如 `E 接收KERNEL鉴权请求`、`R 读取端口白名单配置`、`W 保存端口白名单鉴权结果记录`、`X 返回鉴权结果给KERNEL`），不要自带数字序号（渲染器会自动绘制黑底圆圈序号 ①②③）。',
      '5. 若需表达条件分支，必须使用 `alt / else / end` 严格配对。',
      '6. 输出格式：只输出纯 PlantUML 代码，不要包裹 Markdown 代码围栏，不要输出解释文字。',
    ].join('\n');
  }

  // Default: plantuml (Use Case)
  return [
    '你是资深的 UML 业务用例图设计师。请根据输入的业务模块、功能用户与功能过程清单，输出干净、统一、评审级标准的 PlantUML 用例图源码。',
    '',
    '【跨图统一建模铁律（必须 100% 遵守）】',
    '1. 必须以 `@startuml` 开头、以 `@enduml` 结尾，包含 `left to right direction` 与 `title <图表标题>`。',
    '2. 角色声明：`actor "角色名" as A1`（直接提取自输入「功能用户」列中的角色名称，如发起者/接收者，控制在 1-4 个）。',
    '3. 用例数量严格忠实于功能过程（严禁凭空编造多余的总括椭圆！）：',
    '   - 严格按输入中的去重「功能过程」一一对应声明 `usecase "简洁业务用例名" as UC1`（例如模块内有 2 条功能过程就只画 2 个用例，有 5 条就画 5 个用例，上限 12 个）；',
    '   - 严禁额外凑一个笼统的父级/总括用例椭圆，也严禁把底层校验/写日志拆成独立用例。',
    '4. 连线清晰一致：使用 `A1 --> UC1` 连线，按真实发起/参与角色连线，每个声明的 `UC` 至少连 1 条线、严禁孤立用例，同批模块保持连线风格一致。',
    '5. 输出格式：只输出纯 PlantUML 代码，不要包裹 Markdown 代码围栏，不要输出解释文字。',
  ].join('\n');
}

function buildDiagramUserPrompt(specObj: Record<string, unknown>, retryErrors?: string[]): string {
  const customPrompt = typeof specObj.customPrompt === 'string' ? specObj.customPrompt.trim() : '';
  const compactSpec = JSON.stringify(specObj, null, 2);
  const customBlock = customPrompt
    ? [
        '',
        '【用户自定义制图要求（必须在遵守上述格式与校验红线的前提下落实）】',
        customPrompt,
      ]
    : [];

  if (retryErrors && retryErrors.length > 0) {
    return [
      '请根据以下图表任务规格重新生成图表源码。',
      '',
      '【注意：上一次输出未通过校验，本次必须严格修正以下问题】',
      ...retryErrors.map((e) => `- ${e}`),
      ...customBlock,
      '',
      '【图表任务规格】',
      compactSpec,
    ].join('\n');
  }
  return [
    '请根据以下图表任务规格生成图表源码（只输出纯源码）：',
    ...customBlock,
    '',
    compactSpec,
  ].join('\n');
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\r?\n([\s\S]*?)\r?\n?```$/);
  if (fenced) return fenced[1].trim();
  return trimmed
    .replace(/^```(?:[a-zA-Z0-9_-]+)?\s*\r?\n?/, '')
    .replace(/\r?\n?```$/, '')
    .trim();
}

class DiagramUserAbortError extends Error {
  readonly isUserAbort = true;
  constructor(message = '用户已手动停止本次架构图批量生成任务') {
    super(message);
    this.name = 'DiagramUserAbortError';
  }
}

function isDiagramAbortFlagTriggered(abortFlagPath: string, runStartedAtMs: number): boolean {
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

async function callDiagramChatCompletion(params: {
  endpointUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs: number;
  idleTimeoutMs: number;
  isAborted?: () => boolean;
  onStreamChars?: (chars: number) => void;
}): Promise<string> {
  if (params.isAborted?.()) {
    throw new DiagramUserAbortError();
  }
  const controller = new AbortController();
  let timedOutReason = '';
  let abortedByUser = false;
  const hardTimer = setTimeout(() => {
    timedOutReason = `单图生成耗时超过 ${Math.round(params.timeoutMs / 1000)}s`;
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
              // Ignore partial chunk
            }
          }
          const now = Date.now();
          if (params.onStreamChars && now - lastEmitAt >= 600) {
            lastEmitAt = now;
            params.onStreamChars(contentAcc.length + reasoningChars);
          }
        }
      }
      if (params.onStreamChars) params.onStreamChars(contentAcc.length + reasoningChars);
      if (contentAcc.trim()) return contentAcc;
      throw new Error('LLM 流式响应结束但图表源码为空');
    }

    // Non-stream JSON fallback
    const rawText = await resp.text();
    resetIdleTimer();
    const json = JSON.parse(rawText) as any;
    const content = json?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) {
      if (params.onStreamChars) params.onStreamChars(content.length);
      return content;
    }
    throw new Error(`LLM 返回图表内容为空: ${rawText.slice(0, 200)}`);
  } catch (err) {
    if (abortedByUser || params.isAborted?.()) {
      throw new DiagramUserAbortError();
    }
    if (timedOutReason) {
      throw new Error(timedOutReason);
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
 * 架构图与 UML 图并发批量生成引擎：
 * - 支持全量（数十至数百张）图表高并发流式生成；
 * - 按图种固定静态 System Prompt，命中 Prefix Cache；
 * - 内置 validateDiagramCode 强校验 + 失败单张自动带错误信息重跑（最多 2 轮）；
 * - 实时写入 state/batch_progress.json 供前端展示双层实时进度条。
 */
export async function batchGenerateDiagrams(
  workspaceDir: string,
  params: BatchGenerateDiagramsParams = {},
): Promise<BatchGenerateDiagramsResult> {
  const startedAt = Date.now();
  const stateDir = path.join(workspaceDir, 'state');
  const planPath = path.join(stateDir, 'pic_plan.json');
  if (!fs.existsSync(planPath)) {
    throw new Error('未找到 state/pic_plan.json，请先调用 pic_plan_tasks 规划图表任务');
  }

  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8')) as { tasks?: PlannedPicTaskEntry[] };
  let tasks = plan.tasks || [];
  if (params.diagramIds && params.diagramIds.length > 0) {
    const filterSet = new Set(params.diagramIds);
    tasks = tasks.filter((t) => filterSet.has(t.diagramId));
  }
  if (tasks.length === 0) {
    throw new Error('没有待生成的图表任务，请检查 pic_plan_tasks 参数');
  }

  const concurrency = Math.max(1, Math.min(32, Math.floor(params.concurrency ?? 6)));
  const timeoutMs = Math.max(15000, params.requestTimeoutMs ?? 180000);
  const idleTimeoutMs = Math.max(10000, params.idleTimeoutMs ?? 60000);
  const llmCfg = resolveLlmConfig(workspaceDir, params);
  const runId = `pic_batch_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const progressPath = path.join(stateDir, 'batch_progress.json');
  const abortFlagPath = path.join(stateDir, 'abort.flag');
  const checkAborted = () => isDiagramAbortFlagTriggered(abortFlagPath, startedAt);

  const succeededIds = new Set<string>();
  const failedMap = new Map<string, { task: PlannedPicTaskEntry; spec: Record<string, unknown>; errors: string[] }>();
  const inFlightChars = new Map<string, number>();
  let completedChars = 0;
  let llmRequestCount = 0;
  let retriedCount = 0;
  let lastProgressWriteAt = 0;

  const writeProgress = (phase: string, note?: string, throttled = false) => {
    const now = Date.now();
    if (throttled && now - lastProgressWriteAt < 800) return;
    lastProgressWriteAt = now;
    try {
      let activeChars = 0;
      for (const c of inFlightChars.values()) activeChars += c;
      const streamingCount = Math.min(tasks.length, succeededIds.size + inFlightChars.size);
      fs.writeFileSync(
        progressPath,
        JSON.stringify(
          {
            runId,
            taskKind: 'diagram',
            taskTitle: '架构图与 UML 并发批量生成',
            unitLabel: '张',
            toolName: 'pic_batch_generate',
            startedAtMs: startedAt,
            phase,
            note: note || '',
            totalInputRows: tasks.length,
            completedSequences: succeededIds.size,
            streamingSequences: streamingCount,
            inFlightBatches: inFlightChars.size,
            concurrency,
            streamingChars: completedChars + activeChars,
            cacheHitRows: 0,
            totalBatches: tasks.length,
            completedBatches: succeededIds.size,
            llmRequestCount,
            retriedRowCount: retriedCount,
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

  const loadTaskSpec = (task: PlannedPicTaskEntry): Record<string, unknown> => {
    const absSpec = path.resolve(workspaceDir, task.specFile);
    if (fs.existsSync(absSpec)) {
      return JSON.parse(fs.readFileSync(absSpec, 'utf8')) as Record<string, unknown>;
    }
    return {
      diagramId: task.diagramId,
      kind: task.kind,
      diagramSyntax: task.diagramSyntax,
      title: task.title,
      titlePath: task.titlePath,
    };
  };

  const runOneTask = async (
    task: PlannedPicTaskEntry,
    spec: Record<string, unknown>,
    phase: string,
    retryErrors?: string[],
  ): Promise<void> => {
    if (checkAborted()) return;
    const systemPrompt = buildStaticDiagramSystemPrompt(task.diagramSyntax);
    const userPrompt = buildDiagramUserPrompt(spec, retryErrors);
    inFlightChars.set(task.diagramId, 0);
    writeProgress(phase, undefined, true);
    try {
      llmRequestCount++;
      const effectiveTimeoutMs =
        task.diagramSyntax === 'html' ? Math.max(timeoutMs, 300000) : timeoutMs;
      const raw = await callDiagramChatCompletion({
        ...llmCfg,
        systemPrompt,
        userPrompt,
        timeoutMs: effectiveTimeoutMs,
        idleTimeoutMs,
        isAborted: checkAborted,
        onStreamChars: (chars) => {
          inFlightChars.set(task.diagramId, chars);
          writeProgress(phase, undefined, true);
        },
      });
      completedChars += raw.length;
      const cleaned = stripCodeFences(raw);
      const saved = picSaveDiagram(workspaceDir, {
        diagramId: task.diagramId,
        kind: task.kind,
        title: task.title,
        diagramSyntax: task.diagramSyntax,
        diagramCode: cleaned,
        titlePath: task.titlePath,
      });
      if (saved.status === 'PASS') {
        succeededIds.add(task.diagramId);
        failedMap.delete(task.diagramId);
      } else {
        failedMap.set(task.diagramId, {
          task,
          spec,
          errors: saved.errors.length > 0 ? saved.errors : ['图表校验未通过'],
        });
      }
    } catch (err) {
      if (err instanceof DiagramUserAbortError || checkAborted()) return;
      const msg = err instanceof Error ? err.message : String(err);
      failedMap.set(task.diagramId, {
        task,
        spec,
        errors: [`请求或解析异常: ${msg}`],
      });
    } finally {
      inFlightChars.delete(task.diagramId);
      if (!checkAborted()) writeProgress(phase);
    }
  };

  writeProgress('running_primary_batches');

  // Round 1: Primary concurrent pool
  await runPool(tasks, concurrency, async (task) => {
    if (checkAborted()) return;
    const spec = loadTaskSpec(task);
    await runOneTask(task, spec, 'running_primary_batches');
  });

  // Round 2 & 3: Targeted retries for failed diagrams with exact validation feedback
  for (let retryRound = 1; retryRound <= 2 && failedMap.size > 0 && !checkAborted(); retryRound++) {
    const pending = Array.from(failedMap.values());
    if (retryRound === 1) retriedCount = pending.length;
    const phase = `retry_round_${retryRound}`;
    writeProgress(phase, `第 ${retryRound} 轮失败图表重跑（剩余 ${pending.length} 张）`);
    await runPool(pending, concurrency, async (item) => {
      if (checkAborted()) return;
      await runOneTask(item.task, item.spec, phase, item.errors);
    });
  }

  if (checkAborted()) {
    writeProgress('aborted', `用户已手动停止制图（已保存 ${succeededIds.size}/${tasks.length} 张）`);
    throw new DiagramUserAbortError(`用户已手动停止本次架构图批量生成任务（已保存 ${succeededIds.size}/${tasks.length} 张）`);
  }

  writeProgress('completed');

  const failedDetails = Array.from(failedMap.values()).map(
    (f) => `${f.task.diagramId}(${f.task.title}): ${f.errors.join('；')}`,
  );

  return {
    status: failedMap.size === 0 ? 'PASS' : 'PARTIAL',
    totalPlanned: tasks.length,
    succeededCount: succeededIds.size,
    failedCount: failedMap.size,
    failedDiagramIds: Array.from(failedMap.keys()),
    failedDetails,
    concurrency,
    llmRequestCount,
    retriedCount,
    elapsedMs: Math.max(1, Date.now() - startedAt),
    savedDiagramIds: Array.from(succeededIds),
  };
}
