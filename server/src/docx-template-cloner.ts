import zlib from 'node:zlib';
import { buildZipBuffer } from './zip-builder.js';
import type { DiagramItemRecord, PlannedDocSection } from './types.js';

export interface RenderedDiagramPng {
  pngBuffer: Buffer;
  width: number;
  height: number;
}

export interface NativeTemplateDocxParams {
  templateBuffer: Buffer;
  sections: PlannedDocSection[];
  allDiagrams: DiagramItemRecord[];
  renderedMap: Map<string, RenderedDiagramPng>;
  documentTitle?: string;
  includeDocumentTitle: boolean;
  startHeadingLevel: number;
  autoNumberHeadings: boolean;
  architectureInsertMode: 'TOP' | 'CHAPTER';
  architectureInsertTarget?: string;
  fallbackHeadingStyles?: Record<
    number,
    { font?: string; asciiFont?: string; size?: number; color?: string; bold?: boolean }
  >;
}

export interface NativeTemplateDocxResult {
  buffer: Buffer;
  embeddedDiagramCount: number;
  totalWords: number;
}

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * 读取 ZIP / DOCX 包内全部文件条目（优先 Central Directory，兼容 data descriptor）。
 */
export function readZipEntriesAsBuffers(zipBuffer: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  try {
    let eocdOffset = -1;
    const minPos = Math.max(0, zipBuffer.length - 65557);
    for (let i = zipBuffer.length - 22; i >= minPos; i--) {
      if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }

    if (eocdOffset >= 0) {
      const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
      let cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
      for (let i = 0; i < totalEntries && cdOffset + 46 <= zipBuffer.length; i++) {
        if (zipBuffer.readUInt32LE(cdOffset) !== 0x02014b50) break;
        const compression = zipBuffer.readUInt16LE(cdOffset + 10);
        const compressedSize = zipBuffer.readUInt32LE(cdOffset + 20);
        const nameLen = zipBuffer.readUInt16LE(cdOffset + 28);
        const extraLen = zipBuffer.readUInt16LE(cdOffset + 30);
        const commentLen = zipBuffer.readUInt16LE(cdOffset + 32);
        const localHeaderOffset = zipBuffer.readUInt32LE(cdOffset + 42);
        const entryName = zipBuffer.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);
        cdOffset += 46 + nameLen + extraLen + commentLen;

        if (!entryName || entryName.endsWith('/')) continue;
        if (localHeaderOffset + 30 > zipBuffer.length) continue;
        if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
        const lNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
        const lExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd > zipBuffer.length) continue;
        const slice = zipBuffer.subarray(dataStart, dataEnd);
        const raw =
          compression === 8
            ? zlib.inflateRawSync(slice)
            : compression === 0
              ? Buffer.from(slice)
              : null;
        if (raw !== null) out.set(entryName, raw);
      }
      if (out.size > 0) return out;
    }

    // Fallback: sequential Local File Header scan
    let offset = 0;
    while (offset + 30 <= zipBuffer.length) {
      if (zipBuffer.readUInt32LE(offset) !== 0x04034b50) break;
      const compression = zipBuffer.readUInt16LE(offset + 8);
      const compressedSize = zipBuffer.readUInt32LE(offset + 18);
      const nameLen = zipBuffer.readUInt16LE(offset + 26);
      const extraLen = zipBuffer.readUInt16LE(offset + 28);
      const entryName = zipBuffer.toString('utf8', offset + 30, offset + 30 + nameLen);
      const dataStart = offset + 30 + nameLen + extraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > zipBuffer.length) break;
      if (entryName && !entryName.endsWith('/')) {
        const slice = zipBuffer.subarray(dataStart, dataEnd);
        const raw =
          compression === 8
            ? zlib.inflateRawSync(slice)
            : compression === 0
              ? Buffer.from(slice)
              : null;
        if (raw !== null) out.set(entryName, raw);
      }
      offset = dataEnd;
    }
  } catch {
    // Ignore malformed zip
  }
  return out;
}

/**
 * 修复 docx 库生成的 word/styles.xml 缺失 <w:outlineLvl> 的缺陷，
 * 确保 Word / WPS 导航窗格和自动目录 100% 正常识别 1-5 级标题大纲。
 */
