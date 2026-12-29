import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import XLSX from 'xlsx';
import {
  COSMIC_CORE_13_HEADERS,
  COSMIC_DEFAULT_INPUT_6_HEADERS,
  COSMIC_GENERATED_7_HEADERS,
  COSMIC_TEMPLATE_14_HEADERS,
  type CosmicBlueprint,
  type CosmicMoveType,
  type CosmicResultRow,
  type CosmicSourceRow,
  type CosmicStats,
  type GeneratedArtifact,
} from './types.js';

const CFP_HEADER_ALIASES = new Set([
  'cosmic功能点数',
  '送审cosmic功能点',
  'cosmic功能点',
  '功能点数',
  'cfp',
  '功能点',
]);

const HEADER_ALIAS_MAP: Record<string, string> = {
  修订标识: '修订标识',
  修订状态: '修订标识',
  变更标识: '修订标识',
  子系统: '子系统',
  系统名称: '子系统',
  所属子系统: '子系统',
  一级模块: '一级模块',
  一级功能: '一级模块',
  功能模块: '一级模块',
  二级模块: '二级模块',
  二级功能: '二级模块',
  子模块: '二级模块',
  三级模块: '三级模块',
  三级功能: '三级模块',
  功能项: '三级模块',
  功能用户: '功能用户',
  用户角色: '功能用户',
  功能用户需求: '功能用户需求',
  用户需求: '功能用户需求',
  需求描述: '功能用户需求',
  功能描述: '功能用户需求',
  触发条件: '触发条件',
  触发事件: '触发条件',
  功能过程: '功能过程',
  功能过程名称: '功能过程',
  子过程描述: '子过程描述',
  功能子过程描述: '子过程描述',
  子过程: '子过程描述',
  数据移动类型: '数据移动类型',
  移动类型: '数据移动类型',
  数据移动: '数据移动类型',
  数据组: '数据组',
  数据属性: '数据属性',
};

const VALID_MOVES = new Set<string>(['E', 'R', 'W', 'X']);

export function normalizeHeaderAlias(rawHeader: string): string {
  const cleaned = rawHeader.replace(/\s+/g, '').trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (CFP_HEADER_ALIASES.has(lower)) {
    return 'COSMIC功能点数';
  }
  if (HEADER_ALIAS_MAP[cleaned]) {
    return HEADER_ALIAS_MAP[cleaned];
  }
  if (cleaned.includes('触发')) return '触发条件';
  if (cleaned.includes('子过程')) return '子过程描述';
  if (cleaned.includes('移动类型')) return '数据移动类型';
  return rawHeader.trim();
}

export interface SheetColumnMeta {
  /** 1-based Excel column number */
  colNumber: number;
  /** 0-based Excel column index */
  colIndex0: number;
  rawHeader: string;
  canonicalHeader: string;
  nonEmptyCount: number;
  sampleValues: string[];
}

export interface ExcelInspectResult {
  excelPath: string;
  allSheets: string[];
  targetSheet: string;
  headerRowNumber: number;
  totalDataRows: number;
  skippedDirtyRowsCount: number;
  skippedDirtyRowsPreview: Array<{ excelRowNumber: number; reason: string; preview: string }>;
  columns: SheetColumnMeta[];
  defaultColumnsRule: string;
  isEmptyData: boolean;
  isLargeTable: boolean;
  isNonStandardHeaders: boolean;
  emptyDefaultInputCols: string[];
  existingCosmicOutput: {
    rowsWithGeneratedCols: number;
    rowsMissingGeneratedCols: number;
    isCompleteCosmicTable: boolean;
    isPartialCosmicTable: boolean;
  };
  attentionNotes: string[];
  requiresUserConfirmation: boolean;
  confirmationReasons: string[];
  recommendedStrategy: 'empty_blocked' | 'small_direct' | 'multi_agent_batched' | 'large_confirm_first';
  strategyReason: string;
}

export function validateUploadedExcelBuffer(
  buf: Buffer,
  ext: string,
): { ok: true; sheetNames: string[]; nonEmptyRowCount: number } | { ok: false; error: string } {
  if (!buf || buf.byteLength < 32) {
    return { ok: false, error: '上传的 Excel 文件为空或已损坏，请检查后重新上传' };
  }
  try {
    const wb = XLSX.read(buf, { type: 'buffer', cellDates: false });
    if (!wb.SheetNames || wb.SheetNames.length === 0) {
      return { ok: false, error: '该 Excel 文件不包含任何工作表（Sheet），请检查后重新上传' };
    }
    let maxNonEmptyRows = 0;
    for (const name of wb.SheetNames) {
      const sheet = wb.Sheets[name];
      if (!sheet || !sheet['!ref']) continue;
      const range = XLSX.utils.decode_range(sheet['!ref']);
      let rowsInSheet = 0;
      const scanEnd = Math.min(range.e.r, range.s.r + 300);
      for (let r = range.s.r; r <= scanEnd; r++) {
        let hasAny = false;
        for (let c = range.s.c; c <= Math.min(range.e.c, range.s.c + 40); c++) {
          const cell = sheet[XLSX.utils.encode_cell({ r, c })];
          if (cell && cell.v !== undefined && cell.v !== null && String(cell.v).trim() !== '') {
            hasAny = true;
            break;
          }
        }
        if (hasAny) {
          rowsInSheet++;
          if (rowsInSheet >= 2) break;
        }
      }
      if (rowsInSheet > maxNonEmptyRows) maxNonEmptyRows = rowsInSheet;
    }
    if (maxNonEmptyRows === 0) {
      return {
        ok: false,
        error: '上传的 Excel 文件为空表（所有工作表均无内容），请填入需求数据后重新上传',
      };
    }
    if (maxNonEmptyRows < 2) {
      return {
        ok: false,
        error: '上传的 Excel 文件仅有表头、没有有效数据行（0 行数据），请补充需求数据后重新上传',
      };
    }
    return { ok: true, sheetNames: wb.SheetNames, nonEmptyRowCount: maxNonEmptyRows };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isEncrypted =
      /password|encrypt|decrypt/i.test(msg) ||
      (ext === '.xlsx' &&
        buf.byteLength >= 8 &&
        buf[0] === 0xd0 &&
        buf[1] === 0xcf &&
        buf[2] === 0x11 &&
        buf[3] === 0xe0);
    if (isEncrypted) {
      return {
        ok: false,
        error: '该 Excel 文件已设置密码保护或加密，无法直接读取。请先在 Excel/WPS 中取消密码保护并「另存为 .xlsx」后重新上传',
      };
    }
    return {
      ok: false,
      error: '无法解析上传的 Excel 文件（文件可能已损坏或并非真实 Excel 格式），请用 Excel/WPS 打开后「另存为 .xlsx」再上传',
    };
  }
}

interface RawParsedSheet {
  allSheets: string[];
  sheetName: string;
  headerRowIdx0: number;
  columns: SheetColumnMeta[];
  dataRows: Array<{
    excelRowNumber: number;
    byColNumber: Record<number, string>;
  }>;
  skippedDirtyRows: Array<{
    excelRowNumber: number;
    reason: string;
    preview: string;
  }>;
}

const DIRTY_ROW_PREFIX_RE =
  /^(?:合\s*计|总\s*计|小\s*计|汇\s*总|总\s*功\s*能\s*点|备\s*注\s*[:：]?|说\s*明\s*[:：]?|填\s*写\s*说\s*明|填\s*表\s*说\s*明|审\s*核\s*人|制\s*表\s*人|制\s*表\s*日\s*期|示\s*例\s*[:：]?)/i;

function detectDirtySummaryRow(
  byColNumber: Record<number, string>,
  activeCols: Array<{ colNumber: number; canonicalHeader: string }>,
): string | null {
  const nonEmptyEntries = activeCols
    .map((c) => ({ col: c, val: (byColNumber[c.colNumber] || '').trim() }))
    .filter((e) => e.val !== '');
  if (nonEmptyEntries.length === 0) return '空行';

  const firstVal = nonEmptyEntries[0].val;
  if (DIRTY_ROW_PREFIX_RE.test(firstVal)) {
    return `命中汇总/备注/示例行关键词「${firstVal.slice(0, 16)}」`;
  }

  // Row where ONLY numeric total/CFP column is filled and all business text columns are blank
  if (
    nonEmptyEntries.length === 1 &&
    (/^\d+(\.\d+)?$/.test(firstVal) || nonEmptyEntries[0].col.canonicalHeader === 'COSMIC功能点数')
  ) {
    return `仅含孤立汇总数值「${firstVal}」，缺少业务需求内容`;
  }
  return null;
}

function ensureStateDirs(workspaceDir: string): {
  stateDir: string;
  batchesInDir: string;
  batchesOutDir: string;
  outputsDir: string;
} {
  const stateDir = path.join(workspaceDir, 'state');
  const batchesInDir = path.join(stateDir, 'batches_in');
  const batchesOutDir = path.join(stateDir, 'batches_out');
  const outputsDir = path.join(workspaceDir, 'outputs');
  fs.mkdirSync(batchesInDir, { recursive: true });
  fs.mkdirSync(batchesOutDir, { recursive: true });
  fs.mkdirSync(outputsDir, { recursive: true });
  return { stateDir, batchesInDir, batchesOutDir, outputsDir };
}

function resolveSafeWorkspacePath(workspaceDir: string, relOrAbs: string): string {
  const root = path.resolve(workspaceDir);
  const resolved = path.isAbsolute(relOrAbs) ? path.resolve(relOrAbs) : path.resolve(root, relOrAbs);
  if (!resolved.startsWith(root)) {
    throw new Error(`路径越界：仅允许访问当前会话工作区内的文件 (${relOrAbs})`);
  }
  return resolved;
}

