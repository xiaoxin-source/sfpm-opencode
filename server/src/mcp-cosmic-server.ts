#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  createInputFromText,
  exportCosmicExcel,
  extractInputRows,
  findDuplicates,
  importExistingCosmicRows,
  inspectExcel,
  mergeBatches,
  patchCosmicRows,
  queryRows,
  saveBlueprint,
  saveCosmicRows,
  splitBatches,
  validateCosmic,
} from './cosmic-engine.js';
import { batchGenerateCosmic } from './cosmic-batch.js';
import { batchGenerateDiagrams } from './diagram-batch.js';
import { batchGenerateReqSections } from './reqdoc-batch.js';
import {
  picPlanTasks,
  picPublishBundle,
  picQueryDiagrams,
  picSaveDiagram,
  presentUserOptions,
  reqExportDocx,
  reqInspectAndRecommend,
  reqPlanSections,
  reqQuerySections,
  reqSaveBlueprint,
  reqSaveSections,
  reqValidate,
  workspaceListAssets,
} from './reqdoc-picture-engine.js';

const workspaceDir = process.env.SFPM_WORKSPACE_DIR || process.cwd();

const server = new McpServer({
  name: 'sfpm-suite',
  version: '2.0.0',
});

function jsonTextResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorTextResult(err: unknown) {
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(
          {
            error: err instanceof Error ? err.message : String(err),
          },
          null,
          2,
        ),
      },
    ],
  };
}

// ==================== A. 全局工作区资产盘点与交互确认卡片 ====================