export function ensureDocxHeadingOutlineLevels(docxBuffer: Buffer): Buffer {
  const entries = readZipEntriesAsBuffers(docxBuffer);
  const stylesBuf = entries.get('word/styles.xml');
  if (!stylesBuf) return docxBuffer;

  let stylesXml = stylesBuf.toString('utf8');
  let modified = false;

  for (let lvl = 1; lvl <= 5; lvl++) {
    const outlineVal = lvl - 1;
    const styleRegex = new RegExp(
      `(<w:style\\b[^>]*\\bw:styleId="Heading${lvl}"[^>]*>)([\\s\\S]*?)(<\\/w:style>)`,
      'i',
    );
    stylesXml = stylesXml.replace(styleRegex, (full, openTag: string, inner: string, closeTag: string) => {
      if (/<w:outlineLvl\b/i.test(inner)) return full;
      modified = true;
      if (/<w:pPr\b[^>]*\/>/i.test(inner)) {
        return openTag + inner.replace(/<w:pPr\b[^>]*\/>/i, `<w:pPr><w:outlineLvl w:val="${outlineVal}"/></w:pPr>`) + closeTag;
      }
      if (/<w:pPr\b[^>]*>/i.test(inner)) {
        return openTag + inner.replace(/<w:pPr\b[^>]*>/i, (m) => `${m}<w:outlineLvl w:val="${outlineVal}"/>`) + closeTag;
      }
      return `${openTag}${inner}<w:pPr><w:outlineLvl w:val="${outlineVal}"/></w:pPr>${closeTag}`;
    });
  }

  if (!modified) return docxBuffer;
  entries.set('word/styles.xml', Buffer.from(stylesXml, 'utf8'));
  return buildZipBuffer(Array.from(entries.entries()).map(([name, data]) => ({ name, data })));
}

interface DiscoveredTemplateStyleIds {
  normalStyleId: string;
  titleStyleId?: string;
  headingStyleIds: Record<number, string>;
}

function discoverTemplateStyleIds(stylesXml: string): DiscoveredTemplateStyleIds {
  let normalStyleId = '';
  let titleStyleId: string | undefined;
  const headingStyleIds: Record<number, string> = {};

  const styleBlocks = stylesXml.match(/<w:style\b[^>]*>[\s\S]*?<\/w:style>/g) || [];
  for (const blk of styleBlocks) {
    const type = blk.match(/\bw:type="([^"]+)"/i)?.[1]?.toLowerCase() || '';
    if (type !== 'paragraph') continue;
    const styleId = blk.match(/\bw:styleId="([^"]+)"/i)?.[1] || '';
    if (!styleId) continue;
    const isDefault = /\bw:default="1"/i.test(blk);
    const nameVal = (blk.match(/<w:name\b[^>]*\bw:val="([^"]+)"/i)?.[1] || '').trim();
    const nameLow = nameVal.toLowerCase();
    const outlineMatch = blk.match(/<w:outlineLvl\b[^>]*\bw:val="(\d+)"/i);
    const outlineLvl = outlineMatch ? Number(outlineMatch[1]) : undefined;

    if (isDefault || nameLow === 'normal' || styleId.toLowerCase() === 'normal') {
      if (!normalStyleId || isDefault) normalStyleId = styleId;
    }
    if (nameLow === 'title' || nameVal === '标题' || styleId.toLowerCase() === 'title') {
      if (!titleStyleId) titleStyleId = styleId;
    }

    let hLvl: number | undefined;
    const nameHeadingM = nameLow.match(/^heading\s*([1-5])$/) || nameVal.match(/^标题\s*([1-5])$/);
    if (nameHeadingM) {
      hLvl = Number(nameHeadingM[1]);
    } else if (outlineLvl !== undefined && outlineLvl >= 0 && outlineLvl <= 4) {
      hLvl = outlineLvl + 1;
    } else {
      const idM = styleId.match(/^(?:Heading|heading|标题)\s*([1-5])$/) || styleId.match(/^([1-5])$/);
      if (idM) hLvl = Number(idM[1]);
    }

    if (hLvl !== undefined && hLvl >= 1 && hLvl <= 5 && !headingStyleIds[hLvl]) {
      headingStyleIds[hLvl] = styleId;
    }
  }

  return {
    normalStyleId: normalStyleId || 'Normal',
    titleStyleId,
    headingStyleIds,
  };
}

