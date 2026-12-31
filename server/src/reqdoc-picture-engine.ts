import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import XLSX from 'xlsx';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { normalizeHeaderAlias } from './cosmic-engine.js';
import {
  buildDocxFromNativeTemplate,
  ensureDocxHeadingOutlineLevels,
} from './docx-template-cloner.js';
import {
  renderDiagramsToPngBatch,
  renderDiagramToSvg,
  validateDiagramCode,
} from './diagram-engine.js';
import type {
  ArtifactSourceLineage,
  DiagramConfigFormSpec,
  DiagramItemRecord,
  DiagramKind,
  DiagramSyntax,
  ReqDocConfigFormSpec,
  GeneratedArtifact,
  InteractiveOptionCard,
  InteractiveOptionItem,
  PlannedDocSection,
  RequirementBlueprint,
  RequirementDocMode,
} from './types.js';

function ensureDirs(workspaceDir: string) {
  const stateDir = path.join(workspaceDir, 'state');
  const reqBatchesInDir = path.join(stateDir, 'req_batches_in');
  const reqBatchesOutDir = path.join(stateDir, 'req_batches_out');
  const picTasksDir = path.join(stateDir, 'pic_tasks');
  const outputsDir = path.join(workspaceDir, 'outputs');
  const uploadsDir = path.join(workspaceDir, 'uploads');

  fs.mkdirSync(reqBatchesInDir, { recursive: true });
  fs.mkdirSync(reqBatchesOutDir, { recursive: true });
  fs.mkdirSync(picTasksDir, { recursive: true });
  fs.mkdirSync(outputsDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  return { stateDir, reqBatchesInDir, reqBatchesOutDir, picTasksDir, outputsDir, uploadsDir };
}

function resolveSafePath(workspaceDir: string, relOrAbs: string): string {
  const root = path.resolve(workspaceDir);
  const resolved = path.isAbsolute(relOrAbs) ? path.resolve(relOrAbs) : path.resolve(root, relOrAbs);
  if (!resolved.startsWith(root)) {
    throw new Error(`路径越界：仅允许访问当前会话工作区内的文件 (${relOrAbs})`);
  }
  return resolved;
}

function readArtifactsManifest(workspaceDir: string): GeneratedArtifact[] {
  const p = path.join(workspaceDir, 'state', 'artifacts_manifest.json');
  if (!fs.existsSync(p)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { artifacts?: GeneratedArtifact[] };
    return Array.isArray(parsed.artifacts) ? parsed.artifacts : [];
  } catch {
    return [];
  }
}

function appendArtifactManifest(workspaceDir: string, artifact: GeneratedArtifact): void {
  const { stateDir } = ensureDirs(workspaceDir);
  const list = readArtifactsManifest(workspaceDir);
  list.push(artifact);
  fs.writeFileSync(path.join(stateDir, 'artifacts_manifest.json'), JSON.stringify({ artifacts: list }, null, 2), 'utf8');
}

// ==================== 1. Workspace Asset Registry & Lineage Inspector ====================

export function workspaceListAssets(workspaceDir: string) {
  const { uploadsDir, stateDir } = ensureDirs(workspaceDir);
  const uploadedFiles = fs.existsSync(uploadsDir)
    ? fs.readdirSync(uploadsDir).map((name) => {
        const ext = path.extname(name).toLowerCase();
        const stat = fs.statSync(path.join(uploadsDir, name));
        return {
          fileName: name,
          relativePath: `uploads/${name}`,
          fileKind: ext === '.docx' ? 'docx-template' : ext === '.xlsx' || ext === '.xls' ? 'excel' : 'other',
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        };
      })
    : [];

  const artifacts = readArtifactsManifest(workspaceDir);
  const cosmicArtifacts = artifacts.filter((a) => !a.artifactType || a.artifactType === 'cosmic-excel');
  const reqDocArtifacts = artifacts.filter((a) => a.artifactType === 'requirement-docx');
  const diagramArtifacts = artifacts.filter((a) => a.artifactType === 'diagram-bundle');

  const latestCosmic = cosmicArtifacts[cosmicArtifacts.length - 1] || null;
  const latestReqDoc = reqDocArtifacts[reqDocArtifacts.length - 1] || null;

  const diagramsPath = path.join(stateDir, 'diagrams.json');
  const currentDiagrams: DiagramItemRecord[] = fs.existsSync(diagramsPath)
    ? ((JSON.parse(fs.readFileSync(diagramsPath, 'utf8')) as { diagrams?: DiagramItemRecord[] }).diagrams ?? [])
    : [];

  const staleDownstreamWarnings: string[] = [];
  if (latestCosmic) {
    if (
      latestReqDoc?.lineage?.sourceCosmicVersion &&
      latestReqDoc.lineage.sourceCosmicVersion < latestCosmic.version
    ) {
      staleDownstreamWarnings.push(
        `上游 COSMIC 结果已更新至 v${latestCosmic.version}（${latestCosmic.fileName}），但当前最新需求文档《${latestReqDoc.fileName}》仍基于旧版 COSMIC v${latestReqDoc.lineage.sourceCosmicVersion} 生成，可提醒用户是否同步更新需求文档。`,
      );
    }
    const latestDiagBundle = diagramArtifacts[diagramArtifacts.length - 1];
    if (
      latestDiagBundle?.lineage?.sourceCosmicVersion &&
      latestDiagBundle.lineage.sourceCosmicVersion < latestCosmic.version
    ) {
      staleDownstreamWarnings.push(
        `上游 COSMIC 结果已更新至 v${latestCosmic.version}，但当前图表集仍基于旧版 COSMIC v${latestDiagBundle.lineage.sourceCosmicVersion} 生成，可提醒用户是否同步刷新相关图表。`,
      );
    }
  }

  return {
    uploadedExcels: uploadedFiles.filter((f) => f.fileKind === 'excel'),
    uploadedWordTemplates: uploadedFiles.filter((f) => f.fileKind === 'docx-template'),
    generatedCosmicExcels: cosmicArtifacts.map((a) => ({
      id: a.id,
      version: a.version,
      fileName: a.fileName,
      relativePath: a.relativePath,
      totalCfp: a.stats?.totalCfp,
      inputRowCount: a.stats?.inputRowCount,
      createdAt: a.createdAt,
      note: a.note,
    })),
    latestCosmicExcel: latestCosmic
      ? {
          id: latestCosmic.id,
          version: latestCosmic.version,
          fileName: latestCosmic.fileName,
          relativePath: latestCosmic.relativePath,
          totalCfp: latestCosmic.stats?.totalCfp,
        }
      : null,
    generatedRequirementDocs: reqDocArtifacts.map((a) => ({
      id: a.id,
      version: a.version,
      fileName: a.fileName,
      relativePath: a.relativePath,
      docStats: a.docStats,
      lineage: a.lineage,
      createdAt: a.createdAt,
    })),
    activeDiagrams: currentDiagrams.map((d) => ({
      diagramId: d.diagramId,
      kind: d.kind,
      title: d.title,
      titlePath: d.titlePath,
      diagramSyntax: d.diagramSyntax,
      revisionNo: d.revisionNo,
    })),
    staleDownstreamWarnings,
  };
}

// ==================== 2. Non-Blocking Interactive Option Card ====================

function formatCleanDisplayFileName(filePathOrName: string | undefined): string {
  if (!filePathOrName) return '';
  const base = path.basename(filePathOrName);
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  const cleanStem = stem.replace(/_(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,9}$/i, '');
  return `${cleanStem || stem}${ext}`;
}

const DEFAULT_DIAGRAM_CARD_TITLE = '请配置要生成的架构图与 UML 图表';
const DEFAULT_DIAGRAM_CARD_DESC =
  '请在下方表单中自由勾选图种、切图层级、参考字段、张数范围及是否嵌入需求文档，底部将随您的选择实时显示预估张数。';

/**
 * 防止模型在用户尚未选择图种/切图层级前，于配置卡片标题或描述中抢跑写死「共 XX 张 / 已规划 XX 张」等误导性文案。
 */
export function sanitizeDiagramCardCopy(
  title: string,
  description?: string,
): { title: string; description: string } {
  const rawTitle = (title || '').trim();
  const cleanedTitle = rawTitle
    .replace(/[（(]\s*(?:共|预计|约|已规划|含)?\s*\d+\s*张[^）)]*[）)]/g, '')
    .trim();
  const hasPrematureTitleCount =
    /\d+\s*张(?:图|架构图|用例图|时序图)?/.test(cleanedTitle) ||
    /(?:已规划|预计生成|预计共)\s*\d+/.test(cleanedTitle);
  const safeTitle = !cleanedTitle || hasPrematureTitleCount ? DEFAULT_DIAGRAM_CARD_TITLE : cleanedTitle;

  const rawDesc = (description || '').trim();
  const hasPrematureDescCount =
    !rawDesc ||
    /\d+\s*张(?:图|架构图|用例图|时序图)?/.test(rawDesc) ||
    /(?:已规划|预计生成|预计共|默认生成)\s*\d+/.test(rawDesc);
  const safeDescription = hasPrematureDescCount ? DEFAULT_DIAGRAM_CARD_DESC : rawDesc;

  return { title: safeTitle, description: safeDescription };
}

function resolveEffectiveDiagramTitleHeaders(stateDir: string, headers: string[]): string[] {
  let reqCtxTitleHeaders: string[] = [];
  const reqCtxPath = path.join(stateDir, 'req_context.json');
  if (fs.existsSync(reqCtxPath)) {
    try {
      const reqCtx = JSON.parse(fs.readFileSync(reqCtxPath, 'utf8')) as { titleHeaders?: string[] };
      if (Array.isArray(reqCtx.titleHeaders)) {
        reqCtxTitleHeaders = reqCtx.titleHeaders.filter((h) => headers.includes(h));
      }
    } catch {
      // Ignore malformed req_context.json
    }
  }
  const titleHeaders =
    reqCtxTitleHeaders.length > 0
      ? reqCtxTitleHeaders
      : ['一级模块', '二级模块', '三级模块'].filter((h) => headers.includes(h));
  return titleHeaders.length > 0 ? titleHeaders : headers.slice(0, Math.min(3, headers.length));
}

function computeDiagramGroupCountByHeader(
  table: FlatExcelTable,
  effTitleHeaders: string[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const header of table.headers) {
    const stopIdx = effTitleHeaders.indexOf(header);
    const pathCols = stopIdx >= 0 ? effTitleHeaders.slice(0, stopIdx + 1) : [header];
    const keys = new Set<string>();
    for (const r of table.rows) {
      const tPath = pathCols.map((c) => (r[c] || '').trim()).filter(Boolean);
      const key = tPath.join(' / ') || '核心业务模块';
      keys.add(key);
    }
    counts[header] = keys.size;
  }
  return counts;
}