function parseRawExcelSheet(absExcelPath: string, preferredSheet?: string): RawParsedSheet {
  if (!fs.existsSync(absExcelPath)) {
    throw new Error(`未找到 Excel 文件: ${absExcelPath}`);
  }
  const wb = XLSX.read(fs.readFileSync(absExcelPath), { type: 'buffer', cellDates: false });
  const allSheets = wb.SheetNames;
  const sheetName =
    (preferredSheet && allSheets.find((s) => s === preferredSheet)) ||
    allSheets.find((n) => n.replace(/\s+/g, '') === '功能点拆分表') ||
    allSheets.find((n) => n.includes('功能') || n.toLowerCase().includes('cosmic')) ||
    allSheets[0];

  const sheet = wb.Sheets[sheetName];
  if (!sheet || !sheet['!ref']) {
    return {
      allSheets,
      sheetName: sheetName || 'Sheet1',
      headerRowIdx0: 0,
      columns: [],
      dataRows: [],
      skippedDirtyRows: [],
    };
  }

  const range = XLSX.utils.decode_range(sheet['!ref']);
  const merges = sheet['!merges'] || [];

  const getRawCell = (r: number, c: number): string => {
    const cell = sheet[XLSX.utils.encode_cell({ r, c })];
    return cell && cell.v !== undefined && cell.v !== null ? String(cell.v).trim() : '';
  };

  const getMergedCell = (r: number, c: number): string => {
    const direct = getRawCell(r, c);
    if (direct !== '') return direct;
    for (const m of merges) {
      if (r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c) {
        return getRawCell(m.s.r, m.s.c);
      }
    }
    return '';
  };

  const MARKERS = new Set([
    '子系统',
    '一级模块',
    '二级模块',
    '三级模块',
    '功能用户',
    '功能用户需求',
    '触发条件',
    '功能过程',
    '子过程描述',
    '数据移动类型',
  ]);

  let headerRowIdx0 = range.s.r;
  let bestScore = -1;
  const maxScan = Math.min(range.e.r, range.s.r + 15);
  for (let r = range.s.r; r <= maxScan; r++) {
    let markerHits = 0;
    const nonEmpty = new Set<string>();
    for (let c = range.s.c; c <= range.e.c; c++) {
      const val = getRawCell(r, c);
      if (val) {
        nonEmpty.add(val);
        const norm = normalizeHeaderAlias(val);
        if (MARKERS.has(norm)) markerHits++;
      }
    }
    if (nonEmpty.size < 2) continue;
    const score = markerHits * 1000 + nonEmpty.size;
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx0 = r;
    }
  }

  const rawColumns: Array<{ colNumber: number; colIndex0: number; rawHeader: string; canonicalHeader: string }> = [];
  for (let c = range.s.c; c <= range.e.c; c++) {
    const rawH = getMergedCell(headerRowIdx0, c);
    const colNumber = c + 1;
    rawColumns.push({
      colNumber,
      colIndex0: c,
      rawHeader: rawH || `列${colNumber}`,
      canonicalHeader: rawH ? normalizeHeaderAlias(rawH) : `列${colNumber}`,
    });
  }

  // Trim trailing completely empty unnamed columns
  let lastMeaningfulIdx = rawColumns.length - 1;
  while (lastMeaningfulIdx >= 0) {
    const col = rawColumns[lastMeaningfulIdx];
    const hasHeader = Boolean(getRawCell(headerRowIdx0, col.colIndex0));
    if (hasHeader) break;
    let anyData = false;
    for (let r = headerRowIdx0 + 1; r <= Math.min(range.e.r, headerRowIdx0 + 100); r++) {
      if (getMergedCell(r, col.colIndex0)) {
        anyData = true;
        break;
      }
    }
    if (anyData) break;
    lastMeaningfulIdx--;
  }
  const activeCols = rawColumns.slice(0, Math.max(0, lastMeaningfulIdx + 1));

  const nonEmptyCounts = new Map<number, number>();
  const samples = new Map<number, string[]>();
  const dataRows: RawParsedSheet['dataRows'] = [];
  const skippedDirtyRows: RawParsedSheet['skippedDirtyRows'] = [];

  for (let r = headerRowIdx0 + 1; r <= range.e.r; r++) {
    const byColNumber: Record<number, string> = {};
    let rowHasValue = false;
    for (const col of activeCols) {
      const val = getMergedCell(r, col.colIndex0);
      byColNumber[col.colNumber] = val;
      if (val) rowHasValue = true;
    }
    if (!rowHasValue) continue;

    const dirtyReason = detectDirtySummaryRow(byColNumber, activeCols);
    if (dirtyReason) {
      const preview = activeCols
        .map((c) => byColNumber[c.colNumber])
        .filter(Boolean)
        .slice(0, 3)
        .join(' | ')
        .slice(0, 80);
      skippedDirtyRows.push({
        excelRowNumber: r + 1,
        reason: dirtyReason,
        preview,
      });
      continue;
    }

    for (const col of activeCols) {
      const val = byColNumber[col.colNumber];
      if (val) {
        nonEmptyCounts.set(col.colNumber, (nonEmptyCounts.get(col.colNumber) || 0) + 1);
        const list = samples.get(col.colNumber) || [];
        if (list.length < 2 && !list.includes(val.slice(0, 60))) {
          list.push(val.slice(0, 60));
          samples.set(col.colNumber, list);
        }
      }
    }
    dataRows.push({
      excelRowNumber: r + 1,
      byColNumber,
    });
  }

  const columns: SheetColumnMeta[] = activeCols.map((c) => ({
    ...c,
    nonEmptyCount: nonEmptyCounts.get(c.colNumber) || 0,
    sampleValues: samples.get(c.colNumber) || [],
  }));

  return {
    allSheets,
    sheetName,
    headerRowIdx0,
    columns,
    dataRows,
    skippedDirtyRows,
  };
}

export function inspectExcel(workspaceDir: string, excelPath: string, sheetName?: string): ExcelInspectResult {
  const absPath = resolveSafeWorkspacePath(workspaceDir, excelPath);
  const parsed = parseRawExcelSheet(absPath, sheetName);
  const relPath = path.relative(workspaceDir, absPath).replace(/\\/g, '/');

  const totalRows = parsed.dataRows.length;
  const isEmptyData = totalRows === 0;
  const isLargeTable = totalRows > 100;

  // Check standard header recognition
  const standardInputSet = new Set<string>(COSMIC_DEFAULT_INPUT_6_HEADERS);
  const matchedStandardCount = parsed.columns.filter((c) => standardInputSet.has(c.canonicalHeader)).length;
  const isNonStandardHeaders = matchedStandardCount < 3;

  // Check which default 2-7 columns are empty
  const { selectedColNumbers: defaultCols } = parseColumnSelector('2-7', parsed.columns);
  const emptyDefaultInputCols = defaultCols
    .map((n) => parsed.columns.find((c) => c.colNumber === n))
    .filter((c): c is SheetColumnMeta => Boolean(c && c.nonEmptyCount === 0))
    .map((c) => `第${c.colNumber}列(${c.rawHeader})`);

  // Detect existing COSMIC generated columns (cols 8-14: 功能过程 / 子过程描述 / 数据移动类型)
  const genColNums = parsed.columns
    .filter((c) => ['功能过程', '子过程描述', '数据移动类型', '数据组'].includes(c.canonicalHeader))
    .map((c) => c.colNumber);
  let rowsWithGeneratedCols = 0;
  let rowsMissingGeneratedCols = 0;
  for (const dr of parsed.dataRows) {
    const filledGen = genColNums.filter((cn) => Boolean((dr.byColNumber[cn] || '').trim())).length;
    if (filledGen >= 2) rowsWithGeneratedCols++;
    else rowsMissingGeneratedCols++;
  }
  const isCompleteCosmicTable = totalRows > 0 && rowsWithGeneratedCols === totalRows;
  const isPartialCosmicTable = rowsWithGeneratedCols > 0 && rowsMissingGeneratedCols > 0;

  const attentionNotes: string[] = [];
  if (isEmptyData) {
    attentionNotes.push('该 Sheet 仅有表头，未检测到任何有效数据行（0 行），请提醒用户补充数据或重新上传');
  }
  if (parsed.skippedDirtyRows.length > 0) {
    attentionNotes.push(`已自动识别并过滤 ${parsed.skippedDirtyRows.length} 行汇总/备注/示例脏行`);
  }
  if (emptyDefaultInputCols.length > 0 && !isEmptyData) {
    attentionNotes.push(
      `默认输入列(2-7列)中以下列全为空：${emptyDefaultInputCols.join('、')}。可询问用户是由 AI 根据已有列自动补全这些空列，还是保持留空仅生成 8-14 列`,
    );
  }
  if (isCompleteCosmicTable) {
    attentionNotes.push(
      `检测到表内全部 ${rowsWithGeneratedCols} 行已包含 COSMIC 拆分结果(功能过程/子过程/数据移动)，请询问用户是直接导入用于质检/局部修改/生成需求文档，还是全部清空重拆`,
    );
  } else if (isPartialCosmicTable) {
    attentionNotes.push(
      `检测到半成品表：已有 ${rowsWithGeneratedCols} 行包含 COSMIC 拆分，另有 ${rowsMissingGeneratedCols} 行为空。请询问用户是「保留已有拆分仅补拆空白行」，还是「全部重新生成」`,
    );
  }
  if (isNonStandardHeaders && !isEmptyData) {
    attentionNotes.push(
      `检测到非标准表头（仅匹配 ${matchedStandardCount} 个标准 COSMIC 输入列），建议先向用户展示识别到的列号与列名，确认选用哪些列生成`,
    );
  }
  if (isLargeTable) {
    attentionNotes.push(
      `数据量较大（共 ${totalRows} 行 > 100 行），建议先向用户确认是直接启动并发批量全量生成，还是先试跑前 15 行/前 2 个模块验证效果`,
    );
  }

  const confirmationReasons: string[] = [];
  if (isEmptyData) confirmationReasons.push('有效数据为 0 行（空模板）');
  if (isCompleteCosmicTable) confirmationReasons.push(`表内全部 ${rowsWithGeneratedCols} 行已有 8-14 列 COSMIC 拆分结果`);
  else if (isPartialCosmicTable)
    confirmationReasons.push(`半成品表（已有 ${rowsWithGeneratedCols} 行拆分结果，另有 ${rowsMissingGeneratedCols} 行为空）`);
  if (emptyDefaultInputCols.length > 0 && !isEmptyData)
    confirmationReasons.push(`默认输入列中存在全空列：${emptyDefaultInputCols.join('、')}`);
  if (isNonStandardHeaders && !isEmptyData) confirmationReasons.push('检测到非标准自定义表头');
  if (isLargeTable) confirmationReasons.push(`数据量较大（共 ${totalRows} 行 > 100 行）`);

  const requiresUserConfirmation = confirmationReasons.length > 0;

  let recommendedStrategy: ExcelInspectResult['recommendedStrategy'];
  let strategyReason: string;
  if (isEmptyData) {
    recommendedStrategy = 'empty_blocked';
    strategyReason =
      '【必须先停下询问用户，禁止直接开始生成】上传的 Excel 有效数据为 0 行，无法拆分，请立即调用 ui_present_options 提醒用户上传含有效需求行的 Excel';
  } else if (isLargeTable) {
    recommendedStrategy = 'large_confirm_first';
    strategyReason = `【必须先停下询问用户，禁止直接开始生成】检测到待确认项：${confirmationReasons.join('；')}。若用户尚未在消息中明确处理方式，请立即调用 ui_present_options 弹出选项卡片并结束本轮等待确认`;
  } else if (requiresUserConfirmation) {
    recommendedStrategy = totalRows <= 15 ? 'small_direct' : 'multi_agent_batched';
    strategyReason = `【必须先停下询问用户，禁止直接开始生成】检测到以下特殊情况：${confirmationReasons.join('；')}。除非用户已在本轮消息中明确指定处理方式，否则请务必先调用 ui_present_options 弹出选项卡片请用户确认，确认后再执行生成或导入！`;
  } else if (totalRows <= 15) {
    recommendedStrategy = 'small_direct';
    strategyReason = `有效数据行共 ${totalRows} 行（<=15 行，表头与 2-7 列完整），可直接单次拆解（或调用 cosmic_batch_generate）并校验导出`;
  } else {
    recommendedStrategy = 'multi_agent_batched';
    strategyReason = `有效数据行共 ${totalRows} 行（>15 行，表头与 2-7 列完整），可直接先派 cosmic-architect 建立全局蓝图，随后调用 cosmic_batch_generate 启动并发批量引擎一步完成全表生成与强校验`;
  }

  return {
    excelPath: relPath,
    allSheets: parsed.allSheets,
    targetSheet: parsed.sheetName,
    headerRowNumber: parsed.headerRowIdx0 + 1,
    totalDataRows: totalRows,
    skippedDirtyRowsCount: parsed.skippedDirtyRows.length,
    skippedDirtyRowsPreview: parsed.skippedDirtyRows.slice(0, 10),
    columns: parsed.columns,
    defaultColumnsRule: '默认取第 2-7 列（标准模板对应：子系统、一级模块、二级模块、三级模块、功能用户、功能用户需求）',
    isEmptyData,
    isLargeTable,
    isNonStandardHeaders,
    emptyDefaultInputCols,
    existingCosmicOutput: {
      rowsWithGeneratedCols,
      rowsMissingGeneratedCols,
      isCompleteCosmicTable,
      isPartialCosmicTable,
    },
    attentionNotes,
    requiresUserConfirmation,
    confirmationReasons,
    recommendedStrategy,
    strategyReason,
  };
}

