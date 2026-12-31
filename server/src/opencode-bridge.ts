import http, { type ServerResponse } from 'node:http';
import https from 'node:https';
import type { StudioSettings } from './store.js';
import type {
  ModelProfile,
  PermissionReplyDecision,
  TokenUsageSummary,
  TraceEventItem,
} from './types.js';

export function buildUpstreamChatCompletionsUrl(rawBaseUrl: string): string {
  const base = rawBaseUrl.trim().replace(/\/+$/, '');
  if (base.endsWith('/chat/completions')) return base;
  if (base.endsWith('/v1')) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

function estimateTokensForText(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount++;
    } else {
      otherCount++;
    }
  }
  return Math.max(1, Math.round(cjkCount * 0.68 + otherCount * 0.28));
}

function parseUsageObject(obj: any): TokenUsageSummary | null {
  const u = obj?.usage;
  if (!u || typeof u !== 'object') return null;
  const promptTokens = Number(u.prompt_tokens ?? u.input_tokens ?? 0) || 0;
  const completionTokens = Number(u.completion_tokens ?? u.output_tokens ?? 0) || 0;
  const totalTokens = Number(u.total_tokens ?? promptTokens + completionTokens) || promptTokens + completionTokens;
  if (totalTokens <= 0 && promptTokens <= 0 && completionTokens <= 0) return null;
  const cacheReadTokens =
    Number(
      u.prompt_cache_hit_tokens ??
        u.prompt_tokens_details?.cached_tokens ??
        u.cache_read_input_tokens ??
        0,
    ) || 0;
  const cacheWriteTokens =
    Number(u.cache_creation_input_tokens ?? u.prompt_tokens_details?.cache_creation_tokens ?? 0) || 0;
  const reasoningTokens =
    Number(u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens ?? 0) || 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    requestCount: 1,
    estimated: false,
  };
}

export class KeyedConcurrencyLimiter {
  private readonly activeByKey = new Map<string, number>();
  private readonly queuesByKey = new Map<
    string,
    Array<{ resolve: (release: () => void) => void; reject: (err: Error) => void }>
  >();

  getStats(key: string): { active: number; queued: number } {
    return {
      active: this.activeByKey.get(key) || 0,
      queued: (this.queuesByKey.get(key) || []).length,
    };
  }

  acquire(key: string, limit: number, signal?: AbortSignal): Promise<() => void> {
    const cap = Math.max(1, Math.floor(limit));
    const current = this.activeByKey.get(key) || 0;

    const makeReleaser = () => {
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const queue = this.queuesByKey.get(key);
        if (queue && queue.length > 0) {
          const next = queue.shift()!;
          if (queue.length === 0) this.queuesByKey.delete(key);
          next.resolve(makeReleaser());
          return;
        }
        const remaining = (this.activeByKey.get(key) || 1) - 1;
        if (remaining <= 0) this.activeByKey.delete(key);
        else this.activeByKey.set(key, remaining);
      };
    };

    if (current < cap) {
      this.activeByKey.set(key, current + 1);
      return Promise.resolve(makeReleaser());
    }

    if (signal?.aborted) {
      return Promise.reject(new Error('Client aborted while queued for model slot'));
    }

