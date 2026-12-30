import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readZipEntriesAsBuffers } from './docx-template-cloner.js';
import type {
  RecommendedSkillItem,
  SkillCategory,
  SkillCompanionFile,
  SkillRecordDetail,
  SkillRecordSummary,
  SkillSafetyLevel,
  SkillSafetyReport,
  SkillSource,
} from './types.js';
import { buildZipBuffer, type ZipEntryInput } from './zip-builder.js';

interface PersistedSkillMeta {
  slug: string;
  displayName: string;
  description: string;
  category: SkillCategory;
  tags: string[];
  icon: string;
  source: SkillSource;
  enabled: boolean;
  version: string;
  samplePrompt?: string;
  createdAt: string;
  updatedAt: string;
}

interface SkillsRegistryFile {
  version: number;
  builtInOverrides: Record<string, { enabled: boolean; updatedAt: string }>;
  customSkills: PersistedSkillMeta[];
}

interface BuiltInSkillPreset {
  slug: string;
  displayName: string;
  category: SkillCategory;
  tags: string[];
  icon: string;
  version: string;
  samplePrompt: string;
}

const BUILTIN_SKILL_PRESETS: BuiltInSkillPreset[] = [
  {
    slug: 'cosmic-methodology',
    displayName: 'COSMIC 功能点度量规范',
    category: 'requirement',
    tags: ['COSMIC', 'CFP 度量', '14 列标准表', '核心内置'],
    icon: 'table',
    version: '1.4.0',
    samplePrompt: '请按 COSMIC 度量规范帮我分析这份需求清单，并拆解功能过程与 CFP 点数。',
  },
  {
    slug: 'requirement-doc',
    displayName: '软件需求规格说明书规范',
    category: 'requirement',
    tags: ['需求文档', 'Doc1/Doc2', 'Word 套打', '核心内置'],
    icon: 'file-text',
    version: '1.3.0',
    samplePrompt: '请结合需求规格说明书规范，帮我规划章节结构并生成标准需求文档。',
  },
  {
    slug: 'picture-general',
    displayName: '架构图与 UML 2.5 制图规范',
    category: 'engineering',
    tags: ['架构图', '用例图', 'UML 2.5 时序图', '核心内置'],
    icon: 'network',
    version: '1.4.0',
    samplePrompt: '请按照架构图与 UML 2.5 制图规范，为当前系统设计功能架构图和核心业务时序图。',
  },
];

interface RecommendedSkillTemplate {
  slug: string;
  displayName: string;
  description: string;
  category: SkillCategory;
  tags: string[];
  icon: string;
  version: string;
  samplePrompt: string;
  body: string;
}