export function parseColumnSelector(selector: string, columns: SheetColumnMeta[]): {
  selectedColNumbers: number[];
  note: string;
} {
  const trimmed = (selector || '2-7').trim();
  const isDefault2to7 = trimmed === '2-7' || trimmed === '2,7' || trimmed === 'default';

  if (isDefault2to7 && columns.length > 0) {
    const col1 = columns.find((c) => c.colNumber === 1);
    const col6 = columns.find((c) => c.colNumber === 6);
    const col7 = columns.find((c) => c.colNumber === 7);
    if (
      col1?.canonicalHeader === '子系统' &&
      col6?.canonicalHeader === '功能用户需求' &&
      (!col7 || (col7.canonicalHeader === '触发条件' && col7.nonEmptyCount === 0))
    ) {
      return {
        selectedColNumbers: [1, 2, 3, 4, 5, 6],
        note: '检测到该表未包含第1列「修订标识」，第 1~6 列即对应标准模板的第 2~7 列（子系统~功能用户需求），已自动对齐提取',
      };
    }
  }

  const nums = new Set<number>();
  for (const part of trimmed.split(/[,;，；\s]+/).filter(Boolean)) {
    if (part.includes('-') || part.includes('~')) {
      const [aStr, bStr] = part.split(/[-~]/);
      const a = Number(aStr);
      const b = Number(bStr);
      if (Number.isFinite(a) && Number.isFinite(b) && a >= 1 && b >= a) {
        for (let k = a; k <= b; k++) nums.add(k);
      }
    } else {
      const n = Number(part);
      if (Number.isFinite(n) && n >= 1) nums.add(n);
    }
  }

  const existing = new Set(columns.map((c) => c.colNumber));
  const selected = Array.from(nums)
    .filter((n) => existing.has(n))
    .sort((a, b) => a - b);

  if (selected.length === 0 && columns.length > 0) {
    const fallback = columns.slice(0, Math.min(6, columns.length)).map((c) => c.colNumber);
    return {
      selectedColNumbers: fallback,
      note: `指定列 ${trimmed} 超出表列数范围，已回退提取列 ${fallback.join(',')}`,
    };
  }

  return {
    selectedColNumbers: selected,
    note: `按列号 ${selected.join(',')} 提取输入字段`,
  };
}

export function extractInputRows(
  workspaceDir: string,
  params: {
    excelPath: string;
    sheetName?: string;
    columns?: string;
    deduplicate?: boolean;
    moduleFilterKeyword?: string;
    maxRowsLimit?: number;
  },
): {
  excelPath: string;
  sheetName: string;
  selectedColNumbers: number[];
  selectedHeaders: string[];
  note: string;
  rawRowCount: number;
  skippedDirtyRowsCount: number;
  totalInputRows: number;
  outlineSummary: {
    subsystemCount: number;
    moduleGroupCount: number;
    topModules: Array<{ modulePath: string; count: number }>;
    sampleUsers: string[];
  };
  sampleRows: CosmicSourceRow[];
} {
  const { stateDir } = ensureStateDirs(workspaceDir);
  // Clear any stale preserved partial-table rows when doing a fresh extract
  const preservedPath = path.join(stateDir, 'preserved_cosmic_rows.json');
  if (fs.existsSync(preservedPath)) fs.unlinkSync(preservedPath);

  const absPath = resolveSafeWorkspacePath(workspaceDir, params.excelPath);
  const relPath = path.relative(workspaceDir, absPath).replace(/\\/g, '/');
  const parsed = parseRawExcelSheet(absPath, params.sheetName);

  if (parsed.dataRows.length === 0) {
    throw new Error('该 Excel Sheet 有效数据为 0 行（仅有表头或全为空/汇总行），请提醒用户上传包含有效需求内容的 Excel');
  }

  const { selectedColNumbers, note } = parseColumnSelector(params.columns || '2-7', parsed.columns);
  const selectedMeta = selectedColNumbers
    .map((n) => parsed.columns.find((c) => c.colNumber === n)!)
    .filter(Boolean);

  // Build unique canonical field names for selected columns
  const usedNames = new Set<string>();
  const colToFieldName = new Map<number, string>();
  for (const meta of selectedMeta) {
    let fieldName = meta.canonicalHeader || meta.rawHeader || `列${meta.colNumber}`;
    if (usedNames.has(fieldName)) {
      fieldName = `${fieldName}_${meta.colNumber}`;
    }
    usedNames.add(fieldName);
    colToFieldName.set(meta.colNumber, fieldName);
  }
  const selectedHeaders = selectedMeta.map((m) => colToFieldName.get(m.colNumber)!);

  const dedup = params.deduplicate !== false;
  const modFilter = (params.moduleFilterKeyword || '').trim().toLowerCase();
  const maxLimit = params.maxRowsLimit && params.maxRowsLimit > 0 ? params.maxRowsLimit : Infinity;
  const seen = new Set<string>();
  const inputRows: CosmicSourceRow[] = [];

  for (const r of parsed.dataRows) {
    if (inputRows.length >= maxLimit) break;
    const data: Record<string, string> = {};
    const lockedFields: string[] = [];
    let anySelectedNonEmpty = false;

    for (const colNum of selectedColNumbers) {
      const field = colToFieldName.get(colNum)!;
      const val = (r.byColNumber[colNum] ?? '').trim();
      data[field] = val;
      if (val !== '') {
        anySelectedNonEmpty = true;
        lockedFields.push(field);
      }
    }
    if (!anySelectedNonEmpty) continue;

    if (modFilter) {
      const allStr = Object.values(data).join(' ').toLowerCase();
      if (!allStr.includes(modFilter)) continue;
    }

    if (dedup) {
      const sig = JSON.stringify(data);
      if (seen.has(sig)) continue;
      seen.add(sig);
    }

    inputRows.push({
      sequenceNumber: inputRows.length + 1,
      excelRowNumber: r.excelRowNumber,
      data,
      lockedFields,
    });
  }

  if (inputRows.length === 0) {
    throw new Error('按指定列/筛选条件提取后有效输入为 0 行，请检查所选列或筛选关键词');
  }

  // Build lightweight global outline
  const subsystems = new Set<string>();
  const moduleCounts = new Map<string, number>();
  const functionalUsers = new Set<string>();
  const moduleSamples = new Map<string, string[]>();

  for (const row of inputRows) {
    const sub = row.data['子系统'] || '';
    if (sub) subsystems.add(sub);
    const modParts = [sub, row.data['一级模块'], row.data['二级模块'], row.data['三级模块']]
      .map((s) => (s || '').trim())
      .filter(Boolean);
    const modPath = modParts.length > 0 ? modParts.join(' / ') : '默认模块';
    moduleCounts.set(modPath, (moduleCounts.get(modPath) || 0) + 1);

    const fu = (row.data['功能用户'] || '').trim();
    if (fu && functionalUsers.size < 25) functionalUsers.add(fu);

    const reqText = (row.data['功能用户需求'] || Object.values(row.data).filter(Boolean).pop() || '').trim();
    if (reqText) {
      const list = moduleSamples.get(modPath) || [];
      if (list.length < 3) {
        list.push(`#${row.sequenceNumber}: ${reqText.slice(0, 90)}`);
        moduleSamples.set(modPath, list);
      }
    }
  }

  const sortedModules = Array.from(moduleCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([modulePath, count]) => ({
      modulePath,
      count,
      sampleRequirements: moduleSamples.get(modulePath) || [],
    }));

  const outlinePayload = {
    sourceExcel: relPath,
    sheetName: parsed.sheetName,
    totalInputRows: inputRows.length,
    selectedColNumbers,
    selectedHeaders,
    subsystems: Array.from(subsystems),
    functionalUsers: Array.from(functionalUsers),
    moduleTree: sortedModules.slice(0, 120),
  };

  const sourceMeta = {
    excelPath: relPath,
    sheetName: parsed.sheetName,
    headerRowIdx0: parsed.headerRowIdx0,
    allColumns: parsed.columns,
    selectedColNumbers,
    selectedHeaders,
    colToFieldName: Object.fromEntries(colToFieldName.entries()),
    totalInputRows: inputRows.length,
    extractedAt: new Date().toISOString(),
  };

  fs.writeFileSync(path.join(stateDir, 'source_meta.json'), JSON.stringify(sourceMeta, null, 2), 'utf8');
  fs.writeFileSync(path.join(stateDir, 'input_rows.json'), JSON.stringify({ rows: inputRows }, null, 2), 'utf8');
  fs.writeFileSync(path.join(stateDir, 'outline.json'), JSON.stringify(outlinePayload, null, 2), 'utf8');

  return {
    excelPath: relPath,
    sheetName: parsed.sheetName,
    selectedColNumbers,
    selectedHeaders,
    note,
    rawRowCount: parsed.dataRows.length,
    skippedDirtyRowsCount: parsed.skippedDirtyRows.length,
    totalInputRows: inputRows.length,
    outlineSummary: {
      subsystemCount: subsystems.size,
      moduleGroupCount: sortedModules.length,
      topModules: sortedModules.slice(0, 15).map(({ modulePath, count }) => ({ modulePath, count })),
      sampleUsers: Array.from(functionalUsers).slice(0, 10),
    },
    sampleRows: inputRows.slice(0, 5),
  };
}

/**
 * 纯文本口述需求直接建表（无需上传 Excel 即可走完整 COSMIC / 需求文档 / 架构图闭环）
 */
export function createInputFromText(
  workspaceDir: string,
  params: {
    projectName: string;
    items: Array<{
      subsystem?: string;
      moduleL1: string;
      moduleL2?: string;
      moduleL3?: string;
      functionalUser: string;
      functionalUserRequirement: string;
    }>;
  },
) {
  const { stateDir } = ensureStateDirs(workspaceDir);
  const preservedPath = path.join(stateDir, 'preserved_cosmic_rows.json');
  if (fs.existsSync(preservedPath)) fs.unlinkSync(preservedPath);

  const inputRows: CosmicSourceRow[] = params.items.map((it, idx) => {
    const data: Record<string, string> = {
      子系统: (it.subsystem || params.projectName || '核心业务系统').trim(),
      一级模块: (it.moduleL1 || '核心功能').trim(),
      二级模块: (it.moduleL2 || it.moduleL1 || '核心子模块').trim(),
      三级模块: (it.moduleL3 || it.moduleL2 || it.moduleL1 || '业务功能项').trim(),
      功能用户: (it.functionalUser || '系统用户').trim(),
      功能用户需求: (it.functionalUserRequirement || '').trim(),
    };
    const lockedFields = Object.entries(data)
      .filter(([, v]) => v !== '')
      .map(([k]) => k);
    return {
      sequenceNumber: idx + 1,
      excelRowNumber: idx + 2,
      data,
      lockedFields,
    };
  });

  const outlinePayload = {
    sourceExcel: `${params.projectName || '纯文本需求'}.xlsx`,
    sheetName: '功能点拆分表',
    totalInputRows: inputRows.length,
    selectedColNumbers: [2, 3, 4, 5, 6, 7],
    selectedHeaders: [...COSMIC_DEFAULT_INPUT_6_HEADERS],
    subsystems: Array.from(new Set(inputRows.map((r) => r.data['子系统']))),
    functionalUsers: Array.from(new Set(inputRows.map((r) => r.data['功能用户']))),
    moduleTree: inputRows.map((r) => ({
      modulePath: [r.data['子系统'], r.data['一级模块'], r.data['二级模块'], r.data['三级模块']]
        .filter(Boolean)
        .join(' / '),
      count: 1,
      sampleRequirements: [`#${r.sequenceNumber}: ${r.data['功能用户需求']}`],
    })),
  };

  const sourceMeta = {
    excelPath: '',
    projectName: params.projectName || '纯文本需求评估',
    sheetName: '功能点拆分表',
    headerRowIdx0: 0,
    allColumns: [],
    selectedColNumbers: [2, 3, 4, 5, 6, 7],
    selectedHeaders: [...COSMIC_DEFAULT_INPUT_6_HEADERS],
    totalInputRows: inputRows.length,
    extractedAt: new Date().toISOString(),
  };

  fs.writeFileSync(path.join(stateDir, 'source_meta.json'), JSON.stringify(sourceMeta, null, 2), 'utf8');
  fs.writeFileSync(path.join(stateDir, 'input_rows.json'), JSON.stringify({ rows: inputRows }, null, 2), 'utf8');
  fs.writeFileSync(path.join(stateDir, 'outline.json'), JSON.stringify(outlinePayload, null, 2), 'utf8');

  return {
    projectName: sourceMeta.projectName,
    totalInputRows: inputRows.length,
    sampleRows: inputRows.slice(0, 5),
  };
}