export function presentUserOptions(
  workspaceDir: string,
  params: {
    title: string;
    description?: string;
    options: InteractiveOptionItem[];
    includeReqDocConfigForm?: boolean;
    includeDiagramConfigForm?: boolean;
    excelPath?: string;
  },
): { ok: boolean; card: InteractiveOptionCard; hint: string } {
  const { stateDir } = ensureDirs(workspaceDir);
  let reqDocForm: ReqDocConfigFormSpec | undefined;
  let diagramForm: DiagramConfigFormSpec | undefined;

  if (params.includeReqDocConfigForm) {
    try {
      const rec = reqInspectAndRecommend(workspaceDir, { excelPath: params.excelPath });
      const assets = workspaceListAssets(workspaceDir);
      const defaultGenLevels =
        rec.recommendedConfig.titleHeaders.length > 0 ? [rec.recommendedConfig.titleHeaders.length] : [1];
      reqDocForm = {
        excelPath: rec.sourceExcelPath,
        excelFileName: formatCleanDisplayFileName(rec.sourceExcelPath),
        isFromSessionCosmic: rec.isFromSessionCosmic,
        sourceCosmicVersion: rec.sourceCosmicVersion,
        totalRows: rec.totalRows,
        allHeaders: rec.allHeaders,
        hasUploadedTemplate: rec.templateStatus.hasUploadedTemplate,
        selectedTemplatePath: rec.templateStatus.selectedTemplatePath,
        docMode: rec.recommendedConfig.docMode,
        titleHeaders: rec.recommendedConfig.titleHeaders,
        generateLevels: defaultGenLevels,
        generateHeaders: rec.recommendedConfig.generateHeaders,
        displayHeaders: rec.recommendedConfig.displayHeaders,
        targetWordCount: rec.recommendedConfig.targetWordCount,
        startHeadingLevel: 1,
        autoNumberHeadings: !rec.templateStatus.hasUploadedTemplate,
        includeDocumentTitle: !rec.templateStatus.hasUploadedTemplate,
        activeDiagramCount: assets.activeDiagrams.length,
        includeDiagrams: false,
      };
    } catch {
      // Non-fatal: fall back to standard option buttons if no Excel exists yet
    }
  }

  if (params.includeDiagramConfigForm) {
    try {
      const rec = reqInspectAndRecommend(workspaceDir, { excelPath: params.excelPath });
      const table = loadExcelOrLatestCosmicTable(workspaceDir, rec.sourceExcelPath);
      const effTitleHeaders = resolveEffectiveDiagramTitleHeaders(stateDir, table.headers);
      const groupCountByHeader = computeDiagramGroupCountByHeader(table, effTitleHeaders);
      const assets = workspaceListAssets(workspaceDir);
      const latestDoc = assets.generatedRequirementDocs[assets.generatedRequirementDocs.length - 1];
      const defaultGroupHeader =
        rec.allHeaders.find((h) => h === '二级模块') ||
        rec.allHeaders.find((h) => h === '一级模块') ||
        rec.recommendedConfig.titleHeaders[Math.min(1, rec.recommendedConfig.titleHeaders.length - 1)] ||
        rec.allHeaders[0] ||
        '二级模块';
      const defaultActorField =
        rec.allHeaders.find((h) => h === '功能用户') ||
        rec.allHeaders.find((h) => h.includes('用户') || h.includes('角色')) ||
        '功能用户';

      const defaultArchFields =
        rec.recommendedConfig.titleHeaders.length > 0
          ? rec.recommendedConfig.titleHeaders
          : rec.allHeaders.slice(0, Math.min(3, rec.allHeaders.length));
      const defaultUseCaseRef = ['功能用户', '功能用户需求', '功能过程'].filter((h) => rec.allHeaders.includes(h));
      const defaultSequenceRef = ['功能用户', '功能过程', '子过程描述', '数据移动类型', '数据组'].filter((h) =>
        rec.allHeaders.includes(h),
      );

      let requirementDocSections: DiagramConfigFormSpec['requirementDocSections'];
      const reqSectionsPath = path.join(stateDir, 'req_sections.json');
      if (latestDoc && fs.existsSync(reqSectionsPath)) {
        try {
          const parsedSecs = JSON.parse(fs.readFileSync(reqSectionsPath, 'utf8')) as {
            sections?: PlannedDocSection[];
          };
          if (Array.isArray(parsedSecs.sections) && parsedSecs.sections.length > 0) {
            requirementDocSections = parsedSecs.sections.slice(0, 80).map((s) => ({
              sectionId: s.sectionId,
              numberLabel: s.numberLabel,
              title: s.title,
              titlePath: s.titlePath || [],
            }));
          }
        } catch {
          // Ignore malformed req_sections.json
        }
      }

      diagramForm = {
        excelPath: rec.sourceExcelPath,
        excelFileName: formatCleanDisplayFileName(rec.sourceExcelPath),
        isFromSessionCosmic: rec.isFromSessionCosmic,
        sourceCosmicVersion: rec.sourceCosmicVersion,
        totalRows: rec.totalRows,
        allHeaders: rec.allHeaders,
        groupCountByHeader,
        hasRequirementDoc: Boolean(latestDoc),
        latestRequirementDocName: latestDoc?.fileName,
        ...(requirementDocSections ? { requirementDocSections } : {}),
        includeArchitecture: true,
        architectureSyntax: 'html',
        architectureFields: defaultArchFields,
        architecturePrompt: '',
        includeUseCase: true,
        useCaseGroupByHeader: defaultGroupHeader,
        useCaseReferenceFields:
          defaultUseCaseRef.length > 0 ? defaultUseCaseRef : rec.recommendedConfig.generateHeaders,
        useCasePrompt: '',
        includeSequence: false,
        sequenceGroupByHeader: defaultGroupHeader,
        sequenceReferenceFields:
          defaultSequenceRef.length > 0 ? defaultSequenceRef : rec.recommendedConfig.generateHeaders,
        sequencePrompt: '',
        groupByHeader: defaultGroupHeader,
        actorField: defaultActorField,
        maxDiagrams: 0,
        embedIntoRequirementDoc: Boolean(latestDoc),
        architectureInsertMode: 'TOP',
        architectureInsertTarget: '',
      };
    } catch {
      // Non-fatal
    }
  }

  const cardCopy = diagramForm
    ? sanitizeDiagramCardCopy(params.title, params.description)
    : { title: params.title, description: params.description };

  const card: InteractiveOptionCard = {
    id: `opt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: cardCopy.title,
    ...(cardCopy.description ? { description: cardCopy.description } : {}),
    options: params.options,
    ...(reqDocForm ? { reqDocForm } : {}),
    ...(diagramForm ? { diagramForm } : {}),
  };
  const queuePath = path.join(stateDir, 'option_cards.json');
  const existing: InteractiveOptionCard[] = fs.existsSync(queuePath)
    ? ((JSON.parse(fs.readFileSync(queuePath, 'utf8')) as { cards?: InteractiveOptionCard[] }).cards ?? [])
    : [];
  existing.push(card);
  fs.writeFileSync(queuePath, JSON.stringify({ cards: existing }, null, 2), 'utf8');

  return {
    ok: true,
    card,
    hint: diagramForm
      ? '前端已在该条回复下方渲染出「架构图与 UML 可视化点选配置表单」（表单底部会根据用户实时勾选的图种、切图列与张数上限动态计算并显示预估张数）。请仅用 1-2 句简洁、无 Emoji 的中文说明已识别的数据源与文档状态，提示用户在下方表单自由选择并提交；严禁在回复正文中提前替用户假设切图层级（如按二级模块）或写出具体预计/已规划张数（如“共 XX 张”“XX 张用例图”），随即结束本轮等待。'
      : reqDocForm
        ? '前端已在该条回复下方渲染出「需求文档可视化参数点选表单卡片」（含各级标题独立生成开关、摘要参考列、展示列与字数配置）。请简要说明已识别的数据源与模板状态，提示用户直接在下方卡片点选并提交，随即结束本轮等待。'
        : '前端已在该条回复下方渲染出可点击的快捷选项卡片。请用简洁清晰的文字说明当前推荐配置或缺少的文件，并结束本轮回复等待用户点选或直接输入。',
  };
}

// ==================== 3. Lightweight .docx ZIP XML Reader & Sample Template ====================

function readDocxZipTextEntries(docxBuffer: Buffer, wantedPredicate: (name: string) => boolean): Map<string, string> {
  const out = new Map<string, string>();
  try {
    // Locate End of Central Directory (0x06054b50) for 100% compatibility with Word/WPS data-descriptor ZIPs
    let eocdOffset = -1;
    const minSearch = Math.max(0, docxBuffer.length - 65558);
    for (let i = docxBuffer.length - 22; i >= minSearch; i--) {
      if (docxBuffer.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }

    if (eocdOffset >= 0) {
      const cdCount = docxBuffer.readUInt16LE(eocdOffset + 10);
      let cdOffset = docxBuffer.readUInt32LE(eocdOffset + 16);
      for (let idx = 0; idx < cdCount && cdOffset + 46 <= docxBuffer.length; idx++) {
        if (docxBuffer.readUInt32LE(cdOffset) !== 0x02014b50) break;
        const compression = docxBuffer.readUInt16LE(cdOffset + 10);
        const compressedSize = docxBuffer.readUInt32LE(cdOffset + 20);
        const nameLen = docxBuffer.readUInt16LE(cdOffset + 28);
        const extraLen = docxBuffer.readUInt16LE(cdOffset + 30);
        const commentLen = docxBuffer.readUInt16LE(cdOffset + 32);
        const localHeaderOffset = docxBuffer.readUInt32LE(cdOffset + 42);
        const entryName = docxBuffer.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);
        cdOffset += 46 + nameLen + extraLen + commentLen;

        if (!wantedPredicate(entryName) || compressedSize <= 0) continue;
        if (localHeaderOffset + 30 > docxBuffer.length) continue;
        if (docxBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
        const lNameLen = docxBuffer.readUInt16LE(localHeaderOffset + 26);
        const lExtraLen = docxBuffer.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd > docxBuffer.length) continue;
        const slice = docxBuffer.subarray(dataStart, dataEnd);
        const raw = compression === 8 ? zlib.inflateRawSync(slice) : compression === 0 ? slice : null;
        if (raw) out.set(entryName, raw.toString('utf8'));
      }
      return out;
    }

    // Fallback: sequential Local File Header scan
    let offset = 0;
    while (offset + 30 <= docxBuffer.length) {
      if (docxBuffer.readUInt32LE(offset) !== 0x04034b50) break;
      const compression = docxBuffer.readUInt16LE(offset + 8);
      const compressedSize = docxBuffer.readUInt32LE(offset + 18);
      const nameLen = docxBuffer.readUInt16LE(offset + 26);
      const extraLen = docxBuffer.readUInt16LE(offset + 28);
      const entryName = docxBuffer.toString('utf8', offset + 30, offset + 30 + nameLen);
      const dataStart = offset + 30 + nameLen + extraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > docxBuffer.length) break;
      if (wantedPredicate(entryName) && compressedSize > 0) {
        const slice = docxBuffer.subarray(dataStart, dataEnd);
        const raw = compression === 8 ? zlib.inflateRawSync(slice) : compression === 0 ? slice : null;
        if (raw) out.set(entryName, raw.toString('utf8'));
      }
      offset = dataEnd;
    }
  } catch {
    // Ignore malformed zip
  }
  return out;
}

function decodeXmlText(xml: string): string {
  return Array.from(xml.matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g))
    .map((m) =>
      m[1]
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&'),
    )
    .join('')
    .trim();
}

interface TemplateRunStyle {
  font?: string;
  asciiFont?: string;
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  spacingBefore?: number;
  spacingAfter?: number;
  lineSpacing?: number;
  firstLineIndent?: number;
  alignment?: 'left' | 'center' | 'right' | 'both';
}

export interface DocxTemplateStyleProfile {
  normal: TemplateRunStyle;
  title: TemplateRunStyle;
  headings: Record<number, TemplateRunStyle>;
  pageMargin?: { top: number; right: number; bottom: number; left: number };
  headerText?: string;
  footerText?: string;
}

interface ParsedThemeInfo {
  majorEastAsia?: string;
  majorLatin?: string;
  minorEastAsia?: string;
  minorLatin?: string;
  colors: Record<string, string>;
}

function parseThemeXml(themeXml: string): ParsedThemeInfo {
  const info: ParsedThemeInfo = { colors: {} };
  if (!themeXml) return info;

  const extractFontGroup = (groupTag: string) => {
    const block = themeXml.match(new RegExp(`<a:${groupTag}\\b[\\s\\S]*?<\\/a:${groupTag}>`, 'i'))?.[0] || '';
    if (!block) return { eastAsia: undefined, latin: undefined };
    const latin = block.match(/<a:latin\b[^>]*\btypeface="([^"]+)"/i)?.[1]?.trim();
    const eaExplicit = block.match(/<a:ea\b[^>]*\btypeface="([^"]+)"/i)?.[1]?.trim();
    const hansFont = block.match(/<a:font\b[^>]*\bscript="Hans"[^>]*\btypeface="([^"]+)"/i)?.[1]?.trim();
    const eastAsia = (eaExplicit && eaExplicit.length > 0 ? eaExplicit : hansFont) || undefined;
    return { eastAsia, latin: latin && latin.length > 0 ? latin : undefined };
  };

  const major = extractFontGroup('majorFont');
  const minor = extractFontGroup('minorFont');
  info.majorEastAsia = major.eastAsia;
  info.majorLatin = major.latin;
  info.minorEastAsia = minor.eastAsia;
  info.minorLatin = minor.latin;

  const clrBlock = themeXml.match(/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/i)?.[0] || '';
  if (clrBlock) {
    for (const key of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']) {
      const tagMatch = clrBlock.match(new RegExp(`<a:${key}\\b[\\s\\S]*?<\\/a:${key}>`, 'i'))?.[0] || '';
      const srgb = tagMatch.match(/<a:srgbClr\b[^>]*\bval="([0-9A-Fa-f]{6})"/i)?.[1];
      const sys = tagMatch.match(/<a:sysClr\b[^>]*\blastClr="([0-9A-Fa-f]{6})"/i)?.[1];
      const hex = (srgb || sys || '').toUpperCase();
      if (hex) info.colors[key] = hex;
    }
    if (info.colors.dk1) info.colors.text1 = info.colors.dk1;
    if (info.colors.dk2) info.colors.text2 = info.colors.dk2;
    if (info.colors.lt1) info.colors.background1 = info.colors.lt1;
    if (info.colors.lt2) info.colors.background2 = info.colors.lt2;
  }

  return info;
}

function parseRunStyleFromXml(xmlFragment: string, theme?: ParsedThemeInfo): TemplateRunStyle {
  const style: TemplateRunStyle = {};
  const rFontsTag = xmlFragment.match(/<w:rFonts\b[^>]*>/i)?.[0] || '';
  if (rFontsTag) {
    const eastAsia = rFontsTag.match(/\bw:eastAsia="([^"]+)"/i)?.[1]?.trim();
    const ascii =
      rFontsTag.match(/\bw:ascii="([^"]+)"/i)?.[1]?.trim() ||
      rFontsTag.match(/\bw:hAnsi="([^"]+)"/i)?.[1]?.trim();
    const eaTheme = rFontsTag.match(/\bw:eastAsiaTheme="([^"]+)"/i)?.[1]?.trim().toLowerCase();
    const ascTheme = rFontsTag.match(/\bw:asciiTheme="([^"]+)"/i)?.[1]?.trim().toLowerCase();

    if (eastAsia) {
      style.font = eastAsia;
    } else if (eaTheme?.startsWith('major') && theme?.majorEastAsia) {
      style.font = theme.majorEastAsia;
    } else if (eaTheme?.startsWith('minor') && theme?.minorEastAsia) {
      style.font = theme.minorEastAsia;
    } else if (ascii) {
      style.font = ascii;
    }

    if (ascii) {
      style.asciiFont = ascii;
    } else if (ascTheme?.startsWith('major') && theme?.majorLatin) {
      style.asciiFont = theme.majorLatin;
    } else if (ascTheme?.startsWith('minor') && theme?.minorLatin) {
      style.asciiFont = theme.minorLatin;
    }
  }

  const szMatch = xmlFragment.match(/<w:sz\b[^>]*\bw:val="(\d+)"/i);
  if (szMatch?.[1]) {
    const n = Number(szMatch[1]);
    if (Number.isFinite(n) && n >= 12 && n <= 120) style.size = n;
  }

  const colorTag = xmlFragment.match(/<w:color\b[^>]*>/i)?.[0] || '';
  if (colorTag) {
    const valMatch = colorTag.match(/\bw:val="([^"]+)"/i)?.[1]?.trim();
    const themeClr = colorTag.match(/\bw:themeColor="([^"]+)"/i)?.[1]?.trim().toLowerCase();
    if (valMatch && /^[0-9A-Fa-f]{6}$/.test(valMatch)) {
      style.color = valMatch.toUpperCase();
    } else if (valMatch?.toLowerCase() === 'auto') {
      style.color = '000000';
    } else if (themeClr) {
      if (themeClr === 'text1' || themeClr === 'dk1' || themeClr === 'dark1') {
        style.color = theme?.colors.dk1 || '000000';
      } else if (theme?.colors[themeClr]) {
        style.color = theme.colors[themeClr];
      }
    }
  }

  const boldTag = xmlFragment.match(/<w:b(?:\s+[^>]*)?\/?>/i)?.[0] || '';
  if (boldTag) {
    if (/\bw:val="(?:0|false|off)"/i.test(boldTag)) {
      style.bold = false;
    } else {
      style.bold = true;
    }
  }

  const italicTag = xmlFragment.match(/<w:i(?:\s+[^>]*)?\/?>/i)?.[0] || '';
  if (italicTag) {
    if (/\bw:val="(?:0|false|off)"/i.test(italicTag)) {
      style.italic = false;
    } else {
      style.italic = true;
    }
  }

  const spacingTag = xmlFragment.match(/<w:spacing\b[^>]*>/i)?.[0] || '';
  if (spacingTag) {
    const before = Number(spacingTag.match(/\bw:before="(\d+)"/i)?.[1]);
    const after = Number(spacingTag.match(/\bw:after="(\d+)"/i)?.[1]);
    const line = Number(spacingTag.match(/\bw:line="(\d+)"/i)?.[1]);
    if (Number.isFinite(before) && before >= 0 && before <= 2400) style.spacingBefore = before;
    if (Number.isFinite(after) && after >= 0 && after <= 2400) style.spacingAfter = after;
    if (Number.isFinite(line) && line >= 180 && line <= 1200) style.lineSpacing = line;
  }

  const indTag = xmlFragment.match(/<w:ind\b[^>]*>/i)?.[0] || '';
  if (indTag) {
    const firstLine = Number(indTag.match(/\bw:firstLine="(\d+)"/i)?.[1]);
    if (Number.isFinite(firstLine) && firstLine > 0 && firstLine <= 1200) {
      style.firstLineIndent = firstLine;
    }
  }

  const jcVal = xmlFragment.match(/<w:jc\b[^>]*\bw:val="(left|center|right|both)"/i)?.[1]?.toLowerCase();
  if (jcVal === 'left' || jcVal === 'center' || jcVal === 'right' || jcVal === 'both') {
    style.alignment = jcVal;
  }

  return style;
}

function mergeTemplateStyle(base: TemplateRunStyle | undefined, overlay: TemplateRunStyle | undefined): TemplateRunStyle {
  const out: TemplateRunStyle = { ...(base || {}) };
  if (!overlay) return out;
  for (const [k, v] of Object.entries(overlay)) {
    if (v !== undefined) {
      (out as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

export function validateUploadedDocxTemplate(docxBuffer: Buffer): { ok: true } | { ok: false; error: string } {
  if (!docxBuffer || docxBuffer.byteLength < 64) {
    return {
      ok: false,
      error: '上传的 Word 模板文件为空或内容过小，请检查文件后重新上传',
    };
  }
  // OLE2 Compound Binary header (D0 CF 11 E0 A1 B1 1A E1): old .doc format or password-encrypted .docx
  if (
    docxBuffer.byteLength >= 8 &&
    docxBuffer[0] === 0xd0 &&
    docxBuffer[1] === 0xcf &&
    docxBuffer[2] === 0x11 &&
    docxBuffer[3] === 0xe0
  ) {
    return {
      ok: false,
      error:
        '该文件实际为旧版 .doc 或已设置密码加密的 Word 文档（并非标准未加密 .docx）。请在 Word/WPS 中取消密码保护并「另存为 .docx」后重新上传，或使用系统内置标准模板',
    };
  }
  // Standard OOXML .docx must be a ZIP archive starting with PK\x03\x04
  if (docxBuffer.readUInt32LE(0) !== 0x04034b50) {
    return {
      ok: false,
      error:
        '上传的 .docx 文件格式无效或已损坏（不是合法的 Word 压缩包结构）。请用 Word/WPS 打开后「另存为 .docx」再上传',
    };
  }
  const entries = readDocxZipTextEntries(
    docxBuffer,
    (name) => name === 'word/document.xml' || name === 'word/styles.xml',
  );
  if (!entries.has('word/document.xml')) {
    return {
      ok: false,
      error: '该 .docx 文件缺少核心正文结构（word/document.xml），可能已损坏或并非有效 Word 模板，请重新上传',
    };
  }
  return { ok: true };
}

export function extractDocxTemplateStyleProfile(docxBuffer: Buffer): DocxTemplateStyleProfile {
  const profile: DocxTemplateStyleProfile = {
    normal: {},
    title: {},
    headings: {},
  };
  const entries = readDocxZipTextEntries(
    docxBuffer,
    (name) =>
      name === 'word/styles.xml' ||
      name === 'word/document.xml' ||
      name === 'word/theme/theme1.xml' ||
      /^word\/header\d*\.xml$/i.test(name) ||
      /^word\/footer\d*\.xml$/i.test(name),
  );

  const theme = parseThemeXml(entries.get('word/theme/theme1.xml') || '');
  const stylesXml = entries.get('word/styles.xml') || '';

  // Map styleId (lowercased) -> resolved heading level (1..5), 'title', or 'normal'
  const styleIdRoleMap = new Map<string, number | 'title' | 'normal'>();

  if (stylesXml) {
    const docDefaults = stylesXml.match(/<w:docDefaults>[\s\S]*?<\/w:docDefaults>/i)?.[0] || '';
    if (docDefaults) {
      profile.normal = mergeTemplateStyle(profile.normal, parseRunStyleFromXml(docDefaults, theme));
    }

    interface RawStyleNode {
      styleId: string;
      styleName: string;
      basedOn: string;
      outlineLvl?: number;
      ownStyle: TemplateRunStyle;
    }
    const rawStyles = new Map<string, RawStyleNode>();
    const styleBlocks = stylesXml.match(/<w:style\b[\s\S]*?<\/w:style>/gi) || [];
    for (const blk of styleBlocks) {
      const idMatch = blk.match(/\bw:styleId="([^"]+)"/i);
      const nameMatch = blk.match(/<w:name\b[^>]*\bw:val="([^"]+)"/i);
      const basedOnMatch = blk.match(/<w:basedOn\b[^>]*\bw:val="([^"]+)"/i);
      const outlineMatch = blk.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/i);
      const styleId = (idMatch?.[1] || '').trim().toLowerCase();
      if (!styleId) continue;
      const styleName = (nameMatch?.[1] || '').trim().toLowerCase();
      const basedOn = (basedOnMatch?.[1] || '').trim().toLowerCase();
      const outlineVal = outlineMatch?.[1] !== undefined ? Number(outlineMatch[1]) : undefined;
      rawStyles.set(styleId, {
        styleId,
        styleName,
        basedOn,
        outlineLvl: outlineVal !== undefined && Number.isInteger(outlineVal) && outlineVal >= 0 && outlineVal <= 8 ? outlineVal : undefined,
        ownStyle: parseRunStyleFromXml(blk, theme),
      });
    }

    const resolveStyleChain = (styleId: string, visited = new Set<string>()): TemplateRunStyle => {
      const node = rawStyles.get(styleId);
      if (!node || visited.has(styleId)) return {};
      visited.add(styleId);
      const parentStyle = node.basedOn ? resolveStyleChain(node.basedOn, visited) : profile.normal;
      return mergeTemplateStyle(parentStyle, node.ownStyle);
    };

    const resolveOutlineLevel = (styleId: string, visited = new Set<string>()): number | undefined => {
      const node = rawStyles.get(styleId);
      if (!node || visited.has(styleId)) return undefined;
      visited.add(styleId);
      if (node.outlineLvl !== undefined) return node.outlineLvl;
      return node.basedOn ? resolveOutlineLevel(node.basedOn, visited) : undefined;
    };

    // Pass 1: identify Normal & Title
    for (const node of rawStyles.values()) {
      if (node.styleId === 'normal' || node.styleName === 'normal' || node.styleName === '正文') {
        styleIdRoleMap.set(node.styleId, 'normal');
        profile.normal = mergeTemplateStyle(profile.normal, resolveStyleChain(node.styleId));
      } else if (node.styleId === 'title' || node.styleName === 'title' || node.styleName === '标题') {
        styleIdRoleMap.set(node.styleId, 'title');
        profile.title = mergeTemplateStyle(profile.title, resolveStyleChain(node.styleId));
      }
    }

    // Pass 2: identify Heading 1..5 accurately via styleName / outlineLvl / headingN id (avoid WPS numeric styleId off-by-one!)
    for (const node of rawStyles.values()) {
      if (styleIdRoleMap.has(node.styleId)) continue;
      let matchedLvl: number | undefined;
      const nameHeadingMatch = node.styleName.match(/^(?:heading|标题)\s*([1-5])$/i);
      if (nameHeadingMatch) {
        matchedLvl = Number(nameHeadingMatch[1]);
      } else {
        const idHeadingMatch = node.styleId.match(/^heading\s*([1-5])$/i);
        if (idHeadingMatch) {
          matchedLvl = Number(idHeadingMatch[1]);
        } else {
          const ol = resolveOutlineLevel(node.styleId);
          if (ol !== undefined && ol >= 0 && ol <= 4) {
            matchedLvl = ol + 1;
          }
        }
      }
      if (matchedLvl && matchedLvl >= 1 && matchedLvl <= 5) {
        styleIdRoleMap.set(node.styleId, matchedLvl);
        profile.headings[matchedLvl] = mergeTemplateStyle(
          profile.headings[matchedLvl],
          resolveStyleChain(node.styleId),
        );
      }
    }
  }

  // Pass 3: inspect actual paragraphs in word/document.xml (e.g., A/B/C/D/E templates with direct run/paragraph formatting!)
  const docXml = entries.get('word/document.xml') || '';
  if (docXml) {
    const pgMar = docXml.match(/<w:pgMar\b[^>]*>/i)?.[0] || '';
    if (pgMar) {
      const top = Number(pgMar.match(/\bw:top="(\d+)"/i)?.[1] || 0);
      const right = Number(pgMar.match(/\bw:right="(\d+)"/i)?.[1] || 0);
      const bottom = Number(pgMar.match(/\bw:bottom="(\d+)"/i)?.[1] || 0);
      const left = Number(pgMar.match(/\bw:left="(\d+)"/i)?.[1] || 0);
      if (top > 0 && right > 0 && bottom > 0 && left > 0) {
        profile.pageMargin = { top, right, bottom, left };
      }
    }

    const pBlocks = docXml.match(/<w:p\b[\s\S]*?<\/w:p>/gi) || [];
    const matchedHeadingLevelsInDoc = new Set<number>();
    const unstyledSampleParas: Array<{ text: string; style: TemplateRunStyle }> = [];

    for (const pXml of pBlocks.slice(0, 60)) {
      const text = decodeXmlText(pXml);
      if (!text) continue;
      const pPr = pXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/i)?.[0] || '';
      const pStyleId = (pPr.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/i)?.[1] || '').trim().toLowerCase();
      const directOutline = pPr.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/i)?.[1];

      // Combine paragraph-level pPr/rPr with the first non-empty run's rPr (direct formatting wins over style!)
      const pPrStyle = parseRunStyleFromXml(pPr, theme);
      const firstRunWithText =
        (pXml.match(/<w:r\b[\s\S]*?<\/w:r>/gi) || []).find((rXml) => decodeXmlText(rXml).length > 0) || '';
      const runRPr = firstRunWithText.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/i)?.[0] || '';
      const directStyle = mergeTemplateStyle(pPrStyle, parseRunStyleFromXml(runRPr, theme));

      let role: number | 'title' | 'normal' | undefined = pStyleId ? styleIdRoleMap.get(pStyleId) : undefined;
      if (role === undefined && directOutline !== undefined) {
        const ol = Number(directOutline);
        if (ol >= 0 && ol <= 4) role = ol + 1;
      }
      if (role === undefined && /^heading\s*([1-5])$/i.test(pStyleId)) {
        role = Number(pStyleId.replace(/^heading\s*/i, ''));
      }

      if (typeof role === 'number' && role >= 1 && role <= 5) {
        if (!matchedHeadingLevelsInDoc.has(role)) {
          matchedHeadingLevelsInDoc.add(role);
          profile.headings[role] = mergeTemplateStyle(profile.headings[role], directStyle);
        }
      } else if (role === 'title') {
        profile.title = mergeTemplateStyle(profile.title, directStyle);
      } else {
        if (role === 'normal' && Object.keys(directStyle).length > 0) {
          profile.normal = mergeTemplateStyle(profile.normal, directStyle);
        }
        if (text.length <= 24) {
          unstyledSampleParas.push({ text, style: directStyle });
        }
      }
    }

    // Fallback for visual placeholder templates (e.g. "A", "B", "C", "D", "E") that used direct font sizes without Word Heading styles
    if (matchedHeadingLevelsInDoc.size === 0 && unstyledSampleParas.length >= 2 && unstyledSampleParas.length <= 8) {
      const sized = unstyledSampleParas.filter((p) => p.style.size !== undefined || p.style.bold !== undefined);
      if (sized.length >= 2) {
        for (let i = 0; i < Math.min(4, sized.length); i++) {
          profile.headings[i + 1] = mergeTemplateStyle(profile.headings[i + 1], sized[i].style);
        }
        if (sized.length >= 5) {
          profile.headings[5] = mergeTemplateStyle(profile.headings[5], sized[4].style);
        }
      }
    }
  }

  for (const [name, xml] of entries.entries()) {
    if (/^word\/header\d*\.xml$/i.test(name) && !profile.headerText) {
      const txt = decodeXmlText(xml);
      if (txt && txt.length >= 2) profile.headerText = txt;
    }
    if (/^word\/footer\d*\.xml$/i.test(name) && !profile.footerText) {
      const txt = decodeXmlText(xml);
      if (txt && txt.length >= 2 && !/^\d+$/.test(txt)) profile.footerText = txt;
    }
  }

  return profile;
}

export function extractDocxTemplateParagraphs(docxBuffer: Buffer): {
  title: string;
  headings: string[];
  introParagraphs: Array<{ text: string; isHeading: boolean }>;
} {
  try {
    const entries = readDocxZipTextEntries(docxBuffer, (n) => n === 'word/document.xml');
    const docXml = entries.get('word/document.xml') || '';

    if (!docXml) {
      return { title: '', headings: [], introParagraphs: [] };
    }

    const paragraphs: Array<{ text: string; isHeading: boolean }> = [];
    const pMatches = docXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
    for (const pXml of pMatches) {
      const isHeading = /w:pStyle\s+w:val="(?:Heading|Title|\d+|TOC)/i.test(pXml);
      const full = decodeXmlText(pXml);
      if (full) {
        paragraphs.push({ text: full, isHeading });
      }
    }

    const headings = paragraphs.filter((p) => p.isHeading).map((p) => p.text);
    const title = headings[0] || paragraphs[0]?.text || '';
    return {
      title,
      headings: headings.slice(0, 30),
      introParagraphs: paragraphs.slice(0, 25),
    };
  } catch {
    return { title: '', headings: [], introParagraphs: [] };
  }
}

export async function createSampleRequirementTemplateDocx(outPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: '软件系统需求规格说明书（标准模板）',
            heading: HeadingLevel.TITLE,
            alignment: AlignmentType.CENTER,
            spacing: { after: 280 },
          }),
          new Paragraph({
            text: '1. 引言与编写目的',
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 200, after: 120 },
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: '本文档旨在明确目标软件系统的业务边界、功能架构、角色职责及各功能模块的详细需求规格说明，作为研发设计、测试验收与项目度量的基准依据。',
                size: 21,
              }),
            ],
            spacing: { after: 160 },
          }),
        ],
      },
    ],
  });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(outPath, buf);
}

// ==================== 4. Excel Reader for Requirement Doc & Diagrams ====================

interface FlatExcelTable {
  resolvedExcelPath: string;
  sourceCosmicArtifactId?: string;
  sourceCosmicVersion?: number;
  sheetName: string;
  headers: string[];
  rows: Array<Record<string, string>>;
}

function loadExcelOrLatestCosmicTable(workspaceDir: string, excelPathOrAlias?: string): FlatExcelTable {
  const assets = workspaceListAssets(workspaceDir);
  let targetRel = (excelPathOrAlias || '').trim();
  let sourceCosmicArtifactId: string | undefined;
  let sourceCosmicVersion: number | undefined;

  if (!targetRel || targetRel === 'latest_cosmic') {
    if (assets.latestCosmicExcel) {
      targetRel = assets.latestCosmicExcel.relativePath;
      sourceCosmicArtifactId = assets.latestCosmicExcel.id;
      sourceCosmicVersion = assets.latestCosmicExcel.version;
    } else if (assets.uploadedExcels.length > 0) {
      targetRel = assets.uploadedExcels[assets.uploadedExcels.length - 1].relativePath;
    } else {
      throw new Error('当前会话工作区没有任何 Excel 文件，请先提醒用户上传 Excel 或先执行 COSMIC 生成');
    }
  } else {
    const matchedCosmic = assets.generatedCosmicExcels.find((c) => c.relativePath === targetRel || c.fileName === targetRel);
    if (matchedCosmic) {
      targetRel = matchedCosmic.relativePath;
      sourceCosmicArtifactId = matchedCosmic.id;
      sourceCosmicVersion = matchedCosmic.version;
    }
  }

  const abs = resolveSafePath(workspaceDir, targetRel);
  if (!fs.existsSync(abs)) {
    throw new Error(`未找到指定的 Excel 文件: ${targetRel}`);
  }

  const wb = XLSX.read(fs.readFileSync(abs), { type: 'buffer', cellDates: false });
  const sheetName =
    wb.SheetNames.find((n) => n.replace(/\s+/g, '') === '功能点拆分表') ||
    wb.SheetNames.find((n) => n.includes('功能') || n.toLowerCase().includes('cosmic')) ||
    wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  if (!sheet || !sheet['!ref']) {
    return { resolvedExcelPath: targetRel, sheetName, headers: [], rows: [] };
  }

  const range = XLSX.utils.decode_range(sheet['!ref']);
  const merges = sheet['!merges'] || [];
  const getRaw = (r: number, c: number) => {
    const cell = sheet[XLSX.utils.encode_cell({ r, c })];
    return cell && cell.v !== undefined && cell.v !== null ? String(cell.v).trim() : '';
  };
  const getVal = (r: number, c: number) => {
    const direct = getRaw(r, c);
    if (direct !== '') return direct;
    for (const m of merges) {
      if (r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c) {
        return getRaw(m.s.r, m.s.c);
      }
    }
    return '';
  };

  const MARKERS = new Set(['子系统', '一级模块', '二级模块', '三级模块', '功能用户', '功能用户需求', '功能过程']);
  let headerRow = range.s.r;
  let bestScore = -1;
  for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 15); r++) {
    let hits = 0;
    let nonEmpty = 0;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const v = getRaw(r, c);
      if (v) {
        nonEmpty++;
        if (MARKERS.has(normalizeHeaderAlias(v))) hits++;
      }
    }
    if (nonEmpty < 2) continue;
    const score = hits * 1000 + nonEmpty;
    if (score > bestScore) {
      bestScore = score;
      headerRow = r;
    }
  }

  const cols: Array<{ c: number; name: string }> = [];
  const seen = new Set<string>();
  for (let c = range.s.c; c <= range.e.c; c++) {
    const rawH = getVal(headerRow, c);
    if (!rawH) continue;
    let name = normalizeHeaderAlias(rawH) || rawH;
    if (seen.has(name)) {
      let k = 2;
      while (seen.has(`${name}_${k}`)) k++;
      name = `${name}_${k}`;
    }
    seen.add(name);
    cols.push({ c, name });
  }

  const rows: Array<Record<string, string>> = [];
  for (let r = headerRow + 1; r <= range.e.r; r++) {
    const obj: Record<string, string> = {};
    let anyVal = false;
    for (const col of cols) {
      const v = getVal(r, col.c);
      if (v) anyVal = true;
      obj[col.name] = v;
    }
    if (anyVal) rows.push(obj);
  }

  return {
    resolvedExcelPath: targetRel,
    sourceCosmicArtifactId,
    sourceCosmicVersion,
    sheetName,
    headers: cols.map((c) => c.name),
    rows,
  };
}

// ==================== 5. Requirement Document Inspection, Planning, Validation & Docx Export ====================

export function reqInspectAndRecommend(
  workspaceDir: string,
  params: { excelPath?: string; templatePath?: string } = {},
) {
  const assets = workspaceListAssets(workspaceDir);
  const table = loadExcelOrLatestCosmicTable(workspaceDir, params.excelPath);

  const titleCandidates = ['一级模块', '二级模块', '三级模块', '四级模块'].filter((h) => table.headers.includes(h));
  const recommendedTitleHeaders =
    titleCandidates.length > 0 ? titleCandidates : table.headers.slice(0, Math.min(3, table.headers.length));

  const nonZeroHeaders = table.headers.filter((h) => h !== '修订标识' && table.rows.some((r) => Boolean(r[h])));
  const hasCosmicCols = table.headers.includes('功能过程') && table.headers.includes('子过程描述');

  const recommendedDisplayHeaders = hasCosmicCols
    ? ['功能过程']
    : nonZeroHeaders.filter((h) => !recommendedTitleHeaders.includes(h)).slice(0, 2);

  const recommendedGenerateHeaders = table.headers.includes('功能用户需求')
    ? ['功能用户需求']
    : nonZeroHeaders.filter((h) => h !== 'COSMIC功能点数' && !recommendedTitleHeaders.includes(h));

  let templateStatus: {
    hasUploadedTemplate: boolean;
    selectedTemplatePath: string;
    templatePreview?: { title: string; headings: string[] };
  };

  const explicitTpl = params.templatePath?.trim();
  const autoTpl =
    explicitTpl && explicitTpl !== 'builtin'
      ? explicitTpl
      : assets.uploadedWordTemplates[assets.uploadedWordTemplates.length - 1]?.relativePath;

  if (autoTpl && fs.existsSync(resolveSafePath(workspaceDir, autoTpl))) {
    const parsedTpl = extractDocxTemplateParagraphs(fs.readFileSync(resolveSafePath(workspaceDir, autoTpl)));
    templateStatus = {
      hasUploadedTemplate: true,
      selectedTemplatePath: autoTpl,
      templatePreview: { title: parsedTpl.title, headings: parsedTpl.headings },
    };
  } else {
    templateStatus = {
      hasUploadedTemplate: false,
      selectedTemplatePath: explicitTpl === 'builtin' ? 'builtin' : '',
    };
  }

  return {
    sourceExcelPath: table.resolvedExcelPath,
    isFromSessionCosmic: Boolean(table.sourceCosmicVersion),
    sourceCosmicVersion: table.sourceCosmicVersion,
    sheetName: table.sheetName,
    totalRows: table.rows.length,
    allHeaders: table.headers,
    nonEmptyHeaders: nonZeroHeaders,
    templateStatus,
    recommendedConfig: {
      docMode: 'doc1' as RequirementDocMode,
      titleHeaders: recommendedTitleHeaders,
      generateHeaders: recommendedGenerateHeaders,
      displayHeaders: recommendedDisplayHeaders,
      doc2ValidationFields: ['功能概述', '触发条件与输入', '核心业务流程', '数据存储与输出'],
      targetWordCount: 250,
    },
  };
}

export function reqPlanSections(
  workspaceDir: string,
  params: {
    excelPath?: string;
    templatePath?: string;
    docMode?: RequirementDocMode;
    titleHeaders?: string[];
    generateHeaders?: string[];
    displayHeaders?: string[];
    validationFields?: string[];
    targetWordCount?: number;
    generateNonLeafSummary?: boolean;
    /** 按 1-based 标题级别精确指定哪些层级开启正文生成（如 [3] 或 [2, 3] 或 [1, 2, 3]） */
    generateLevels?: number[];
    /** 可选按标题级别指定各自的摘要参考列（如 { "2": ["功能用户需求"], "3": ["功能用户需求", "功能过程"] }） */
    levelGenerateHeaders?: Record<string, string[]>;
    /** 可选按标题级别指定各自的目标字数（如 { "2": 180, "3": 250 }） */
    levelWordCounts?: Record<string, number>;
    /** 起始 Word 标题级别（1=从1级标题起步，2=从2级标题起步适配并入现有大文档，3=从3级标题起步） */
    startHeadingLevel?: number;
    /** 是否在 Word 标题前自动拼接 1 / 1.1 / 1.1.1 数字编号（使用自定义模板时默认 false，内置模板默认 true） */
    autoNumberHeadings?: boolean;
    /** 是否在 Word 顶部插入居中主标题段落（使用自定义模板时默认 false，内置模板默认 true） */
    includeDocumentTitle?: boolean;
    batchSize?: number;
  },
) {
  const { stateDir, reqBatchesInDir, reqBatchesOutDir } = ensureDirs(workspaceDir);
  const table = loadExcelOrLatestCosmicTable(workspaceDir, params.excelPath);
  const rec = reqInspectAndRecommend(workspaceDir, {
    excelPath: table.resolvedExcelPath,
    templatePath: params.templatePath,
  });

  const docMode: RequirementDocMode = params.docMode || 'doc1';
  const titleHeaders =
    params.titleHeaders && params.titleHeaders.length > 0
      ? params.titleHeaders.filter((h) => table.headers.includes(h))
      : rec.recommendedConfig.titleHeaders;

  if (titleHeaders.length === 0) {
    throw new Error(`指定的章节标题列在 Excel 表头中不存在，可用表头: ${table.headers.join(', ')}`);
  }

  const displayHeaders =
    params.displayHeaders && params.displayHeaders.length > 0
      ? params.displayHeaders.filter((h) => table.headers.includes(h))
      : rec.recommendedConfig.displayHeaders;

  const generateHeaders =
    params.generateHeaders && params.generateHeaders.length > 0
      ? params.generateHeaders.filter((h) => table.headers.includes(h))
      : rec.recommendedConfig.generateHeaders;

  const validationFields =
    docMode === 'doc2'
      ? params.validationFields && params.validationFields.length > 0
        ? params.validationFields
        : rec.recommendedConfig.doc2ValidationFields
      : [];

  const targetWordCount = Math.max(80, Math.min(1200, params.targetWordCount ?? 250));
  const batchSize = Math.max(2, Math.min(15, params.batchSize ?? 6));

  // Build hierarchical tree from rows
  interface TreeNode {
    level: number;
    title: string;
    titlePath: string[];
    children: Map<string, TreeNode>;
    rows: Array<Record<string, string>>;
  }

  const rootMap = new Map<string, TreeNode>();
  for (const row of table.rows) {
    let curMap = rootMap;
    const pathAcc: string[] = [];
    let leaf: TreeNode | null = null;

    for (let i = 0; i < titleHeaders.length; i++) {
      const rawTitle = (row[titleHeaders[i]] || '').trim() || `未命名章节_${i + 1}`;
      pathAcc.push(rawTitle);
      if (!curMap.has(rawTitle)) {
        curMap.set(rawTitle, {
          level: i + 1,
          title: rawTitle,
          titlePath: [...pathAcc],
          children: new Map(),
          rows: [],
        });
      }
      leaf = curMap.get(rawTitle)!;
      curMap = leaf.children;
    }
    if (leaf) leaf.rows.push(row);
  }

  // Flatten DFS into ordered PlannedDocSection list with Hierarchical Numbering (1, 1.1, 1.1.1)
  const sections: PlannedDocSection[] = [];
  let secSeq = 0;

  const explicitGenLevels =
    Array.isArray(params.generateLevels) && params.generateLevels.length > 0
      ? new Set(params.generateLevels.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1))
      : null;

  const walk = (map: Map<string, TreeNode>, prefixNums: number[]) => {
    let idx = 0;
    for (const node of map.values()) {
      idx++;
      secSeq++;
      const nums = [...prefixNums, idx];
      const numberLabel = nums.join('.');
      const isLeaf = node.children.size === 0;
      const generateEnabled = explicitGenLevels
        ? explicitGenLevels.has(node.level)
        : isLeaf || Boolean(params.generateNonLeafSummary && node.level === 1);

      const levelKey = String(node.level);
      const rawLevelGenHeaders = params.levelGenerateHeaders?.[levelKey];
      const activeGenHeaders =
        Array.isArray(rawLevelGenHeaders) && rawLevelGenHeaders.length > 0
          ? rawLevelGenHeaders.filter((h) => table.headers.includes(h))
          : generateHeaders;
      const rawLevelWords = params.levelWordCounts?.[levelKey];
      const activeWordCount =
        typeof rawLevelWords === 'number' && Number.isFinite(rawLevelWords)
          ? Math.max(80, Math.min(1200, Math.round(rawLevelWords)))
          : targetWordCount;

      // Collect records under this node (for non-leaf summary, sample from children)
      const collectRows = (n: TreeNode): Array<Record<string, string>> => {
        if (n.children.size === 0) return n.rows;
        const acc: Array<Record<string, string>> = [];
        for (const ch of n.children.values()) acc.push(...collectRows(ch));
        return acc;
      };
      const nodeRows = collectRows(node);

      const rawDisplayRows =
        isLeaf && docMode === 'doc1' && displayHeaders.length > 0
          ? nodeRows.map((r) => {
              const d: Record<string, string> = {};
              for (const h of displayHeaders) d[h] = String(r[h] ?? '').trim();
              return d;
            })
          : [];
      const displayRows: Array<Record<string, string>> = [];
      const seenDisplayKeys = new Set<string>();
      for (const rowObj of rawDisplayRows) {
        const vals = displayHeaders.map((h) => rowObj[h] ?? '');
        if (vals.every((v) => !v)) continue;
        const k = vals.join('\u0001');
        if (!seenDisplayKeys.has(k)) {
          seenDisplayKeys.add(k);
          displayRows.push(rowObj);
        }
      }

      // Deduplicate sourceRecords on activeGenHeaders BEFORE slicing so repeated COSMIC sub-process rows never crowd out later requirements!
      const sourceRecords: Array<Record<string, string>> = [];
      if (generateEnabled) {
        const seenSrcKeys = new Set<string>();
        for (const r of nodeRows) {
          const d: Record<string, string> = {};
          const vals: string[] = [];
          for (const h of activeGenHeaders) {
            const v = String(r[h] ?? '').trim();
            if (v) d[h] = v;
            vals.push(v);
          }
          if (vals.every((v) => !v)) continue;
          const k = vals.join('\u0001');
          if (!seenSrcKeys.has(k)) {
            seenSrcKeys.add(k);
            sourceRecords.push(d);
            if (sourceRecords.length >= 35) break;
          }
        }
      }

      sections.push({
        sectionId: `sec_${String(secSeq).padStart(4, '0')}`,
        level: node.level,
        numberLabel,
        title: node.title,
        titlePath: node.titlePath,
        generateEnabled,
        targetWordCount: activeWordCount,
        validationFields,
        content: '',
        displayRows,
        sourceRecords,
      });

      if (node.children.size > 0) {
        walk(node.children, nums);
      }
    }
  };

  walk(rootMap, []);

  // Clean previous req batches
  for (const f of fs.readdirSync(reqBatchesInDir)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(reqBatchesInDir, f));
  }
  for (const f of fs.readdirSync(reqBatchesOutDir)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(reqBatchesOutDir, f));
  }

  const genSections = sections.filter((s) => s.generateEnabled);
  const batches: Array<{
    batchId: string;
    sectionCount: number;
    sectionIds: string[];
    titlesPreview: string[];
    inputFile: string;
  }> = [];

  for (let i = 0; i < genSections.length; i += batchSize) {
    const slice = genSections.slice(i, i + batchSize);
    const bIdx = batches.length + 1;
    const batchId = `req_batch_${String(bIdx).padStart(2, '0')}`;
    const relFile = `state/req_batches_in/${batchId}.json`;
    fs.writeFileSync(
      path.join(reqBatchesInDir, `${batchId}.json`),
      JSON.stringify(
        {
          batchId,
          docMode,
          targetWordCount,
          validationFields,
          sections: slice.map((s) => ({
            sectionId: s.sectionId,
            numberLabel: s.numberLabel,
            level: s.level,
            title: s.title,
            titlePath: s.titlePath,
            targetWordCount: s.targetWordCount,
            validationFields: s.validationFields,
            sourceRecords: s.sourceRecords,
          })),
        },
        null,
        2,
      ),
      'utf8',
    );
    batches.push({
      batchId,
      sectionCount: slice.length,
      sectionIds: slice.map((s) => s.sectionId),
      titlesPreview: slice.map((s) => `${s.numberLabel} ${s.title}`),
      inputFile: relFile,
    });
  }

  const effectiveTemplate =
    params.templatePath?.trim() ||
    (rec.templateStatus.hasUploadedTemplate ? rec.templateStatus.selectedTemplatePath : 'builtin');

  const reqContext = {
    sourceExcelPath: table.resolvedExcelPath,
    sourceCosmicArtifactId: table.sourceCosmicArtifactId,
    sourceCosmicVersion: table.sourceCosmicVersion,
    templatePath: effectiveTemplate,
    docMode,
    titleHeaders,
    generateHeaders,
    displayHeaders,
    validationFields,
    targetWordCount,
    ...(params.startHeadingLevel !== undefined
      ? { startHeadingLevel: Math.max(1, Math.min(3, Math.floor(params.startHeadingLevel))) }
      : {}),
    ...(params.autoNumberHeadings !== undefined ? { autoNumberHeadings: Boolean(params.autoNumberHeadings) } : {}),
    ...(params.includeDocumentTitle !== undefined
      ? { includeDocumentTitle: Boolean(params.includeDocumentTitle) }
      : {}),
    totalSections: sections.length,
    generateSectionCount: genSections.length,
    totalBatches: batches.length,
    plannedAt: new Date().toISOString(),
  };

  const reqOutline = {
    sourceExcelPath: table.resolvedExcelPath,
    docMode,
    totalSections: sections.length,
    generateSectionCount: genSections.length,
    chapterTree: sections.slice(0, 150).map((s) => ({
      sectionId: s.sectionId,
      numberLabel: s.numberLabel,
      level: s.level,
      title: s.title,
      generateEnabled: s.generateEnabled,
      recordCount: s.sourceRecords.length,
    })),
  };

  fs.writeFileSync(path.join(stateDir, 'req_context.json'), JSON.stringify(reqContext, null, 2), 'utf8');
  fs.writeFileSync(path.join(stateDir, 'req_outline.json'), JSON.stringify(reqOutline, null, 2), 'utf8');
  fs.writeFileSync(path.join(stateDir, 'req_sections.json'), JSON.stringify({ sections }, null, 2), 'utf8');

  return {
    docMode,
    sourceExcelPath: table.resolvedExcelPath,
    templatePath: effectiveTemplate,
    totalSections: sections.length,
    generateSectionCount: genSections.length,
    totalBatches: batches.length,
    batches,
  };
}

export function reqSaveBlueprint(
  workspaceDir: string,
  blueprint: Omit<RequirementBlueprint, 'createdAt'>,
): { savedTo: string } {
  const { stateDir } = ensureDirs(workspaceDir);
  const payload: RequirementBlueprint = {
    ...blueprint,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(stateDir, 'req_blueprint.json'), JSON.stringify(payload, null, 2), 'utf8');
  return { savedTo: 'state/req_blueprint.json' };
}

function loadPlannedSections(workspaceDir: string): PlannedDocSection[] {
  const p = path.join(workspaceDir, 'state', 'req_sections.json');
  if (!fs.existsSync(p)) {
    throw new Error('尚未规划需求文档章节，请先调用 req_plan_sections');
  }
  const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { sections?: PlannedDocSection[] };
  return Array.isArray(parsed.sections) ? parsed.sections : [];
}

export function reqSaveSections(
  workspaceDir: string,
  params: {
    batchId?: string;
    items: Array<{ sectionId: string; content: string }>;
  },
) {
  const { stateDir, reqBatchesOutDir } = ensureDirs(workspaceDir);
  const sections = loadPlannedSections(workspaceDir);
  const byId = new Map(sections.map((s) => [s.sectionId, s]));

  let updatedCount = 0;
  const unknownIds: string[] = [];
  for (const item of params.items) {
    const target = byId.get(item.sectionId);
    if (!target) {
      unknownIds.push(item.sectionId);
      continue;
    }
    target.content = String(item.content || '').trim();
    updatedCount++;
  }

  fs.writeFileSync(path.join(stateDir, 'req_sections.json'), JSON.stringify({ sections }, null, 2), 'utf8');
  if (params.batchId) {
    fs.writeFileSync(
      path.join(reqBatchesOutDir, `${params.batchId}.json`),
      JSON.stringify({ batchId: params.batchId, items: params.items }, null, 2),
      'utf8',
    );
  }

  const remainingEmpty = sections.filter((s) => s.generateEnabled && !s.content.trim()).length;
  return {
    updatedCount,
    unknownIds,
    remainingEmptyGenerateSections: remainingEmpty,
  };
}

export function reqValidate(workspaceDir: string, params: { batchId?: string } = {}) {
  const { stateDir, reqBatchesInDir } = ensureDirs(workspaceDir);
  const allSections = loadPlannedSections(workspaceDir);
  const ctxPath = path.join(stateDir, 'req_context.json');
  const ctx = fs.existsSync(ctxPath)
    ? (JSON.parse(fs.readFileSync(ctxPath, 'utf8')) as { docMode?: RequirementDocMode; validationFields?: string[] })
    : { docMode: 'doc1' as RequirementDocMode, validationFields: [] };

  let targetSections = allSections.filter((s) => s.generateEnabled);
  if (params.batchId) {
    const bInPath = path.join(reqBatchesInDir, `${params.batchId}.json`);
    if (!fs.existsSync(bInPath)) {
      throw new Error(`未找到章节批次输入: ${params.batchId}`);
    }
    const bIn = JSON.parse(fs.readFileSync(bInPath, 'utf8')) as { sections: Array<{ sectionId: string }> };
    const idSet = new Set((bIn.sections || []).map((s) => s.sectionId));
    targetSections = allSections.filter((s) => idSet.has(s.sectionId));
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  for (const sec of targetSections) {
    const label = `${sec.sectionId}(${sec.numberLabel} ${sec.title})`;
    const txt = (sec.content || '').trim();
    if (!txt) {
      errors.push(`${label}: 章节正文为空`);
      continue;
    }
    if (txt.includes('```')) {
      errors.push(`${label}: 正文中不得包含 Markdown 代码块围栏 \`\`\``);
    }
    if (txt.includes('{{items}}')) {
      errors.push(`${label}: 正文中残留未替换的 {{items}} 占位符`);
    }
    if (txt.length < 40) {
      errors.push(`${label}: 正文过短（仅 ${txt.length} 字），请充实业务流程与功能规约细节`);
    }
    if (ctx.docMode === 'doc2' && Array.isArray(sec.validationFields) && sec.validationFields.length > 0) {
      for (const vf of sec.validationFields) {
        if (!txt.includes(vf)) {
          errors.push(`${label}: Doc2 模式下缺少必填规约要素标题「${vf}」`);
        }
      }
    }
  }

  return {
    status: errors.length === 0 ? ('PASS' as const) : ('FAIL' as const),
    scope: params.batchId ? `batch:${params.batchId}` : 'full_document',
    checkedSections: targetSections.length,
    errors: errors.slice(0, 50),
    warnings: warnings.slice(0, 30),
  };
}