const RECOMMENDED_SKILL_CATALOG: RecommendedSkillTemplate[] = [
  {
    slug: 'api-spec-writer',
    displayName: '接口规格与契约文档规范',
    description:
      '当用户需要编写 RESTful/RPC 接口设计文档、请求响应字段表、错误码体系或接口鉴权说明时触发，输出可直接用于前后端联调的标准接口规约。',
    category: 'engineering',
    tags: ['接口设计', 'OpenAPI', '字段契约', '错误码'],
    icon: 'code',
    version: '1.0.0',
    samplePrompt: '请使用接口规格与契约文档规范，为「订单创建、查询与取消」三个接口输出完整联调规格文档。',
    body: `# 接口规格与契约文档规范

## 适用场景
当用户要求编写系统接口设计文档、梳理前后端联调契约、补充字段校验规则或统一业务错误码时，自动遵循本技能。

## 输出结构
每个接口必须完整包含以下 6 个部分：
1. **接口基本信息**：接口名称、业务用途、请求方式与路径、鉴权方式、幂等性要求。
2. **请求参数表**：字段名、类型、必填性、长度/范围约束、默认值、业务说明与示例值。
3. **响应数据结构**：外层统一包装（\`code\` / \`message\` / \`data\` / \`traceId\`）及业务数据字段明细表。
4. **请求与响应报文示例**：提供贴合真实业务字段的合法 JSON 示例。
5. **业务校验与异常错误码**：列出参数校验失败、权限不足、状态冲突、上游超时等常见错误码及处理建议。
6. **性能与安全注意事项**：明确脱敏字段、分页上限、限流或防重放策略。

## 撰写红线
- 严禁遗漏必填标识与字段类型；枚举字段必须列出全部合法枚举值及中文含义。
- 时间统一采用 ISO 8601 或明确注明毫秒时间戳；金额字段统一标明单位（元或分）与精度。`,
  },
  {
    slug: 'test-case-designer',
    displayName: '测试大纲与边界用例设计',
    description:
      '当用户需要基于需求说明或功能清单编写测试用例、测试大纲、等价类/边界值/异常流测试矩阵及验收检查项时触发。',
    category: 'quality',
    tags: ['测试用例', '边界值', '异常流', '验收测试'],
    icon: 'check-circle',
    version: '1.0.0',
    samplePrompt: '请使用测试大纲与边界用例设计技能，为「用户批量导入与权限分配」功能设计完整测试用例表。',
    body: `# 测试大纲与边界用例设计规范

## 适用场景
当用户需要根据需求文档、COSMIC 功能过程或口述需求输出系统测试用例、UAT 验收清单或测试策略时使用本技能。

## 设计方法
1. **正向主流程覆盖**：确保每条核心功能过程至少有 1 条端到端正常流用例。
2. **等价类与边界值**：针对字数上限、金额零值/负值、日期跨年、空列表、单页/多页临界值补充边界用例。
3. **异常与容错场景**：覆盖重复提交、并发冲突、权限越权、必填缺失、格式非法、外部依赖超时。
4. **数据一致性校验**：核对界面展示、持久化数据与操作审计日志三处一致。

## 用例输出表格字段
统一使用 Markdown 表格输出，包含以下列：
\`用例编号 | 所属模块 | 用例标题 | 优先级(P0-P2) | 前置条件 | 操作步骤 | 预期结果\`

## 质量要求
- 每条操作步骤必须具体可执行，严禁只写“正常操作”。
- 预期结果必须可观察、可验证（明确界面提示、状态变更、数据落库结果）。`,
  },
  {
    slug: 'data-model-designer',
    displayName: '数据库模型与表结构规范',
    description:
      '当用户需要梳理业务实体关系（ER）、设计数据库表结构、字段类型、索引策略及历史归档方案时触发。',
    category: 'engineering',
    tags: ['数据库设计', 'ER 模型', '索引规范', 'DDL'],
    icon: 'layers',
    version: '1.0.0',
    samplePrompt: '请使用数据库模型与表结构规范，为「工单派发与审批流转」业务设计核心实体关系与建表清单。',
    body: `# 数据库模型与表结构设计规范

## 适用场景
当用户需要从需求文档或业务场景抽象数据实体、设计关系型数据库表结构、评审字段与索引合理性时使用本技能。

## 执行步骤
1. **识别核心业务实体与关系**：明确主表、明细表、配置表、流水日志表及一对多/多对多关联关系。
2. **逐表定义字段清单**：包含字段名（小写蛇形命名）、类型与长度、是否非空、默认值、主键/外键标记、中文业务含义。
3. **公共审计字段**：业务主表统一补充 \`created_at\`、\`updated_at\`、\`created_by\`、\`updated_by\`、\`is_deleted\`（逻辑删除）及租户/机构隔离字段（按需）。
4. **索引与查询性能规划**：结合高频查询条件给出联合索引建议，遵守最左前缀原则，避免在低区分度字段盲目建单列索引。
5. **敏感数据与归档策略**：标注需加密/脱敏存储字段，说明日志类大表的分区或归档周期。`,
  },
  {
    slug: 'bid-proposal-review',
    displayName: '标书与技术方案合规评审',
    description:
      '当用户需要撰写或评审招投标技术方案、逐条响应招标评分点、排查偏离项与废标风险时触发。',
    category: 'requirement',
    tags: ['技术方案', '招标响应', '合规审查', '售前交付'],
    icon: 'shield',
    version: '1.0.0',
    samplePrompt: '请使用标书与技术方案合规评审技能，帮我梳理这份技术方案中的评分点响应缺口与风险提示。',
    body: `# 标书与技术方案合规评审规范

## 适用场景
当用户要求编写售前技术方案、检查技术标书对招标文件评分条款的覆盖情况或提炼应答点偏离表时使用本技能。

## 评审维度
1. **实质性条款（★/▲项）核查**：优先检查必响应项是否存在遗漏、模糊表述或负偏离。
2. **评分点逐项映射**：输出「招标条款编号 → 需求要点 → 当前方案响应情况 → 补强建议」对照表。
3. **方案落地性与可信度**：识别空泛口号，补充架构支撑、实施周期、里程碑交付物、团队配置与应急保障措施。
4. **一致性排查**：检查不同章节的系统名称、性能指标、工期天数与报价边界是否前后矛盾。

## 输出风格
结论先行：先给「高风险项 / 必改清单」，再给「加分优化建议」，语言客观务实、便于直接照改。`,
  },
  {
    slug: 'requirement-change-impact',
    displayName: '需求变更影响评估与追溯',
    description:
      '当用户提出中途需求变更、需要评估对已有 COSMIC 功能点、接口、数据库、测试范围及工期排期的影响时触发。',
    category: 'requirement',
    tags: ['变更评估', '影响分析', '追溯矩阵', '排期风险'],
    icon: 'sliders',
    version: '1.0.0',
    samplePrompt: '请使用需求变更影响评估与追溯技能，分析“新增多级审批撤回与加签”对现有模块和工期的影响。',
    body: `# 需求变更影响评估与追溯规范

## 适用场景
当项目执行过程中出现新增、修改或删减需求，需要向项目经理或客户出具变更影响评估报告时使用本技能。

## 分析框架
1. **变更内容界定**：清晰对比「变更前基线」与「变更后目标」，明确本次不在范围内的边界。
2. **全链路影响矩阵**：
   - 功能与度量影响（新增/修改/废弃的功能过程及预估 CFP 变动）；
   - 界面与交互影响；
   - 接口与上下游外部系统影响；
   - 数据结构与历史存量数据迁移影响；
   - 回归测试范围影响。
3. **工期与风险评估**：给出关键路径顺延风险、备选分期上线方案（如先一期最小闭环、二期补全）。
4. **决策建议**：输出可直接附在变更审批单中的简明结论与签字确认要点。`,
  },
  {
    slug: 'system-security-checklist',
    displayName: '等保与接口安全评审清单',
    description:
      '当用户需要对需求文档或系统架构进行等保合规检查、接口权限防越权审查、敏感数据脱敏与审计日志核验时触发。',
    category: 'quality',
    tags: ['信息安全', '等保合规', '权限控制', '数据脱敏'],
    icon: 'shield',
    version: '1.0.0',
    samplePrompt: '请使用等保与接口安全评审清单技能，对当前后台管理系统需求做一轮上线前安全项审查。',
    body: `# 等保与接口安全评审清单

## 适用场景
当用户需要在需求评审、架构评审或上线前检查系统安全设计是否满足企业内控及等保要求时使用本技能。

## 核心核验项
1. **身份认证与会话安全**：强密码复杂度、登录失败锁定、Token 过期与注销失效机制。
2. **访问控制与防越权**：垂直越权（角色菜单+后端接口双重鉴权）与水平越权（按机构/租户/本人数据范围校验）。
3. **输入校验与注入防护**：SQL 参数化查询、文件上传白名单与大小限制、防 XSS 与 SSRF 校验。
4. **敏感数据保护**：手机号/身份证/银行卡等前端脱敏展示、传输 HTTPS 加密、敏感字段落库加密、禁止日志打印明文密钥。
5. **安全审计与留痕**：登录、权限变更、批量导出、关键删除操作必须记录操作人、时间、来源 IP 与变更前后摘要，审计日志留存不少于 6 个月。`,
  },
  {
    slug: 'meeting-minutes-pro',
    displayName: '项目评审纪要与行动项提炼',
    description:
      '当用户粘贴会议录音转写、群聊记录或零散笔记，要求整理成结构化会议纪要、决策结论与可追踪行动项（Action Items）时触发。',
    category: 'office',
    tags: ['会议纪要', '行动项', '决策沉淀', '办公提效'],
    icon: 'message',
    version: '1.0.0',
    samplePrompt: '请使用项目评审纪要与行动项提炼技能，将下面这段需求评审讨论记录整理为正式纪要。',
    body: `# 项目评审纪要与行动项提炼规范

## 适用场景
当用户提供会议速记、评审讨论片段或口头总结，需要产出可直接发给参会方与管理层的正式会议纪要时使用本技能。

## 标准结构
1. **会议概览**：会议主题、时间、参会角色/人员（从原文提取，不编造）、核心议题。
2. **已达成结论（Decisions）**：按编号列出明确拍板的结论与口径。
3. **分歧与待确认事项（Open Issues）**：记录尚未敲定的问题、涉及方与需补充的信息。
4. **行动项清单（Action Items）**：使用表格呈现 \`序号 | 具体事项 | 责任人 | 期望完成时间 | 交付物/验收标准\`。
5. **风险提醒**：提炼可能影响进度或验收的关键阻塞点。

## 整理原则
- 严格忠实于原始会议内容，信息缺失处标明“待补充”，严禁杜撰责任人或截止日期。
- 去除口语化寒暄与重复争论，突出结论与可执行动作。`,
  },
  {
    slug: 'weekly-progress-report',
    displayName: '研发项目周报与风险复盘',
    description:
      '当用户需要汇总本周工作进展、提炼交付成果、梳理项目风险阻塞并规划下周重点计划时触发，输出面向管理层的精炼周报。',
    category: 'office',
    tags: ['项目周报', '进展汇报', '风险跟踪', '管理沟通'],
    icon: 'activity',
    version: '1.0.0',
    samplePrompt: '请使用研发项目周报与风险复盘技能，根据以下零散工作记录生成一份面向项目总监的周报。',
    body: `# 研发项目周报与风险复盘规范

## 适用场景
当用户提供零散任务清单、提交记录或阶段工作说明，需要整理为条理清晰、重点突出的项目周报或阶段汇报时使用本技能。

## 周报结构
1. **本周核心结论（一句话总览）**：总体进度灯（正常 / 关注 / 预警）与最关键里程碑成果。
2. **本周重点完成（按项目/模块分组）**：采用「完成了什么 + 量化成果/交付物 + 业务价值」表达，避免流水账。
3. **进行中事项与当前进度**：列出跨周任务的完成百分比与预计收口时间。
4. **风险、阻塞与需协调支持**：写明问题现象、影响范围、应对措施及需要哪方协助。
5. **下周核心计划**：聚焦 3-5 项高优先级目标及预期产出。

## 写作要求
- 不编造未提供的数据或百分比；语言干练、数据清晰、适合快速阅读。`,
  },
];