/**
 * 导入已包含 COSMIC 拆分结果的完整表或半成品表：
 * - import_all: 直接导入全表用于质检、去重、局部修改或下游需求文档/架构图；
 * - extract_missing_only: 保留已有 8-14 列拆分行，仅把空白行提取进 input_rows.json 供补拆，保存/合并时自动合流。
 */
export function importExistingCosmicRows(
  workspaceDir: string,
  params: {
    excelPath: string;
    sheetName?: string;
    mode: 'import_all' | 'extract_missing_only';
  },
) {
  const { stateDir } = ensureStateDirs(workspaceDir);
  const absPath = resolveSafeWorkspacePath(workspaceDir, params.excelPath);
  const relPath = path.relative(workspaceDir, absPath).replace(/\\/g, '/');
  const parsed = parseRawExcelSheet(absPath, params.sheetName);

  const colByCanon = new Map<string, number>();
  for (const c of parsed.columns) {
    if (!colByCanon.has(c.canonicalHeader)) {
      colByCanon.set(c.canonicalHeader, c.colNumber);
    }
  }

  const getField = (dr: { byColNumber: Record<number, string> }, canon: string) => {
    const colNum = colByCanon.get(canon);
    return colNum ? (dr.byColNumber[colNum] || '').trim() : '';
  };

  const preservedRows: CosmicResultRow[] = [];
  const missingInputRows: CosmicSourceRow[] = [];
  const allInputRows: CosmicSourceRow[] = [];
  const seqByInputKey = new Map<string, number>();

  for (const dr of parsed.dataRows) {
    const inputData: Record<string, string> = {};
    const lockedFields: string[] = [];
    for (const h of COSMIC_DEFAULT_INPUT_6_HEADERS) {
      const val = getField(dr, h);
      inputData[h] = val;
      if (val) lockedFields.push(h);
    }
    const inputKey = JSON.stringify(inputData);
    let seq = seqByInputKey.get(inputKey);
    if (!seq) {
      seq = allInputRows.length + 1;
      seqByInputKey.set(inputKey, seq);
      allInputRows.push({
        sequenceNumber: seq,
        excelRowNumber: dr.excelRowNumber,
        data: inputData,
        lockedFields,
      });
    }

    const fp = getField(dr, '功能过程');
    const subDesc = getField(dr, '子过程描述');
    const move = getField(dr, '数据移动类型').toUpperCase();
    const hasExistingGen = Boolean((fp && subDesc) || (fp && move));

    if (hasExistingGen) {
      const fullData: Record<string, string> = {};
      for (const h of COSMIC_CORE_13_HEADERS) {
        fullData[h] = getField(dr, h);
      }
      if (!fullData['COSMIC功能点数']) fullData['COSMIC功能点数'] = '1';
      preservedRows.push({
        rowIndex: preservedRows.length + 1,
        sequenceNumber: seq,
        sort: 1,
        data: fullData,
      });
    } else if (params.mode === 'extract_missing_only') {
      if (!missingInputRows.some((m) => m.sequenceNumber === seq)) {
        missingInputRows.push({
          sequenceNumber: seq,
          excelRowNumber: dr.excelRowNumber,
          data: inputData,
          lockedFields,
        });
      }
    }
  }

  // Normalize sort numbers inside preservedRows
  const seqSort = new Map<number, number>();
  preservedRows.forEach((r, idx) => {
    r.rowIndex = idx + 1;
    const s = (seqSort.get(r.sequenceNumber) || 0) + 1;
    seqSort.set(r.sequenceNumber, s);
    r.sort = s;
  });

  const sourceMeta = {
    excelPath: relPath,
    sheetName: parsed.sheetName,
    headerRowIdx0: parsed.headerRowIdx0,
    allColumns: parsed.columns,
    selectedColNumbers: [2, 3, 4, 5, 6, 7],
    selectedHeaders: [...COSMIC_DEFAULT_INPUT_6_HEADERS],
    totalInputRows: allInputRows.length,
    extractedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(stateDir, 'source_meta.json'), JSON.stringify(sourceMeta, null, 2), 'utf8');

  if (params.mode === 'import_all') {
    fs.writeFileSync(path.join(stateDir, 'input_rows.json'), JSON.stringify({ rows: allInputRows }, null, 2), 'utf8');
    fs.writeFileSync(path.join(stateDir, 'cosmic_rows.json'), JSON.stringify({ rows: preservedRows }, null, 2), 'utf8');
    const preservedPath = path.join(stateDir, 'preserved_cosmic_rows.json');
    if (fs.existsSync(preservedPath)) fs.unlinkSync(preservedPath);
    updateGlossary(workspaceDir, preservedRows.map((r) => r.data['数据组']));
    return {
      mode: params.mode,
      importedResultRows: preservedRows.length,
      totalInputSequences: allInputRows.length,
      message: `已直接导入 ${preservedRows.length} 条已有 COSMIC 拆分记录，可直接执行质检、去重、局部修订或生成需求文档/架构图`,
    };
  }

  // extract_missing_only: store preservedRows aside and put only missing rows into input_rows.json for AI completion
  fs.writeFileSync(
    path.join(stateDir, 'preserved_cosmic_rows.json'),
    JSON.stringify({ rows: preservedRows, allInputRows }, null, 2),
    'utf8',
  );
  fs.writeFileSync(path.join(stateDir, 'input_rows.json'), JSON.stringify({ rows: missingInputRows }, null, 2), 'utf8');
  updateGlossary(workspaceDir, preservedRows.map((r) => r.data['数据组']));

  return {
    mode: params.mode,
    preservedExistingRows: preservedRows.length,
    missingSequencesToGenerate: missingInputRows.length,
    sampleMissingRows: missingInputRows.slice(0, 5),
    message: `已原样保留 ${preservedRows.length} 条已有拆分记录，并提取出 ${missingInputRows.length} 条空白需求待补拆（补拆保存/合并后将自动与已有记录按原顺序合流）`,
  };
}

export function loadInputRows(workspaceDir: string): CosmicSourceRow[] {
  const p = path.join(workspaceDir, 'state', 'input_rows.json');
  if (!fs.existsSync(p)) {
    throw new Error('尚未提取输入行，请先调用 excel_extract_rows');
  }
  const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { rows?: CosmicSourceRow[] };
  return Array.isArray(parsed.rows) ? parsed.rows : [];
}

export function saveBlueprint(
  workspaceDir: string,
  input: Omit<CosmicBlueprint, 'createdAt'>,
): { savedTo: string; dataGroupCount: number } {
  const { stateDir } = ensureStateDirs(workspaceDir);
  const payload: CosmicBlueprint = {
    domainSummary: input.domainSummary,
    functionalUsers: input.functionalUsers || [],
    standardDataGroups: input.standardDataGroups || [],
    granularityRules: input.granularityRules || [],
    createdAt: new Date().toISOString(),
  };
  const outPath = path.join(stateDir, 'blueprint.json');
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');

  // Seed glossary with standard data group names
  updateGlossary(
    workspaceDir,
    payload.standardDataGroups.map((g) => g.name),
  );

  return {
    savedTo: 'state/blueprint.json',
    dataGroupCount: payload.standardDataGroups.length,
  };
}

function updateGlossary(workspaceDir: string, newTerms: string[]): string[] {
  const { stateDir } = ensureStateDirs(workspaceDir);
  const glossaryPath = path.join(stateDir, 'glossary.json');
  let terms: string[] = [];
  if (fs.existsSync(glossaryPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(glossaryPath, 'utf8')) as { dataGroups?: string[] };
      if (Array.isArray(existing.dataGroups)) terms = existing.dataGroups;
    } catch {
      terms = [];
    }
  }
  const seen = new Set(terms);
  for (const raw of newTerms) {
    const t = (raw || '').trim();
    if (t && !seen.has(t) && terms.length < 500) {
      seen.add(t);
      terms.push(t);
    }
  }
  fs.writeFileSync(
    glossaryPath,
    JSON.stringify({ updatedAt: new Date().toISOString(), dataGroups: terms }, null, 2),
    'utf8',
  );
  return terms;
}

export function splitBatches(
  workspaceDir: string,
  params: { batchSize?: number; maxChars?: number } = {},
): {
  totalInputRows: number;
  totalBatches: number;
  batchSize: number;
  batches: Array<{
    batchId: string;
    modulePath: string;
    rowCount: number;
    sequenceRange: [number, number];
    inputFile: string;
  }>;
} {
  const { stateDir, batchesInDir, batchesOutDir } = ensureStateDirs(workspaceDir);
  const sourceRows = loadInputRows(workspaceDir);
  const limitRows = Math.max(2, Math.min(30, params.batchSize ?? 10));
  const limitChars = Math.max(1200, params.maxChars ?? 6000);

  for (const f of fs.readdirSync(batchesInDir)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(batchesInDir, f));
  }
  for (const f of fs.readdirSync(batchesOutDir)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(batchesOutDir, f));
  }

  // Group by (子系统, 一级模块, 二级模块) while keeping coherent module context
  const grouped = new Map<string, CosmicSourceRow[]>();
  for (const row of sourceRows) {
    const key =
      [row.data['子系统'], row.data['一级模块'], row.data['二级模块']]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join(' / ') || '默认模块';
    const arr = grouped.get(key) || [];
    arr.push(row);
    grouped.set(key, arr);
  }

  const rawChunks: Array<{ modules: string[]; rows: CosmicSourceRow[]; chars: number }> = [];
  for (const [modKey, rows] of grouped.entries()) {
    let cur: CosmicSourceRow[] = [];
    let curChars = 0;
    for (const r of rows) {
      const c = JSON.stringify(r.data).length;
      if (cur.length > 0 && (cur.length >= limitRows || curChars + c > limitChars)) {
        rawChunks.push({ modules: [modKey], rows: cur, chars: curChars });
        cur = [];
        curChars = 0;
      }
      cur.push(r);
      curChars += c;
    }
    if (cur.length > 0) {
      // Coalesce tiny adjacent modules under the same top-level prefix
      const prev = rawChunks[rawChunks.length - 1];
      const topPrefix = modKey.split(' / ').slice(0, 2).join(' / ');
      const prevPrefix = prev ? prev.modules[0].split(' / ').slice(0, 2).join(' / ') : '';
      if (
        prev &&
        topPrefix === prevPrefix &&
        prev.rows.length + cur.length <= limitRows &&
        prev.chars + curChars <= limitChars
      ) {
        if (!prev.modules.includes(modKey)) prev.modules.push(modKey);
        prev.rows.push(...cur);
        prev.chars += curChars;
      } else {
        rawChunks.push({ modules: [modKey], rows: cur, chars: curChars });
      }
    }
  }

  const pad = Math.max(2, String(rawChunks.length).length);
  const batches: Array<{
    batchId: string;
    modulePath: string;
    rowCount: number;
    sequenceRange: [number, number];
    inputFile: string;
  }> = [];

  rawChunks.forEach((chunk, idx) => {
    const batchId = `batch_${String(idx + 1).padStart(pad, '0')}`;
    const seqs = chunk.rows.map((r) => r.sequenceNumber);
    const modulePath = chunk.modules.join(' ; ');
    const relInput = `state/batches_in/${batchId}.json`;
    fs.writeFileSync(
      path.join(batchesInDir, `${batchId}.json`),
      JSON.stringify(
        {
          batchId,
          batchIndex: idx + 1,
          totalBatches: rawChunks.length,
          modulePath,
          rowCount: chunk.rows.length,
          sequenceNumbers: seqs,
          rows: chunk.rows,
        },
        null,
        2,
      ),
      'utf8',
    );
    batches.push({
      batchId,
      modulePath,
      rowCount: chunk.rows.length,
      sequenceRange: [Math.min(...seqs), Math.max(...seqs)],
      inputFile: relInput,
    });
  });

  const plan = {
    totalInputRows: sourceRows.length,
    totalBatches: batches.length,
    batchSize: limitRows,
    batches,
  };
  fs.writeFileSync(path.join(stateDir, 'batch_plan.json'), JSON.stringify(plan, null, 2), 'utf8');
  return plan;
}