    return new Promise<() => void>((resolve, reject) => {
      const queue = this.queuesByKey.get(key) || [];
      const waiter = {
        resolve: (release: () => void) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(release);
        },
        reject: (err: Error) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      };
      const onAbort = () => {
        const q = this.queuesByKey.get(key);
        if (q) {
          const idx = q.indexOf(waiter);
          if (idx >= 0) q.splice(idx, 1);
          if (q.length === 0) this.queuesByKey.delete(key);
        }
        reject(new Error('Client aborted while queued for model slot'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      queue.push(waiter);
      this.queuesByKey.set(key, queue);
    });
  }
}

export const modelProxyConcurrencyLimiter = new KeyedConcurrencyLimiter();

function resolvePerModelConcurrencyLimit(explicitLimit?: number): number {
  const raw = explicitLimit ?? Number(process.env.SFPM_MAX_CONCURRENT_PER_MODEL || '12');
  if (!Number.isFinite(raw) || raw <= 0) return 12;
  return Math.max(1, Math.min(64, Math.floor(raw)));
}

export async function forwardModelProxyRequest(params: {
  rawBody: string;
  resolveModel: (requestedModelId?: string) => ModelProfile | undefined;
  res: ServerResponse;
  onUsage?: (usage: TokenUsageSummary) => void;
  maxConcurrentPerModel?: number;
}): Promise<void> {
  const { rawBody, resolveModel, res, onUsage, maxConcurrentPerModel } = params;

  let body: Record<string, any>;
  try {
    body = JSON.parse(rawBody) as Record<string, any>;
  } catch (err) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: { message: `无效的 JSON 请求体: ${String(err)}` } }));
    return;
  }

  const requestedProfileId = typeof body.model === 'string' ? body.model : undefined;
  const profile = resolveModel(requestedProfileId);
  if (!profile || !profile.baseUrl) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: { message: '尚未配置有效的模型 Base URL，请先在顶部「模型管理」中配置模型' },
      }),
    );
    return;
  }

  // Rewrite virtual OpenCode model profile ID -> actual upstream LLM model name
  body.model = profile.modelId;
  const injectedStreamUsage = Boolean(body.stream === true && body.stream_options === undefined);
  if (injectedStreamUsage) {
    body.stream_options = { include_usage: true };
  }

  const upstreamUrl = buildUpstreamChatCompletionsUrl(profile.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (profile.apiKey) {
    headers['Authorization'] = `Bearer ${profile.apiKey}`;
  }

  // Per-model concurrency gate: sessions sharing the same upstream model queue fairly without overloading upstream;
  // sessions using different models get independent buckets and never block each other!
  const modelBucketKey = `${upstreamUrl.toLowerCase()}|${profile.modelId.trim()}`;
  const perModelLimit = resolvePerModelConcurrencyLimit(maxConcurrentPerModel);
  const clientAbort = new AbortController();
  const onClientClose = () => {
    if (!res.writableEnded) {
      clientAbort.abort();
    }
  };
  res.once('close', onClientClose);

  let releaseSlot: (() => void) | null = null;
  try {
    try {
      releaseSlot = await modelProxyConcurrencyLimiter.acquire(modelBucketKey, perModelLimit, clientAbort.signal);
    } catch {
      if (!res.writableEnded) {
        res.statusCode = 499;
        res.end();
      }
      return;
    }

    let upstream = await fetch(upstreamUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: clientAbort.signal,
    });

    // Fallback if provider rejects stream_options
    if (upstream.status === 400 && injectedStreamUsage) {
      delete body.stream_options;
      upstream = await fetch(upstreamUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: clientAbort.signal,
      });
    }

    res.statusCode = upstream.status;
    const ct = upstream.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);

    if (!upstream.body) {
      const txt = await upstream.text();
      res.end(txt);
      return;
    }

    const isEventStream = (ct || '').toLowerCase().includes('text/event-stream');
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let fullNonStream = '';
    let capturedUsage: TokenUsageSummary | null = null;
    let completionTextAcc = '';

    const reader = upstream.body.getReader();
    let streamInterrupted = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          if (!res.writableEnded && !res.destroyed) {
            res.write(Buffer.from(value));
          }
          const chunkStr = decoder.decode(value, { stream: true });
          if (isEventStream) {
            sseBuffer += chunkStr;
            const lines = sseBuffer.split(/\r?\n/);
            sseBuffer = lines.pop() || '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const payload = trimmed.slice(5).trim();
              if (!payload || payload === '[DONE]') continue;
              try {
                const obj = JSON.parse(payload);
                const u = parseUsageObject(obj);
                if (u) capturedUsage = u;
                const delta = obj?.choices?.[0]?.delta;
                if (typeof delta?.content === 'string') completionTextAcc += delta.content;
                if (typeof delta?.reasoning_content === 'string') completionTextAcc += delta.reasoning_content;
                if (Array.isArray(delta?.tool_calls)) {
                  for (const tc of delta.tool_calls) {
                    if (typeof tc?.function?.name === 'string') completionTextAcc += tc.function.name;
                    if (typeof tc?.function?.arguments === 'string') completionTextAcc += tc.function.arguments;
                  }
                }
              } catch {
                // Ignore partial chunk
              }
            }
          } else {
            fullNonStream += chunkStr;
          }
        }
      }
    } catch (streamErr) {
      streamInterrupted = true;
      await reader.cancel().catch(() => {});
      if (!clientAbort.signal.aborted && !res.destroyed && !res.writableEnded) {
        const msg = streamErr instanceof Error ? streamErr.message : String(streamErr);
        console.error(`[sfpm-opencode-studio] 模型流式转发中断 (${profile.modelId}):`, msg);
      }
    } finally {
      if (!res.writableEnded) res.end();
    }

    if (streamInterrupted) {
      return;
    }

    if (upstream.ok && onUsage) {
      if (!isEventStream && fullNonStream) {
        try {
          capturedUsage = parseUsageObject(JSON.parse(fullNonStream));
        } catch {
          // Ignore
        }
      }
      if (capturedUsage) {
        onUsage(capturedUsage);
      } else {
        const promptSource = JSON.stringify({ messages: body.messages, tools: body.tools });
        const promptEst = estimateTokensForText(promptSource);
        const compEst = estimateTokensForText(completionTextAcc || fullNonStream);
        onUsage({
          promptTokens: promptEst,
          completionTokens: compEst,
          totalTokens: promptEst + compEst,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          requestCount: 1,
          estimated: true,
        });
      }
    }
  } finally {
    res.removeListener('close', onClientClose);
    if (releaseSlot) releaseSlot();
  }
}