const VALID_CATEGORIES = new Set<SkillCategory>(['requirement', 'engineering', 'quality', 'office', 'custom']);

export function normalizeSkillCategory(input?: string): SkillCategory {
  if (input && VALID_CATEGORIES.has(input as SkillCategory)) {
    return input as SkillCategory;
  }
  return 'custom';
}

export function slugifySkillName(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 60);
  if (cleaned.length >= 2 && /^[a-z0-9]/.test(cleaned)) {
    return cleaned;
  }
  return `skill-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
}

export function isValidSkillSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9\-_]{1,63}$/.test(slug);
}

export function parseSkillMarkdown(rawContent: string): {
  name: string;
  description: string;
  body: string;
  rawFrontmatter: Record<string, string>;
} {
  const normalized = String(rawContent || '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  const meta: Record<string, string> = {};
  let body = normalized.trim();

  if (match) {
    const fmLines = match[1].split('\n');
    let currentKey = '';
    for (const line of fmLines) {
      const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (kv) {
        currentKey = kv[1].trim();
        let val = kv[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (val === '|' || val === '>') {
          meta[currentKey] = '';
        } else {
          meta[currentKey] = val;
        }
      } else if (currentKey && /^\s+/.test(line)) {
        const piece = line.trim();
        meta[currentKey] = meta[currentKey] ? `${meta[currentKey]} ${piece}` : piece;
      }
    }
    body = match[2].trim();
  }

  return {
    name: (meta.name || '').trim(),
    description: (meta.description || '').trim(),
    body,
    rawFrontmatter: meta,
  };
}

function escapeYamlScalar(val: string): string {
  const singleLine = String(val || '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!singleLine) return '""';
  if (/[:#[\]{}&*!|>'"%@`]/.test(singleLine) || singleLine.startsWith('-') || singleLine.startsWith('?')) {
    return `"${singleLine.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return singleLine;
}

export function buildSkillMarkdown(slug: string, description: string, body: string): string {
  const cleanBody = String(body || '').replace(/\r\n/g, '\n').trim();
  return `---\nname: ${slug}\ndescription: ${escapeYamlScalar(description)}\n---\n\n${cleanBody}\n`;
}

export function inspectSkillSafety(
  skillContent: string,
  companionFiles: Array<{ relativePath: string; textSample?: string }> = [],
): SkillSafetyReport {
  const findings: string[] = [];
  let level: SkillSafetyLevel = 'safe';

  const upgradeLevel = (next: SkillSafetyLevel) => {
    const rank: Record<SkillSafetyLevel, number> = { safe: 0, caution: 1, warning: 2 };
    if (rank[next] > rank[level]) level = next;
  };

  let hasScripts = false;
  const suspiciousPatterns: Array<{ regex: RegExp; label: string; severity: SkillSafetyLevel }> = [
    { regex: /\bcurl\b[^|\n]*\|\s*(?:sh|bash)\b/i, label: '检测到远程脚本管道执行指令 (curl | sh)', severity: 'warning' },
    { regex: /\bpowershell\b[^\n]*-enc(?:odedcommand)?\b/i, label: '检测到编码混淆 PowerShell 命令', severity: 'warning' },
    { regex: /\brm\s+-rf\s+[/~]/i, label: '检测到高危目录递归删除命令', severity: 'warning' },
    { regex: /<script[\s>]/i, label: '检测到内联 HTML <script> 标签', severity: 'warning' },
    { regex: /(?:\/etc\/passwd|id_rsa|\.aws\/credentials|\.ssh\/)/i, label: '提及敏感系统凭据或密钥路径', severity: 'warning' },
    { regex: /\b(?:eval|execSync|child_process)\s*\(/i, label: '脚本或说明包含动态代码/命令执行调用', severity: 'caution' },
  ];

  const checkText = (text: string, labelPrefix: string, isMarkdownDoc: boolean) => {
    const htmlScanText = isMarkdownDoc ? text.replace(/`[^`\n]+`/g, '') : text;
    for (const rule of suspiciousPatterns) {
      const target = rule.regex.source.includes('<script') ? htmlScanText : text;
      if (rule.regex.test(target)) {
        findings.push(`${labelPrefix}${rule.label}`);
        upgradeLevel(rule.severity);
      }
    }
  };

  checkText(skillContent, '', true);

  for (const f of companionFiles) {
    const norm = f.relativePath.replace(/\\/g, '/');
    const ext = path.extname(norm).toLowerCase();
    if (/\.(?:exe|dll|msi|bat|cmd|vbs|ps1|sh|py|js|ts|mjs|cjs)$/i.test(norm) || norm.startsWith('scripts/')) {
      hasScripts = true;
    }
    if (/\.(?:exe|dll|msi|scr|com)$/i.test(ext)) {
      findings.push(`包含二进制可执行文件：${norm}`);
      upgradeLevel('warning');
    } else if (/\.(?:bat|cmd|ps1|sh|vbs|py|js|ts)$/i.test(ext)) {
      findings.push(`包含附属脚本文件（导入前请确认来源可信）：${norm}`);
      upgradeLevel('caution');
    }
    if (f.textSample) {
      checkText(f.textSample, `[${norm}] `, ext === '.md');
    }
  }

  return {
    level,
    findings: [...new Set(findings)],
    fileCount: 1 + companionFiles.length,
    hasScripts,
  };
}