export interface SubProcessInputItem {
  sequenceNumber: number;
  /** 可选补全空列：仅当源表对应列为空时生效；源表非空列始终 100% 锁死原文不可篡改 */
  subsystem?: string;
  moduleL1?: string;
  moduleL2?: string;
  moduleL3?: string;
  functionalUser?: string;
  functionalUserRequirement?: string;
  triggerCondition?: string;
  functionalProcess?: string;
  subProcessDesc?: string;
  dataMovementType?: string;
  dataGroup?: string;
  dataAttributes?: string;
  cfp?: string;
  data?: Record<string, string>;
}

function buildResultRowFromInputItem(
  item: SubProcessInputItem,
  sourceBySeq: Map<number, CosmicSourceRow>,
  sortInSeq: number,
  rowIndex: number,
): CosmicResultRow {
  const seq = Number(item.sequenceNumber);
  const src = sourceBySeq.get(seq);
  if (!src) {
    throw new Error(`无效的 sequenceNumber=${String(item.sequenceNumber)}，在源输入行中不存在该序号`);
  }

  const d = item.data || {};
  const moveRaw = String(item.dataMovementType ?? d['数据移动类型'] ?? '')
    .trim()
    .toUpperCase();
  const cfpRaw = String(item.cfp ?? d['COSMIC功能点数'] ?? '1').trim() || '1';

  const rowData: Record<string, string> = {};
  for (const h of COSMIC_CORE_13_HEADERS) {
    rowData[h] = '';
  }

  // Allow AI to optionally fill columns 2-7 when they were empty in the uploaded Excel
  rowData['子系统'] = String(item.subsystem ?? d['子系统'] ?? '').trim();
  rowData['一级模块'] = String(item.moduleL1 ?? d['一级模块'] ?? '').trim();
  rowData['二级模块'] = String(item.moduleL2 ?? d['二级模块'] ?? '').trim();
  rowData['三级模块'] = String(item.moduleL3 ?? d['三级模块'] ?? '').trim();
  rowData['功能用户'] = String(item.functionalUser ?? d['功能用户'] ?? '').trim();
  rowData['功能用户需求'] = String(item.functionalUserRequirement ?? d['功能用户需求'] ?? '').trim();

  // Inject generated columns 8-14
  rowData['触发条件'] = String(item.triggerCondition ?? d['触发条件'] ?? '').trim();
  rowData['功能过程'] = String(item.functionalProcess ?? d['功能过程'] ?? '').trim();
  rowData['子过程描述'] = String(item.subProcessDesc ?? d['子过程描述'] ?? '').trim();
  rowData['数据移动类型'] = moveRaw;
  rowData['数据组'] = String(item.dataGroup ?? d['数据组'] ?? '').trim();
  rowData['数据属性'] = String(item.dataAttributes ?? d['数据属性'] ?? '').trim();
  rowData['COSMIC功能点数'] = cfpRaw;

  // Deterministically overwrite ONLY non-empty locked customer columns (100% customer text lock, while allowing blank source columns to be AI-completed!)
  for (const [k, v] of Object.entries(src.data)) {
    if (v !== '') {
      rowData[k] = v;
    } else if (!(k in rowData)) {
      rowData[k] = '';
    }
  }

  return {
    rowIndex,
    sequenceNumber: seq,
    sort: sortInSeq,
    data: rowData,
  };
}

export function saveCosmicRows(
  workspaceDir: string,
  params: {
    batchId?: string;
    items: SubProcessInputItem[];
  },
): {
  savedTo: string;
  batchId?: string;
  rowCount: number;
  coveredSequences: number;
  expectedSequences: number;
  missingSequences: number[];
} {
  const { stateDir, batchesInDir, batchesOutDir } = ensureStateDirs(workspaceDir);
  let expectedRows: CosmicSourceRow[];
  if (params.batchId) {
    const batchInPath = path.join(batchesInDir, `${params.batchId}.json`);
    if (!fs.existsSync(batchInPath)) {
      throw new Error(`未找到批次输入文件 state/batches_in/${params.batchId}.json`);
    }
    const parsed = JSON.parse(fs.readFileSync(batchInPath, 'utf8')) as { rows: CosmicSourceRow[] };
    expectedRows = parsed.rows || [];
  } else {
    expectedRows = loadInputRows(workspaceDir);
  }

  const sourceBySeq = new Map<number, CosmicSourceRow>();
  for (const r of expectedRows) sourceBySeq.set(r.sequenceNumber, r);

  const sortCounters = new Map<number, number>();
  const built: CosmicResultRow[] = [];
  for (const item of params.items) {
    const seq = Number(item.sequenceNumber);
    const nextSort = (sortCounters.get(seq) || 0) + 1;
    sortCounters.set(seq, nextSort);
    built.push(buildResultRowFromInputItem(item, sourceBySeq, nextSort, built.length + 1));
  }

  // Sort deterministically by sequenceNumber then sort
  built.sort((a, b) => (a.sequenceNumber !== b.sequenceNumber ? a.sequenceNumber - b.sequenceNumber : a.sort - b.sort));
  built.forEach((r, idx) => {
    r.rowIndex = idx + 1;
  });

  const outRel = params.batchId ? `state/batches_out/${params.batchId}.json` : 'state/cosmic_rows.json';
  const outAbs = params.batchId
    ? path.join(batchesOutDir, `${params.batchId}.json`)
    : path.join(stateDir, 'cosmic_rows.json');

  let finalRowsToWrite = built;
  // If saving full table in partial-completion mode, automatically merge preserved existing rows!
  if (!params.batchId) {
    const preservedPath = path.join(stateDir, 'preserved_cosmic_rows.json');
    if (fs.existsSync(preservedPath)) {
      const pres = JSON.parse(fs.readFileSync(preservedPath, 'utf8')) as {
        rows?: CosmicResultRow[];
        allInputRows?: CosmicSourceRow[];
      };
      if (Array.isArray(pres.rows) && pres.rows.length > 0) {
        const combined = [...pres.rows, ...built];
        combined.sort((a, b) =>
          a.sequenceNumber !== b.sequenceNumber ? a.sequenceNumber - b.sequenceNumber : a.sort - b.sort,
        );
        const seqC = new Map<number, number>();
        combined.forEach((r, idx) => {
          r.rowIndex = idx + 1;
          const s = (seqC.get(r.sequenceNumber) || 0) + 1;
          seqC.set(r.sequenceNumber, s);
          r.sort = s;
        });
        finalRowsToWrite = combined;
        if (Array.isArray(pres.allInputRows) && pres.allInputRows.length > 0) {
          fs.writeFileSync(
            path.join(stateDir, 'input_rows.json'),
            JSON.stringify({ rows: pres.allInputRows }, null, 2),
            'utf8',
          );
        }
        fs.unlinkSync(preservedPath);
      }
    }
  }

  fs.writeFileSync(outAbs, JSON.stringify({ batchId: params.batchId, rows: finalRowsToWrite }, null, 2), 'utf8');
  updateGlossary(
    workspaceDir,
    finalRowsToWrite.map((r) => r.data['数据组']),
  );

  const covered = new Set(built.map((r) => r.sequenceNumber));
  const missingSequences = expectedRows.map((r) => r.sequenceNumber).filter((s) => !covered.has(s));

  return {
    savedTo: outRel,
    batchId: params.batchId,
    rowCount: finalRowsToWrite.length,
    coveredSequences: covered.size,
    expectedSequences: expectedRows.length,
    missingSequences,
  };
}