export function reqQuerySections(
  workspaceDir: string,
  params: { sectionIds?: string[]; keyword?: string },
) {
  const sections = loadPlannedSections(workspaceDir);
  const idSet = params.sectionIds?.length ? new Set(params.sectionIds) : null;
  const kw = (params.keyword || '').trim().toLowerCase();

  const matched = sections.filter((s) => {
    if (idSet && !idSet.has(s.sectionId)) return false;
    if (kw) {
      const hay = `${s.numberLabel} ${s.title} ${s.titlePath.join('/')} ${s.content}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  return {
    totalMatched: matched.length,
    sections: matched.slice(0, 30).map((s) => ({
      sectionId: s.sectionId,
      numberLabel: s.numberLabel,
      level: s.level,
      title: s.title,
      titlePath: s.titlePath,
      generateEnabled: s.generateEnabled,
      content: s.content,
      displayRowCount: s.displayRows.length,
    })),
  };
}

function formatLocalYmd(d = new Date()): string {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function extractCleanSourceBaseName(filePath: string | undefined, fallback: string): string {
  const raw = filePath ? path.basename(filePath, path.extname(filePath)) : fallback;
  const cleaned = raw
    .replace(/^(?:COSMIC_|需求规格说明书_)/, '')
    .replace(/_v\d+$/i, '')
    .replace(/_含图版$/, '')
    .replace(/_\d{8}$/, '')
    .replace(/_含图版$/, '')
    .replace(/_(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,9}$/i, '')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_()（）\-\s]/g, '_')
    .trim();
  return cleaned || fallback;
}

export async function reqExportDocx(
  workspaceDir: string,
  params: {
    documentTitle?: string;
    includeDiagrams?: boolean;
    architectureInsertMode?: 'TOP' | 'CHAPTER';
    architectureInsertTarget?: string;
    startHeadingLevel?: number;
    autoNumberHeadings?: boolean;
    includeDocumentTitle?: boolean;
    note?: string;
  } = {},
): Promise<GeneratedArtifact> {
  const { stateDir, outputsDir } = ensureDirs(workspaceDir);
  const sections = loadPlannedSections(workspaceDir);
  const val = reqValidate(workspaceDir);

  const ctxPath = path.join(stateDir, 'req_context.json');
  const ctx = fs.existsSync(ctxPath)
    ? (JSON.parse(fs.readFileSync(ctxPath, 'utf8')) as {
        sourceExcelPath?: string;
        sourceCosmicArtifactId?: string;
        sourceCosmicVersion?: number;
        templatePath?: string;
        docMode?: RequirementDocMode;
        startHeadingLevel?: number;
        autoNumberHeadings?: boolean;
        includeDocumentTitle?: boolean;
      })
    : {};

  // Load uploaded Word template metadata & style profile (inherit font/size/color/margins/header/footer; never dump placeholder body paragraphs like A/B/C/D/E)
  let templateTitle = '';
  let templateLabel = '系统内置标准模板';
  let templateStyleProfile: DocxTemplateStyleProfile | null = null;
  let uploadedTemplateBuffer: Buffer | null = null;
  if (ctx.templatePath && ctx.templatePath !== 'builtin') {
    const absTpl = resolveSafePath(workspaceDir, ctx.templatePath);
    if (fs.existsSync(absTpl)) {
      templateLabel = formatCleanDisplayFileName(absTpl);
      const tplBuf = fs.readFileSync(absTpl);
      uploadedTemplateBuffer = tplBuf;
      const extracted = extractDocxTemplateParagraphs(tplBuf);
      templateStyleProfile = extractDocxTemplateStyleProfile(tplBuf);
      const candidateTitle = (extracted.title || '').trim();
      // Ignore single-letter or placeholder sample headings (e.g. "A", "B", "1", "标题1")
      if (candidateTitle.length >= 4 && !/^(?:[A-Za-z]\d*|标题\s*\d*|Heading\s*\d*)$/i.test(candidateTitle)) {
        templateTitle = candidateTitle;
      }
    }
  }

  // Load diagrams ONLY when explicitly requested (`includeDiagrams === true`), so standalone requirement doc generation always outputs a clean text document unless user opts in
  const diagramsPath = path.join(stateDir, 'diagrams.json');
  const allDiagrams: DiagramItemRecord[] =
    params.includeDiagrams === true && fs.existsSync(diagramsPath)
      ? ((JSON.parse(fs.readFileSync(diagramsPath, 'utf8')) as { diagrams?: DiagramItemRecord[] }).diagrams ?? [])
      : [];

  const pngCacheDir = path.join(stateDir, 'diagram_png_cache');
  const progressPath = path.join(stateDir, 'batch_progress.json');
  const shotStartAt = Date.now();
  const shotRunId = `docx_img_${shotStartAt.toString(36)}`;
  const emitShotProgress = (done: number, total: number, isDone = false) => {
    if (total < 2) return;
    try {
      fs.writeFileSync(
        progressPath,
        JSON.stringify(
          {
            runId: shotRunId,
            taskKind: 'docx_export',
            taskTitle: '高清图表截图与 Word 组装',
            unitLabel: '张',
            toolName: 'req_export_docx',
            startedAtMs: shotStartAt,
            phase: isDone ? 'completed' : 'running_primary_batches',
            note: isDone ? '图表渲染完成，正在写入 Word 文件' : `正在渲染并缓存高清图表 (${done}/${total})`,
            totalInputRows: total,
            completedSequences: done,
            streamingSequences: Math.min(total, done + 2),
            inFlightBatches: isDone ? 0 : Math.min(4, Math.max(0, total - done)),
            streamingChars: 0,
            cacheHitRows: 0,
            totalBatches: total,
            completedBatches: done,
            llmRequestCount: 0,
            elapsedMs: Date.now() - shotStartAt,
            updatedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        'utf8',
      );
    } catch {}
  };

  if (allDiagrams.length >= 2) emitShotProgress(0, allDiagrams.length, false);
  const renderedMap = await renderDiagramsToPngBatch(allDiagrams, {
    cacheDir: pngCacheDir,
    concurrency: 4,
    onProgress: (done, total) => emitShotProgress(done, total, false),
  });
  if (allDiagrams.length >= 2) emitShotProgress(allDiagrams.length, allDiagrams.length, true);

  const headingMap: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
    4: HeadingLevel.HEADING_4,
    5: HeadingLevel.HEADING_5,
  };

  const tpl = templateStyleProfile;
  const hasCustomTemplate = Boolean(tpl);
  const baseFont = tpl?.normal.font || '微软雅黑';
  const baseAsciiFont = tpl?.normal.asciiFont || baseFont;
  const baseSize = tpl?.normal.size || 21;
  const baseColor = tpl?.normal.color || (hasCustomTemplate ? '000000' : undefined);
  const bodyLineSpacing = tpl?.normal.lineSpacing || 340;
  const bodySpacingAfter = tpl?.normal.spacingAfter ?? 100;
  const bodyFirstLineIndent = tpl?.normal.firstLineIndent;
  const accentCaptionColor = hasCustomTemplate ? tpl?.headings[1]?.color || baseColor || '000000' : '1E3A8A';
  const tableHeaderFill = hasCustomTemplate && (!tpl?.headings[1]?.color || tpl.headings[1].color === '000000')
    ? 'E2E8F0'
    : '1E3A8A';
  const tableHeaderTextColor = tableHeaderFill === 'E2E8F0' ? '000000' : 'FFFFFF';

  const makeRunFont = (fontName: string, asciiName?: string) => ({
    name: fontName,
    eastAsia: fontName,
    ascii: asciiName || fontName,
    hAnsi: asciiName || fontName,
  });

  const mapAlignment = (a?: TemplateRunStyle['alignment']) =>
    a === 'center'
      ? AlignmentType.CENTER
      : a === 'right'
        ? AlignmentType.RIGHT
        : a === 'both'
          ? AlignmentType.JUSTIFIED
          : AlignmentType.LEFT;

  const docTitle =
    params.documentTitle?.trim() ||
    templateTitle ||
    `${extractCleanSourceBaseName(ctx.sourceExcelPath, '软件系统')}需求规格说明书`;

  const hasUploadedTplFile = Boolean(uploadedTemplateBuffer);
  const effectiveStartLevel = Math.max(
    1,
    Math.min(3, Math.floor(params.startHeadingLevel ?? ctx.startHeadingLevel ?? 1)),
  );
  const effectiveAutoNumber =
    params.autoNumberHeadings !== undefined
      ? Boolean(params.autoNumberHeadings)
      : ctx.autoNumberHeadings !== undefined
        ? Boolean(ctx.autoNumberHeadings)
        : !hasUploadedTplFile;
  const effectiveIncludeTitle =
    params.includeDocumentTitle !== undefined
      ? Boolean(params.includeDocumentTitle)
      : ctx.includeDocumentTitle !== undefined
        ? Boolean(ctx.includeDocumentTitle)
        : !hasUploadedTplFile;

  const archMode = params.architectureInsertMode || 'TOP';
  const archTarget = (params.architectureInsertTarget || '').trim();

  let embeddedDiagramCount = 0;
  let totalWords = 0;
  let finalDocxBuffer: Buffer | null = null;

  // Preferred path when user uploaded a custom .docx template:
  // Clone the native .docx package directly (zero-loss preservation of styles.xml outlineLvl, theme fonts, margins, headers/footers & numbering)
  if (uploadedTemplateBuffer) {
    try {
      const cloned = buildDocxFromNativeTemplate({
        templateBuffer: uploadedTemplateBuffer,
        sections,
        allDiagrams,
        renderedMap,
        documentTitle: docTitle,
        includeDocumentTitle: effectiveIncludeTitle,
        startHeadingLevel: effectiveStartLevel,
        autoNumberHeadings: effectiveAutoNumber,
        architectureInsertMode: archMode,
        architectureInsertTarget: archTarget,
        fallbackHeadingStyles: tpl?.headings,
      });
      if (cloned) {
        finalDocxBuffer = cloned.buffer;
        embeddedDiagramCount = cloned.embeddedDiagramCount;
        totalWords = cloned.totalWords;
      }
    } catch {
      finalDocxBuffer = null;
    }
  }

  if (!finalDocxBuffer) {
    const children: Array<Paragraph | Table> = [];
    if (effectiveIncludeTitle) {
      children.push(
        new Paragraph({
          text: docTitle,
          heading: HeadingLevel.TITLE,
          alignment: tpl?.title.alignment ? mapAlignment(tpl.title.alignment) : AlignmentType.CENTER,
          spacing: { after: tpl?.title.spacingAfter ?? 280 },
        }),
      );
    }

    const usedDiagramIds = new Set<string>();
    const startOffset = effectiveStartLevel - 1;

    const pushDiagramBlock = (d: DiagramItemRecord) => {
      const label = d.kind === 'ARCHITECTURE' ? '【功能架构图】' : d.kind === 'SEQUENCE' ? '【时序图】' : '【用例图】';
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: label,
              bold: true,
              color: accentCaptionColor,
              font: makeRunFont(baseFont, baseAsciiFont),
              size: baseSize,
            }),
          ],
          keepNext: true,
          spacing: { before: 120, after: 60 },
        }),
      );
      const shot = renderedMap.get(d.diagramId);
      if (shot) {
        const maxW = 540;
        const maxH = 660;
        const ratio = shot.height / Math.max(1, shot.width);
        let drawW = maxW;
        let drawH = Math.round(drawW * ratio);
        if (drawH > maxH) {
          drawH = maxH;
          drawW = Math.round(drawH / Math.max(0.01, ratio));
        }
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 160 },
            children: [
              new ImageRun({
                type: 'png',
                data: shot.pngBuffer,
                transformation: { width: Math.max(160, drawW), height: Math.max(100, drawH) },
              }),
            ],
          }),
        );
        embeddedDiagramCount++;
      } else {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: d.diagramCode, font: 'Consolas', size: 16, color: '334155' })],
            spacing: { after: 160 },
          }),
        );
      }
      usedDiagramIds.add(d.diagramId);
    };

    const hasMatchingArchTarget =
      Boolean(archTarget) &&
      sections.some(
        (s) =>
          s.sectionId === archTarget ||
          s.title === archTarget ||
          `${s.numberLabel} ${s.title}` === archTarget ||
          s.titlePath.join('/') === archTarget,
      );
    // Clean top architecture diagram without injecting an unwanted Heading 1
    if (archMode === 'TOP' && !hasMatchingArchTarget) {
      const archDiags = allDiagrams.filter((d) => d.kind === 'ARCHITECTURE');
      for (const d of archDiags) pushDiagramBlock(d);
    }

    const DIAGRAM_KIND_ORDER: Record<DiagramItemRecord['kind'], number> = {
      ARCHITECTURE: 0,
      USE_CASE: 1,
      SEQUENCE: 2,
    };

    for (const sec of sections) {
      const lvl = Math.max(1, Math.min(5, sec.level + startOffset));
      const hs = tpl?.headings[lvl];
      const hSpacing = {
        before: hs?.spacingBefore ?? 220,
        after: hs?.spacingAfter ?? 100,
        line: hs?.lineSpacing ? Math.min(hs.lineSpacing, 320) : 280,
      };
      const headingText = effectiveAutoNumber ? `${sec.numberLabel} ${sec.title}` : sec.title;
      children.push(
        new Paragraph({
          text: headingText,
          heading: headingMap[lvl],
          keepNext: true,
          ...(hs?.alignment ? { alignment: mapAlignment(hs.alignment) } : {}),
          spacing: hSpacing,
        }),
      );

      // 1) 【功能描述】 body prose right below heading
      if (sec.content) {
        totalWords += sec.content.length;
        for (const para of sec.content.replace(/\r\n/g, '\n').split('\n')) {
          if (!para.trim()) continue;
          children.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: para.trim(),
                  font: makeRunFont(baseFont, baseAsciiFont),
                  size: baseSize,
                  ...(baseColor ? { color: baseColor } : {}),
                }),
              ],
              ...(bodyFirstLineIndent ? { indent: { firstLine: bodyFirstLineIndent } } : {}),
              spacing: { after: Math.min(bodySpacingAfter, 100), line: Math.min(bodyLineSpacing, 300) },
            }),
          );
        }
      }

      // 2) Matched chapter diagrams right below 【功能描述】 and above 【功能过程】
      const secPathKey = sec.titlePath.join('/');
      const isArchTargetSection =
        hasMatchingArchTarget &&
        (sec.sectionId === archTarget ||
          sec.title === archTarget ||
          `${sec.numberLabel} ${sec.title}` === archTarget ||
          secPathKey === archTarget);
      const chapterDiagrams = allDiagrams
        .filter((d) => {
          if (usedDiagramIds.has(d.diagramId)) return false;
          if (d.kind === 'ARCHITECTURE' && isArchTargetSection) return true;
          if (d.titlePath && d.titlePath.length > 0) {
            const dPathKey = d.titlePath.join('/');
            if (dPathKey === secPathKey) return true;
            if (secPathKey.endsWith(`/${dPathKey}`) || dPathKey.endsWith(`/${secPathKey}`)) return true;
            const dLeaf = d.titlePath[d.titlePath.length - 1];
            if (dLeaf && dLeaf === sec.title) return true;
            return false;
          }
          return d.title.includes(sec.title);
        })
        .sort((a, b) => {
          const ka = DIAGRAM_KIND_ORDER[a.kind] ?? 9;
          const kb = DIAGRAM_KIND_ORDER[b.kind] ?? 9;
          if (ka !== kb) return ka - kb;
          return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
        });
      for (const d of chapterDiagrams) {
        pushDiagramBlock(d);
      }

      // 3) 【功能过程】 list or multi-column table
      if (sec.displayRows && sec.displayRows.length > 0) {
        const cols = Object.keys(sec.displayRows[0]);
        if (cols.length === 1) {
          const colName = cols[0];
          const uniqueVals: string[] = [];
          const seenVal = new Set<string>();
          for (const r of sec.displayRows) {
            const val = String(r[colName] ?? '').trim();
            if (val && !seenVal.has(val)) {
              seenVal.add(val);
              uniqueVals.push(val);
            }
          }
          if (uniqueVals.length > 0) {
            children.push(
              new Paragraph({
                children: [
                  new TextRun({
                    text: `【${colName}】：`,
                    bold: true,
                    font: makeRunFont(baseFont, baseAsciiFont),
                    size: baseSize,
                    color: baseColor || '0F172A',
                  }),
                ],
                keepNext: true,
                spacing: { before: 80, after: 40 },
              }),
            );
            uniqueVals.forEach((val, idx) => {
              children.push(
                new Paragraph({
                  children: [
                    new TextRun({
                      text: `${idx + 1}) ${val}`,
                      font: makeRunFont(baseFont, baseAsciiFont),
                      size: baseSize,
                      ...(baseColor ? { color: baseColor } : {}),
                    }),
                  ],
                  spacing: { after: 40, line: Math.min(bodyLineSpacing, 300) },
                }),
              );
            });
          }
        } else if (cols.length > 1) {
          const seenRowKeys = new Set<string>();
          const dedupRows: Array<Record<string, string>> = [];
          for (const r of sec.displayRows) {
            const k = cols.map((c) => String(r[c] ?? '').trim()).join('\u0001');
            if (!seenRowKeys.has(k)) {
              seenRowKeys.add(k);
              dedupRows.push(r);
            }
          }

          const weightForCol = (col: string): number => {
            if (col === '数据移动类型' || col === 'COSMIC功能点数') return 8;
            if (col === '数据组' || col === '功能用户') return 14;
            if (col === '触发条件' || col === '功能过程') return 16;
            return 22;
          };
          const rawWeights = cols.map(weightForCol);
          const totalWeight = rawWeights.reduce((a, b) => a + b, 0) || 1;
          const pctWidths = rawWeights.map((w) => Math.max(7, Math.round((w / totalWeight) * 100)));

          const cellMargins = { top: 70, bottom: 70, left: 100, right: 100 };
          const headerCells = cols.map(
            (col, ci) =>
              new TableCell({
                width: { size: pctWidths[ci], type: WidthType.PERCENTAGE },
                margins: cellMargins,
                shading: { type: ShadingType.CLEAR, fill: tableHeaderFill },
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: col,
                        bold: true,
                        color: tableHeaderTextColor,
                        font: makeRunFont(baseFont, baseAsciiFont),
                        size: Math.max(16, baseSize - 3),
                      }),
                    ],
                  }),
                ],
              }),
          );
          const bodyRows = dedupRows.map(
            (r, rIdx) =>
              new TableRow({
                cantSplit: true,
                children: cols.map(
                  (col, ci) =>
                    new TableCell({
                      width: { size: pctWidths[ci], type: WidthType.PERCENTAGE },
                      margins: cellMargins,
                      shading: rIdx % 2 === 1 ? { type: ShadingType.CLEAR, fill: 'F8FAFC' } : undefined,
                      children: [
                        new Paragraph({
                          children: [
                            new TextRun({
                              text: String(r[col] ?? ''),
                              font: makeRunFont(baseFont, baseAsciiFont),
                              size: Math.max(16, baseSize - 3),
                              ...(baseColor ? { color: baseColor } : {}),
                            }),
                          ],
                        }),
                      ],
                    }),
                ),
              }),
          );
          children.push(
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: {
                top: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
                bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
                left: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
                right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
                insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
                insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
              },
              rows: [
                new TableRow({ tableHeader: true, cantSplit: true, children: headerCells }),
                ...bodyRows,
              ],
            }),
          );
        }
      }
    }

    const remainingDiags = allDiagrams.filter((d) => !usedDiagramIds.has(d.diagramId));
    for (const d of remainingDiags) pushDiagramBlock(d);

    const buildHeadingStyle = (lvl: number, fallbackSize: number, builtinFallbackColor: string) => {
      const hs = tpl?.headings[lvl];
      const hFont = hs?.font || baseFont;
      const hAscii = hs?.asciiFont || baseAsciiFont;
      const hColor = hs?.color || (hasCustomTemplate ? baseColor || '000000' : builtinFallbackColor);
      return {
        run: {
          font: makeRunFont(hFont, hAscii),
          size: hs?.size || fallbackSize,
          color: hColor,
          bold: hs?.bold !== undefined ? hs.bold : true,
          ...(hs?.italic !== undefined ? { italics: hs.italic } : {}),
        },
        ...(hs?.spacingBefore !== undefined || hs?.spacingAfter !== undefined || hs?.lineSpacing !== undefined
          ? {
              paragraph: {
                spacing: {
                  ...(hs.spacingBefore !== undefined ? { before: hs.spacingBefore } : {}),
                  ...(hs.spacingAfter !== undefined ? { after: hs.spacingAfter } : {}),
                  ...(hs.lineSpacing !== undefined ? { line: Math.min(hs.lineSpacing, 320) } : {}),
                },
              },
            }
          : {}),
      };
    };

    const doc = new Document({
      styles: {
        default: {
          document: {
            run: {
              font: makeRunFont(baseFont, baseAsciiFont),
              size: baseSize,
              ...(baseColor ? { color: baseColor } : {}),
            },
          },
          title: {
            run: {
              font: makeRunFont(tpl?.title.font || baseFont, tpl?.title.asciiFont || baseAsciiFont),
              size: tpl?.title.size || 44,
              color: tpl?.title.color || (hasCustomTemplate ? baseColor || '000000' : '0F172A'),
              bold: tpl?.title.bold !== undefined ? tpl.title.bold : true,
            },
          },
          heading1: buildHeadingStyle(1, 32, '1E3A8A'),
          heading2: buildHeadingStyle(2, 28, '1D4ED8'),
          heading3: buildHeadingStyle(3, 24, '1E40AF'),
          heading4: buildHeadingStyle(4, 22, '334155'),
          heading5: buildHeadingStyle(5, 21, '334155'),
        },
      },
      sections: [
        {
          properties: tpl?.pageMargin ? { page: { margin: tpl.pageMargin } } : undefined,
          headers: tpl?.headerText
            ? {
                default: new Header({
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.RIGHT,
                      children: [new TextRun({ text: tpl.headerText, size: 18, color: '64748B', font: baseFont })],
                    }),
                  ],
                }),
              }
            : undefined,
          footers: tpl?.footerText
            ? {
                default: new Footer({
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      children: [new TextRun({ text: tpl.footerText, size: 18, color: '64748B', font: baseFont })],
                    }),
                  ],
                }),
              }
            : undefined,
          children,
        },
      ],
    });
    const rawBuf = await Packer.toBuffer(doc);
    finalDocxBuffer = ensureDocxHeadingOutlineLevels(rawBuf);
  }

  const existingReqDocs = readArtifactsManifest(workspaceDir).filter((a) => a.artifactType === 'requirement-docx');
  const version = existingReqDocs.length + 1;
  const ymd = formatLocalYmd();
  const baseName = extractCleanSourceBaseName(ctx.sourceExcelPath, '需求规格说明书');
  const suffix = embeddedDiagramCount > 0 ? '_含图版' : '';
  let fileName = `${baseName}${suffix}_${ymd}.docx`;
  if (fs.existsSync(path.join(outputsDir, fileName))) {
    fileName = `${baseName}${suffix}_${ymd}_v${version}.docx`;
  }
  const outAbs = path.join(outputsDir, fileName);
  const outRel = `outputs/${fileName}`;
  fs.writeFileSync(outAbs, finalDocxBuffer);

  const lineage: ArtifactSourceLineage = {
    sourceExcelPath: ctx.sourceExcelPath,
    sourceCosmicArtifactId: ctx.sourceCosmicArtifactId,
    sourceCosmicVersion: ctx.sourceCosmicVersion,
    templateDocxPath: ctx.templatePath,
  };

  const artifact: GeneratedArtifact = {
    id: `doc_v${version}_${Date.now().toString(36)}`,
    artifactType: 'requirement-docx',
    fileName,
    relativePath: outRel,
    version,
    createdAt: new Date().toISOString(),
    note: params.note,
    lineage,
    docStats: {
      docMode: ctx.docMode || 'doc1',
      totalSections: sections.length,
      generatedSections: sections.filter((s) => s.generateEnabled && Boolean(s.content.trim())).length,
      embeddedDiagramCount,
      totalWords,
      templateUsed: templateLabel,
      sourceExcelName: formatCleanDisplayFileName(ctx.sourceExcelPath || ''),
      validationPassed: val.status === 'PASS',
    },
  };

  appendArtifactManifest(workspaceDir, artifact);
  return artifact;
}

// ==================== 6. Architecture & UML Picture Planning, Validation & Publishing ====================

export function picPlanTasks(
  workspaceDir: string,
  params: {
    excelPath?: string;
    includeArchitecture?: boolean;
    architectureSyntax?: 'html' | 'architecture-json';
    architectureFields?: string[];
    architecturePrompt?: string;
    includeUseCase?: boolean;
    useCaseGroupByHeader?: string;
    useCaseReferenceFields?: string[];
    useCasePrompt?: string;
    includeSequence?: boolean;
    sequenceGroupByHeader?: string;
    sequenceReferenceFields?: string[];
    sequencePrompt?: string;
    groupByHeader?: string;
    moduleFilterKeyword?: string;
    actorField?: string;
    maxDiagrams?: number;
  },
) {
  const { stateDir, picTasksDir } = ensureDirs(workspaceDir);
  const table = loadExcelOrLatestCosmicTable(workspaceDir, params.excelPath);

  for (const f of fs.readdirSync(picTasksDir)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(picTasksDir, f));
  }
  // Reset stale diagrams from any previous pic_plan_tasks run so cancelled/old diagrams never leak into exports!
  fs.writeFileSync(path.join(stateDir, 'diagrams.json'), JSON.stringify({ diagrams: [] }, null, 2), 'utf8');

  // Prefer the exact titleHeaders from state/req_context.json if a requirement doc was already planned, so diagrams align 100% with Word chapters!
  const effTitleHeaders = resolveEffectiveDiagramTitleHeaders(stateDir, table.headers);
  const groupHeader =
    params.groupByHeader && table.headers.includes(params.groupByHeader)
      ? params.groupByHeader
      : effTitleHeaders[Math.min(1, effTitleHeaders.length - 1)] || effTitleHeaders[0];
  const actorCol =
    params.actorField && table.headers.includes(params.actorField)
      ? params.actorField
      : table.headers.find((h) => h.includes('用户') || h.includes('角色')) || '';

  const kw = (params.moduleFilterKeyword || '').trim().toLowerCase();
  const filteredRows = kw
    ? table.rows.filter((r) => Object.values(r).join(' ').toLowerCase().includes(kw))
    : table.rows;

  const maxDiagrams =
    params.maxDiagrams === undefined || params.maxDiagrams === null || params.maxDiagrams <= 0
      ? Infinity
      : Math.max(1, Math.min(500, Math.floor(params.maxDiagrams)));
  const tasks: Array<{
    diagramId: string;
    kind: DiagramKind;
    diagramSyntax: DiagramSyntax;
    title: string;
    titlePath: string[];
    specFile: string;
  }> = [];

  // 1. Architecture Diagram (panoramic hierarchy across selected or default module fields)
  if (params.includeArchitecture !== false) {
    const archSyntax: DiagramSyntax = params.architectureSyntax || 'html';
    const selectedArchFields =
      Array.isArray(params.architectureFields) && params.architectureFields.length > 0
        ? params.architectureFields.filter((h) => table.headers.includes(h))
        : [];
    const archCols = selectedArchFields.length > 0 ? selectedArchFields : effTitleHeaders;
    const sysName =
      filteredRows.find((r) => r['子系统'])?.['子系统'] ||
      path.basename(table.resolvedExcelPath, path.extname(table.resolvedExcelPath)).replace(/^COSMIC_/, '');
    const domainMap = new Map<string, Map<string, Set<string>>>();
    for (const r of filteredRows) {
      const l1 = (r[archCols[0]] || '核心业务域').trim();
      const l2 = (r[archCols[1] || archCols[0]] || l1).trim();
      const extraCols = archCols.slice(2);
      const l3Raw =
        extraCols.length > 0
          ? extraCols
              .map((c) => (r[c] || '').trim())
              .filter(Boolean)
              .join(' - ')
          : (r['功能过程'] || r['功能用户需求'] || '').trim();
      const l3 = l3Raw.slice(0, 36);
      if (!domainMap.has(l1)) domainMap.set(l1, new Map());
      const m2 = domainMap.get(l1)!;
      if (!m2.has(l2)) m2.set(l2, new Set());
      if (l3 && m2.get(l2)!.size < 8) m2.get(l2)!.add(l3);
    }

    const moduleHierarchy = Array.from(domainMap.entries()).map(([l1, m2]) => ({
      domain: l1,
      modules: Array.from(m2.entries()).map(([l2, items]) => ({
        module: l2,
        functions: Array.from(items),
      })),
    }));

    const diagramId = 'arch_01';
    const specRel = `state/pic_tasks/${diagramId}.json`;
    const title = `${sysName}总体功能架构图`;
    const archCustomPrompt = (params.architecturePrompt || '').trim();
    fs.writeFileSync(
      path.join(picTasksDir, `${diagramId}.json`),
      JSON.stringify(
        {
          diagramId,
          kind: 'ARCHITECTURE',
          diagramSyntax: archSyntax,
          title,
          titlePath: [],
          systemName: sysName,
          selectedFields: archCols,
          moduleHierarchy,
          ...(archCustomPrompt ? { customPrompt: archCustomPrompt } : {}),
        },
        null,
        2,
      ),
      'utf8',
    );
    tasks.push({
      diagramId,
      kind: 'ARCHITECTURE',
      diagramSyntax: archSyntax,
      title,
      titlePath: [],
      specFile: specRel,
    });
  }

  // Helper to group rows by an independent module column & optionally project rows to selected reference fields
  const buildModuleGroups = (targetGroupHeader: string) => {
    const moduleGroups = new Map<string, { titlePath: string[]; rows: Array<Record<string, string>> }>();
    const stopIdx = effTitleHeaders.indexOf(targetGroupHeader);
    const pathCols = stopIdx >= 0 ? effTitleHeaders.slice(0, stopIdx + 1) : [targetGroupHeader];
    for (const r of filteredRows) {
      const tPath = pathCols.map((c) => (r[c] || '').trim()).filter(Boolean);
      const key = tPath.join(' / ') || '核心业务模块';
      if (!moduleGroups.has(key)) {
        moduleGroups.set(key, { titlePath: tPath, rows: [] });
      }
      moduleGroups.get(key)!.rows.push(r);
    }
    return moduleGroups;
  };

  const projectSampleRows = (
    rows: Array<Record<string, string>>,
    limit: number,
    refFields: string[],
    alwaysKeepCols: string[],
  ): Array<Record<string, string>> => {
    const sliced = rows.slice(0, limit);
    if (refFields.length === 0) return sliced;
    const keep = Array.from(new Set([...alwaysKeepCols.filter(Boolean), ...refFields]));
    return sliced.map((r) => {
      const obj: Record<string, string> = {};
      for (const col of keep) {
        if (r[col] !== undefined && r[col] !== '') obj[col] = r[col];
      }
      return obj;
    });
  };

  const extractActorsAndProcesses = (rows: Array<Record<string, string>>) => {
    const actors = Array.from(
      new Set(
        rows
          .map((r) => (actorCol ? r[actorCol] : ''))
          .filter(Boolean)
          .flatMap((a) => a.split(/[\r\n；;、]+/).map((s) => s.replace(/^(发起者|接收者)[:：]\s*/, '').trim()))
          .filter(Boolean),
      ),
    ).slice(0, 5);
    const distinctProcesses = Array.from(
      new Set(
        rows
          .map((r) => (r['功能过程'] || r[effTitleHeaders[effTitleHeaders.length - 1]] || r['功能用户需求'] || '').trim())
          .filter(Boolean),
      ),
    ).slice(0, 10);
    return { actors, distinctProcesses };
  };

  // 2. Use-Case Diagrams (independent groupByHeader + independent referenceFields + optional customPrompt)
  if (params.includeUseCase) {
    const ucGroupHeader =
      params.useCaseGroupByHeader && table.headers.includes(params.useCaseGroupByHeader)
        ? params.useCaseGroupByHeader
        : groupHeader;
    const ucRefFields = Array.isArray(params.useCaseReferenceFields)
      ? params.useCaseReferenceFields.filter((h) => table.headers.includes(h))
      : [];
    const ucCustomPrompt = (params.useCasePrompt || '').trim();
    const ucGroups = buildModuleGroups(ucGroupHeader);

    let ucIdx = 0;
    for (const [, grp] of ucGroups.entries()) {
      if (tasks.length >= maxDiagrams) break;
      ucIdx++;
      const modTitle = grp.titlePath[grp.titlePath.length - 1] || '业务模块';
      const { actors, distinctProcesses } = extractActorsAndProcesses(grp.rows);
      const diagramId = `uc_${String(ucIdx).padStart(2, '0')}`;
      const specRel = `state/pic_tasks/${diagramId}.json`;
      const title = `${modTitle}用例图`;
      fs.writeFileSync(
        path.join(picTasksDir, `${diagramId}.json`),
        JSON.stringify(
          {
            diagramId,
            kind: 'USE_CASE',
            diagramSyntax: 'plantuml',
            title,
            titlePath: grp.titlePath,
            groupByHeader: ucGroupHeader,
            ...(ucRefFields.length > 0 ? { referenceFields: ucRefFields } : {}),
            actors: actors.length > 0 ? actors : ['业务用户'],
            distinctProcesses,
            sampleRecords: projectSampleRows(grp.rows, 15, ucRefFields, [ucGroupHeader, actorCol]),
            ...(ucCustomPrompt ? { customPrompt: ucCustomPrompt } : {}),
          },
          null,
          2,
        ),
        'utf8',
      );
      tasks.push({
        diagramId,
        kind: 'USE_CASE',
        diagramSyntax: 'plantuml',
        title,
        titlePath: grp.titlePath,
        specFile: specRel,
      });
    }
  }

  // 3. Sequence Diagrams (independent groupByHeader + independent referenceFields + optional customPrompt)
  if (params.includeSequence) {
    const seqGroupHeader =
      params.sequenceGroupByHeader && table.headers.includes(params.sequenceGroupByHeader)
        ? params.sequenceGroupByHeader
        : groupHeader;
    const seqRefFields = Array.isArray(params.sequenceReferenceFields)
      ? params.sequenceReferenceFields.filter((h) => table.headers.includes(h))
      : [];
    const seqCustomPrompt = (params.sequencePrompt || '').trim();
    const seqGroups = buildModuleGroups(seqGroupHeader);

    let seqIdx = 0;
    for (const [, grp] of seqGroups.entries()) {
      if (tasks.length >= maxDiagrams) break;
      seqIdx++;
      const modTitle = grp.titlePath[grp.titlePath.length - 1] || '业务模块';
      const { actors, distinctProcesses } = extractActorsAndProcesses(grp.rows);
      const diagramId = `seq_${String(seqIdx).padStart(2, '0')}`;
      const specRel = `state/pic_tasks/${diagramId}.json`;
      const title = `${modTitle}业务时序图`;
      fs.writeFileSync(
        path.join(picTasksDir, `${diagramId}.json`),
        JSON.stringify(
          {
            diagramId,
            kind: 'SEQUENCE',
            diagramSyntax: 'plantuml-sequence',
            title,
            titlePath: grp.titlePath,
            groupByHeader: seqGroupHeader,
            ...(seqRefFields.length > 0 ? { referenceFields: seqRefFields } : {}),
            actors: actors.length > 0 ? actors : ['发起方'],
            distinctProcesses,
            sampleRecords: projectSampleRows(grp.rows, 18, seqRefFields, [seqGroupHeader, actorCol]),
            ...(seqCustomPrompt ? { customPrompt: seqCustomPrompt } : {}),
          },
          null,
          2,
        ),
        'utf8',
      );
      tasks.push({
        diagramId,
        kind: 'SEQUENCE',
        diagramSyntax: 'plantuml-sequence',
        title,
        titlePath: grp.titlePath,
        specFile: specRel,
      });
    }
  }

  const planMeta = {
    sourceExcelPath: table.resolvedExcelPath,
    sourceCosmicArtifactId: table.sourceCosmicArtifactId,
    sourceCosmicVersion: table.sourceCosmicVersion,
    totalTasks: tasks.length,
    tasks,
    plannedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(stateDir, 'pic_plan.json'), JSON.stringify(planMeta, null, 2), 'utf8');

  return planMeta;
}

export function picSaveDiagram(
  workspaceDir: string,
  params: {
    diagramId: string;
    kind: DiagramKind;
    title: string;
    diagramSyntax: DiagramSyntax;
    diagramCode: string;
    titlePath?: string[];
    feedback?: string;
  },
) {
  const { stateDir } = ensureDirs(workspaceDir);
  const check = validateDiagramCode(params.diagramSyntax, params.diagramCode);
  if (!check.valid) {
    return {
      status: 'FAIL' as const,
      diagramId: params.diagramId,
      errors: check.errors,
      warnings: check.warnings,
    };
  }

  const diagramsPath = path.join(stateDir, 'diagrams.json');
  const diagrams: DiagramItemRecord[] = fs.existsSync(diagramsPath)
    ? ((JSON.parse(fs.readFileSync(diagramsPath, 'utf8')) as { diagrams?: DiagramItemRecord[] }).diagrams ?? [])
    : [];

  const now = new Date().toISOString();
  const existingIdx = diagrams.findIndex((d) => d.diagramId === params.diagramId);

  if (existingIdx >= 0) {
    const prev = diagrams[existingIdx];
    const nextRev = prev.revisionNo + 1;
    prev.title = params.title || prev.title;
    prev.kind = params.kind || prev.kind;
    prev.diagramSyntax = params.diagramSyntax;
    prev.diagramCode = check.normalizedCode;
    if (params.titlePath) prev.titlePath = params.titlePath;
    prev.revisionNo = nextRev;
    prev.lastFeedback = params.feedback;
    prev.updatedAt = now;
    prev.revisions.push({
      revisionNo: nextRev,
      feedback: params.feedback,
      diagramSyntax: params.diagramSyntax,
      diagramCode: check.normalizedCode,
      createdAt: now,
    });
  } else {
    diagrams.push({
      diagramId: params.diagramId,
      kind: params.kind,
      sortOrder: diagrams.length + 1,
      title: params.title,
      titlePath: params.titlePath || [],
      diagramSyntax: params.diagramSyntax,
      diagramCode: check.normalizedCode,
      revisionNo: 1,
      lastFeedback: params.feedback,
      revisions: [
        {
          revisionNo: 1,
          feedback: params.feedback,
          diagramSyntax: params.diagramSyntax,
          diagramCode: check.normalizedCode,
          createdAt: now,
        },
      ],
      updatedAt: now,
    });
  }

  fs.writeFileSync(diagramsPath, JSON.stringify({ diagrams }, null, 2), 'utf8');
  return {
    status: 'PASS' as const,
    diagramId: params.diagramId,
    revisionNo: existingIdx >= 0 ? diagrams[existingIdx].revisionNo : 1,
    totalActiveDiagrams: diagrams.length,
  };
}

export function picQueryDiagrams(workspaceDir: string, params: { diagramId?: string; keyword?: string } = {}) {
  const diagramsPath = path.join(workspaceDir, 'state', 'diagrams.json');
  const diagrams: DiagramItemRecord[] = fs.existsSync(diagramsPath)
    ? ((JSON.parse(fs.readFileSync(diagramsPath, 'utf8')) as { diagrams?: DiagramItemRecord[] }).diagrams ?? [])
    : [];

  const kw = (params.keyword || '').trim().toLowerCase();
  const filtered = diagrams.filter((d) => {
    if (params.diagramId && d.diagramId !== params.diagramId) return false;
    if (kw && !`${d.diagramId} ${d.title} ${d.titlePath.join('/')}`.toLowerCase().includes(kw)) return false;
    return true;
  });

  return {
    totalMatched: filtered.length,
    diagrams: filtered,
  };
}

export async function picPublishBundle(
  workspaceDir: string,
  params: {
    embedIntoRequirementDoc?: boolean;
    architectureInsertMode?: 'TOP' | 'CHAPTER';
    architectureInsertTarget?: string;
    note?: string;
  } = {},
): Promise<{
  diagramArtifact: GeneratedArtifact;
  embeddedDocArtifact?: GeneratedArtifact;
}> {
  const { stateDir, outputsDir } = ensureDirs(workspaceDir);
  const diagramsPath = path.join(stateDir, 'diagrams.json');
  const diagrams: DiagramItemRecord[] = fs.existsSync(diagramsPath)
    ? ((JSON.parse(fs.readFileSync(diagramsPath, 'utf8')) as { diagrams?: DiagramItemRecord[] }).diagrams ?? [])
    : [];

  if (diagrams.length === 0) {
    throw new Error('当前工作区尚未保存任何已校验通过的图表，请先调用 pic_save_diagram');
  }

  const planPath = path.join(stateDir, 'pic_plan.json');
  const planMeta = fs.existsSync(planPath)
    ? (JSON.parse(fs.readFileSync(planPath, 'utf8')) as {
        sourceExcelPath?: string;
        sourceCosmicArtifactId?: string;
        sourceCosmicVersion?: number;
      })
    : {};

  const existingBundles = readArtifactsManifest(workspaceDir).filter((a) => a.artifactType === 'diagram-bundle');
  const version = existingBundles.length + 1;
  const ymd = formatLocalYmd();
  const baseName = extractCleanSourceBaseName(planMeta.sourceExcelPath, '架构与UML设计图集');
  let fileName = `${baseName}_${ymd}.html`;
  if (fs.existsSync(path.join(outputsDir, fileName))) {
    fileName = `${baseName}_${ymd}_v${version}.html`;
  }
  const outAbs = path.join(outputsDir, fileName);
  const outRel = `outputs/${fileName}`;

  // Build standalone offline interactive HTML gallery file so user can also download all diagrams in one file!
  const cardsHtml = diagrams
    .map((d) => {
      const kindBadge = d.kind === 'ARCHITECTURE' ? '功能架构图' : d.kind === 'SEQUENCE' ? '业务时序图' : '业务用例图';
      let visualHtml = '';
      if (d.diagramSyntax === 'html') {
        const escapedSrcdoc = d.diagramCode.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        visualHtml = `<iframe style="width:1280px;height:720px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;" sandbox="allow-same-origin" srcdoc="${escapedSrcdoc}"></iframe>`;
      } else {
        const rendered = renderDiagramToSvg(d.diagramSyntax, d.diagramCode);
        visualHtml = rendered ? rendered.svg : `<pre>${d.diagramCode}</pre>`;
      }
      return `<section style="background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px;margin-bottom:24px;box-shadow:0 2px 8px rgba(0,0,0,0.05);">
        <h2 style="margin:0 0 12px;font-size:18px;color:#1e3a8a;">[${kindBadge}] ${d.title} (v${d.revisionNo})</h2>
        <div style="overflow:auto;">${visualHtml}</div>
      </section>`;
    })
    .join('\n');

  const galleryHtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>SFPM 架构与 UML 设计图集 v${version}</title></head>
  <body style="margin:0;padding:28px;background:#f8fafc;font-family:-apple-system,'Microsoft YaHei',sans-serif;">
    <h1 style="color:#0f172a;margin-top:0;">SFPM 系统架构与 UML 设计图集（v${version}）</h1>
    ${cardsHtml}
  </body></html>`;

  fs.writeFileSync(outAbs, galleryHtml, 'utf8');

  const diagramArtifact: GeneratedArtifact = {
    id: `diag_v${version}_${Date.now().toString(36)}`,
    artifactType: 'diagram-bundle',
    fileName,
    relativePath: outRel,
    version,
    createdAt: new Date().toISOString(),
    note: params.note,
    lineage: {
      sourceExcelPath: planMeta.sourceExcelPath,
      sourceCosmicArtifactId: planMeta.sourceCosmicArtifactId,
      sourceCosmicVersion: planMeta.sourceCosmicVersion,
    },
    diagramStats: {
      totalDiagrams: diagrams.length,
      architectureCount: diagrams.filter((d) => d.kind === 'ARCHITECTURE').length,
      useCaseCount: diagrams.filter((d) => d.kind === 'USE_CASE').length,
      sequenceCount: diagrams.filter((d) => d.kind === 'SEQUENCE').length,
      sourceExcelName: formatCleanDisplayFileName(planMeta.sourceExcelPath || ''),
      items: diagrams.map((d) => ({
        diagramId: d.diagramId,
        kind: d.kind,
        title: d.title,
        titlePath: d.titlePath,
        diagramSyntax: d.diagramSyntax,
        diagramCode: d.diagramCode,
        revisionNo: d.revisionNo,
      })),
    },
  };

  appendArtifactManifest(workspaceDir, diagramArtifact);

  let embeddedDocArtifact: GeneratedArtifact | undefined;
  const hasPlannedReqDoc = fs.existsSync(path.join(stateDir, 'req_sections.json'));
  if (params.embedIntoRequirementDoc && hasPlannedReqDoc) {
    embeddedDocArtifact = await reqExportDocx(workspaceDir, {
      includeDiagrams: true,
      architectureInsertMode: params.architectureInsertMode || 'TOP',
      architectureInsertTarget: params.architectureInsertTarget,
      note: params.note || `已嵌入最新确认的 ${diagrams.length} 张架构/UML设计图`,
    });
  }

  return { diagramArtifact, embeddedDocArtifact };
}