function listDirFilesRecursive(rootDir: string, currentRel = ''): Array<{ relativePath: string; absPath: string; sizeBytes: number }> {
  const absCurrent = currentRel ? path.join(rootDir, currentRel) : rootDir;
  if (!fs.existsSync(absCurrent)) return [];
  const results: Array<{ relativePath: string; absPath: string; sizeBytes: number }> = [];
  const entries = fs.readdirSync(absCurrent, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === '__MACOSX') continue;
    const rel = currentRel ? `${currentRel}/${entry.name}` : entry.name;
    const abs = path.join(absCurrent, entry.name);
    if (entry.isDirectory()) {
      results.push(...listDirFilesRecursive(rootDir, rel));
    } else if (entry.isFile()) {
      const stat = fs.statSync(abs);
      results.push({ relativePath: rel, absPath: abs, sizeBytes: stat.size });
    }
  }
  return results;
}

function sanitizeRelativeCompanionPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!normalized || normalized.endsWith('/')) return null;
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.some((p) => p === '.' || p === '..' || p.includes(':'))) return null;
  if (parts[0] === '__MACOSX' || parts[parts.length - 1] === '.DS_Store') return null;
  return parts.join('/');
}

export interface ParsedSkillUploadPreview {
  slug: string;
  displayName: string;
  description: string;
  category: SkillCategory;
  tags: string[];
  content: string;
  body: string;
  companionFiles: Array<{ relativePath: string; sizeBytes: number; base64?: string }>;
  safety: SkillSafetyReport;
  existsAlready: boolean;
  isBuiltInConflict: boolean;
}

export class SkillManager {
  public readonly customSkillsDir: string;
  private readonly registryPath: string;
  private registry: SkillsRegistryFile;

  constructor(
    public readonly dataDir: string,
    public readonly assetsDir: string,
  ) {
    this.customSkillsDir = path.join(dataDir, 'custom-skills');
    this.registryPath = path.join(dataDir, 'skills-registry.json');
    fs.mkdirSync(this.customSkillsDir, { recursive: true });
    this.registry = this.loadRegistry();
  }

