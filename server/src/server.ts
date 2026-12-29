import crypto from 'node:crypto';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { createOfficialSampleExcel, previewArtifactRows, validateUploadedExcelBuffer } from './cosmic-engine.js';
import {
  OpenCodeBridgeClient,
  forwardModelProxyRequest,
  testModelConnectivity,
} from './opencode-bridge.js';
import {
  createSampleRequirementTemplateDocx,
  extractDocxTemplateParagraphs,
  validateUploadedDocxTemplate,
  workspaceListAssets,
} from './reqdoc-picture-engine.js';
import { StudioStore, emptyTokenUsage } from './store.js';
import type {
  ChatMessageRecord,
  ConversationRecord,
  GeneratedArtifact,
  PlannedDocSection,
  TokenUsageSummary,
  TraceEventItem,
  UploadedAttachment,
} from './types.js';

interface ActiveTurnContext {
  convId: string;
  assistantMsg: ChatMessageRecord;
  modelProfileId: string;
  abortController: AbortController;
  onLiveUsage?: (messageTokenUsage: TokenUsageSummary, totalTokenUsage: TokenUsageSummary) => void;
}

function writeWorkspaceAbortFlag(wsDir: string): void {
  try {
    const stateDir = path.join(wsDir, 'state');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, 'abort.flag'), String(Date.now()), 'utf8');
  } catch {
    // Non-fatal
  }
}

function clearWorkspaceAbortFlag(wsDir: string): void {
  try {
    const flagPath = path.join(wsDir, 'state', 'abort.flag');
    if (fs.existsSync(flagPath)) fs.unlinkSync(flagPath);
  } catch {
    // Non-fatal
  }
}

function setCors(res: ServerResponse): void {
  if (res.headersSent || res.writableEnded) return;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-File-Name');
}