server.tool(
  'workspace_list_assets',
  '盘点当前会话工作区内的所有文件资产：已上传的 Excel、已上传的 Word 模板(.docx)、已生成的各版本 COSMIC 结果表（标注最新版 latestCosmicExcel）、已生成的需求规格说明书(.docx)、已生成的架构图/UML图，以及上下游版本过期联动提醒 staleDownstreamWarnings。在执行需求文档、架构图或跨阶段接力前请务必先调用此工具！',
  {},
  async () => {
    try {
      return jsonTextResult(workspaceListAssets(workspaceDir));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'ui_present_options',
  '向前端对话气泡推送一张「免打字可点击快捷确认卡片」（非阻塞，调用后立即返回）。适用场景：1) 提醒用户上传缺失的 Excel 或 Word 模板；2) 询问用户是基于当前会话已生成的 COSMIC Excel 还是重新上传新表；3) 向用户展示智能推荐的需求文档字段/模式或架构图配置，供用户一键确认或切换。',
  {
    title: z
      .string()
      .describe(
        '确认卡片标题，如 "请确认需求文档生成数据源与配置"、"请配置要生成的架构图与 UML 图表" 或 "请补充上传文件"。注意：当 includeDiagramConfigForm 为 true 时，标题必须保持中立，严禁包含任何具体预估张数（如“共 XX 张”）。',
      ),
    description: z
      .string()
      .optional()
      .describe(
        '卡片简要提示说明。注意：当 includeDiagramConfigForm 为 true 时，严禁提前替用户假设切图层级或写出具体预计/已规划张数（前端表单底部会随用户勾选实时动态显示预估张数）。',
      ),
    options: z
      .array(
        z.object({
          label: z.string().describe('按钮上显示的简短文字'),
          description: z.string().optional().describe('按钮副标题或说明'),
          action: z
            .enum(['send-reply', 'upload-excel', 'upload-docx', 'attach-sample-docx'])
            .optional()
            .default('send-reply')
            .describe(
              '按钮动作：send-reply=直接代表用户发送 replyText；upload-excel=唤起上传 Excel 文件框；upload-docx=唤起上传 Word 模板框；attach-sample-docx=一键载入系统标准 Word 模板',
            ),
          replyText: z
            .string()
            .optional()
            .describe('当 action 为 send-reply 时，用户点击按钮后自动发送给你的指令内容'),
          primary: z.boolean().optional().describe('是否高亮为主推荐按钮'),
        }),
      )
      .min(1)
      .max(6),
    includeReqDocConfigForm: z
      .boolean()
      .optional()
      .default(false)
      .describe('当与用户确认需求规格说明书参数时设为 true：后端自动基于真实 Excel 表头向前端气泡渲染可视化点选表单（各级标题映射、各级独立启动生成开关、摘要参考列、展示列与字数）'),
    includeDiagramConfigForm: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        '当与用户确认系统架构图/用例图/时序图参数时设为 true：后端自动基于真实 Excel 表头与文档状态向前端气泡渲染可视化画图配置表单（图种复选、架构风格、切图层级、角色列、最大张数、是否嵌入 Word，表单底部实时计算预估张数）',
      ),
    excelPath: z
      .string()
      .optional()
      .describe('配合 includeReqDocConfigForm 或 includeDiagramConfigForm 使用，传 "latest_cosmic" 或上传的 Excel 路径'),
  },
  async (args) => {
    try {
      const result = presentUserOptions(workspaceDir, args);
      if (result.card.diagramForm) {
        // Avoid echoing per-column counts or full section list back to the LLM so it never prematurely computes static diagram counts in chat prose.
        const {
          groupCountByHeader: _ignoredCounts,
          requirementDocSections: _ignoredSections,
          ...lightDiagramForm
        } = result.card.diagramForm;
        return jsonTextResult({
          ...result,
          card: {
            ...result.card,
            diagramForm: lightDiagramForm,
          },
        });
      }
      return jsonTextResult(result);
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

// ==================== B. COSMIC 功能点生成与多轮局部修订 ====================

server.tool(
  'excel_inspect',
  '探查工作区内的 Excel 文件：列出所有 Sheet、表头行号、每列的 1-based 列号/列名/非空行数/示例值、总行数及推荐编排策略。',
  {
    excelPath: z.string().describe('相对于工作区的 Excel 路径，如 "uploads/xxx.xlsx" 或 "outputs/COSMIC_xxx_v1.xlsx"'),
    sheetName: z.string().optional().describe('可选指定 Sheet 名'),
  },
  async ({ excelPath, sheetName }) => {
    try {
      return jsonTextResult(inspectExcel(workspaceDir, excelPath, sheetName));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'excel_extract_rows',
  '展开合并单元格、自动过滤合计/备注/示例脏行，并提取 COSMIC 输入需求行到 state/input_rows.json 与全表目录骨架 state/outline.json。默认提取第 2-7 列；也支持按 moduleFilterKeyword 或 maxRowsLimit 提取试跑子集。',
  {
    excelPath: z.string().describe('相对于工作区的上传 Excel 路径，如 "uploads/xxx.xlsx"'),
    columns: z.string().optional().default('2-7').describe('1-based 列范围，默认 "2-7"'),
    sheetName: z.string().optional(),
    deduplicate: z.boolean().optional().default(true),
    moduleFilterKeyword: z.string().optional().describe('可选：仅提取包含某模块关键词的行（大表试跑用）'),
    maxRowsLimit: z.number().int().min(1).max(50000).optional().describe('可选：最多提取前 N 行（大表试跑用）'),
  },
  async ({ excelPath, columns, sheetName, deduplicate, moduleFilterKeyword, maxRowsLimit }) => {
    try {
      return jsonTextResult(
        extractInputRows(workspaceDir, {
          excelPath,
          columns,
          sheetName,
          deduplicate,
          moduleFilterKeyword,
          maxRowsLimit,
        }),
      );
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_create_from_text',
  '当用户未上传任何 Excel、而是直接在对话框口述系统功能需求时调用：将用户描述的功能模块与需求结构化写入 state/input_rows.json，随后即可无缝生成标准 14 列 COSMIC Excel、需求规格说明书或架构图。',
  {
    projectName: z.string().describe('项目或子系统名称'),
    items: z
      .array(
        z.object({
          subsystem: z.string().optional(),
          moduleL1: z.string().describe('一级模块名称'),
          moduleL2: z.string().optional().describe('二级模块名称'),
          moduleL3: z.string().optional().describe('三级模块/功能项名称'),
          functionalUser: z.string().describe('功能用户角色'),
          functionalUserRequirement: z.string().describe('功能用户需求描述'),
        }),
      )
      .min(1),
  },
  async (args) => {
    try {
      return jsonTextResult(createInputFromText(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_import_existing',
  '当 excel_inspect 检测到上传的 Excel 已经包含全部或部分 8-14 列 COSMIC 拆分内容时调用：mode="import_all" 直接导入全部已有拆分供质检/去重/局部修改/下游文档；mode="extract_missing_only" 保留已有拆分行，仅把空白行提取到 input_rows.json 供补拆并在保存/合并时自动按原顺序合流。',
  {
    excelPath: z.string().describe('上传的 Excel 路径'),
    sheetName: z.string().optional(),
    mode: z.enum(['import_all', 'extract_missing_only']),
  },
  async (args) => {
    try {
      return jsonTextResult(importExistingCosmicRows(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_save_blueprint',
  '（cosmic-architect 专用）保存全表统一领域定位、标准功能用户、标准数据组词表与拆解粒度约定到 state/blueprint.json。',
  {
    domainSummary: z.string(),
    functionalUsers: z.array(z.string()),
    standardDataGroups: z.array(
      z.object({
        name: z.string(),
        description: z.string(),
        sampleAttributes: z.string(),
        synonymsToAvoid: z.array(z.string()).optional(),
      }),
    ),
    granularityRules: z.array(z.string()),
  },
  async (args) => {
    try {
      return jsonTextResult(saveBlueprint(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_batch_generate',
  '【中大表主力推荐：16-5000+ 行 COSMIC 并发批量生成引擎】在已提取 state/input_rows.json（及可选由 cosmic-architect 生成 state/blueprint.json）后调用：内部直接启动并发异步任务池（无子 Agent 多轮工具调用开销、静态前缀命中服务端 Prefix Cache、紧凑两级管道符协议节省约 70% 输出 Token、行级 SHA-256 指纹增量缓存支持断点续跑与改表复用、异常行自动微批重跑），一步完成全表生成、源列锁定拼合与 cosmic_validate 强校验！',
  {
    concurrency: z
      .number()
      .int()
      .min(1)
      .max(32)
      .optional()
      .default(6)
      .describe('并发推理路数，默认 6（范围 1-32，兼顾高吞吐与内网代理稳定不排队）'),
    batchSize: z
      .number()
      .int()
      .min(2)
      .max(40)
      .optional()
      .default(8)
      .describe('每批处理的需求行数，默认 8（紧凑管道符协议下单批约 1K 输出、20-35 秒即返，避免长超时）'),
    fillEmptySourceColumns: z
      .boolean()
      .optional()
      .default(false)
      .describe('当源表第 2-7 列存在空列（如功能用户或功能用户需求为空）且用户允许 AI 自动补全时设为 true'),
    movementMode: z
      .enum(['full-erwx', 'semantic'])
      .optional()
      .default('full-erwx')
      .describe('移动类型口径：full-erwx（默认，每功能过程完整拆齐 E+R+W+X 共 4 条子过程）或 semantic（按语义拆 2-4 条）'),
    customInstruction: z
      .string()
      .optional()
      .describe('可选附加口径要求（如用户要求特定的拆解粒度或命名规则）'),
    bypassCache: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        '是否跳过行级增量缓存强制全部重新推理，默认 false。注意：无需等用户说出“缓存”一词！凡是用户表达“这版不满意/全部重新生成/换个写法重拆/拆得太粗重来”等推翻重做意图时，必须自动设为 true。',
      ),
  },
  async ({ concurrency, batchSize, fillEmptySourceColumns, movementMode, customInstruction, bypassCache }) => {
    try {
      const res = await batchGenerateCosmic(workspaceDir, {
        concurrency,
        batchSize,
        fillEmptySourceColumns,
        movementMode,
        customInstruction,
        bypassCache,
      });
      return jsonTextResult(res);
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_split_batches',
  '当 COSMIC 输入行数较大时调用：按模块层级将 state/input_rows.json 拆分为 state/batches_in/batch_XX.json。',
  {
    batchSize: z.number().int().min(2).max(30).optional().default(10),
    maxChars: z.number().int().min(1200).max(20000).optional().default(6000),
  },
  async ({ batchSize, maxChars }) => {
    try {
      return jsonTextResult(splitBatches(workspaceDir, { batchSize, maxChars }));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

const subProcessSchema = z.object({
  sequenceNumber: z.number().int(),
  subsystem: z.string().optional().describe('可选：仅当源表第2列为空时用于自动补全子系统'),
  moduleL1: z.string().optional().describe('可选：仅当源表第3列为空时用于自动补全一级模块'),
  moduleL2: z.string().optional().describe('可选：仅当源表第4列为空时用于自动补全二级模块'),
  moduleL3: z.string().optional().describe('可选：仅当源表第5列为空时用于自动补全三级模块'),
  functionalUser: z.string().optional().describe('可选：当源表第6列(功能用户)为空且用户允许补全时填写'),
  functionalUserRequirement: z.string().optional().describe('可选：当源表第7列(功能用户需求)为空且用户允许补全时填写'),
  triggerCondition: z.string(),
  functionalProcess: z.string(),
  subProcessDesc: z.string(),
  dataMovementType: z.enum(['E', 'R', 'W', 'X']),
  dataGroup: z.string(),
  dataAttributes: z.string(),
  cfp: z.string().optional().default('1'),
});

server.tool(
  'cosmic_save_rows',
  '保存 COSMIC 拆解子过程记录（自动从源输入 100% 锁死拼合所有非空客户原文列；若源表第6/7等列原本为空，可通过可选字段 functionalUser / functionalUserRequirement 自动补全）。传 batchId 保存单批，不传直接保存全表。',
  {
    batchId: z.string().optional(),
    items: z.array(subProcessSchema).min(1),
  },
  async ({ batchId, items }) => {
    try {
      return jsonTextResult(saveCosmicRows(workspaceDir, { batchId, items }));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_merge_batches',
  '合并 state/batches_out/ 下所有批次到全表 state/cosmic_rows.json。',
  {},
  async () => {
    try {
      return jsonTextResult(mergeBatches(workspaceDir));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_validate',
  '执行 COSMIC 国际规范强校验（2~7列原文防篡改、序号零漏行、7个生成列非空、E/R/W/X合法、至少含1个E且>=2个子过程）。',
  {
    batchId: z.string().optional(),
  },
  async ({ batchId }) => {
    try {
      return jsonTextResult(validateCosmic(workspaceDir, { batchId }));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_find_duplicates',
  '扫描全表跨模块近似重复功能过程候选对与疑似同义异名的数据组。',
  {
    similarityThreshold: z.number().min(0.5).max(1).optional().default(0.76),
  },
  async ({ similarityThreshold }) => {
    try {
      return jsonTextResult(findDuplicates(workspaceDir, similarityThreshold));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'cosmic_query_rows',
  '按输入序号、rowIndex、模块关键词、全文关键词或数据组精准查询当前 COSMIC 结果行。',
  {
    sequenceNumbers: z.array(z.number().int()).optional(),
    rowIndices: z.array(z.number().int()).optional(),
    moduleKeyword: z.string().optional(),
    keyword: z.string().optional(),
    dataGroup: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional().default(50),
  },
  async (args) => {
    try {
      return jsonTextResult(queryRows(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

const patchSubItemSchema = z.object({
  triggerCondition: z.string(),
  functionalProcess: z.string(),
  subProcessDesc: z.string(),
  dataMovementType: z.enum(['E', 'R', 'W', 'X']),
  dataGroup: z.string(),
  dataAttributes: z.string(),
  cfp: z.string().optional().default('1'),
});

server.tool(
  'cosmic_patch_rows',
  '对全表 state/cosmic_rows.json 执行原子级局部修改（update_row / replace_sequence / insert_after_row / delete_rows / rename_datagroup）。',
  {
    operations: z
      .array(
        z.discriminatedUnion('op', [
          z.object({
            op: z.literal('update_row'),
            rowIndex: z.number().int(),
            fields: z.record(z.string()),
          }),
          z.object({
            op: z.literal('replace_sequence'),
            sequenceNumber: z.number().int(),
            subProcesses: z.array(patchSubItemSchema).min(2),
          }),
          z.object({
            op: z.literal('insert_after_row'),
            afterRowIndex: z.number().int(),
            subProcesses: z.array(patchSubItemSchema).min(1),
          }),
          z.object({
            op: z.literal('delete_rows'),
            rowIndices: z.array(z.number().int()).min(1),
          }),
          z.object({
            op: z.literal('rename_datagroup'),
            fromName: z.string(),
            toName: z.string(),
          }),
        ]),
      )
      .min(1),
    allowEditSourceColumns: z.boolean().optional().default(false),
  },
  async ({ operations, allowEditSourceColumns }) => {
    try {
      return jsonTextResult(patchCosmicRows(workspaceDir, operations, { allowEditSourceColumns }));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'excel_export_cosmic',
  '将当前 state/cosmic_rows.json 导出为标准 SFPM COSMIC 结果 Excel（保留原模板其他 Sheet、样式与纵向合并单元格），并返回给前端对话框。导出后请顺手检查 workspace_list_assets 是否存在下游旧版需求文档或架构图需要联动更新提醒。',
  {
    note: z.string().optional(),
  },
  async ({ note }) => {
    try {
      const artifact = await exportCosmicExcel(workspaceDir, { note });
      const assets = workspaceListAssets(workspaceDir);
      return jsonTextResult({
        ok: true,
        message: `已成功导出 ${artifact.fileName}（v${artifact.version}）`,
        artifact,
        staleDownstreamWarnings: assets.staleDownstreamWarnings,
      });
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

// ==================== C. 需求规格说明书（Doc1 / Doc2）生成与局部修订 ====================

server.tool(
  'req_inspect_and_recommend',
  '在向用户询问或开始生成需求文档前调用：探查目标 Excel（传 "latest_cosmic" 自动选用本会话最新生成的 COSMIC Excel，或传具体路径如 "uploads/xxx.xlsx"）与 Word 模板(.docx)上传状态，返回表头清单与智能推荐配置（标题层级列 titleHeaders、生成参考列 generateHeaders、表格展示列 displayHeaders、Doc2 规约要素列等）。',
  {
    excelPath: z
      .string()
      .optional()
      .describe('传 "latest_cosmic" 使用当前会话最新 COSMIC 结果表，或传 "uploads/xxx.xlsx"'),
    templatePath: z.string().optional().describe('可选 Word 模板路径（如 "uploads/xxx.docx" 或 "builtin"）'),
  },
  async (args) => {
    try {
      return jsonTextResult(reqInspectAndRecommend(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'req_plan_sections',
  '按确认后的需求文档参数构建全书章节目录树（state/req_outline.json、state/req_sections.json），直接从源表原样提取叶子章节的展示明细表 displayRows，并按 batchSize 切分待撰写章节批次 state/req_batches_in/req_batch_XX.json。',
  {
    excelPath: z.string().optional().describe('数据源 Excel 路径，或 "latest_cosmic"'),
    templatePath: z
      .string()
      .optional()
      .describe('Word 模板路径（"uploads/xxx.docx"），若用户确认用系统标准模板则传 "builtin"'),
    docMode: z.enum(['doc1', 'doc2']).optional().default('doc1').describe('doc1=章节综述+明细表；doc2=规约必填要素重写'),
    titleHeaders: z.array(z.string()).optional().describe('构建章节目录层级的列名数组，如 ["一级模块","二级模块","三级模块"]'),
    generateHeaders: z.array(z.string()).optional().describe('供 AI 撰写正文参考的列名数组'),
    displayHeaders: z.array(z.string()).optional().describe('doc1 模式下末级章节 Word 明细表展示的列名数组'),
    validationFields: z.array(z.string()).optional().describe('doc2 模式下每节正文必须显式涵盖的规约要素名称数组'),
    targetWordCount: z.number().int().min(80).max(1200).optional().default(250).describe('单节目标字数，默认 250'),
    generateNonLeafSummary: z.boolean().optional().default(false).describe('（兼容旧参数）是否为一级大章也生成综述引导段'),
    generateLevels: z
      .array(z.number().int().min(1).max(6))
      .optional()
      .describe('按 1-based 标题级别精确指定开启正文生成的层级数组，如 [3]（仅3级生成）、[2, 3]（2级和3级均生成）或 [1, 2, 3]'),
    levelGenerateHeaders: z
      .record(z.array(z.string()))
      .optional()
      .describe('可选按标题级别分别指定摘要参考列，如 { "2": ["功能用户需求"], "3": ["功能用户需求", "功能过程"] }'),
    levelWordCounts: z
      .record(z.number().int().min(80).max(1200))
      .optional()
      .describe('可选按标题级别分别指定目标字数，如 { "2": 180, "3": 250 }'),
    startHeadingLevel: z
      .number()
      .int()
      .min(1)
      .max(3)
      .optional()
      .describe('起始 Word 标题级别：1=从1级标题开始（默认），2=从2级标题开始（适配直接并入现有大文档），3=从3级标题开始'),
    autoNumberHeadings: z
      .boolean()
      .optional()
      .describe('是否在标题前自动拼接 1 / 1.1 / 1.1.1 编号（上传自定义模板时默认 false，内置模板默认 true）'),
    includeDocumentTitle: z
      .boolean()
      .optional()
      .describe('是否在文档顶部插入居中文档主标题（上传自定义模板时默认 false，内置模板默认 true）'),
    batchSize: z.number().int().min(2).max(15).optional().default(6).describe('每批章节数，默认 6'),
  },
  async (args) => {
    try {
      return jsonTextResult(reqPlanSections(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'req_save_blueprint',
  '（req-architect 专用）保存全书统一系统定位、标准角色名称、核心领域术语定义与写作基调到 state/req_blueprint.json。',
  {
    systemPositioning: z.string(),
    standardActors: z.array(z.string()),
    domainTerminology: z.array(z.object({ term: z.string(), definition: z.string() })),
    writingTone: z.string(),
  },
  async (args) => {
    try {
      return jsonTextResult(reqSaveBlueprint(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'req_batch_generate',
  '【需求规格说明书并发批量撰写引擎：支持数节至数百节大表高效撰写】在调用 req_plan_sections（及可选 req-architect 生成 req_blueprint.json）后调用：内部启动 6 路 SSE 流式并发任务池（100% 静态前缀命中 Prefix Cache、支持 Doc1/Doc2 规范校验与失败章节自动微批重跑、实时推送前端进度条已完成 X/N 节），一步完成全书正文撰写、保存与 req_validate 强校验！当生成章节数 >= 4（或批次 >= 2）时严禁循环派发几十次 req-writer，直接调用本工具。',
  {
    concurrency: z
      .number()
      .int()
      .min(1)
      .max(32)
      .optional()
      .default(6)
      .describe('并发撰写路数，默认 6（范围 1-32）'),
    batchSize: z
      .number()
      .int()
      .min(1)
      .max(10)
      .optional()
      .default(4)
      .describe('每批同时撰写的章节数，默认 4'),
    overwriteExisting: z
      .boolean()
      .optional()
      .default(false)
      .describe('是否覆盖已有正文的章节；默认 false 支持断点续跑，若用户要求全部重写则设为 true'),
  },
  async ({ concurrency, batchSize, overwriteExisting }) => {
    try {
      return jsonTextResult(
        await batchGenerateReqSections(workspaceDir, { concurrency, batchSize, overwriteExisting }),
      );
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'req_save_sections',
  '保存或局部更新需求文档各章节正文（支持单批写入 batchId，也支持用户提修改意见后直接传入指定 sectionId 局部改稿）。',
  {
    batchId: z.string().optional().describe('批次号如 "req_batch_01"；小文档或局部修订时留空'),
    items: z
      .array(
        z.object({
          sectionId: z.string().describe('章节 ID，如 "sec_0003"'),
          content: z.string().describe('撰写的专业说明书正文（纯文本段落，不含 ``` 代码围栏）'),
        }),
      )
      .min(1),
  },
  async ({ batchId, items }) => {
    try {
      return jsonTextResult(reqSaveSections(workspaceDir, { batchId, items }));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'req_validate',
  '执行需求文档确定性强校验：检查待写章节是否零遗漏、无 Markdown 代码围栏与占位符残留、字数充实度，以及 Doc2 模式下必填规约要素 validationFields 是否 100% 覆盖。',
  {
    batchId: z.string().optional().describe('可选批次 ID（校验单批）；留空则校验全书'),
  },
  async ({ batchId }) => {
    try {
      return jsonTextResult(reqValidate(workspaceDir, { batchId }));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'req_query_sections',
  '（需求文档多轮局部改稿专用）按章节关键词、编号或 sectionId 检索当前已生成的章节正文。',
  {
    sectionIds: z.array(z.string()).optional(),
    keyword: z.string().optional(),
  },
  async (args) => {
    try {
      return jsonTextResult(reqQuerySections(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'req_export_docx',
  '将当前需求规格说明书渲染导出为专业排版的 Word (.docx) 文件（继承已上传 Word 模板的前言内容，生成多级标题、正文段落、深蓝表头明细表，并可选择自动把会话内已生成的架构图/用例图/时序图高清嵌入对应章节），返回给前端对话框供用户预览与下载。',
  {
    documentTitle: z.string().optional().describe('可选自定义文档主标题'),
    includeDiagrams: z
      .boolean()
      .optional()
      .default(false)
      .describe('是否将当前工作区已有架构图/UML图嵌入 Word 文档中，默认 false（纯需求文档）；仅当用户在表单勾选嵌入或明确要求生成含图版时传 true'),
    architectureInsertMode: z
      .enum(['TOP', 'CHAPTER'])
      .optional()
      .default('TOP')
      .describe('功能架构图插入位置：TOP=总体架构章置顶；CHAPTER=按章节对齐'),
    architectureInsertTarget: z
      .string()
      .optional()
      .describe('可选：指定功能架构图插入的目标章节标题、编号标题或 sectionId（非空时优先插到该章节下）'),
    startHeadingLevel: z.number().int().min(1).max(3).optional().describe('可选覆盖起始 Word 标题级别（1/2/3）'),
    autoNumberHeadings: z.boolean().optional().describe('可选覆盖是否自动拼接数字编号'),
    includeDocumentTitle: z.boolean().optional().describe('可选覆盖是否生成文档顶部主标题'),
    note: z.string().optional().describe('版本备注'),
  },
  async (args) => {
    try {
      const artifact = await reqExportDocx(workspaceDir, args);
      return jsonTextResult({
        ok: true,
        message: `已成功导出 Word 需求文档 ${artifact.fileName}（v${artifact.version}）`,
        artifact,
      });
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

// ==================== D. 系统功能架构图与 PlantUML 用例图/时序图生成及审图修订 ====================

server.tool(
  'pic_plan_tasks',
  '基于指定 Excel（或 "latest_cosmic" 会话最新 COSMIC 表）规划待绘制的图表任务包 state/pic_tasks/<diagramId>.json，自动提取模块分层树、去重角色、核心功能过程与精确章节路径 titlePath。',
  {
    excelPath: z.string().optional().describe('数据源 Excel 路径，或 "latest_cosmic"'),
    includeArchitecture: z.boolean().optional().default(true).describe('是否生成系统总体功能架构图'),
    architectureSyntax: z
      .enum(['html', 'architecture-json'])
      .optional()
      .default('html')
      .describe('功能架构图渲染格式：html=1280x720分层卡片；architecture-json=标准4层结构图'),
    architectureFields: z
      .array(z.string())
      .optional()
      .describe('可选：功能架构图参与绘制的展示列清单（按顺序组织层级，不传则默认取标题列）'),
    architecturePrompt: z
      .string()
      .optional()
      .describe('可选：功能架构图自定义补充制图要求（如配色、分层布局、重点模块等）'),
    includeUseCase: z.boolean().optional().default(false).describe('是否生成 PlantUML 业务用例图'),
    useCaseGroupByHeader: z
      .string()
      .optional()
      .describe('可选：用例图独立切图模块列（不传则回退 groupByHeader）'),
    useCaseReferenceFields: z
      .array(z.string())
      .optional()
      .describe('可选：用例图参与生成的参考列清单（不传则传全行字段）'),
    useCasePrompt: z.string().optional().describe('可选：业务用例图自定义补充制图要求'),
    includeSequence: z.boolean().optional().default(false).describe('是否生成 PlantUML 业务时序图'),
    sequenceGroupByHeader: z
      .string()
      .optional()
      .describe('可选：时序图独立切图模块列（不传则回退 groupByHeader）'),
    sequenceReferenceFields: z
      .array(z.string())
      .optional()
      .describe('可选：时序图参与生成的参考列清单（不传则传全行字段）'),
    sequencePrompt: z.string().optional().describe('可选：业务时序图自定义补充制图要求'),
    groupByHeader: z
      .string()
      .optional()
      .default('二级模块')
      .describe('默认用例图与时序图按哪一级模块列切图（如 "一级模块" 或 "二级模块"）'),
    moduleFilterKeyword: z
      .string()
      .optional()
      .describe('可选模块筛选关键词（大表只为指定重点模块画图时传入，防止一次画过多图）'),
    actorField: z.string().optional().default('功能用户').describe('提取角色 Actor 的列名，默认 "功能用户"'),
    maxDiagrams: z
      .number()
      .int()
      .min(0)
      .max(500)
      .optional()
      .default(0)
      .describe('最大图表张数上限：0 表示全量生成不限张数（默认 0），或传 1-500 限制张数'),
  },
  async (args) => {
    try {
      return jsonTextResult(picPlanTasks(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'pic_batch_generate',
  '【架构图与 UML 并发批量生成引擎：支持数张至数百张全量出图】在调用 pic_plan_tasks 规划 state/pic_tasks/*.json 后调用：内部启动高并发异步流式任务池（默认 6 路并发，范围 1-32），自动按图种使用静态前缀提示词命中 Prefix Cache，逐张执行防溢出与 PlantUML 离线 SVG 强校验，失败图表自动带错误信息重跑（最多 2 轮），并实时推送前端进度条！生成数十至数百张图时严禁循环派发几十上百次 diagram-designer，直接调用本工具一步完成。',
  {
    concurrency: z
      .number()
      .int()
      .min(1)
      .max(32)
      .optional()
      .default(6)
      .describe('并发制图路数，默认 6（范围 1-32）'),
    diagramIds: z
      .array(z.string())
      .optional()
      .describe('可选：仅批量生成指定的 diagramId 列表；不传则生成全部已规划任务'),
  },
  async ({ concurrency, diagramIds }) => {
    try {
      return jsonTextResult(await batchGenerateDiagrams(workspaceDir, { concurrency, diagramIds }));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'pic_save_diagram',
  '保存或按用户审图反馈修订一张图表源码（内置 1280x720 防溢出校验与 PlantUML 离线 SVG 语法强校验：若返回 status="FAIL"，请立即按 errors 修复后重试，直到 status="PASS"）。',
  {
    diagramId: z.string().describe('图表 ID，如 "arch_01"、"uc_01"、"seq_01"'),
    kind: z.enum(['ARCHITECTURE', 'USE_CASE', 'SEQUENCE']),
    title: z.string().describe('图表标题'),
    diagramSyntax: z.enum(['html', 'architecture-json', 'plantuml', 'plantuml-sequence']),
    diagramCode: z.string().describe('纯净图表源码（严禁包裹 ``` 代码围栏）'),
    titlePath: z.array(z.string()).optional().describe('对应的需求文档章节路径（用于精准嵌入 Word 对应章节）'),
    feedback: z.string().optional().describe('若是按用户审图意见修改，记录本次修改说明'),
  },
  async (args) => {
    try {
      return jsonTextResult(picSaveDiagram(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'pic_query_diagrams',
  '（多轮在线审图改图专用）查询当前工作区已生成的图表列表及完整源码。',
  {
    diagramId: z.string().optional(),
    keyword: z.string().optional(),
  },
  async (args) => {
    try {
      return jsonTextResult(picQueryDiagrams(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

server.tool(
  'pic_publish_bundle',
  '将所有已完成强校验的图表发布到前端对话框（前端将直接在气泡内渲染高清可视化架构图与 SVG 用例图/时序图供用户在线审图）；若设置 embedIntoRequirementDoc=true 且当前会话已有需求文档章节，还会同步导出一份嵌入最新图表的《含图版需求规格说明书.docx》！',
  {
    embedIntoRequirementDoc: z
      .boolean()
      .optional()
      .default(false)
      .describe('是否同时将最新图表嵌入当前会话的需求规格说明书并导出新版 Word'),
    architectureInsertMode: z.enum(['TOP', 'CHAPTER']).optional().default('TOP'),
    architectureInsertTarget: z
      .string()
      .optional()
      .describe('可选：指定功能架构图插入到 Word 中的目标章节标题或 sectionId'),
    note: z.string().optional(),
  },
  async (args) => {
    try {
      return jsonTextResult(await picPublishBundle(workspaceDir, args));
    } catch (err) {
      return errorTextResult(err);
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`[sfpm-suite MCP fatal] ${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});