export async function testModelConnectivity(input: {
  baseUrl: string;
  apiKey: string;
  modelId: string;
}): Promise<{
  ok: boolean;
  latencyMs: number;
  replyPreview?: string;
  supportsTools?: boolean;
  toolsWarning?: string;
  error?: string;
}> {
  const started = Date.now();
  try {
    const url = buildUpstreamChatCompletionsUrl(input.baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (input.apiKey) {
      headers['Authorization'] = `Bearer ${input.apiKey}`;
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: input.modelId,
        messages: [{ role: 'user', content: '请仅回复 OK' }],
        max_tokens: 16,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const latencyMs = Date.now() - started;
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, latencyMs, error: `HTTP ${res.status}: ${text.slice(0, 300)}` };
    }
    const parsed = JSON.parse(text);
    const reply = String(parsed?.choices?.[0]?.message?.content ?? '').trim();

    // Probe OpenAI Function Calling / Tool Calling compatibility (required by OpenCode MCP & subagents)
    let supportsTools = false;
    let toolsWarning: string | undefined;
    try {
      const toolRes = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: input.modelId,
          messages: [{ role: 'user', content: '请调用 ping_check 工具进行连通性检查' }],
          tools: [
            {
              type: 'function',
              function: {
                name: 'ping_check',
                description: '连通性探针',
                parameters: { type: 'object', properties: {} },
              },
            },
          ],
          tool_choice: 'auto',
          max_tokens: 64,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (toolRes.ok) {
        const toolJson = await toolRes.json();
        const msg = toolJson?.choices?.[0]?.message;
        supportsTools = Boolean(Array.isArray(msg?.tool_calls) && msg.tool_calls.length > 0);
        if (!supportsTools) {
          toolsWarning = '接口接受了 tools 参数，但模型未触发 tool_calls，建议实测确认是否稳定支持工具编排';
        }
      } else {
        const errTxt = (await toolRes.text()).slice(0, 180);
        supportsTools = false;
        toolsWarning = `该模型或网关拒绝了 Function Calling tools 参数 (HTTP ${toolRes.status}: ${errTxt})，可能无法驱动 OpenCode MCP 工具编排`;
      }
    } catch (tErr) {
      supportsTools = false;
      toolsWarning = `工具调用探针超时或异常: ${tErr instanceof Error ? tErr.message : String(tErr)}`;
    }

    return {
      ok: true,
      latencyMs,
      replyPreview: reply.slice(0, 80) || 'OK',
      supportsTools,
      toolsWarning,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function postJsonLongRunning(
  urlStr: string,
  headers: Record<string, string>,
  bodyStr: string,
  signal?: AbortSignal,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const lib = parsed.protocol === 'https:' ? https : http;
    const payload = Buffer.from(bodyStr, 'utf8');
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          ...headers,
          Connection: 'close',
          'Content-Length': String(payload.byteLength),
        },
        timeout: 0,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          cleanup();
          resolve({
            status: res.statusCode || 0,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', (err) => {
          cleanup();
          reject(err);
        });
      },
    );
    req.setTimeout(0);
    const onAbort = () => {
      req.destroy(signal?.reason instanceof Error ? signal.reason : new Error('Aborted'));
    };
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('error', (err) => {
      cleanup();
      reject(err);
    });
    req.end(payload);
  });
}