function computeConversationStages(conv: ConversationRecord): {
  cosmic: boolean;
  reqDoc: boolean;
  diagrams: boolean;
} {
  let cosmic = false;
  let reqDoc = false;
  let diagrams = false;
  for (const art of conv.artifacts || []) {
    const t =
      art.artifactType ||
      (art.fileName.endsWith('.docx')
        ? 'requirement-docx'
        : art.fileName.endsWith('.html')
          ? 'diagram-bundle'
          : 'cosmic-excel');
    if (t === 'cosmic-excel') cosmic = true;
    else if (t === 'requirement-docx') reqDoc = true;
    else if (t === 'diagram-bundle') diagrams = true;
  }
  return { cosmic, reqDoc, diagrams };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  setCors(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function readRawBody(req: IncomingMessage, maxBytes = 80 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`上传内容超过最大限制 (${Math.round(maxBytes / 1024 / 1024)}MB)`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function addUsage(target: TokenUsageSummary, delta: TokenUsageSummary): TokenUsageSummary {
  return {
    promptTokens: target.promptTokens + (delta.promptTokens || 0),
    completionTokens: target.completionTokens + (delta.completionTokens || 0),
    totalTokens: target.totalTokens + (delta.totalTokens || 0),
    cacheReadTokens: target.cacheReadTokens + (delta.cacheReadTokens || 0),
    cacheWriteTokens: target.cacheWriteTokens + (delta.cacheWriteTokens || 0),
    reasoningTokens: (target.reasoningTokens || 0) + (delta.reasoningTokens || 0),
    requestCount: target.requestCount + (delta.requestCount || 1),
    estimated: Boolean(target.estimated || delta.estimated),
  };
}

export function createStudioServer(params: {
  serverRootDir: string;
  port: number;
  host?: string;
}): {
  httpServer: http.Server;
  store: StudioStore;
  bridge: OpenCodeBridgeClient;
} {
  const store = new StudioStore(params.serverRootDir);
  const bridge = new OpenCodeBridgeClient();
  const activeTurns = new Map<string, ActiveTurnContext>();

  const getServerBaseUrl = (actualPort?: number) => `http://127.0.0.1:${actualPort || params.port}`;

  const httpServer = http.createServer(async (req, res) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const addr = httpServer.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : params.port;
    const serverBaseUrl = getServerBaseUrl(boundPort);

    const parsedUrl = new URL(req.url || '/', serverBaseUrl);
    const pathname = parsedUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      // ==================== 1. Local Multi-Model LLM Proxy for OpenCode ====================
      const proxyMatch = pathname.match(/^\/llm-proxy\/conv\/([^/]+)\/v1\/chat\/completions$/);
      if (method === 'POST' && proxyMatch) {
        const convId = decodeURIComponent(proxyMatch[1]);
        const rawBuf = await readRawBody(req);
        const active = activeTurns.get(convId);

        await forwardModelProxyRequest({
          rawBody: rawBuf.toString('utf8'),
          resolveModel: (requestedId) => {
            if (active?.modelProfileId) {
              const forced = store.getModel(active.modelProfileId);
              if (forced) return forced;
            }
            return store.getModel(requestedId);
          },
          res,
          onUsage: (delta) => {
            const conv = store.getConversation(convId);
            if (conv) {
              conv.totalTokenUsage = addUsage(conv.totalTokenUsage || emptyTokenUsage(), delta);
            }
            if (active) {
              active.assistantMsg.tokenUsage = addUsage(
                active.assistantMsg.tokenUsage || emptyTokenUsage(),
                delta,
              );
              if (conv && active.onLiveUsage) {
                active.onLiveUsage(active.assistantMsg.tokenUsage, conv.totalTokenUsage);
              }
            }
            store.saveConversations();
          },
        });
        return;
      }

      // ==================== 2. Health & OpenCode Runtime Status ====================
      if (method === 'GET' && pathname === '/api/health') {
        const probeConvId = store.listConversations()[0]?.id || '_runtime_probe';
        const { workspaceDir } = store.prepareWorkspace(probeConvId, serverBaseUrl);
        const runtime = await bridge.inspectRuntime(store.getSettings(), workspaceDir);
        sendJson(res, 200, {
          ok: true,
          serverTime: new Date().toISOString(),
          settings: {
            opencodeServeUrl: store.getSettings().opencodeServeUrl,
          },
          opencode: runtime,
        });
        return;
      }

      // ==================== 3. Settings & Model Management ====================
      if (method === 'GET' && pathname === '/api/settings') {
        const s = store.getSettings();
        sendJson(res, 200, {
          opencodeServeUrl: s.opencodeServeUrl,
          opencodeServeUsername: s.opencodeServeUsername || 'opencode',
          hasPassword: Boolean(s.opencodeServePassword),
        });
        return;
      }

      if (method === 'PUT' && pathname === '/api/settings') {
        const body = JSON.parse((await readRawBody(req)).toString('utf8')) as {
          opencodeServeUrl?: string;
          opencodeServePassword?: string;
        };
        const updated = store.saveSettings({
          ...(body.opencodeServeUrl ? { opencodeServeUrl: body.opencodeServeUrl.trim() } : {}),
          ...(body.opencodeServePassword !== undefined ? { opencodeServePassword: body.opencodeServePassword } : {}),
        });
        sendJson(res, 200, { ok: true, opencodeServeUrl: updated.opencodeServeUrl });
        return;
      }

      if (method === 'GET' && pathname === '/api/models') {
        const models = store.listModels().map((m) => ({
          ...m,
          apiKey: m.apiKey ? '********' : '',
          hasApiKey: Boolean(m.apiKey),
        }));
        sendJson(res, 200, { models });
        return;
      }

      if (method === 'POST' && pathname === '/api/models') {
        const body = JSON.parse((await readRawBody(req)).toString('utf8')) as {
          id?: string;
          name: string;
          baseUrl: string;
          apiKey?: string;
          modelId: string;
          isDefault?: boolean;
        };
        if (!body.baseUrl?.trim() || !body.modelId?.trim()) {
          sendJson(res, 400, { error: 'Base URL 与模型标识 (Model ID) 不能为空' });
          return;
        }
        const saved = store.upsertModel({
          id: body.id,
          name: body.name || body.modelId,
          baseUrl: body.baseUrl,
          apiKey: body.apiKey ?? '',
          modelId: body.modelId,
          isDefault: body.isDefault,
        });
        sendJson(res, 200, {
          model: {
            ...saved,
            apiKey: saved.apiKey ? '********' : '',
            hasApiKey: Boolean(saved.apiKey),
          },
        });
        return;
      }

      const delModelMatch = pathname.match(/^\/api\/models\/([^/]+)$/);
      if (method === 'DELETE' && delModelMatch) {
        const id = decodeURIComponent(delModelMatch[1]);
        store.deleteModel(id);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/models/test') {
        const body = JSON.parse((await readRawBody(req)).toString('utf8')) as {
          id?: string;
          baseUrl: string;
          apiKey?: string;
          modelId: string;
        };
        let effectiveKey = body.apiKey || '';
        if (effectiveKey === '********' && body.id) {
          const existing = store.listModels().find((m) => m.id === body.id);
          effectiveKey = existing?.apiKey || '';
        }
        const result = await testModelConnectivity({
          baseUrl: body.baseUrl,
          apiKey: effectiveKey,
          modelId: body.modelId,
        });
        sendJson(res, 200, result);
        return;
      }

      // ==================== 4. Sample Excel & Word Templates ====================
      if (method === 'GET' && pathname === '/api/sample-excel') {
        const tmpFile = path.join(store.dataDir, 'COSMIC_标准14列示例模板.xlsx');
        await createOfficialSampleExcel(tmpFile);
        const buf = fs.readFileSync(tmpFile);
        res.statusCode = 200;
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent('COSMIC_标准14列示例模板.xlsx')}`,
        );
        res.end(buf);
        return;
      }

      if (method === 'GET' && pathname === '/api/sample-docx') {
        const tmpFile = path.join(store.dataDir, '软件需求规格说明书_标准模板.docx');
        await createSampleRequirementTemplateDocx(tmpFile);
        const buf = fs.readFileSync(tmpFile);
        res.statusCode = 200;
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent('软件需求规格说明书_标准模板.docx')}`,
        );
        res.end(buf);
        return;
      }

      // ==================== 5. Conversations CRUD & Workspace Assets ====================
      if (method === 'GET' && pathname === '/api/conversations') {
        let globalTokenUsage = emptyTokenUsage();
        const list = store.listConversations().map((c) => {
          const u = c.totalTokenUsage || emptyTokenUsage();
          if (u.requestCount > 0 || u.totalTokens > 0) {
            globalTokenUsage = addUsage(globalTokenUsage, { ...u, requestCount: u.requestCount });
          }
          return {
            id: c.id,
            title: c.title,
            pinned: Boolean(c.pinned),
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            selectedModelId: c.selectedModelId,
            messageCount: c.messages.length,
            artifactCount: c.artifacts.length,
            stages: computeConversationStages(c),
            totalTokenUsage: u,
            isRunning: activeTurns.has(c.id),
          };
        });
        sendJson(res, 200, { conversations: list, globalTokenUsage });
        return;
      }

      if (method === 'POST' && pathname === '/api/conversations') {
        const raw = (await readRawBody(req)).toString('utf8');
        const body = raw.trim() ? (JSON.parse(raw) as { title?: string; selectedModelId?: string }) : {};
        const conv = store.createConversation(body);
        store.prepareWorkspace(conv.id, serverBaseUrl);
        sendJson(res, 201, { conversation: conv });
        return;
      }

      const assetsMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/assets$/);
      if (method === 'GET' && assetsMatch) {
        const convId = decodeURIComponent(assetsMatch[1]);
        const conv = store.getConversation(convId);
        if (!conv) {
          sendJson(res, 404, { error: '对话不存在' });
          return;
        }
        const { workspaceDir } = store.prepareWorkspace(convId, serverBaseUrl);
        sendJson(res, 200, { assets: workspaceListAssets(workspaceDir) });
        return;
      }

      const convMatch = pathname.match(/^\/api\/conversations\/([^/]+)$/);
      if (convMatch) {
        const convId = decodeURIComponent(convMatch[1]);
        if (method === 'GET') {
          const conv = store.getConversation(convId);
          if (!conv) {
            sendJson(res, 404, { error: '对话不存在' });
            return;
          }
          sendJson(res, 200, { conversation: conv, isRunning: activeTurns.has(convId) });
          return;
        }
        if (method === 'PATCH') {
          const raw = (await readRawBody(req)).toString('utf8');
          const body = raw.trim() ? (JSON.parse(raw) as { title?: string; pinned?: boolean }) : {};
          if (body.title !== undefined && !String(body.title).trim()) {
            sendJson(res, 400, { error: '会话名称不能为空' });
            return;
          }
          const updated = store.updateConversation(convId, {
            ...(body.title !== undefined ? { title: String(body.title) } : {}),
            ...(typeof body.pinned === 'boolean' ? { pinned: body.pinned } : {}),
          });
          if (!updated) {
            sendJson(res, 404, { error: '对话不存在' });
            return;
          }
          sendJson(res, 200, {
            conversation: updated,
            stages: computeConversationStages(updated),
          });
          return;
        }
        if (method === 'DELETE') {
          const active = activeTurns.get(convId);
          if (active) active.abortController.abort();
          writeWorkspaceAbortFlag(store.getWorkspaceDir(convId));
          await bridge.disposeWorkspaceInstance(store.getSettings(), store.getWorkspaceDir(convId));
          const ok = store.deleteConversation(convId);
          sendJson(res, 200, { ok });
          return;
        }
      }

      // ==================== 6. File Upload (.xlsx / .xls / .docx) & Sample Attachments ====================
      const uploadMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/upload$/);
      if (method === 'POST' && uploadMatch) {
        const convId = decodeURIComponent(uploadMatch[1]);
        const conv = store.getConversation(convId);
        if (!conv) {
          sendJson(res, 404, { error: '对话不存在' });
          return;
        }
        const rawNameHeader = String(req.headers['x-file-name'] || 'uploaded.xlsx');
        const originalName = decodeURIComponent(rawNameHeader);
        const ext = path.extname(originalName).toLowerCase();
        if (!['.xlsx', '.xls', '.docx'].includes(ext)) {
          let hint = '仅支持上传 Excel 数据表（.xlsx / .xls）或 Word 需求文档模板（.docx）';
          if (ext === '.doc' || ext === '.wps') {
            hint = `暂不支持旧版 ${ext} 格式，请在 Word/WPS 中点击「另存为 .docx」后重新上传，或在对话中直接选择使用「系统内置标准 Word 模板」`;
          } else if (ext === '.pdf') {
            hint = '暂不支持直接上传 PDF 作为模板或数据表。如果是需求文档模板，请转为 .docx 格式；如果是需求清单，请整理为 .xlsx 或直接把需求文字粘贴到对话框发送';
          } else if (ext === '.csv') {
            hint = '暂不支持直接上传 .csv，请在 Excel 中另存为 .xlsx 后上传';
          }
          sendJson(res, 400, { error: hint });
          return;
        }

        const buf = await readRawBody(req);
        if (ext === '.docx') {
          const check = validateUploadedDocxTemplate(buf);
          if (!check.ok) {
            sendJson(res, 400, { error: check.error });
            return;
          }
        } else {
          const check = validateUploadedExcelBuffer(buf, ext);
          if (!check.ok) {
            sendJson(res, 400, { error: check.error });
            return;
          }
        }
        const { workspaceDir } = store.prepareWorkspace(convId, serverBaseUrl);
        const safeBase = path
          .basename(originalName, ext)
          .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_()（）\-\s]/g, '_');
        const storedName = `${safeBase}_${Date.now().toString(36)}${ext}`;
        const absDest = path.join(workspaceDir, 'uploads', storedName);
        fs.writeFileSync(absDest, buf);

        const attachment: UploadedAttachment = {
          id: `att_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          originalName,
          storedName,
          relativePath: `uploads/${storedName}`,
          sizeBytes: buf.byteLength,
          uploadedAt: new Date().toISOString(),
          fileKind: ext === '.docx' ? 'docx-template' : 'excel',
        };
        conv.uploads.push(attachment);
        conv.updatedAt = attachment.uploadedAt;
        store.saveConversations();

        sendJson(res, 200, { attachment });
        return;
      }

      const attachSampleMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/attach-sample$/);
      if (method === 'POST' && attachSampleMatch) {
        const convId = decodeURIComponent(attachSampleMatch[1]);
        const conv = store.getConversation(convId);
        if (!conv) {
          sendJson(res, 404, { error: '对话不存在' });
          return;
        }
        const { workspaceDir } = store.prepareWorkspace(convId, serverBaseUrl);
        const originalName = '行业网关_COSMIC待拆分样表.xlsx';
        const storedName = `行业网关_COSMIC待拆分样表_${Date.now().toString(36)}.xlsx`;
        const absDest = path.join(workspaceDir, 'uploads', storedName);
        await createOfficialSampleExcel(absDest);
        const stat = fs.statSync(absDest);

        const attachment: UploadedAttachment = {
          id: `att_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          originalName,
          storedName,
          relativePath: `uploads/${storedName}`,
          sizeBytes: stat.size,
          uploadedAt: new Date().toISOString(),
          fileKind: 'excel',
        };
        conv.uploads.push(attachment);
        conv.updatedAt = attachment.uploadedAt;
        store.saveConversations();

        sendJson(res, 200, { attachment });
        return;
      }

      const attachSampleDocxMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/attach-sample-docx$/);
      if (method === 'POST' && attachSampleDocxMatch) {
        const convId = decodeURIComponent(attachSampleDocxMatch[1]);
        const conv = store.getConversation(convId);
        if (!conv) {
          sendJson(res, 404, { error: '对话不存在' });
          return;
        }
        const { workspaceDir } = store.prepareWorkspace(convId, serverBaseUrl);
        const originalName = '软件需求规格说明书_标准模板.docx';
        const storedName = `软件需求规格说明书_标准模板_${Date.now().toString(36)}.docx`;
        const absDest = path.join(workspaceDir, 'uploads', storedName);
        await createSampleRequirementTemplateDocx(absDest);
        const stat = fs.statSync(absDest);

        const attachment: UploadedAttachment = {
          id: `att_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          originalName,
          storedName,
          relativePath: `uploads/${storedName}`,
          sizeBytes: stat.size,
          uploadedAt: new Date().toISOString(),
          fileKind: 'docx-template',
        };
        conv.uploads.push(attachment);
        conv.updatedAt = attachment.uploadedAt;
        store.saveConversations();

        sendJson(res, 200, { attachment });
        return;
      }

      // ==================== 7. Artifact Download & Multi-Type Online Preview ====================
      const artifactActionMatch = pathname.match(
        /^\/api\/conversations\/([^/]+)\/artifacts\/([^/]+)\/(download|preview)$/,
      );
      if (method === 'GET' && artifactActionMatch) {
        const convId = decodeURIComponent(artifactActionMatch[1]);
        const artifactId = decodeURIComponent(artifactActionMatch[2]);
        const action = artifactActionMatch[3];
        const conv = store.getConversation(convId);
        if (!conv) {
          sendJson(res, 404, { error: '对话不存在' });
          return;
        }
        const allArtifacts = store.readWorkspaceArtifacts(convId);
        const artifact =
          allArtifacts.find((a) => a.id === artifactId) ||
          conv.artifacts.find((a) => a.id === artifactId);
        if (!artifact) {
          sendJson(res, 404, { error: '未找到该结果文件' });
          return;
        }
        const wsDir = store.getWorkspaceDir(convId);
        const absFile = path.join(wsDir, artifact.relativePath);
        if (!fs.existsSync(absFile)) {
          sendJson(res, 404, { error: '磁盘上的结果文件不存在' });
          return;
        }

        if (action === 'download') {
          const buf = fs.readFileSync(absFile);
          const ext = path.extname(artifact.fileName).toLowerCase();
          const mime =
            ext === '.docx'
              ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              : ext === '.html'
                ? 'text/html; charset=utf-8'
                : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          res.statusCode = 200;
          res.setHeader('Content-Type', mime);
          res.setHeader(
            'Content-Disposition',
            `attachment; filename*=UTF-8''${encodeURIComponent(artifact.fileName)}`,
          );
          res.end(buf);
          return;
        } else {
          const aType = artifact.artifactType || 'cosmic-excel';
          if (aType === 'requirement-docx') {
            const secPath = path.join(wsDir, 'state', 'req_sections.json');
            let sections: PlannedDocSection[] = [];
            if (fs.existsSync(secPath)) {
              sections =
                (JSON.parse(fs.readFileSync(secPath, 'utf8')) as { sections?: PlannedDocSection[] })
                  .sections ?? [];
            } else {
              const extracted = extractDocxTemplateParagraphs(fs.readFileSync(absFile));
              sections = extracted.introParagraphs.map((p, idx) => ({
                sectionId: `p_${idx + 1}`,
                level: p.isHeading ? 1 : 2,
                numberLabel: String(idx + 1),
                title: p.isHeading ? p.text : '',
                titlePath: [],
                generateEnabled: false,
                targetWordCount: 0,
                validationFields: [],
                content: p.isHeading ? '' : p.text,
                displayRows: [],
                sourceRecords: [],
              }));
            }
            sendJson(res, 200, {
              artifact,
              docPreview: {
                totalSections: sections.length,
                sections: sections.map((s) => {
                  const dedupDisplayRows: Array<Record<string, string>> = [];
                  const seenRowKey = new Set<string>();
                  for (const r of s.displayRows || []) {
                    const keys = Object.keys(r);
                    const vals = keys.map((k) => String(r[k] ?? '').trim());
                    if (vals.every((v) => !v)) continue;
                    const sig = vals.join('\u0001');
                    if (!seenRowKey.has(sig)) {
                      seenRowKey.add(sig);
                      dedupDisplayRows.push(r);
                    }
                  }
                  return {
                    sectionId: s.sectionId,
                    numberLabel: s.numberLabel,
                    level: s.level,
                    title: s.title,
                    content: s.content,
                    displayRows: dedupDisplayRows.slice(0, 50),
                  };
                }),
              },
            });
            return;
          } else if (aType === 'diagram-bundle') {
            let fullDiagramPreview = artifact.diagramStats;
            try {
              const manifestPath = path.join(wsDir, 'outputs', 'artifacts_manifest.json');
              if (fs.existsSync(manifestPath)) {
                const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
                  artifacts?: GeneratedArtifact[];
                };
                const matched = (manifest.artifacts || []).find((a) => a.id === artifact.id);
                if (matched?.diagramStats?.items?.length) {
                  fullDiagramPreview = matched.diagramStats;
                }
              }
            } catch {}
            sendJson(res, 200, {
              artifact,
              diagramPreview: fullDiagramPreview,
            });
            return;
          } else {
            const limit = Number(parsedUrl.searchParams.get('limit') || '150');
            const preview = previewArtifactRows(wsDir, artifact.relativePath, limit);
            sendJson(res, 200, { artifact, preview });
            return;
          }
        }
      }

      // ==================== 8. Abort Running Turn ====================
      const abortMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/abort$/);
      if (method === 'POST' && abortMatch) {
        const convId = decodeURIComponent(abortMatch[1]);
        const conv = store.getConversation(convId);
        const wsDir = store.getWorkspaceDir(convId);
        writeWorkspaceAbortFlag(wsDir);
        const active = activeTurns.get(convId);
        if (active) {
          active.abortController.abort();
        }
        if (conv?.opencodeSessionId) {
          await bridge.abortSession(store.getSettings(), wsDir, conv.opencodeSessionId);
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // ==================== 9. Chat Streaming Endpoint (SSE -> Frontend) ====================
      const chatMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/chat$/);
      if (method === 'POST' && chatMatch) {
        const convId = decodeURIComponent(chatMatch[1]);
        const conv = store.getConversation(convId);
        if (!conv) {
          sendJson(res, 404, { error: '对话不存在' });
          return;
        }
        if (activeTurns.has(convId)) {
          sendJson(res, 409, { error: '当前对话正在执行任务中，请等待完成或先点击停止' });
          return;
        }

        const body = JSON.parse((await readRawBody(req)).toString('utf8')) as {
          text: string;
          hiddenContext?: string;
          modelId?: string;
          attachmentIds?: string[];
        };

        const selectedModel = store.getModel(body.modelId || conv.selectedModelId);
        if (!selectedModel) {
          sendJson(res, 400, { error: '请先配置至少一个可用的大模型' });
          return;
        }
        conv.selectedModelId = selectedModel.id;

        const attachedFiles = (body.attachmentIds || [])
          .map((id) => conv.uploads.find((u) => u.id === id))
          .filter((u): u is UploadedAttachment => Boolean(u));

        const defaultHint =
          attachedFiles.length > 0
            ? attachedFiles.some((a) => a.fileKind === 'docx-template')
              ? '我已上传文件，请帮我检查并准备生成需求规格说明书'
              : '请帮我对上传的 Excel 进行处理'
            : '';

        const userText = (body.text || '').trim() || defaultHint;
        if (!userText) {
          sendJson(res, 400, { error: '发送消息内容不能为空' });
          return;
        }

        if (conv.messages.length === 0 && conv.title === '新 SFPM 智能交付会话') {
          if (attachedFiles.length > 0) {
            conv.title = `${attachedFiles[0].originalName.replace(/\.(xlsx|xls|docx)$/i, '')}`.slice(0, 32);
          } else {
            conv.title = userText.slice(0, 28);
          }
        }

        const hiddenContext = (body.hiddenContext || '').trim();
        const now = new Date().toISOString();
        const userMsg: ChatMessageRecord = {
          id: `msg_u_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          role: 'user',
          content: userText,
          ...(hiddenContext ? { hiddenContext } : {}),
          createdAt: now,
          attachments: attachedFiles.length > 0 ? attachedFiles : undefined,
        };

        const assistantMsg: ChatMessageRecord = {
          id: `msg_a_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          role: 'assistant',
          content: '',
          createdAt: now,
          modelProfileId: selectedModel.id,
          modelDisplayName: `${selectedModel.name}`,
          traces: [],
          artifacts: [],
          tokenUsage: emptyTokenUsage(),
          status: 'streaming',
        };

        conv.messages.push(userMsg, assistantMsg);
        conv.updatedAt = now;
        store.saveConversations();

        setCors(res);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders?.();

        const sendSse = (event: string, data: unknown) => {
          if (res.writableEnded) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        sendSse('init', {
          userMessage: userMsg,
          assistantMessage: assistantMsg,
          conversationTitle: conv.title,
        });

        const turnAbort = new AbortController();
        activeTurns.set(convId, {
          convId,
          assistantMsg,
          modelProfileId: selectedModel.id,
          abortController: turnAbort,
          onLiveUsage: (messageTokenUsage, totalTokenUsage) => {
            sendSse('usage', { messageTokenUsage, totalTokenUsage });
          },
        });

        try {
          const { workspaceDir, configChanged } = store.prepareWorkspace(convId, serverBaseUrl);
          clearWorkspaceAbortFlag(workspaceDir);
          if (configChanged) {
            await bridge.disposeWorkspaceInstance(store.getSettings(), workspaceDir);
          }

          const artifactsBefore = new Set(store.readWorkspaceArtifacts(convId).map((a) => a.id));
          const optionCardsBefore = new Set(store.readWorkspaceOptionCards(convId).map((c) => c.id));

          const syncNewArtifactsAndCards = () => {
            const latestArtifacts = store.readWorkspaceArtifacts(convId);
            for (const art of latestArtifacts) {
              if (!artifactsBefore.has(art.id)) {
                artifactsBefore.add(art.id);
                assistantMsg.artifacts = [...(assistantMsg.artifacts || []), art];
                if (!conv.artifacts.some((x) => x.id === art.id)) {
                  conv.artifacts.push(art);
                }
                sendSse('artifact', { artifact: art });
              }
            }

            const latestCards = store.readWorkspaceOptionCards(convId);
            for (const card of latestCards) {
              if (!optionCardsBefore.has(card.id)) {
                optionCardsBefore.add(card.id);
                assistantMsg.optionCard = card;
                sendSse('options', { optionCard: card });
              }
            }
          };

          if (!conv.opencodeSessionId) {
            conv.opencodeSessionId = await bridge.createSession(
              store.getSettings(),
              workspaceDir,
              conv.title,
            );
            // 首次会话建连成功后自动沉淀 `.opencode` 依赖种子，后续所有新会话零联网复用
            store.captureOpencodeDepsSeedFromWorkspace(workspaceDir);
            store.saveConversations();
          }

          let composedPrompt = userText;
          if (hiddenContext) {
            composedPrompt = `${composedPrompt}\n\n[系统内部参数（仅供工具调用使用，严禁在回复用户的正文中输出任何内部路径、随机后缀或原始 JSON）]\n${hiddenContext}`;
          }
          if (attachedFiles.length > 0) {
            const fileLines = attachedFiles
              .map((f) => {
                const tag = f.fileKind === 'docx-template' ? '[Word 需求模板 .docx]' : '[Excel 数据表]';
                return `- ${tag} 原文件名（给用户展示用）: ${f.originalName} | 内部读取路径（仅供工具调用，严禁在给用户的回复中暴露）: "${f.relativePath}" (${(
                  f.sizeBytes / 1024
                ).toFixed(1)} KB)`;
              })
              .join('\n');
            composedPrompt = `[系统提示：用户在本轮对话上传了以下文件到当前会话工作区，向用户提及文件时只写原文件名，不要暴露内部路径]\n${fileLines}\n\n[用户指令]\n${composedPrompt}`;
          }

          const EXPORT_TOOLS = new Set([
            'excel_export_cosmic',
            'req_export_docx',
            'pic_publish_bundle',
            'ui_present_options',
          ]);

          const turnStartedAtMs = Date.now();
          const batchProgressPath = path.join(workspaceDir, 'state', 'batch_progress.json');
          let lastBatchProgressSig = '';
          const syncBatchProgressTrace = () => {
            if (!fs.existsSync(batchProgressPath)) return;
            try {
              const prog = JSON.parse(fs.readFileSync(batchProgressPath, 'utf8')) as {
                runId?: string;
                taskKind?: string;
                taskTitle?: string;
                unitLabel?: string;
                toolName?: string;
                startedAtMs?: number;
                phase?: string;
                note?: string;
                totalInputRows?: number;
                completedSequences?: number;
                streamingSequences?: number;
                inFlightBatches?: number;
                concurrency?: number;
                streamingChars?: number;
                cacheHitRows?: number;
                totalBatches?: number;
                completedBatches?: number;
                llmRequestCount?: number;
                elapsedMs?: number;
                updatedAt?: string;
              };
              if (!prog || !prog.startedAtMs || prog.startedAtMs < turnStartedAtMs - 1000) return;

              const doneRows = prog.completedSequences ?? 0;
              const totalRows = prog.totalInputRows ?? 0;
              const streamingRows = Math.max(doneRows, Math.min(totalRows, prog.streamingSequences ?? doneRows));
              const isDone = prog.phase === 'completed';
              const sec = isDone
                ? Math.max(1, Math.round((prog.elapsedMs ?? Date.now() - prog.startedAtMs) / 1000))
                : Math.max(1, Math.round((Date.now() - prog.startedAtMs) / 1000));
              const sig = isDone
                ? `${prog.runId}|done|${doneRows}|${prog.completedBatches}|${prog.updatedAt}`
                : `${prog.runId}|${prog.phase}|${doneRows}|${streamingRows}|${prog.completedBatches}|${prog.inFlightBatches}|${prog.streamingChars}|${prog.note}|${sec}`;
              if (sig === lastBatchProgressSig) return;
              lastBatchProgressSig = sig;

              const completedPercent = totalRows > 0 ? Math.min(100, Math.round((doneRows / totalRows) * 100)) : 0;
              const streamingPercent = isDone
                ? 100
                : totalRows > 0
                  ? Math.min(99, Math.round((streamingRows / totalRows) * 100))
                  : 0;
              const inFlight = prog.inFlightBatches ?? 0;
              const streamingChars = prog.streamingChars ?? 0;
              const unit = prog.unitLabel || '行';
              const baseTitle = prog.taskTitle || 'COSMIC 并发批量生成';
              const toolName = prog.toolName || 'cosmic_batch_generate';

              const phaseLabel = isDone
                ? `✅ ${baseTitle}完成：${doneRows}/${totalRows} ${unit}全部完成（耗时 ${sec}s）`
                : prog.phase?.startsWith('retry_round_')
                  ? `🔧 ${baseTitle}失败重试中：已完成 ${doneRows}/${totalRows} ${unit}（${prog.note || '重试中'}，已耗时 ${sec}s）`
                  : `⚡ ${baseTitle}中：已完成 ${doneRows}/${totalRows} ${unit}${streamingRows > doneRows ? `（流式接收 ${streamingRows}/${totalRows} ${unit}）` : ''} · 已耗时 ${sec}s`;
              const detailParts = [
                ...(inFlight > 0 && !isDone ? [`并发进行中 ${inFlight} 路`] : []),
                ...(streamingChars > 0 ? [`已输出 ${streamingChars.toLocaleString()} 字`] : []),
                ...(prog.cacheHitRows ? [`缓存命中 ${prog.cacheHitRows} ${unit}`] : []),
                `模型请求 ${prog.llmRequestCount ?? 0} 次`,
                ...(prog.note ? [prog.note] : []),
              ];
              const trace: TraceEventItem = {
                id: `batch_live_${prog.runId || 'current'}`,
                kind: 'tool',
                toolName,
                title: phaseLabel,
                outputPreview: detailParts.join(' · '),
                status: isDone ? 'completed' : 'running',
                progress: {
                  taskTitle: baseTitle,
                  unitLabel: unit,
                  phase: prog.phase || 'running_primary_batches',
                  totalRows,
                  completedRows: doneRows,
                  streamingRows,
                  completedPercent,
                  streamingPercent,
                  totalBatches: prog.totalBatches ?? 0,
                  completedBatches: prog.completedBatches ?? 0,
                  inFlightBatches: inFlight,
                  concurrency: prog.concurrency,
                  cacheHitRows: prog.cacheHitRows ?? 0,
                  llmRequestCount: prog.llmRequestCount ?? 0,
                  streamingChars,
                  elapsedSec: sec,
                  note: prog.note || undefined,
                },
                startedAt: prog.startedAtMs || turnStartedAtMs,
                ...(isDone ? { finishedAt: Date.now() } : {}),
              };
              const traces = assistantMsg.traces || [];
              const idx = traces.findIndex((t) => t.id === trace.id);
              if (idx >= 0) traces[idx] = trace;
              else traces.push(trace);
              assistantMsg.traces = traces;
              sendSse('trace', { trace });
            } catch {
              // Ignore partial concurrent read of progress file
            }
          };

          const batchPollTimer = setInterval(syncBatchProgressTrace, 1200);
          let finalReply = '';
          try {
            finalReply = await bridge.executeTurnWithLiveStream({
              settings: store.getSettings(),
              directory: workspaceDir,
              sessionId: conv.opencodeSessionId,
              modelProfileId: selectedModel.id,
              promptText: composedPrompt,
              signal: turnAbort.signal,
              callbacks: {
                onTextDelta: (delta, fullText) => {
                  assistantMsg.content = fullText;
                  sendSse('delta', { delta, fullText });
                },
                onTraceUpsert: (trace: TraceEventItem) => {
                  const traces = assistantMsg.traces || [];
                  const idx = traces.findIndex((t) => t.id === trace.id);
                  if (idx >= 0) traces[idx] = trace;
                  else traces.push(trace);
                  assistantMsg.traces = traces;
                  sendSse('trace', { trace });

                  if (trace.status === 'completed' && trace.toolName && EXPORT_TOOLS.has(trace.toolName)) {
                    syncNewArtifactsAndCards();
                  }
                },
              },
            });
            syncBatchProgressTrace();
          } finally {
            clearInterval(batchPollTimer);
          }

          syncNewArtifactsAndCards();

          assistantMsg.content = finalReply || assistantMsg.content || '任务执行完毕。';
          assistantMsg.status = 'completed';
          conv.updatedAt = new Date().toISOString();
          store.saveConversations();

          sendSse('done', {
            assistantMessage: assistantMsg,
            totalTokenUsage: conv.totalTokenUsage,
          });
        } catch (err) {
          const isAborted = turnAbort.signal.aborted;
          const errMsg = isAborted
            ? '用户已手动停止本次生成任务'
            : err instanceof Error
              ? err.message
              : String(err);
          assistantMsg.status = isAborted ? 'aborted' : 'error';
          assistantMsg.error = errMsg;
          if (!assistantMsg.content) {
            assistantMsg.content = isAborted ? '（已停止）' : `执行遇到异常：${errMsg}`;
          }
          conv.updatedAt = new Date().toISOString();
          store.saveConversations();
          sendSse('error', {
            error: errMsg,
            assistantMessage: assistantMsg,
          });
        } finally {
          activeTurns.delete(convId);
          res.end();
        }
        return;
      }

      // Serve built web/dist static UI as fallback when accessing :3300 directly
      const webDistDir = path.resolve(params.serverRootDir, '..', 'web', 'dist');
      if (method === 'GET' && !pathname.startsWith('/api/') && fs.existsSync(webDistDir)) {
        const relAsset = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const candidate = path.resolve(webDistDir, relAsset);
        const targetFile =
          candidate.startsWith(webDistDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
            ? candidate
            : path.join(webDistDir, 'index.html');
        if (fs.existsSync(targetFile)) {
          const ext = path.extname(targetFile).toLowerCase();
          const mime =
            ext === '.html'
              ? 'text/html; charset=utf-8'
              : ext === '.js'
                ? 'application/javascript; charset=utf-8'
                : ext === '.css'
                  ? 'text/css; charset=utf-8'
                  : 'application/octet-stream';
          res.statusCode = 200;
          res.setHeader('Content-Type', mime);
          res.end(fs.readFileSync(targetFile));
          return;
        }
      }

      sendJson(res, 404, { error: `Not Found: ${method} ${pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[sfpm-opencode-studio] HTTP 请求异常 (${method} ${pathname}):`, msg);
      if (!res.headersSent && !res.writableEnded) {
        sendJson(res, 500, { error: msg });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return { httpServer, store, bridge };
}