export function mergeBatches(workspaceDir: string): {
  savedTo: string;
  mergedBatchCount: number;
  expectedBatchCount: number;
  missingBatches: string[];
  totalOutputRows: number;
} {
  const { stateDir, batchesOutDir } = ensureStateDirs(workspaceDir);
  const planPath = path.join(stateDir, 'batch_plan.json');
  let expectedBatchIds: string[] = [];
  if (fs.existsSync(planPath)) {
    const plan = JSON.parse(fs.readFileSync(planPath, 'utf8')) as { batches?: Array<{ batchId: string }> };
    expectedBatchIds = (plan.batches || []).map((b) => b.batchId);
  } else {
    expectedBatchIds = fs
      .readdirSync(batchesOutDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
      .sort();
  }

  const missingBatches: string[] = [];
  const allRows: CosmicResultRow[] = [];

  for (const batchId of expectedBatchIds) {
    const p = path.join(batchesOutDir, `${batchId}.json`);
    if (!fs.existsSync(p)) {
      missingBatches.push(batchId);
      continue;
    }
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { rows?: CosmicResultRow[] };
    if (Array.isArray(parsed.rows)) {
      allRows.push(...parsed.rows);
    }
  }

  const preservedPath = path.join(stateDir, 'preserved_cosmic_rows.json');
  if (fs.existsSync(preservedPath)) {
    const pres = JSON.parse(fs.readFileSync(preservedPath, 'utf8')) as {
      rows?: CosmicResultRow[];
      allInputRows?: CosmicSourceRow[];
    };
    if (Array.isArray(pres.rows) && pres.rows.length > 0) {
      allRows.push(...pres.rows);
    }
    if (Array.isArray(pres.allInputRows) && pres.allInputRows.length > 0) {
      fs.writeFileSync(
        path.join(stateDir, 'input_rows.json'),
        JSON.stringify({ rows: pres.allInputRows }, null, 2),
        'utf8',
      );
    }
    fs.unlinkSync(preservedPath);
  }

  allRows.sort((a, b) => (a.sequenceNumber !== b.sequenceNumber ? a.sequenceNumber - b.sequenceNumber : a.sort - b.sort));
  const seqSort = new Map<number, number>();
  allRows.forEach((r, idx) => {
    r.rowIndex = idx + 1;
    const s = (seqSort.get(r.sequenceNumber) || 0) + 1;
    seqSort.set(r.sequenceNumber, s);
    r.sort = s;
  });

  fs.writeFileSync(path.join(stateDir, 'cosmic_rows.json'), JSON.stringify({ rows: allRows }, null, 2), 'utf8');
  updateGlossary(
    workspaceDir,
    allRows.map((r) => r.data['数据组']),
  );

  return {
    savedTo: 'state/cosmic_rows.json',
    mergedBatchCount: expectedBatchIds.length - missingBatches.length,
    expectedBatchCount: expectedBatchIds.length,
    missingBatches,
    totalOutputRows: allRows.length,
  };
}

export function loadCosmicRows(workspaceDir: string): CosmicResultRow[] {
  const p = path.join(workspaceDir, 'state', 'cosmic_rows.json');
  if (!fs.existsSync(p)) {
    throw new Error('当前尚未生成全表 COSMIC 结果（state/cosmic_rows.json 不存在）');
  }
  const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { rows?: CosmicResultRow[] };
  return Array.isArray(parsed.rows) ? parsed.rows : [];
}

export function validateCosmic(
  workspaceDir: string,
  params: { batchId?: string } = {},
): {
  status: 'PASS' | 'FAIL';
  scope: string;
  stats: CosmicStats;
  errors: string[];
  warnings: string[];
} {
  const { stateDir, batchesInDir, batchesOutDir } = ensureStateDirs(workspaceDir);
  let sourceRows: CosmicSourceRow[];
  let resultRows: CosmicResultRow[];
  const scope = params.batchId ? `batch:${params.batchId}` : 'full_table';

  if (params.batchId) {
    const inP = path.join(batchesInDir, `${params.batchId}.json`);
    const outP = path.join(batchesOutDir, `${params.batchId}.json`);
    if (!fs.existsSync(inP)) throw new Error(`批次输入不存在: ${params.batchId}`);
    if (!fs.existsSync(outP)) throw new Error(`批次输出不存在: ${params.batchId}，请先调用 cosmic_save_rows`);
    sourceRows = (JSON.parse(fs.readFileSync(inP, 'utf8')) as { rows: CosmicSourceRow[] }).rows || [];
    resultRows = (JSON.parse(fs.readFileSync(outP, 'utf8')) as { rows: CosmicResultRow[] }).rows || [];
  } else {
    sourceRows = loadInputRows(workspaceDir);
    resultRows = loadCosmicRows(workspaceDir);
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const sourceBySeq = new Map<number, CosmicSourceRow>();
  for (const s of sourceRows) sourceBySeq.set(s.sequenceNumber, s);

  const rowsBySeq = new Map<number, CosmicResultRow[]>();
  const moveCounts: Record<CosmicMoveType, number> = { E: 0, R: 0, W: 0, X: 0 };
  const processSet = new Set<string>();

  for (let i = 0; i < resultRows.length; i++) {
    const r = resultRows[i];
    const label = `行#${r.rowIndex ?? i + 1}(序号${r.sequenceNumber})`;
    const src = sourceBySeq.get(r.sequenceNumber);
    if (!src) {
      errors.push(`${label}: sequenceNumber=${r.sequenceNumber} 不在期望的输入序号范围内`);
      continue;
    }

    const list = rowsBySeq.get(r.sequenceNumber) || [];
    list.push(r);
    rowsBySeq.set(r.sequenceNumber, list);

    // 1. Check 100% locked customer columns
    for (const lockedField of src.lockedFields) {
      const expected = (src.data[lockedField] ?? '').trim();
      const actual = (r.data?.[lockedField] ?? '').trim();
      if (expected !== actual) {
        errors.push(`${label}: 锁定输入列「${lockedField}」被篡改（原文="${expected.slice(0, 30)}" vs 当前="${actual.slice(0, 30)}"）`);
      }
    }

    // 2. Check 7 generated COSMIC columns
    for (const genH of COSMIC_GENERATED_7_HEADERS) {
      const val = (r.data?.[genH] ?? '').trim();
      if (!val) {
        errors.push(`${label}: 生成列「${genH}」不能为空`);
      }
    }

    const move = (r.data?.['数据移动类型'] ?? '').trim().toUpperCase();
    if (!VALID_MOVES.has(move)) {
      errors.push(`${label}: 数据移动类型「${r.data?.['数据移动类型'] ?? ''}」非法，仅允许 E / R / W / X`);
    } else {
      moveCounts[move as CosmicMoveType]++;
    }

    const cfp = (r.data?.['COSMIC功能点数'] ?? '').trim();
    if (cfp !== '1') {
      errors.push(`${label}: COSMIC功能点数必须为 "1"，当前为 "${cfp}"`);
    }

    const fp = (r.data?.['功能过程'] ?? '').trim();
    if (fp) processSet.add(`${r.sequenceNumber}::${fp}`);
  }

  // 3. Check zero missing sequences + functional process integrity
  for (const src of sourceRows) {
    const seqRows = rowsBySeq.get(src.sequenceNumber) || [];
    if (seqRows.length === 0) {
      errors.push(`输入序号 #${src.sequenceNumber} 未产出任何 COSMIC 子过程记录（漏行）`);
      continue;
    }

    // Group by functional process within sequence
    const byProcess = new Map<string, CosmicResultRow[]>();
    for (const sr of seqRows) {
      const fp = (sr.data['功能过程'] || '未命名过程').trim();
      const arr = byProcess.get(fp) || [];
      arr.push(sr);
      byProcess.set(fp, arr);
    }

    for (const [fp, fpRows] of byProcess.entries()) {
      const moves = fpRows.map((x) => (x.data['数据移动类型'] || '').trim().toUpperCase());
      if (!moves.includes('E')) {
        errors.push(`序号 #${src.sequenceNumber} 功能过程「${fp}」缺少触发输入移动 E（每个功能过程至少含 1 个 E）`);
      }
      if (fpRows.length < 2) {
        errors.push(`序号 #${src.sequenceNumber} 功能过程「${fp}」仅包含 1 个子过程（标准 COSMIC 功能过程至少需 2 个数据移动，如 E+R/W/X）`);
      }

      const seenMoveGroup = new Set<string>();
      const seenMoveType = new Set<string>();
      for (const x of fpRows) {
        const moveUpper = (x.data['数据移动类型'] || '').trim().toUpperCase();
        if (moveUpper && seenMoveType.has(moveUpper)) {
          errors.push(
            `序号 #${src.sequenceNumber} 功能过程「${fp}」中数据移动类型「${moveUpper}」重复出现（同一功能过程内 E/R/W/X 每种类型最多只能出现 1 次）`,
          );
        }
        if (moveUpper) seenMoveType.add(moveUpper);

        const key = `${moveUpper}::${(x.data['数据组'] || '').trim()}::${(x.data['子过程描述'] || '').trim()}`;
        if (seenMoveGroup.has(key)) {
          errors.push(`序号 #${src.sequenceNumber} 功能过程「${fp}」内存在完全重复的子过程 (${key})`);
        }
        seenMoveGroup.add(key);

        const moveGroupPair = `${moveUpper}::${(x.data['数据组'] || '').trim()}`;
        if (seenMoveGroup.has(`PAIR::${moveGroupPair}`)) {
          warnings.push(`序号 #${src.sequenceNumber} 功能过程「${fp}」内对同一数据组重复执行了相同移动类型 (${moveGroupPair})`);
        }
        seenMoveGroup.add(`PAIR::${moveGroupPair}`);
      }
    }
  }

  const stats: CosmicStats = {
    inputRowCount: sourceRows.length,
    outputRowCount: resultRows.length,
    functionalProcessCount: processSet.size,
    totalCfp: resultRows.length,
    moveCounts,
    validationPassed: errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
  };

  const report = {
    status: errors.length === 0 ? ('PASS' as const) : ('FAIL' as const),
    scope,
    checkedAt: new Date().toISOString(),
    stats,
    errors: errors.slice(0, 60),
    totalErrors: errors.length,
    warnings: warnings.slice(0, 40),
  };

  if (!params.batchId) {
    fs.writeFileSync(path.join(stateDir, 'validation_report.json'), JSON.stringify(report, null, 2), 'utf8');
  }

  return {
    status: report.status,
    scope,
    stats,
    errors: report.errors,
    warnings: report.warnings,
  };
}

function diceSimilarity(a: string, b: string): number {
  const s1 = a.replace(/\s+/g, '').toLowerCase();
  const s2 = b.replace(/\s+/g, '').toLowerCase();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;
  const bigrams1 = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    bigrams1.set(bg, (bigrams1.get(bg) || 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const cnt = bigrams1.get(bg) || 0;
    if (cnt > 0) {
      intersection++;
      bigrams1.set(bg, cnt - 1);
    }
  }
  return (2 * intersection) / (s1.length - 1 + (s2.length - 1));
}

export function findDuplicates(
  workspaceDir: string,
  threshold = 0.76,
): {
  totalProcesses: number;
  duplicateProcessCandidates: Array<{
    similarity: number;
    processA: { sequenceNumber: number; functionalProcess: string; modulePath: string; requirement: string; rowIndices: number[] };
    processB: { sequenceNumber: number; functionalProcess: string; modulePath: string; requirement: string; rowIndices: number[] };
  }>;
  similarDataGroups: Array<{ groupA: string; groupB: string; similarity: number }>;
} {
  const rows = loadCosmicRows(workspaceDir);

  interface ProcSummary {
    sequenceNumber: number;
    functionalProcess: string;
    modulePath: string;
    requirement: string;
    rowIndices: number[];
  }

  const procMap = new Map<string, ProcSummary>();
  const dataGroupCounts = new Map<string, number>();

  for (const r of rows) {
    const fp = (r.data['功能过程'] || '').trim();
    const dg = (r.data['数据组'] || '').trim();
    if (dg) dataGroupCounts.set(dg, (dataGroupCounts.get(dg) || 0) + 1);
    if (!fp) continue;
    const key = `${r.sequenceNumber}::${fp}`;
    const existing = procMap.get(key);
    if (existing) {
      existing.rowIndices.push(r.rowIndex);
    } else {
      const modPath = [r.data['子系统'], r.data['一级模块'], r.data['二级模块'], r.data['三级模块']]
        .filter(Boolean)
        .join(' / ');
      procMap.set(key, {
        sequenceNumber: r.sequenceNumber,
        functionalProcess: fp,
        modulePath: modPath,
        requirement: (r.data['功能用户需求'] || '').slice(0, 100),
        rowIndices: [r.rowIndex],
      });
    }
  }

  const procs = Array.from(procMap.values());
  const duplicateProcessCandidates: ReturnType<typeof findDuplicates>['duplicateProcessCandidates'] = [];

  for (let i = 0; i < procs.length; i++) {
    for (let j = i + 1; j < procs.length; j++) {
      if (procs[i].sequenceNumber === procs[j].sequenceNumber) continue;
      const sim = diceSimilarity(procs[i].functionalProcess, procs[j].functionalProcess);
      if (sim >= threshold) {
        duplicateProcessCandidates.push({
          similarity: Number(sim.toFixed(3)),
          processA: procs[i],
          processB: procs[j],
        });
      }
      if (duplicateProcessCandidates.length >= 40) break;
    }
    if (duplicateProcessCandidates.length >= 40) break;
  }

  duplicateProcessCandidates.sort((a, b) => b.similarity - a.similarity);

  const dgList = Array.from(dataGroupCounts.keys());
  const similarDataGroups: Array<{ groupA: string; groupB: string; similarity: number }> = [];
  for (let i = 0; i < dgList.length; i++) {
    for (let j = i + 1; j < dgList.length; j++) {
      const sim = diceSimilarity(dgList[i], dgList[j]);
      if (sim >= 0.72 && sim < 1) {
        similarDataGroups.push({
          groupA: dgList[i],
          groupB: dgList[j],
          similarity: Number(sim.toFixed(3)),
        });
      }
      if (similarDataGroups.length >= 30) break;
    }
    if (similarDataGroups.length >= 30) break;
  }

  return {
    totalProcesses: procs.length,
    duplicateProcessCandidates,
    similarDataGroups,
  };
}

export function queryRows(
  workspaceDir: string,
  params: {
    sequenceNumbers?: number[];
    rowIndices?: number[];
    moduleKeyword?: string;
    keyword?: string;
    dataGroup?: string;
    limit?: number;
  },
): { totalMatched: number; returnedCount: number; rows: CosmicResultRow[] } {
  const rows = loadCosmicRows(workspaceDir);
  const seqSet = params.sequenceNumbers?.length ? new Set(params.sequenceNumbers) : null;
  const idxSet = params.rowIndices?.length ? new Set(params.rowIndices) : null;
  const modKw = (params.moduleKeyword || '').trim().toLowerCase();
  const kw = (params.keyword || '').trim().toLowerCase();
  const dgKw = (params.dataGroup || '').trim().toLowerCase();

  const matched = rows.filter((r) => {
    if (seqSet && !seqSet.has(r.sequenceNumber)) return false;
    if (idxSet && !idxSet.has(r.rowIndex)) return false;
    if (modKw) {
      const modStr = [r.data['子系统'], r.data['一级模块'], r.data['二级模块'], r.data['三级模块']]
        .join(' ')
        .toLowerCase();
      if (!modStr.includes(modKw)) return false;
    }
    if (dgKw && !(r.data['数据组'] || '').toLowerCase().includes(dgKw)) {
      return false;
    }
    if (kw) {
      const allText = Object.values(r.data).join(' ').toLowerCase();
      if (!allText.includes(kw)) return false;
    }
    return true;
  });

  const limit = Math.max(1, Math.min(200, params.limit ?? 50));
  return {
    totalMatched: matched.length,
    returnedCount: Math.min(limit, matched.length),
    rows: matched.slice(0, limit),
  };
}

export type CosmicPatchOperation =
  | {
      op: 'update_row';
      rowIndex: number;
      fields: Record<string, string>;
    }
  | {
      op: 'replace_sequence';
      sequenceNumber: number;
      subProcesses: Array<Omit<SubProcessInputItem, 'sequenceNumber'>>;
    }
  | {
      op: 'insert_after_row';
      afterRowIndex: number;
      subProcesses: Array<Omit<SubProcessInputItem, 'sequenceNumber'>>;
    }
  | {
      op: 'delete_rows';
      rowIndices: number[];
    }
  | {
      op: 'rename_datagroup';
      fromName: string;
      toName: string;
    };

export function patchCosmicRows(
  workspaceDir: string,
  operations: CosmicPatchOperation[],
  options: { allowEditSourceColumns?: boolean; allowDropSequence?: boolean } = {},
): {
  appliedCount: number;
  skippedNotes: string[];
  totalRowsAfter: number;
} {
  const { stateDir } = ensureStateDirs(workspaceDir);
  const sourceRows = loadInputRows(workspaceDir);
  const sourceBySeq = new Map<number, CosmicSourceRow>();
  for (const s of sourceRows) sourceBySeq.set(s.sequenceNumber, s);

  let rows = loadCosmicRows(workspaceDir);
  const skippedNotes: string[] = [];
  let appliedCount = 0;

  for (const action of operations) {
    if (action.op === 'update_row') {
      const target = rows.find((r) => r.rowIndex === action.rowIndex);
      if (!target) {
        skippedNotes.push(`未找到 rowIndex=${action.rowIndex}，跳过 update_row`);
        continue;
      }
      const src = sourceBySeq.get(target.sequenceNumber);
      const lockedSet = new Set(src?.lockedFields || []);
      for (const [rawK, rawV] of Object.entries(action.fields)) {
        const k = normalizeHeaderAlias(rawK) || rawK;
        if (lockedSet.has(k) && !options.allowEditSourceColumns) {
          skippedNotes.push(`行#${action.rowIndex} 字段「${k}」属于锁定的客户原文列，默认禁止修改已跳过`);
          continue;
        }
        target.data[k] = k === '数据移动类型' ? String(rawV).trim().toUpperCase() : String(rawV).trim();
      }
      appliedCount++;
    } else if (action.op === 'rename_datagroup') {
      const from = action.fromName.trim();
      const to = action.toName.trim();
      let changed = 0;
      for (const r of rows) {
        if ((r.data['数据组'] || '').trim() === from) {
          r.data['数据组'] = to;
          changed++;
        }
      }
      if (changed > 0) appliedCount++;
      else skippedNotes.push(`未找到数据组「${from}」`);
    } else if (action.op === 'replace_sequence') {
      const src = sourceBySeq.get(action.sequenceNumber);
      if (!src) {
        skippedNotes.push(`未找到 sequenceNumber=${action.sequenceNumber}`);
        continue;
      }
      if (!action.subProcesses.length) {
        skippedNotes.push(`sequenceNumber=${action.sequenceNumber} 替换列表为空，已拒绝`);
        continue;
      }
      const replacement = action.subProcesses.map((sp, i) =>
        buildResultRowFromInputItem({ ...sp, sequenceNumber: action.sequenceNumber }, sourceBySeq, i + 1, 0),
      );
      const firstIdx = rows.findIndex((r) => r.sequenceNumber === action.sequenceNumber);
      const filtered = rows.filter((r) => r.sequenceNumber !== action.sequenceNumber);
      if (firstIdx >= 0) {
        filtered.splice(firstIdx, 0, ...replacement);
      } else {
        filtered.push(...replacement);
      }
      rows = filtered;
      appliedCount++;
    } else if (action.op === 'insert_after_row') {
      const pos = rows.findIndex((r) => r.rowIndex === action.afterRowIndex);
      if (pos < 0) {
        skippedNotes.push(`未找到 afterRowIndex=${action.afterRowIndex}`);
        continue;
      }
      const anchor = rows[pos];
      const inserted = action.subProcesses.map((sp, i) =>
        buildResultRowFromInputItem({ ...sp, sequenceNumber: anchor.sequenceNumber }, sourceBySeq, i + 1, 0),
      );
      rows.splice(pos + 1, 0, ...inserted);
      appliedCount++;
    } else if (action.op === 'delete_rows') {
      const delSet = new Set(action.rowIndices);
      // Protect against deleting all rows of any sequenceNumber unless explicitly allowed
      if (!options.allowDropSequence) {
        const countBySeq = new Map<number, number>();
        const delBySeq = new Map<number, number>();
        for (const r of rows) {
          countBySeq.set(r.sequenceNumber, (countBySeq.get(r.sequenceNumber) || 0) + 1);
          if (delSet.has(r.rowIndex)) {
            delBySeq.set(r.sequenceNumber, (delBySeq.get(r.sequenceNumber) || 0) + 1);
          }
        }
        for (const [seq, delCnt] of delBySeq.entries()) {
          if (delCnt >= (countBySeq.get(seq) || 0)) {
            skippedNotes.push(`拒绝删空序号 #${seq} 的全部子过程行（已保留该序号记录）`);
            for (const r of rows) {
              if (r.sequenceNumber === seq) delSet.delete(r.rowIndex);
            }
          }
        }
      }
      const before = rows.length;
      rows = rows.filter((r) => !delSet.has(r.rowIndex));
      if (rows.length < before) appliedCount++;
    }
  }

  // Re-normalize sort & rowIndex
  const seqCounter = new Map<number, number>();
  rows.forEach((r, idx) => {
    r.rowIndex = idx + 1;
    const s = (seqCounter.get(r.sequenceNumber) || 0) + 1;
    seqCounter.set(r.sequenceNumber, s);
    r.sort = s;
  });

  fs.writeFileSync(path.join(stateDir, 'cosmic_rows.json'), JSON.stringify({ rows }, null, 2), 'utf8');
  updateGlossary(
    workspaceDir,
    rows.map((r) => r.data['数据组']),
  );

  return {
    appliedCount,
    skippedNotes,
    totalRowsAfter: rows.length,
  };
}

/** 计算纵向层级合并区间（与官方 ExcelResultRegionMerger 一致：左父列相同才允许右子列继续合并） */
function computeHierarchyMerges(
  dataMatrix: string[][],
  mergeColIndices0: number[],
  firstDataRow1Based: number,
): Array<{ startRow: number; endRow: number; col1Based: number }> {
  const merges: Array<{ startRow: number; endRow: number; col1Based: number }> = [];
  const rowCount = dataMatrix.length;
  if (rowCount <= 1) return merges;

  for (let mIdx = 0; mIdx < mergeColIndices0.length; mIdx++) {
    const c = mergeColIndices0[mIdx];
    let start = 0;
    while (start < rowCount) {
      const val = (dataMatrix[start][c] || '').trim();
      if (!val) {
        start++;
        continue;
      }
      let end = start;
      while (end + 1 < rowCount) {
        let sameHierarchy = true;
        for (let pIdx = 0; pIdx <= mIdx; pIdx++) {
          const pc = mergeColIndices0[pIdx];
          if ((dataMatrix[end + 1][pc] || '').trim() !== (dataMatrix[start][pc] || '').trim()) {
            sameHierarchy = false;
            break;
          }
        }
        if (!sameHierarchy) break;
        end++;
      }
      if (end > start) {
        merges.push({
          startRow: firstDataRow1Based + start,
          endRow: firstDataRow1Based + end,
          col1Based: c + 1,
        });
      }
      start = end + 1;
    }
  }
  return merges;
}

export async function exportCosmicExcel(
  workspaceDir: string,
  params: { note?: string } = {},
): Promise<GeneratedArtifact> {
  const { stateDir, outputsDir } = ensureStateDirs(workspaceDir);
  const rows = loadCosmicRows(workspaceDir);
  if (rows.length === 0) {
    throw new Error('当前结果行数为 0，无法导出 Excel');
  }
  const validation = validateCosmic(workspaceDir);

  const metaPath = path.join(stateDir, 'source_meta.json');
  const sourceMeta = fs.existsSync(metaPath)
    ? (JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
        excelPath?: string;
        sheetName?: string;
        headerRowIdx0?: number;
        allColumns?: SheetColumnMeta[];
      })
    : null;

  const manifestPath = path.join(stateDir, 'artifacts_manifest.json');
  const existingArtifacts: GeneratedArtifact[] = fs.existsSync(manifestPath)
    ? ((JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { artifacts?: GeneratedArtifact[] }).artifacts ?? [])
    : [];
  const version = existingArtifacts.length + 1;

  const formatYmd = (d = new Date()) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const ymd = formatYmd();

  const rawBaseName = sourceMeta?.excelPath
    ? path.basename(sourceMeta.excelPath, path.extname(sourceMeta.excelPath))
    : '功能点拆分结果';
  const cleanBase = rawBaseName
    .replace(/^COSMIC_/, '')
    .replace(/_v\d+$/i, '')
    .replace(/_\d{8}$/, '')
    .replace(/_(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,9}$/i, '')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_()（）\-\s]/g, '_')
    .trim() || '功能点拆分结果';

  let fileName = `${cleanBase}_${ymd}.xlsx`;
  if (fs.existsSync(path.join(outputsDir, fileName))) {
    fileName = `${cleanBase}_${ymd}_v${version}.xlsx`;
  }
  const outAbsPath = path.join(outputsDir, fileName);
  const outRelPath = `outputs/${fileName}`;

  const MERGE_TARGET_HEADERS = new Set([
    '子系统',
    '一级模块',
    '二级模块',
    '三级模块',
    '功能用户',
    '功能用户需求',
    '触发条件',
    '功能过程',
  ]);

  let wroteViaTemplate = false;
  const origAbs = sourceMeta?.excelPath ? resolveSafeWorkspacePath(workspaceDir, sourceMeta.excelPath) : '';

  if (origAbs && fs.existsSync(origAbs) && origAbs.toLowerCase().endsWith('.xlsx')) {
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(origAbs);
      const ws = (sourceMeta?.sheetName && wb.getWorksheet(sourceMeta.sheetName)) || wb.worksheets[0];

      // Determine template headers on header row
      const headerRow1Based = (sourceMeta?.headerRowIdx0 ?? 0) + 1;
      const headerRow = ws.getRow(headerRow1Based);
      const colCount = Math.max(headerRow.cellCount, COSMIC_TEMPLATE_14_HEADERS.length);

      const templateCols: Array<{ col1: number; rawHeader: string; canonicalHeader: string }> = [];
      let hasAllGenerated = false;
      const canonicalSeen = new Set<string>();

      for (let c = 1; c <= colCount; c++) {
        const rawText = String(headerRow.getCell(c).text || headerRow.getCell(c).value || '').trim();
        const canon = rawText ? normalizeHeaderAlias(rawText) : '';
        templateCols.push({ col1: c, rawHeader: rawText, canonicalHeader: canon });
        if (canon) canonicalSeen.add(canon);
      }

      hasAllGenerated = COSMIC_GENERATED_7_HEADERS.every((h) => canonicalSeen.has(h));

      // If uploaded sheet was only a 6/7-col input sheet missing generated headers, append standard generated headers on the header row
      if (!hasAllGenerated) {
        let appendCol = templateCols.filter((c) => c.rawHeader !== '').length + 1;
        for (const h of COSMIC_CORE_13_HEADERS) {
          if (!canonicalSeen.has(h)) {
            const cell = headerRow.getCell(appendCol);
            cell.value = h;
            if (appendCol > 1) {
              const refStyle = headerRow.getCell(Math.min(2, appendCol - 1)).style;
              if (refStyle) cell.style = JSON.parse(JSON.stringify(refStyle));
            }
            ws.getColumn(appendCol).width = Math.max(18, h.length * 2.5 + 4);
            templateCols.push({ col1: appendCol, rawHeader: h, canonicalHeader: h });
            canonicalSeen.add(h);
            appendCol++;
          }
        }
      }

      const activeCols = templateCols.filter((c) => c.rawHeader !== '');
      const firstDataRow1 = headerRow1Based + 1;

      // Capture template data row style before clearing
      const sampleDataRow = ws.getRow(firstDataRow1);
      const colStyles = new Map<number, Partial<ExcelJS.Style>>();
      const templateRowHeight = sampleDataRow.height;
      for (const col of activeCols) {
        const st = sampleDataRow.getCell(col.col1).style;
        colStyles.set(
          col.col1,
          st && Object.keys(st).length > 0
            ? JSON.parse(JSON.stringify(st))
            : {
                alignment: { vertical: 'middle', wrapText: true },
                border: {
                  top: { style: 'thin' },
                  left: { style: 'thin' },
                  bottom: { style: 'thin' },
                  right: { style: 'thin' },
                },
              },
        );
      }

      // Unmerge existing merged cells in the data region (below headerRow1Based)
      const worksheetAny = ws as any;
      if (worksheetAny._merges) {
        const existingMergeRefs = Object.keys(worksheetAny._merges);
        for (const ref of existingMergeRefs) {
          const model = worksheetAny._merges[ref]?.model;
          if (model && model.top > headerRow1Based) {
            try {
              ws.unMergeCells(ref);
            } catch {
              delete worksheetAny._merges[ref];
            }
          }
        }
      }

      // Clear ALL old data rows including trailing blank formatted ghost rows (ExcelJS _rows can hold thousands of empty rows)
      const internalRows: unknown[] | undefined = Array.isArray(worksheetAny._rows)
        ? worksheetAny._rows
        : undefined;
      const maxExistingRow = Math.max(ws.rowCount, internalRows ? internalRows.length : 0);
      if (maxExistingRow >= firstDataRow1) {
        ws.spliceRows(firstDataRow1, maxExistingRow - firstDataRow1 + 1);
      }
      if (internalRows && internalRows.length >= firstDataRow1) {
        internalRows.length = firstDataRow1 - 1;
      }

      // Write new COSMIC rows
      const maxCol1 = Math.max(...activeCols.map((c) => c.col1));
      const dataMatrix: string[][] = [];
      let assignedCfpCol = -1;
      for (const col of activeCols) {
        if (col.canonicalHeader === 'COSMIC功能点数') {
          assignedCfpCol = col.col1;
          break;
        }
      }

      rows.forEach((r, idx) => {
        const excelRow = ws.getRow(firstDataRow1 + idx);
        if (templateRowHeight) excelRow.height = templateRowHeight;
        const matrixRow = new Array<string>(maxCol1).fill('');

        for (const col of activeCols) {
          let val = '';
          if (col.canonicalHeader === 'COSMIC功能点数') {
            val = col.col1 === assignedCfpCol ? r.data['COSMIC功能点数'] || '1' : '';
          } else if (col.canonicalHeader === '序号') {
            val = String(idx + 1);
          } else if (col.canonicalHeader && col.canonicalHeader in r.data) {
            val = r.data[col.canonicalHeader] ?? '';
          } else if (col.rawHeader in r.data) {
            val = r.data[col.rawHeader] ?? '';
          }

          matrixRow[col.col1 - 1] = val;
          const cell = excelRow.getCell(col.col1);
          cell.value = val;
          const baseStyle = colStyles.get(col.col1);
          const isHierarchyCol = MERGE_TARGET_HEADERS.has(col.canonicalHeader);
          const isCenterMetricCol =
            col.canonicalHeader === '数据移动类型' || col.canonicalHeader === 'COSMIC功能点数';
          if (baseStyle) {
            cell.style = {
              ...JSON.parse(JSON.stringify(baseStyle)),
              alignment: {
                ...(baseStyle.alignment || {}),
                vertical: 'middle',
                ...(isHierarchyCol || isCenterMetricCol ? { horizontal: 'center' } : {}),
                wrapText: true,
              },
              border: {
                top: { style: 'thin' },
                left: { style: 'thin' },
                bottom: { style: 'thin' },
                right: { style: 'thin' },
              },
            };
          }
        }
        dataMatrix.push(matrixRow);
      });

      // Guarantee zero trailing blank ghost rows remain after writing exact output rows
      const expectedTotalRows = firstDataRow1 + rows.length - 1;
      if (internalRows && internalRows.length > expectedTotalRows) {
        internalRows.length = expectedTotalRows;
      }

      // Apply hierarchical vertical cell merges on 子系统 ~ 功能过程
      const mergeColIndices0 = activeCols
        .filter((c) => MERGE_TARGET_HEADERS.has(c.canonicalHeader))
        .map((c) => c.col1 - 1);

      const merges = computeHierarchyMerges(dataMatrix, mergeColIndices0, firstDataRow1);
      for (const m of merges) {
        try {
          ws.mergeCells(m.startRow, m.col1Based, m.endRow, m.col1Based);
        } catch {
          // Ignore overlapping merge edge cases
        }
      }

      await wb.xlsx.writeFile(outAbsPath);
      wroteViaTemplate = true;
    } catch {
      wroteViaTemplate = false;
    }
  }

  if (!wroteViaTemplate) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('功能点拆分表');
    const headers = [...COSMIC_TEMPLATE_14_HEADERS];
    const headerRow = ws.addRow(headers);
    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
    });

    const dataMatrix: string[][] = [];
    for (const r of rows) {
      const vals = headers.map((h) => (r.data[h] ?? '').trim());
      dataMatrix.push(vals);
      const er = ws.addRow(vals);
      er.eachCell({ includeEmpty: true }, (cell) => {
        cell.alignment = { vertical: 'middle', wrapText: true };
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' },
        };
      });
    }

    const colWidths = [10, 16, 20, 22, 24, 24, 34, 22, 24, 32, 14, 20, 30, 16];
    headers.forEach((_, i) => {
      ws.getColumn(i + 1).width = colWidths[i] || 18;
    });

    const mergeCols0 = [1, 2, 3, 4, 5, 6, 7, 8]; // 子系统(col2) ~ 功能过程(col9)
    const merges = computeHierarchyMerges(dataMatrix, mergeCols0, 2);
    for (const m of merges) {
      ws.mergeCells(m.startRow, m.col1Based, m.endRow, m.col1Based);
    }

    await wb.xlsx.writeFile(outAbsPath);
  }

  const artifact: GeneratedArtifact = {
    id: `art_v${version}_${Date.now().toString(36)}`,
    artifactType: 'cosmic-excel',
    fileName,
    relativePath: outRelPath,
    version,
    createdAt: new Date().toISOString(),
    stats: validation.stats,
    note: params.note,
  };

  existingArtifacts.push(artifact);
  fs.writeFileSync(manifestPath, JSON.stringify({ artifacts: existingArtifacts }, null, 2), 'utf8');
  return artifact;
}

