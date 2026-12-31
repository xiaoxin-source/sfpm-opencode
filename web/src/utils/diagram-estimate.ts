export interface DiagramEstimateInput {
  includeArchitecture: boolean;
  includeUseCase: boolean;
  useCaseGroupByHeader: string;
  includeSequence: boolean;
  sequenceGroupByHeader: string;
  maxDiagrams: number;
  groupCountByHeader?: Record<string, number>;
}

export interface DiagramEstimateBreakdownItem {
  kind: 'architecture' | 'useCase' | 'sequence';
  label: string;
  rawCount: number;
  count: number;
  groupByHeader?: string;
}

export interface DiagramEstimateResult {
  hasSelection: boolean;
  hasCompleteCounts: boolean;
  architectureCount: number;
  useCaseCount: number;
  sequenceCount: number;
  rawTotal: number;
  effectiveTotal: number;
  capped: boolean;
  capLimit: number;
  breakdown: DiagramEstimateBreakdownItem[];
}

function readHeaderCount(
  groupCountByHeader: Record<string, number> | undefined,
  header: string,
): number | null {
  if (!groupCountByHeader || !header) return null;
  const val = groupCountByHeader[header];
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return Math.floor(val);
}

/**
 * 根据用户当前勾选的图种、各图种切图列与张数上限，实时计算预估生成张数（与后端 picPlanTasks 口径完全一致）。
 */
export function estimateDiagramCounts(input: DiagramEstimateInput): DiagramEstimateResult {
  const hasSelection = input.includeArchitecture || input.includeUseCase || input.includeSequence;
  const normalizedMax =
    Number.isFinite(input.maxDiagrams) && input.maxDiagrams > 0
      ? Math.max(1, Math.min(500, Math.floor(input.maxDiagrams)))
      : 0;

  if (!hasSelection) {
    return {
      hasSelection: false,
      hasCompleteCounts: true,
      architectureCount: 0,
      useCaseCount: 0,
      sequenceCount: 0,
      rawTotal: 0,
      effectiveTotal: 0,
      capped: false,
      capLimit: normalizedMax,
      breakdown: [],
    };
  }

  const rawArch = input.includeArchitecture ? 1 : 0;
  const ucCountOrNull = input.includeUseCase
    ? readHeaderCount(input.groupCountByHeader, input.useCaseGroupByHeader)
    : 0;
  const seqCountOrNull = input.includeSequence
    ? readHeaderCount(input.groupCountByHeader, input.sequenceGroupByHeader)
    : 0;

  const hasCompleteCounts = ucCountOrNull !== null && seqCountOrNull !== null;
  const rawUseCase = ucCountOrNull ?? 0;
  const rawSequence = seqCountOrNull ?? 0;
  const rawTotal = rawArch + rawUseCase + rawSequence;

  let architectureCount = rawArch;
  let useCaseCount = rawUseCase;
  let sequenceCount = rawSequence;
  let capped = false;

  if (hasCompleteCounts && normalizedMax > 0) {
    let remaining = normalizedMax;
    architectureCount = Math.min(rawArch, remaining);
    remaining -= architectureCount;
    useCaseCount = Math.min(rawUseCase, remaining);
    remaining -= useCaseCount;
    sequenceCount = Math.min(rawSequence, remaining);
    capped = rawTotal > normalizedMax;
  }

  const breakdown: DiagramEstimateBreakdownItem[] = [];
  if (input.includeArchitecture) {
    breakdown.push({
      kind: 'architecture',
      label: '系统功能架构图',
      rawCount: rawArch,
      count: architectureCount,
    });
  }
  if (input.includeUseCase) {
    breakdown.push({
      kind: 'useCase',
      label: '业务用例图',
      rawCount: rawUseCase,
      count: useCaseCount,
      groupByHeader: input.useCaseGroupByHeader,
    });
  }
  if (input.includeSequence) {
    breakdown.push({
      kind: 'sequence',
      label: '业务时序图',
      rawCount: rawSequence,
      count: sequenceCount,
      groupByHeader: input.sequenceGroupByHeader,
    });
  }

  const effectiveTotal = architectureCount + useCaseCount + sequenceCount;

  return {
    hasSelection: true,
    hasCompleteCounts,
    architectureCount,
    useCaseCount,
    sequenceCount,
    rawTotal,
    effectiveTotal,
    capped,
    capLimit: normalizedMax,
    breakdown,
  };
}

export function formatDiagramEstimateDetail(estimate: DiagramEstimateResult): string {
  return estimate.breakdown
    .map((item) => {
      const groupSuffix = item.groupByHeader ? `（按「${item.groupByHeader}」）` : '';
      if (estimate.capped && item.count === 0 && item.rawCount > 0) {
        return `${item.label} 0 张（受上限限制）`;
      }
      return `${item.label} ${item.count} 张${groupSuffix}`;
    })
    .join(' · ');
}