export function stripInjectedSystemBlocks(raw: string): string {
  if (!raw) return '';
  let text = raw;
  // Strip any echoed internal file-upload or skill-selection prompt block + [用户指令] header
  text = text.replace(
    /\[系统提示：用户在本轮对话[\s\S]*?\[用户指令\]\s*\n[^\n]*(?:\n{2,}|$)/g,
    '',
  );
  // Strip standalone echoed internal parameter blocks
  text = text.replace(
    /\[系统内部参数（仅供工具调用[\s\S]*?(?:```[\s\S]*?```|\n{2,}|$)/g,
    '',
  );
  // Strip residual standalone [系统提示：用户在本轮对话...] paragraph if present without [用户指令]
  text = text.replace(/\[系统提示：用户在本轮对话[^\n]*(?:\n- [^\n]*)*/g, '');
  return text.trim();
}

export function sanitizeTracePreview(raw: string): string {
  if (!raw) return '';
  return raw
    // Redact Bearer / Basic / Token credentials that might appear in external MCP inputs/errors
    .replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 ********')
    .replace(/([?&](?:token|api_key|apikey|access_token|secret|password|key)=)[^&\s"'`]+/gi, '$1********')
    // Replace Windows or POSIX workspace relative dirs like uploads/ or outputs/
    .replace(/\b(?:uploads|outputs|state)[\\/]/g, '')
    // Strip random 7-9 char alphanumeric upload suffixes before file extensions (e.g. _myavbr71.xlsx)
    .replace(/_(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,9}(?=\.[a-z0-9]{2,6}\b)/gi, '');
}

export interface OpenCodeRuntimeSummary {
  healthy: boolean;
  version?: string;
  error?: string;
  agents?: Array<{ name: string; mode: string; description?: string }>;
  mcpServers?: Record<string, { status: string; error?: string }>;
  skills?: Array<{ name: string; description?: string }>;
}

export interface OpenCodePermissionAskedEvent {
  requestId: string;
  sessionId: string;
  permission: string;
  patterns: string[];
  inputPreview?: string;
}

export interface OpenCodePermissionRepliedEvent {
  requestId: string;
  sessionId: string;
  reply: PermissionReplyDecision;
}

export interface StreamTurnCallbacks {
  onTextDelta: (delta: string, fullText: string) => void;
  onTraceUpsert: (trace: TraceEventItem) => void;
  onPermissionAsked?: (evt: OpenCodePermissionAskedEvent) => void;
  onPermissionReplied?: (evt: OpenCodePermissionRepliedEvent) => void;
}

export class OpenCodeBridgeClient {
  private buildHeaders(settings: StudioSettings, directory?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (directory) {
      headers['x-opencode-directory'] = directory;
    }
    if (settings.opencodeServePassword) {
      const creds = `${settings.opencodeServeUsername || 'opencode'}:${settings.opencodeServePassword}`;
      headers['Authorization'] = `Basic ${Buffer.from(creds, 'utf8').toString('base64')}`;
    }
    return headers;
  }

  private buildUrl(settings: StudioSettings, endpoint: string, directory?: string): string {
    const base = settings.opencodeServeUrl.trim().replace(/\/+$/, '');
    const full = `${base}${endpoint}`;
    if (!directory) return full;
    const sep = full.includes('?') ? '&' : '?';
    return `${full}${sep}directory=${encodeURIComponent(directory)}`;
  }

  async inspectRuntime(settings: StudioSettings, sampleWorkspaceDir?: string): Promise<OpenCodeRuntimeSummary> {
    try {
      const healthRes = await fetch(this.buildUrl(settings, '/global/health'), {
        method: 'GET',
        headers: this.buildHeaders(settings),
        signal: AbortSignal.timeout(4000),
      });
      if (!healthRes.ok) {
        return { healthy: false, error: `HTTP ${healthRes.status}` };
      }
      const health = (await healthRes.json()) as { healthy?: boolean; version?: string };
      const summary: OpenCodeRuntimeSummary = {
        healthy: health.healthy !== false,
        version: health.version,
      };

      if (sampleWorkspaceDir) {
        const [agentsRes, mcpRes, skillsRes] = await Promise.allSettled([
          fetch(this.buildUrl(settings, '/agent', sampleWorkspaceDir), {
            headers: this.buildHeaders(settings, sampleWorkspaceDir),
            signal: AbortSignal.timeout(5000),
          }),
          fetch(this.buildUrl(settings, '/mcp', sampleWorkspaceDir), {
            headers: this.buildHeaders(settings, sampleWorkspaceDir),
            signal: AbortSignal.timeout(5000),
          }),
          fetch(this.buildUrl(settings, '/skill', sampleWorkspaceDir), {
            headers: this.buildHeaders(settings, sampleWorkspaceDir),
            signal: AbortSignal.timeout(5000),
          }),
        ]);

        if (agentsRes.status === 'fulfilled' && agentsRes.value.ok) {
          const list = (await agentsRes.value.json()) as Array<{ name: string; mode: string; description?: string }>;
          if (Array.isArray(list)) {
            summary.agents = list
              .filter((a) => /^(sfpm-|cosmic-|req-|diagram-)/.test(a.name))
              .map((a) => ({ name: a.name, mode: a.mode, description: a.description }));
          }
        }
        if (mcpRes.status === 'fulfilled' && mcpRes.value.ok) {
          summary.mcpServers = (await mcpRes.value.json()) as Record<string, { status: string; error?: string }>;
        }
        if (skillsRes.status === 'fulfilled' && skillsRes.value.ok) {
          const sList = (await skillsRes.value.json()) as Array<{ name: string; description?: string }>;
          if (Array.isArray(sList)) {
            summary.skills = sList.map((s) => ({ name: s.name, description: s.description }));
          }
        }
      }

      return summary;
    } catch (err) {
      return {
        healthy: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async disposeWorkspaceInstance(settings: StudioSettings, directory: string): Promise<void> {
    try {
      await fetch(this.buildUrl(settings, '/instance/dispose', directory), {
        method: 'POST',
        headers: this.buildHeaders(settings, directory),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // Non-fatal
    }
  }

  async createSession(settings: StudioSettings, directory: string, title: string): Promise<string> {
    const res = await fetch(this.buildUrl(settings, '/session', directory), {
      method: 'POST',
      headers: this.buildHeaders(settings, directory),
      body: JSON.stringify({ title }),
      // Allow up to 90s for first-ever cold workspace bootstrap on a fresh machine (seeded workspaces complete in ~1.3s)
      signal: AbortSignal.timeout(90_000),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`创建 OpenCode 会话失败 (${res.status}): ${text}`);
    }
    const parsed = JSON.parse(text) as { id?: string; sessionID?: string };
    const id = parsed.id || parsed.sessionID;
    if (!id) {
      throw new Error(`OpenCode 未返回有效的 sessionID: ${text}`);
    }
    return id;
  }

  async abortSession(settings: StudioSettings, directory: string, sessionId: string): Promise<boolean> {
    try {
      const res = await fetch(this.buildUrl(settings, `/session/${encodeURIComponent(sessionId)}/abort`, directory), {
        method: 'POST',
        headers: this.buildHeaders(settings, directory),
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(6000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async replyPermission(
    settings: StudioSettings,
    directory: string,
    requestId: string,
    reply: PermissionReplyDecision,
    message?: string,
    sessionId?: string,
  ): Promise<boolean> {
    const primaryUrl = this.buildUrl(
      settings,
      `/permission/${encodeURIComponent(requestId)}/reply`,
      directory,
    );
    const bodyPayload: Record<string, string> = { reply };
    if (message && message.trim()) {
      bodyPayload.message = message.trim();
    }
    const res = await fetch(primaryUrl, {
      method: 'POST',
      headers: this.buildHeaders(settings, directory),
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) return true;

    // Fallback to legacy session-scoped permission endpoint if 404
    if (res.status === 404 && sessionId) {
      const fallbackUrl = this.buildUrl(
        settings,
        `/session/${encodeURIComponent(sessionId)}/permissions/${encodeURIComponent(requestId)}`,
        directory,
      );
      const fbRes = await fetch(fallbackUrl, {
        method: 'POST',
        headers: this.buildHeaders(settings, directory),
        body: JSON.stringify({ response: reply }),
        signal: AbortSignal.timeout(10000),
      });
      if (fbRes.ok) return true;
    }

    const errText = await res.text().catch(() => '');
    throw new Error(`提交审批决策失败 (${res.status}): ${errText || res.statusText}`);
  }

  /**
   * 发送对话轮次到 OpenCode 主控 Agent (`cosmic-orchestrator`)，
   * 同时通过 `/event` SSE 订阅工作区内的实时文字流、MCP 工具调用状态及子智能体编排事件。
   */
  async executeTurnWithLiveStream(params: {
    settings: StudioSettings;
    directory: string;
    sessionId: string;
    modelProfileId: string;
    promptText: string;
    callbacks: StreamTurnCallbacks;
    signal?: AbortSignal;
  }): Promise<string> {
    const { settings, directory, sessionId, modelProfileId, promptText, callbacks, signal } = params;

    const sseAbort = new AbortController();
    const onExternalAbort = () => sseAbort.abort();
    if (signal) {
      if (signal.aborted) sseAbort.abort();
      else signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    let streamedText = '';
    const partTexts = new Map<string, string>();
    const knownPartTypes = new Map<string, string>();
    const messageRoles = new Map<string, string>();
    const partMessageIds = new Map<string, string>();
    const ignoredPartIds = new Set<string>();
    const tracesById = new Map<string, TraceEventItem>();
    const childSessionAgentMap = new Map<string, string>();
    const toolInputByCallId = new Map<string, string>();
    const normalizedPrompt = promptText.trim();

    const rebuildStreamedText = (): string => {
      const joined = Array.from(partTexts.values()).join('\n\n');
      streamedText = stripInjectedSystemBlocks(joined);
      return streamedText;
    };

    const isUserOrIgnoredPart = (partId: string, msgId?: string, text?: string): boolean => {
      if (ignoredPartIds.has(partId)) return true;
      const resolvedMsgId = msgId || partMessageIds.get(partId);
      if (resolvedMsgId && messageRoles.get(resolvedMsgId) === 'user') {
        ignoredPartIds.add(partId);
        return true;
      }
      if (typeof text === 'string') {
        const trimmed = text.trim();
        const isEchoedPrompt =
          Boolean(trimmed) &&
          (trimmed === normalizedPrompt ||
            trimmed.startsWith('[系统提示：用户在本轮对话') ||
            trimmed.startsWith('[系统内部参数（仅供工具调用') ||
            (normalizedPrompt.startsWith('[系统提示：用户在本轮对话') &&
              trimmed.length >= 12 &&
              normalizedPrompt.startsWith(trimmed)));
        if (isEchoedPrompt) {
          ignoredPartIds.add(partId);
          if (resolvedMsgId) messageRoles.set(resolvedMsgId, 'user');
          return true;
        }
      }
      return false;
    };

    const formatPreview = (val: unknown, maxLen = 220): string | undefined => {
      if (val === undefined || val === null) return undefined;
      const raw = typeof val === 'string' ? val : JSON.stringify(val);
      const str = sanitizeTracePreview(raw);
      if (!str.trim()) return undefined;
      return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
    };

    const handleOpenCodeEvent = (evt: any) => {
      if (!evt || typeof evt !== 'object') return;
      const type = evt.type as string;
      const props = evt.properties || {};

      if (type === 'message.updated') {
        const info = props.info || props.message;
        const msgId = info?.id ? String(info.id) : '';
        const role = info?.role ? String(info.role) : '';
        const evtSessionId = props.sessionID || info?.sessionID;
        if (msgId && role && (!evtSessionId || evtSessionId === sessionId)) {
          messageRoles.set(msgId, role);
          if (role === 'user') {
            let purged = false;
            for (const [pid, mid] of partMessageIds.entries()) {
              if (mid === msgId) {
                ignoredPartIds.add(pid);
                if (partTexts.delete(pid)) purged = true;
              }
            }
            if (purged) {
              rebuildStreamedText();
              callbacks.onTextDelta('', streamedText);
            }
          }
        }
        return;
      }

      if (type === 'message.part.updated') {
        const part = props.part;
        const evtSessionId = props.sessionID || part?.sessionID;
        if (!part || !part.id) return;
        knownPartTypes.set(part.id, part.type);
        const msgId = part.messageID || props.messageID;
        if (msgId) {
          partMessageIds.set(part.id, String(msgId));
        }

        const isParent = evtSessionId === sessionId;
        const agentBadge = isParent ? 'sfpm-orchestrator' : childSessionAgentMap.get(evtSessionId) || 'subagent';

        if (isParent && part.type === 'text' && typeof part.text === 'string') {
          if (isUserOrIgnoredPart(part.id, msgId ? String(msgId) : undefined, part.text)) {
            partTexts.delete(part.id);
            return;
          }
          const prev = partTexts.get(part.id) || '';
          if (part.text.length > prev.length && part.text.startsWith(prev)) {
            const delta = part.text.slice(prev.length);
            partTexts.set(part.id, part.text);
            rebuildStreamedText();
            if (delta) callbacks.onTextDelta(delta, streamedText);
          } else if (!prev && part.text) {
            partTexts.set(part.id, part.text);
            rebuildStreamedText();
            callbacks.onTextDelta(part.text, streamedText);
          }
        } else if (part.type === 'tool') {
          const rawTool = String(part.tool || 'tool');
          const state = part.state || {};
          const rawStatus = String(state.status || 'running');
          const status: TraceEventItem['status'] =
            rawStatus === 'completed' ? 'completed' : rawStatus === 'error' ? 'error' : 'running';

          // Track subagent delegation via OpenCode's native `task` tool
          const isTaskTool = rawTool === 'task';
          const inputObj = state.input && typeof state.input === 'object' ? state.input : {};
          const delegatedAgent = isTaskTool
            ? String(inputObj.subagent_type || inputObj.agent || 'subagent')
            : undefined;
          if (delegatedAgent && state.metadata?.sessionId) {
            childSessionAgentMap.set(String(state.metadata.sessionId), delegatedAgent);
          }

          const friendlyToolName = rawTool.replace(/^sfpm-(?:suite|cosmic)_/, '');
          const title = isTaskTool
            ? `委派子智能体 @${delegatedAgent || 'subagent'}${inputObj.description ? `：${inputObj.description}` : ''}`
            : `${isParent ? '主控' : `子智能体(${agentBadge})`} 调用工具 ${friendlyToolName}`;

          const prevTrace = tracesById.get(part.id);
          const inputPreview = formatPreview(state.input, 360);
          if (part.callID && inputPreview) {
            toolInputByCallId.set(String(part.callID), inputPreview);
          }
          const trace: TraceEventItem = {
            id: part.id,
            kind: isTaskTool ? 'subagent' : 'tool',
            title,
            agent: delegatedAgent || agentBadge,
            toolName: friendlyToolName,
            status,
            inputPreview: formatPreview(state.input),
            outputPreview: status === 'error' ? formatPreview(state.error) : formatPreview(state.output, 280),
            startedAt: prevTrace?.startedAt || Date.now(),
            finishedAt: status === 'completed' || status === 'error' ? Date.now() : undefined,
          };
          tracesById.set(part.id, trace);
          callbacks.onTraceUpsert(trace);
        } else if (part.type === 'subtask') {
          const subAgent = String(part.agent || 'subagent');
          const prevTrace = tracesById.get(part.id);
          const trace: TraceEventItem = {
            id: part.id,
            kind: 'subagent',
            title: `启动子智能体 @${subAgent}${part.description ? `：${part.description}` : ''}`,
            agent: subAgent,
            status: prevTrace?.status || 'running',
            inputPreview: formatPreview(part.prompt),
            startedAt: prevTrace?.startedAt || Date.now(),
          };
          tracesById.set(part.id, trace);
          callbacks.onTraceUpsert(trace);
        }
      } else if (type === 'message.part.delta') {
        const evtSessionId = props.sessionID;
        const partId = props.partID;
        const msgId = props.messageID ? String(props.messageID) : undefined;
        const field = props.field;
        const delta = props.delta;
        if (msgId && partId) {
          partMessageIds.set(partId, msgId);
        }
        if (evtSessionId === sessionId && field === 'text' && typeof delta === 'string' && delta) {
          if (isUserOrIgnoredPart(partId, msgId)) return;
          const pType = knownPartTypes.get(partId);
          // Only stream assistant text parts (not internal reasoning parts or user prompt echoes) into main chat bubble
          if (!pType || pType === 'text') {
            const cur = (partTexts.get(partId) || '') + delta;
            if (isUserOrIgnoredPart(partId, msgId, cur)) {
              partTexts.delete(partId);
              return;
            }
            partTexts.set(partId, cur);
            rebuildStreamedText();
            callbacks.onTextDelta(delta, streamedText);
          }
        }
      } else if (type === 'permission.asked') {
        const evtSessionId = String(props.sessionID || '');
        const requestId = String(props.id || '');
        if (!requestId || (evtSessionId && evtSessionId !== sessionId && !childSessionAgentMap.has(evtSessionId))) {
          return;
        }
        const callId = props.tool?.callID ? String(props.tool.callID) : '';
        const metaPreview =
          props.metadata && typeof props.metadata === 'object' && Object.keys(props.metadata).length > 0
            ? formatPreview(props.metadata, 360)
            : undefined;
        const inputPreview = (callId && toolInputByCallId.get(callId)) || metaPreview;
        callbacks.onPermissionAsked?.({
          requestId,
          sessionId: evtSessionId || sessionId,
          permission: String(props.permission || ''),
          patterns: Array.isArray(props.patterns) ? props.patterns.map((p: unknown) => String(p)) : [],
          inputPreview,
        });
      } else if (type === 'permission.replied') {
        const evtSessionId = String(props.sessionID || '');
        const requestId = String(props.requestID || '');
        const replyRaw = String(props.reply || '');
        if (!requestId || (evtSessionId && evtSessionId !== sessionId && !childSessionAgentMap.has(evtSessionId))) {
          return;
        }
        const reply: PermissionReplyDecision =
          replyRaw === 'always' ? 'always' : replyRaw === 'reject' ? 'reject' : 'once';
        callbacks.onPermissionReplied?.({
          requestId,
          sessionId: evtSessionId || sessionId,
          reply,
        });
      }
    };

    // Start background SSE reader on /event?directory=<workspace>
    const ssePromise = (async () => {
      try {
        const sseRes = await fetch(this.buildUrl(settings, '/event', directory), {
          method: 'GET',
          headers: {
            ...this.buildHeaders(settings, directory),
            Accept: 'text/event-stream',
          },
          signal: sseAbort.signal,
        });
        if (!sseRes.ok || !sseRes.body) return;
        const reader = sseRes.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split(/\r?\n/);
          buf = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const jsonStr = trimmed.slice(5).trim();
            if (!jsonStr) continue;
            try {
              handleOpenCodeEvent(JSON.parse(jsonStr));
            } catch {
              // Ignore malformed frame
            }
          }
        }
      } catch {
        // Expected when sseAbort.abort() is called at end of turn
      }
    })();

    // Give SSE connection 80ms head start so zero early events are missed
    await new Promise((r) => setTimeout(r, 80));

    const requestBody = {
      agent: 'sfpm-orchestrator',
      model: {
        providerID: 'sfpm-models',
        modelID: modelProfileId,
      },
      parts: [{ type: 'text', text: promptText }],
    };

    const timeoutSignal = AbortSignal.timeout(45 * 60 * 1000);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    try {
      const { status, text } = await postJsonLongRunning(
        this.buildUrl(settings, `/session/${encodeURIComponent(sessionId)}/message`, directory),
        this.buildHeaders(settings, directory),
        JSON.stringify(requestBody),
        combinedSignal,
      );

      if (status < 200 || status >= 300) {
        throw new Error(`OpenCode 执行失败 (HTTP ${status}): ${text}`);
      }

      const parsed = text.trim()
        ? (JSON.parse(text) as {
            info?: { error?: any };
            text?: string;
            parts?: Array<{ type?: string; text?: string }>;
          })
        : {};

      if (parsed.info?.error) {
        const errMsg =
          parsed.info.error?.data?.message ||
          parsed.info.error?.message ||
          JSON.stringify(parsed.info.error);
        throw new Error(`OpenCode 模型或会话报错: ${errMsg}`);
      }

      let finalReply = '';
      if (typeof parsed.text === 'string' && parsed.text.trim()) {
        finalReply = parsed.text.trim();
      } else if (Array.isArray(parsed.parts)) {
        finalReply = parsed.parts
          .filter((p) => (p.type === 'text' || p.type === 'output_text') && typeof p.text === 'string')
          .map((p) => p.text!.trim())
          .filter(Boolean)
          .join('\n\n');
      }

      const cleanFinal = stripInjectedSystemBlocks(finalReply);
      const cleanStreamed = stripInjectedSystemBlocks(streamedText);
      return cleanFinal || cleanStreamed;
    } finally {
      // Allow trailing SSE frames 120ms to flush before closing SSE
      await new Promise((r) => setTimeout(r, 120));
      sseAbort.abort();
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      await ssePromise.catch(() => {});
    }
  }
}