export function previewArtifactRows(
  workspaceDir: string,
  relativeExcelPath: string,
  limit = 100,
): { sheetName: string; headers: string[]; totalRows: number; rows: Array<Record<string, string>> } {
  const abs = resolveSafeWorkspacePath(workspaceDir, relativeExcelPath);
  const parsed = parseRawExcelSheet(abs);
  const headers = parsed.columns.map((c) => c.rawHeader);
  const rows = parsed.dataRows.slice(0, limit).map((dr) => {
    const obj: Record<string, string> = {};
    for (const c of parsed.columns) {
      obj[c.rawHeader] = dr.byColNumber[c.colNumber] || '';
    }
    return obj;
  });
  return {
    sheetName: parsed.sheetName,
    headers,
    totalRows: parsed.dataRows.length,
    rows,
  };
}

export async function createOfficialSampleExcel(outPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('功能点拆分表');
  const headers = [...COSMIC_TEMPLATE_14_HEADERS];
  const hr = ws.addRow(headers);
  hr.height = 26;
  hr.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  const sampleData = [
    [
      '',
      '行业网关',
      '行业短信签名管理',
      '子端口登记与鉴权',
      'CMPP协议端口鉴权',
      '发起者：行业核心程序\n接收者：端口白名单鉴权模块',
      '核心程序向鉴权模块发起子端口白名单鉴权请求并返回鉴权结论',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ],
    [
      '',
      '行业网关',
      '行业短信签名管理',
      '子端口登记与鉴权',
      '子端口报备登记',
      '系统管理员',
      '管理员录入企业EC子端口签名登记信息，校验企业订购状态后保存登记记录',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ],
    [
      '',
      '行业网关',
      '签名状态采集监控',
      '签名开启状态查询',
      '按企业查询签名状态',
      '运维人员',
      '运维人员按EC编码与端口号分页查询短信签名开启状态与采集时间',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ],
  ];

  for (const row of sampleData) {
    ws.addRow(row);
  }
  headers.forEach((_, idx) => {
    ws.getColumn(idx + 1).width = idx >= 5 && idx <= 9 ? 30 : 18;
  });
  await wb.xlsx.writeFile(outPath);
}