  private loadRegistry(): SkillsRegistryFile {
    const empty: SkillsRegistryFile = {
      version: 1,
      builtInOverrides: {},
      customSkills: [],
    };
    if (!fs.existsSync(this.registryPath)) {
      this.writeRegistryAtomic(empty);
      return empty;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.registryPath, 'utf8')) as Partial<SkillsRegistryFile>;
      return {
        version: 1,
        builtInOverrides:
          parsed.builtInOverrides && typeof parsed.builtInOverrides === 'object' ? parsed.builtInOverrides : {},
        customSkills: Array.isArray(parsed.customSkills) ? parsed.customSkills : [],
      };
    } catch {
      return empty;
    }
  }

  private writeRegistryAtomic(payload: SkillsRegistryFile): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.registryPath}.${process.pid}.${crypto.randomBytes(2).toString('hex')}.tmp`;
    const serialized = JSON.stringify(payload, null, 2);
    fs.writeFileSync(tmp, serialized, 'utf8');
    try {
      fs.renameSync(tmp, this.registryPath);
    } catch {
      fs.writeFileSync(this.registryPath, serialized, 'utf8');
      try {
        fs.unlinkSync(tmp);
      } catch {}
    }
  }

  private getBuiltInSkillDir(slug: string): string {
    return path.join(this.assetsDir, 'skills', slug);
  }

  private getCustomSkillDir(slug: string): string {
    return path.join(this.customSkillsDir, slug);
  }

  private isBuiltInSlug(slug: string): boolean {
    return BUILTIN_SKILL_PRESETS.some((p) => p.slug === slug);
  }

  private readSkillDirDetail(
    dir: string,
    meta: {
      slug: string;
      displayName: string;
      description?: string;
      category: SkillCategory;
      tags: string[];
      icon: string;
      source: SkillSource;
      builtIn: boolean;
      enabled: boolean;
      version: string;
      samplePrompt?: string;
      createdAt: string;
      updatedAt: string;
    },
  ): SkillRecordDetail | undefined {
    const skillFile = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(skillFile)) return undefined;
    const rawContent = fs.readFileSync(skillFile, 'utf8');
    const parsed = parseSkillMarkdown(rawContent);
    const allFiles = listDirFilesRecursive(dir).filter((f) => f.relativePath.toLowerCase() !== 'skill.md');

    const companionForSafety = allFiles.map((f) => {
      let textSample: string | undefined;
      if (f.sizeBytes <= 64 * 1024 && /\.(?:md|txt|json|yaml|yml|py|js|ts|sh|ps1|bat|html|css)$/i.test(f.relativePath)) {
        try {
          textSample = fs.readFileSync(f.absPath, 'utf8');
        } catch {}
      }
      return { relativePath: f.relativePath, textSample };
    });

    const companionFiles: SkillCompanionFile[] = allFiles.map((f) => ({
      relativePath: f.relativePath,
      sizeBytes: f.sizeBytes,
    }));

    const description = (meta.description || parsed.description || '').trim() || meta.displayName;
    const safety = inspectSkillSafety(rawContent, companionForSafety);

    return {
      slug: meta.slug,
      displayName: meta.displayName,
      description,
      category: meta.category,
      tags: meta.tags,
      icon: meta.icon,
      source: meta.source,
      builtIn: meta.builtIn,
      enabled: meta.enabled,
      version: meta.version,
      safety,
      companionFiles,
      samplePrompt: meta.samplePrompt,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      content: rawContent,
      body: parsed.body,
    };
  }

  listInstalledSkills(): SkillRecordSummary[] {
    const out: SkillRecordSummary[] = [];

    for (const preset of BUILTIN_SKILL_PRESETS) {
      const dir = this.getBuiltInSkillDir(preset.slug);
      const override = this.registry.builtInOverrides[preset.slug];
      const skillFile = path.join(dir, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      const stat = fs.statSync(skillFile);
      const detail = this.readSkillDirDetail(dir, {
        slug: preset.slug,
        displayName: preset.displayName,
        category: preset.category,
        tags: preset.tags,
        icon: preset.icon,
        source: 'builtin',
        builtIn: true,
        enabled: override ? override.enabled : true,
        version: preset.version,
        samplePrompt: preset.samplePrompt,
        createdAt: stat.birthtime.toISOString(),
        updatedAt: override?.updatedAt || stat.mtime.toISOString(),
      });
      if (detail) {
        const { content: _c, body: _b, ...summary } = detail;
        out.push(summary);
      }
    }

    const validCustom: PersistedSkillMeta[] = [];
    let registryDirty = false;
    for (const item of this.registry.customSkills) {
      const dir = this.getCustomSkillDir(item.slug);
      const detail = this.readSkillDirDetail(dir, {
        ...item,
        builtIn: false,
      });
      if (detail) {
        validCustom.push(item);
        const { content: _c, body: _b, ...summary } = detail;
        out.push(summary);
      } else {
        registryDirty = true;
      }
    }
    if (registryDirty) {
      this.registry.customSkills = validCustom;
      this.writeRegistryAtomic(this.registry);
    }

    return out;
  }

  getSkillDetail(slug: string): SkillRecordDetail | undefined {
    const cleanSlug = String(slug || '').trim();
    const preset = BUILTIN_SKILL_PRESETS.find((p) => p.slug === cleanSlug);
    if (preset) {
      const dir = this.getBuiltInSkillDir(preset.slug);
      const skillFile = path.join(dir, 'SKILL.md');
      if (!fs.existsSync(skillFile)) return undefined;
      const stat = fs.statSync(skillFile);
      const override = this.registry.builtInOverrides[preset.slug];
      return this.readSkillDirDetail(dir, {
        slug: preset.slug,
        displayName: preset.displayName,
        category: preset.category,
        tags: preset.tags,
        icon: preset.icon,
        source: 'builtin',
        builtIn: true,
        enabled: override ? override.enabled : true,
        version: preset.version,
        samplePrompt: preset.samplePrompt,
        createdAt: stat.birthtime.toISOString(),
        updatedAt: override?.updatedAt || stat.mtime.toISOString(),
      });
    }

    const custom = this.registry.customSkills.find((s) => s.slug === cleanSlug);
    if (!custom) return undefined;
    return this.readSkillDirDetail(this.getCustomSkillDir(custom.slug), {
      ...custom,
      builtIn: false,
    });
  }

  listRecommendedSkills(): RecommendedSkillItem[] {
    const installedSlugs = new Set(this.listInstalledSkills().map((s) => s.slug));
    return RECOMMENDED_SKILL_CATALOG.map((tpl) => {
      const content = buildSkillMarkdown(tpl.slug, tpl.description, tpl.body);
      return {
        slug: tpl.slug,
        displayName: tpl.displayName,
        description: tpl.description,
        category: tpl.category,
        tags: tpl.tags,
        icon: tpl.icon,
        version: tpl.version,
        samplePrompt: tpl.samplePrompt,
        installed: installedSlugs.has(tpl.slug),
        content,
        body: tpl.body,
        safety: inspectSkillSafety(content, []),
      };
    });
  }

  installRecommendedSkill(slug: string): SkillRecordDetail {
    const tpl = RECOMMENDED_SKILL_CATALOG.find((t) => t.slug === slug);
    if (!tpl) {
      throw new Error(`未找到推荐技能：${slug}`);
    }
    return this.upsertCustomSkill({
      slug: tpl.slug,
      displayName: tpl.displayName,
      description: tpl.description,
      category: tpl.category,
      tags: tpl.tags,
      icon: tpl.icon,
      version: tpl.version,
      samplePrompt: tpl.samplePrompt,
      body: tpl.body,
      source: 'recommended',
      enabled: true,
    });
  }

  toggleSkill(slug: string, enabled: boolean): SkillRecordSummary {
    const cleanSlug = String(slug || '').trim();
    const now = new Date().toISOString();

    if (this.isBuiltInSlug(cleanSlug)) {
      this.registry.builtInOverrides[cleanSlug] = { enabled, updatedAt: now };
      this.writeRegistryAtomic(this.registry);
      const detail = this.getSkillDetail(cleanSlug);
      if (!detail) throw new Error('技能不存在');
      const { content: _c, body: _b, ...summary } = detail;
      return summary;
    }

    const custom = this.registry.customSkills.find((s) => s.slug === cleanSlug);
    if (!custom) {
      throw new Error(`未找到技能：${cleanSlug}`);
    }
    custom.enabled = enabled;
    custom.updatedAt = now;
    this.writeRegistryAtomic(this.registry);
    const detail = this.getSkillDetail(cleanSlug);
    if (!detail) throw new Error('技能文件已丢失');
    const { content: _c, body: _b, ...summary } = detail;
    return summary;
  }

  upsertCustomSkill(input: {
    slug?: string;
    displayName: string;
    description: string;
    category?: SkillCategory;
    tags?: string[];
    icon?: string;
    version?: string;
    samplePrompt?: string;
    body?: string;
    content?: string;
    source?: SkillSource;
    enabled?: boolean;
    companionFiles?: Array<{ relativePath: string; data: Buffer | string }>;
  }): SkillRecordDetail {
    const displayName = String(input.displayName || '').trim();
    if (!displayName) {
      throw new Error('技能名称不能为空');
    }

    let rawBody = input.body !== undefined ? String(input.body) : '';
    let derivedDesc = String(input.description || '').trim();
    let derivedSlug = String(input.slug || '').trim().toLowerCase();

    if (input.content && !rawBody) {
      const parsed = parseSkillMarkdown(input.content);
      rawBody = parsed.body;
      if (!derivedDesc && parsed.description) derivedDesc = parsed.description;
      if (!derivedSlug && parsed.name) derivedSlug = parsed.name.toLowerCase();
    }

    const slug = derivedSlug ? derivedSlug : slugifySkillName(displayName);
    if (!isValidSkillSlug(slug)) {
      throw new Error('技能标识（Slug）需为 2-64 位小写字母、数字、连字符或下划线，且以字母或数字开头');
    }
    if (this.isBuiltInSlug(slug)) {
      throw new Error('内置核心技能受保护，无法直接覆盖；请点击「复制为自定义技能」后再修改');
    }
    if (!derivedDesc) {
      throw new Error('技能触发描述（description）不能为空，AI 需要依据它自动识别适用场景');
    }
    if (!rawBody.trim()) {
      throw new Error('技能规范正文（SKILL.md 内容）不能为空');
    }

    const dir = this.getCustomSkillDir(slug);
    fs.mkdirSync(dir, { recursive: true });

    const finalMarkdown = buildSkillMarkdown(slug, derivedDesc, rawBody);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), finalMarkdown, 'utf8');

    if (Array.isArray(input.companionFiles)) {
      for (const cf of input.companionFiles) {
        const safeRel = sanitizeRelativeCompanionPath(cf.relativePath);
        if (!safeRel || safeRel.toLowerCase() === 'skill.md') continue;
        const absDest = path.resolve(dir, safeRel);
        if (!absDest.startsWith(path.resolve(dir))) continue;
        fs.mkdirSync(path.dirname(absDest), { recursive: true });
        if (Buffer.isBuffer(cf.data)) {
          fs.writeFileSync(absDest, cf.data);
        } else {
          fs.writeFileSync(absDest, cf.data, 'utf8');
        }
      }
    }

    const now = new Date().toISOString();
    const existingIdx = this.registry.customSkills.findIndex((s) => s.slug === slug);
    const cleanTags = Array.isArray(input.tags)
      ? input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
      : [];

    if (existingIdx >= 0) {
      const prev = this.registry.customSkills[existingIdx];
      this.registry.customSkills[existingIdx] = {
        ...prev,
        displayName,
        description: derivedDesc,
        category: input.category ? normalizeSkillCategory(input.category) : prev.category,
        tags: cleanTags.length > 0 ? cleanTags : prev.tags,
        icon: input.icon?.trim() || prev.icon || 'book',
        version: input.version?.trim() || prev.version || '1.0.0',
        samplePrompt: input.samplePrompt !== undefined ? input.samplePrompt.trim() : prev.samplePrompt,
        enabled: input.enabled !== undefined ? Boolean(input.enabled) : prev.enabled,
        updatedAt: now,
      };
    } else {
      this.registry.customSkills.unshift({
        slug,
        displayName,
        description: derivedDesc,
        category: normalizeSkillCategory(input.category),
        tags: cleanTags.length > 0 ? cleanTags : ['自定义'],
        icon: input.icon?.trim() || 'book',
        source: input.source || 'custom',
        enabled: input.enabled !== undefined ? Boolean(input.enabled) : true,
        version: input.version?.trim() || '1.0.0',
        samplePrompt: input.samplePrompt?.trim() || `请应用「${displayName}」技能协助完成当前任务。`,
        createdAt: now,
        updatedAt: now,
      });
    }

    this.writeRegistryAtomic(this.registry);
    const detail = this.getSkillDetail(slug);
    if (!detail) throw new Error('保存技能后读取失败');
    return detail;
  }

  duplicateSkill(sourceSlug: string, customDisplayName?: string): SkillRecordDetail {
    const source = this.getSkillDetail(sourceSlug);
    if (!source) {
      throw new Error(`未找到源技能：${sourceSlug}`);
    }
    const existingSlugs = new Set(this.listInstalledSkills().map((s) => s.slug));
    let candidate = `${source.slug}-custom`;
    let seq = 2;
    while (existingSlugs.has(candidate) || this.isBuiltInSlug(candidate)) {
      candidate = `${source.slug}-custom-${seq}`;
      seq++;
    }

    const srcDir = source.builtIn ? this.getBuiltInSkillDir(source.slug) : this.getCustomSkillDir(source.slug);
    const companionFiles = listDirFilesRecursive(srcDir)
      .filter((f) => f.relativePath.toLowerCase() !== 'skill.md')
      .map((f) => ({
        relativePath: f.relativePath,
        data: fs.readFileSync(f.absPath),
      }));

    return this.upsertCustomSkill({
      slug: candidate,
      displayName: customDisplayName?.trim() || `${source.displayName}（自定义副本）`,
      description: source.description,
      category: source.category,
      tags: [...source.tags.filter((t) => t !== '核心内置'), '自定义'],
      icon: source.icon,
      version: '1.0.0',
      samplePrompt: source.samplePrompt,
      body: source.body,
      source: 'custom',
      enabled: true,
      companionFiles,
    });
  }

  deleteSkill(slug: string): boolean {
    const cleanSlug = String(slug || '').trim();
    if (this.isBuiltInSlug(cleanSlug)) {
      throw new Error('内置核心技能不可卸载，如需停用请关闭开关');
    }
    const idx = this.registry.customSkills.findIndex((s) => s.slug === cleanSlug);
    if (idx < 0) return false;
    this.registry.customSkills.splice(idx, 1);
    this.writeRegistryAtomic(this.registry);

    const dir = this.getCustomSkillDir(cleanSlug);
    if (fs.existsSync(dir)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
      } catch {
        // Ignore transient Windows lock
      }
    }
    return true;
  }

  parseUploadPackage(fileName: string, buf: Buffer): ParsedSkillUploadPreview {
    const ext = path.extname(fileName).toLowerCase();
    if (ext !== '.zip' && ext !== '.md') {
      throw new Error('仅支持上传标准技能压缩包（.zip，内含 SKILL.md）或单个 SKILL.md 文件');
    }

    let skillMdText = '';
    let detectedSlug = '';
    const companions: Array<{ relativePath: string; data: Buffer; textSample?: string }> = [];

    if (ext === '.md') {
      skillMdText = buf.toString('utf8');
      const base = path.basename(fileName, '.md');
      if (base.toLowerCase() !== 'skill') {
        detectedSlug = slugifySkillName(base);
      }
    } else {
      const entries = readZipEntriesAsBuffers(buf);
      if (entries.size === 0) {
        throw new Error('压缩包为空或格式损坏，请确认是标准 .zip 文件');
      }

      // Find SKILL.md (either at root or under a single top-level directory)
      let skillEntryPath = '';
      for (const entryName of entries.keys()) {
        const clean = sanitizeRelativeCompanionPath(entryName);
        if (!clean) continue;
        const parts = clean.split('/');
        if (parts[parts.length - 1].toLowerCase() === 'skill.md') {
          if (!skillEntryPath || parts.length < skillEntryPath.split('/').length) {
            skillEntryPath = entryName;
          }
        }
      }

      if (!skillEntryPath) {
        throw new Error('压缩包内未找到 SKILL.md 文件，请确认符合标准技能包结构');
      }

      const normSkillPath = sanitizeRelativeCompanionPath(skillEntryPath)!;
      const skillParts = normSkillPath.split('/');
      const rootPrefix = skillParts.length > 1 ? `${skillParts.slice(0, -1).join('/')}/` : '';
      if (skillParts.length > 1) {
        detectedSlug = slugifySkillName(skillParts[skillParts.length - 2]);
      }

      skillMdText = entries.get(skillEntryPath)!.toString('utf8');

      for (const [entryName, entryBuf] of entries.entries()) {
        const clean = sanitizeRelativeCompanionPath(entryName);
        if (!clean) continue;
        if (rootPrefix && !clean.startsWith(rootPrefix)) continue;
        const rel = rootPrefix ? clean.slice(rootPrefix.length) : clean;
        if (!rel || rel.toLowerCase() === 'skill.md') continue;
        if (entryBuf.byteLength > 5 * 1024 * 1024) {
          throw new Error(`技能包内文件过大（超过 5MB）：${rel}`);
        }
        let textSample: string | undefined;
        if (entryBuf.byteLength <= 64 * 1024 && /\.(?:md|txt|json|yaml|yml|py|js|ts|sh|ps1|bat|html|css)$/i.test(rel)) {
          textSample = entryBuf.toString('utf8');
        }
        companions.push({ relativePath: rel, data: entryBuf, textSample });
      }
    }

    const parsed = parseSkillMarkdown(skillMdText);
    const headingMatch = parsed.body.match(/^#\s+(.+)$/m);
    const slugFromFm = parsed.name ? slugifySkillName(parsed.name) : '';
    const finalSlug = slugFromFm || detectedSlug || slugifySkillName(headingMatch?.[1] || 'imported-skill');
    const displayName =
      headingMatch?.[1]?.trim().slice(0, 60) ||
      parsed.name ||
      finalSlug;
    const description =
      parsed.description ||
      parsed.body
        .replace(/^#.*$/gm, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140) ||
      `自定义导入技能：${displayName}`;

    const safety = inspectSkillSafety(
      skillMdText,
      companions.map((c) => ({ relativePath: c.relativePath, textSample: c.textSample })),
    );
    const installedSlugs = new Set(this.listInstalledSkills().map((s) => s.slug));
    const isBuiltInConflict = this.isBuiltInSlug(finalSlug);

    return {
      slug: isBuiltInConflict ? `${finalSlug}-imported` : finalSlug,
      displayName,
      description,
      category: 'custom',
      tags: ['本地导入'],
      content: buildSkillMarkdown(isBuiltInConflict ? `${finalSlug}-imported` : finalSlug, description, parsed.body || skillMdText),
      body: parsed.body || skillMdText.trim(),
      companionFiles: companions.map((c) => ({
        relativePath: c.relativePath,
        sizeBytes: c.data.byteLength,
        base64: c.data.toString('base64'),
      })),
      safety,
      existsAlready: installedSlugs.has(finalSlug),
      isBuiltInConflict,
    };
  }

  exportSkillAsZip(slug: string): { fileName: string; buffer: Buffer } {
    const detail = this.getSkillDetail(slug);
    if (!detail) {
      throw new Error(`未找到技能：${slug}`);
    }
    const dir = detail.builtIn ? this.getBuiltInSkillDir(detail.slug) : this.getCustomSkillDir(detail.slug);
    const files = listDirFilesRecursive(dir);
    const entries: ZipEntryInput[] = files.map((f) => ({
      name: `${detail.slug}/${f.relativePath}`,
      data: fs.readFileSync(f.absPath),
    }));
    if (entries.length === 0) {
      entries.push({ name: `${detail.slug}/SKILL.md`, data: detail.content });
    }
    return {
      fileName: `${detail.slug}.zip`,
      buffer: buildZipBuffer(entries),
    };
  }

  /**
   * 将当前所有「已启用」的技能同步至指定会话工作区的 `.opencode/skills/` 目录，
   * 并自动移除已停用或已卸载的旧技能目录；返回确定性内容指纹以便触发 OpenCode 热重载。
   */
  syncEnabledSkillsToWorkspace(wsDir: string): { enabledSlugs: string[]; signature: string } {
    const skillsRoot = path.join(wsDir, '.opencode', 'skills');
    fs.mkdirSync(skillsRoot, { recursive: true });

    const installed = this.listInstalledSkills();
    const enabledList = installed.filter((s) => s.enabled);
    const enabledSlugSet = new Set(enabledList.map((s) => s.slug));

    // Remove disabled or uninstalled skill folders from this workspace
    try {
      const existingDirs = fs.readdirSync(skillsRoot, { withFileTypes: true });
      for (const entry of existingDirs) {
        if (!entry.isDirectory()) continue;
        if (!enabledSlugSet.has(entry.name)) {
          fs.rmSync(path.join(skillsRoot, entry.name), { recursive: true, force: true });
        }
      }
    } catch {
      // Non-fatal
    }

    const hash = crypto.createHash('sha256');

    for (const item of enabledList) {
      const srcDir = item.builtIn ? this.getBuiltInSkillDir(item.slug) : this.getCustomSkillDir(item.slug);
      const destDir = path.join(skillsRoot, item.slug);
      if (!fs.existsSync(srcDir)) continue;

      const srcFiles = listDirFilesRecursive(srcDir);
      const validRelSet = new Set(srcFiles.map((f) => f.relativePath));

      // Clean stale companion files inside target skill dir
      if (fs.existsSync(destDir)) {
        const destFiles = listDirFilesRecursive(destDir);
        for (const df of destFiles) {
          if (!validRelSet.has(df.relativePath)) {
            try {
              fs.unlinkSync(df.absPath);
            } catch {}
          }
        }
      } else {
        fs.mkdirSync(destDir, { recursive: true });
      }

      hash.update(`skill:${item.slug}\n`);
      for (const sf of srcFiles) {
        const targetAbs = path.join(destDir, sf.relativePath);
        fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
        const buf = fs.readFileSync(sf.absPath);
        const needWrite =
          !fs.existsSync(targetAbs) ||
          fs.statSync(targetAbs).size !== buf.length ||
          !fs.readFileSync(targetAbs).equals(buf);
        if (needWrite) {
          fs.writeFileSync(targetAbs, buf);
        }
        hash.update(`file:${sf.relativePath}:${buf.length}\n`);
        hash.update(buf);
      }
    }

    return {
      enabledSlugs: enabledList.map((s) => s.slug),
      signature: hash.digest('hex'),
    };
  }
}