function makeParagraphXml(
  text: string,
  opts: {
    styleId?: string;
    outlineLvl?: number;
    bold?: boolean;
    keepNext?: boolean;
    align?: 'left' | 'center' | 'right';
    spaceBefore?: number;
    spaceAfter?: number;
    font?: string;
    sizeHalfPt?: number;
    color?: string;
  } = {},
): string {
  const pPrParts: string[] = [];
  if (opts.styleId) pPrParts.push(`<w:pStyle w:val="${escapeXml(opts.styleId)}"/>`);
  if (opts.outlineLvl !== undefined) pPrParts.push(`<w:outlineLvl w:val="${opts.outlineLvl}"/>`);
  if (opts.keepNext) pPrParts.push('<w:keepNext/>');
  if (opts.spaceBefore !== undefined || opts.spaceAfter !== undefined) {
    const attrs: string[] = [];
    if (opts.spaceBefore !== undefined) attrs.push(`w:before="${opts.spaceBefore}"`);
    if (opts.spaceAfter !== undefined) attrs.push(`w:after="${opts.spaceAfter}"`);
    pPrParts.push(`<w:spacing ${attrs.join(' ')}/>`);
  }
  if (opts.align) pPrParts.push(`<w:jc w:val="${opts.align}"/>`);

  const rPrParts: string[] = [];
  if (opts.font) {
    const f = escapeXml(opts.font);
    rPrParts.push(`<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}" w:cs="${f}"/>`);
  }
  if (opts.bold) rPrParts.push('<w:b/><w:bCs/>');
  if (opts.color) rPrParts.push(`<w:color w:val="${escapeXml(opts.color)}"/>`);
  if (opts.sizeHalfPt) rPrParts.push(`<w:sz w:val="${opts.sizeHalfPt}"/><w:szCs w:val="${opts.sizeHalfPt}"/>`);

  const pPr = pPrParts.length > 0 ? `<w:pPr>${pPrParts.join('')}</w:pPr>` : '';
  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function makeImageParagraphXml(rId: string, docPrId: number, widthPx: number, heightPx: number): string {
  // Fit nicely inside standard A4 printable area (~14.8 cm width x ~18.5 cm height)
  const maxW = 540;
  const maxH = 660;
  const ratio = heightPx / Math.max(1, widthPx);
  let drawW = maxW;
  let drawH = Math.round(drawW * ratio);
  if (drawH > maxH) {
    drawH = maxH;
    drawW = Math.round(drawH / Math.max(0.01, ratio));
  }
  drawW = Math.max(160, drawW);
  drawH = Math.max(100, drawH);

  // 1 CSS px (96dpi) = 9525 EMU
  const cx = Math.round(drawW * 9525);
  const cy = Math.round(drawH * 9525);

  return (
    `<w:p>` +
    `<w:pPr><w:spacing w:before="60" w:after="160"/><w:jc w:val="center"/></w:pPr>` +
    `<w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="Diagram ${docPrId}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="sfpm_img_${docPrId}.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${escapeXml(rId)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>` +
    `</wp:inline></w:drawing></w:r></w:p>`
  );
}

function makeTableXml(cols: string[], dedupRows: Array<Record<string, string>>, normalStyleId: string): string {
  const weightForCol = (col: string): number => {
    if (col === '数据移动类型' || col === 'COSMIC功能点数') return 8;
    if (col === '数据组' || col === '功能用户') return 14;
    if (col === '触发条件' || col === '功能过程') return 16;
    return 22;
  };
  const weights = cols.map(weightForCol);
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  // OOXML pct width: 5000 = 100%
  const pct5000 = weights.map((w) => Math.max(350, Math.round((w / totalW) * 5000)));

  const tblPr =
    `<w:tblPr>` +
    `<w:tblW w:w="5000" w:type="pct"/>` +
    `<w:tblBorders>` +
    `<w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>` +
    `<w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>` +
    `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>` +
    `<w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>` +
    `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>` +
    `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>` +
    `</w:tblBorders>` +
    `<w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar>` +
    `</w:tblPr>`;

  const headerCells = cols
    .map(
      (col, ci) =>
        `<w:tc><w:tcPr><w:tcW w:w="${pct5000[ci]}" w:type="pct"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/></w:tcPr>` +
        makeParagraphXml(col, { styleId: normalStyleId, bold: true, sizeHalfPt: 18 }) +
        `</w:tc>`,
    )
    .join('');

  const bodyRows = dedupRows
    .map((r, rIdx) => {
      const shd = rIdx % 2 === 1 ? '<w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/>' : '';
      const cells = cols
        .map(
          (col, ci) =>
            `<w:tc><w:tcPr><w:tcW w:w="${pct5000[ci]}" w:type="pct"/>${shd}</w:tcPr>` +
            makeParagraphXml(String(r[col] ?? ''), { styleId: normalStyleId, sizeHalfPt: 18 }) +
            `</w:tc>`,
        )
        .join('');
      return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells}</w:tr>`;
    })
    .join('');

  return `<w:tbl>${tblPr}<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${headerCells}</w:tr>${bodyRows}</w:tbl>`;
}

/**
 * 基于用户上传的 Word (.docx) 模板原包直接克隆生成文档（与原 Java POI 方式同原理）：
 * - 100% 零损耗保留模板 styles.xml（含 outlineLvl 大纲层级）、theme1.xml 主题字体、页眉页脚、页边距、自动编号；
 * - 章节内严格遵循「标题 → 【功能描述】 → 本章图表（【功能架构图】/【用例图】/【时序图】） → 【功能过程】」紧凑排版；
 * - 支持自由配置起始标题级别（如 H1/H2/H3）、是否自动拼数字编号、是否生成顶部 Title。
 */
export function buildDocxFromNativeTemplate(params: NativeTemplateDocxParams): NativeTemplateDocxResult | null {
  const entries = readZipEntriesAsBuffers(params.templateBuffer);
  const docBuf = entries.get('word/document.xml');
  const stylesBuf = entries.get('word/styles.xml');
  if (!docBuf || !stylesBuf) return null;

  const origDocXml = docBuf.toString('utf8');
  let stylesXml = stylesBuf.toString('utf8');
  const styleIds = discoverTemplateStyleIds(stylesXml);

  // If the uploaded template defined some heading levels only via direct paragraph formatting (missing from styles.xml),
  // synthesize clean native <w:style> entries in styles.xml with proper <w:outlineLvl> so Word outline & style inheritance stay 100% complete!
  if (params.fallbackHeadingStyles) {
    const extraStyles: string[] = [];
    for (let lvl = 1; lvl <= 5; lvl++) {
      if (styleIds.headingStyleIds[lvl]) continue;
      const fb = params.fallbackHeadingStyles[lvl];
      if (!fb) continue;
      const newId = `Heading${lvl}`;
      const rPr: string[] = [];
      if (fb.font) {
        const ea = escapeXml(fb.font);
        const asc = escapeXml(fb.asciiFont || fb.font);
        rPr.push(`<w:rFonts w:ascii="${asc}" w:hAnsi="${asc}" w:eastAsia="${ea}" w:cs="${ea}"/>`);
      }
      if (fb.bold !== false) rPr.push('<w:b/><w:bCs/>');
      if (fb.size) rPr.push(`<w:sz w:val="${fb.size}"/><w:szCs w:val="${fb.size}"/>`);
      rPr.push(`<w:color w:val="${escapeXml(fb.color || '000000')}"/>`);
      extraStyles.push(
        `<w:style w:type="paragraph" w:styleId="${newId}">` +
          `<w:name w:val="heading ${lvl}"/>` +
          `<w:basedOn w:val="${escapeXml(styleIds.normalStyleId)}"/>` +
          `<w:pPr><w:outlineLvl w:val="${lvl - 1}"/></w:pPr>` +
          `<w:rPr>${rPr.join('')}</w:rPr>` +
          `</w:style>`,
      );
      styleIds.headingStyleIds[lvl] = newId;
    }
    if (extraStyles.length > 0 && /<\/w:styles>/i.test(stylesXml)) {
      stylesXml = stylesXml.replace(/<\/w:styles>/i, `${extraStyles.join('')}</w:styles>`);
      entries.set('word/styles.xml', Buffer.from(stylesXml, 'utf8'));
    }
  }

  // Extract <w:document ...> open tag and preserve existing <w:sectPr>
  const docOpenMatch = origDocXml.match(/<w:document\b[^>]*>/i);
  if (!docOpenMatch) return null;
  let docOpenTag = docOpenMatch[0];
  const requiredNs: Array<[string, string]> = [
    ['xmlns:r', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'],
    ['xmlns:wp', 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'],
    ['xmlns:a', 'http://schemas.openxmlformats.org/drawingml/2006/main'],
    ['xmlns:pic', 'http://schemas.openxmlformats.org/drawingml/2006/picture'],
  ];
  for (const [attr, uri] of requiredNs) {
    if (!new RegExp(`\\b${attr}=`, 'i').test(docOpenTag)) {
      docOpenTag = docOpenTag.replace(/>$/, ` ${attr}="${uri}">`);
    }
  }

  const sectPrMatch = origDocXml.match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>(?=\s*<\/w:body>)/i);
  const sectPrXml = sectPrMatch ? sectPrMatch[0] : '';

  const bodyParts: string[] = [];
  const addedImageRels: Array<{ rId: string; target: string }> = [];
  let imgCounter = 0;
  let embeddedDiagramCount = 0;
  let totalWords = 0;
  const usedDiagramIds = new Set<string>();

  const startOffset = Math.max(0, Math.min(2, Math.floor((params.startHeadingLevel || 1) - 1)));
  const resolveHeadingStyleId = (secLevel: number): string => {
    const mappedLvl = Math.max(1, Math.min(5, secLevel + startOffset));
    return (
      styleIds.headingStyleIds[mappedLvl] ||
      styleIds.headingStyleIds[Math.min(mappedLvl, 4)] ||
      styleIds.headingStyleIds[1] ||
      styleIds.normalStyleId
    );
  };

  if (params.includeDocumentTitle && params.documentTitle?.trim()) {
    bodyParts.push(
      makeParagraphXml(params.documentTitle.trim(), {
        styleId: styleIds.titleStyleId || styleIds.headingStyleIds[1] || styleIds.normalStyleId,
        align: 'center',
        spaceAfter: 240,
      }),
    );
  }

  const pushDiagramBlock = (d: DiagramItemRecord) => {
    const label = d.kind === 'ARCHITECTURE' ? '【功能架构图】' : d.kind === 'SEQUENCE' ? '【时序图】' : '【用例图】';
    bodyParts.push(
      makeParagraphXml(label, {
        styleId: styleIds.normalStyleId,
        keepNext: true,
        spaceBefore: 80,
        spaceAfter: 40,
      }),
    );
    const shot = params.renderedMap.get(d.diagramId);
    if (shot) {
      imgCounter++;
      const rId = `rIdSfpmImg${imgCounter}`;
      const mediaFile = `sfpm_img_${imgCounter}.png`;
      entries.set(`word/media/${mediaFile}`, shot.pngBuffer);
      addedImageRels.push({ rId, target: `media/${mediaFile}` });
      bodyParts.push(makeImageParagraphXml(rId, 1000 + imgCounter, shot.width, shot.height));
      embeddedDiagramCount++;
    } else {
      bodyParts.push(
        makeParagraphXml(d.diagramCode, {
          styleId: styleIds.normalStyleId,
          font: 'Consolas',
          sizeHalfPt: 16,
          color: '334155',
          spaceAfter: 140,
        }),
      );
    }
    usedDiagramIds.add(d.diagramId);
  };

  const archMode = params.architectureInsertMode || 'TOP';
  const archTarget = (params.architectureInsertTarget || '').trim();
  const hasMatchingArchTarget =
    Boolean(archTarget) &&
    params.sections.some(
      (s) =>
        s.sectionId === archTarget ||
        s.title === archTarget ||
        `${s.numberLabel} ${s.title}` === archTarget ||
        s.titlePath.join('/') === archTarget,
    );

  // Top architecture diagrams: clean 【功能架构图】 directly at document top (no fake Heading 1)
  if (archMode === 'TOP' && !hasMatchingArchTarget) {
    const archDiags = params.allDiagrams.filter((d) => d.kind === 'ARCHITECTURE');
    for (const d of archDiags) pushDiagramBlock(d);
  }

  const DIAGRAM_KIND_ORDER: Record<DiagramItemRecord['kind'], number> = {
    ARCHITECTURE: 0,
    USE_CASE: 1,
    SEQUENCE: 2,
  };

  for (const sec of params.sections) {
    const mappedLvl = Math.max(1, Math.min(5, sec.level + startOffset));
    const hasExactHeadingStyle = Boolean(styleIds.headingStyleIds[mappedLvl]);
    const headingText = params.autoNumberHeadings ? `${sec.numberLabel} ${sec.title}` : sec.title;
    bodyParts.push(
      makeParagraphXml(headingText, {
        styleId: resolveHeadingStyleId(sec.level),
        ...(hasExactHeadingStyle ? {} : { outlineLvl: mappedLvl - 1, color: '000000', bold: true }),
        keepNext: true,
      }),
    );

    // 1) 【功能描述】 body prose right below heading (matches Java & user-confirmed order)
    if (sec.content) {
      totalWords += sec.content.length;
      for (const para of sec.content.replace(/\r\n/g, '\n').split('\n')) {
        if (!para.trim()) continue;
        bodyParts.push(makeParagraphXml(para.trim(), { styleId: styleIds.normalStyleId }));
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
    const chapterDiagrams = params.allDiagrams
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
          bodyParts.push(
            makeParagraphXml(`【${colName}】：`, {
              styleId: styleIds.normalStyleId,
              keepNext: true,
              spaceBefore: 60,
              spaceAfter: 40,
            }),
          );
          uniqueVals.forEach((val, idx) => {
            bodyParts.push(makeParagraphXml(`${idx + 1}) ${val}`, { styleId: styleIds.normalStyleId }));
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
        bodyParts.push(makeTableXml(cols, dedupRows, styleIds.normalStyleId));
      }
    }
  }

  // Append any remaining unmatched diagrams at the end so zero diagrams are ever lost
  const remainingDiags = params.allDiagrams.filter((d) => !usedDiagramIds.has(d.diagramId));
  for (const d of remainingDiags) {
    pushDiagramBlock(d);
  }

  const newDocXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `${docOpenTag}<w:body>${bodyParts.join('')}${sectPrXml}</w:body></w:document>`;
  entries.set('word/document.xml', Buffer.from(newDocXml, 'utf8'));

  // Update word/_rels/document.xml.rels & [Content_Types].xml if images were added
  if (addedImageRels.length > 0) {
    const relsKey = 'word/_rels/document.xml.rels';
    let relsXml =
      entries.get(relsKey)?.toString('utf8') ||
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    const relTags = addedImageRels
      .map(
        (r) =>
          `<Relationship Id="${escapeXml(r.rId)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${escapeXml(r.target)}"/>`,
      )
      .join('');
    relsXml = relsXml.replace(/<\/Relationships>/i, `${relTags}</Relationships>`);
    entries.set(relsKey, Buffer.from(relsXml, 'utf8'));

    const ctKey = '[Content_Types].xml';
    let ctXml = entries.get(ctKey)?.toString('utf8') || '';
    if (ctXml && !/Extension="png"/i.test(ctXml)) {
      ctXml = ctXml.replace(/<\/Types>/i, `<Default Extension="png" ContentType="image/png"/></Types>`);
      entries.set(ctKey, Buffer.from(ctXml, 'utf8'));
    }
  }

  const outBuffer = buildZipBuffer(Array.from(entries.entries()).map(([name, data]) => ({ name, data })));
  return { buffer: outBuffer, embeddedDiagramCount, totalWords };
}
