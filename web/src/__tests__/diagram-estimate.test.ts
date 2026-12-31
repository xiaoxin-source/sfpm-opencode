import { describe, expect, it } from 'vitest';
import { estimateDiagramCounts, formatDiagramEstimateDetail } from '../utils/diagram-estimate';

describe('estimateDiagramCounts', () => {
  const counts = {
    一级模块: 4,
    二级模块: 23,
    三级模块: 68,
  };

  it('returns zero selection when no diagram kind is enabled', () => {
    const res = estimateDiagramCounts({
      includeArchitecture: false,
      includeUseCase: false,
      useCaseGroupByHeader: '二级模块',
      includeSequence: false,
      sequenceGroupByHeader: '二级模块',
      maxDiagrams: 0,
      groupCountByHeader: counts,
    });
    expect(res.hasSelection).toBe(false);
    expect(res.effectiveTotal).toBe(0);
    expect(res.breakdown).toHaveLength(0);
  });

  it('estimates architecture only even without groupCountByHeader', () => {
    const res = estimateDiagramCounts({
      includeArchitecture: true,
      includeUseCase: false,
      useCaseGroupByHeader: '二级模块',
      includeSequence: false,
      sequenceGroupByHeader: '二级模块',
      maxDiagrams: 0,
    });
    expect(res.hasSelection).toBe(true);
    expect(res.hasCompleteCounts).toBe(true);
    expect(res.effectiveTotal).toBe(1);
    expect(formatDiagramEstimateDetail(res)).toBe('系统功能架构图 1 张');
  });

  it('dynamically reflects different groupByHeader choices for use-case and sequence diagrams', () => {
    const res = estimateDiagramCounts({
      includeArchitecture: true,
      includeUseCase: true,
      useCaseGroupByHeader: '一级模块',
      includeSequence: true,
      sequenceGroupByHeader: '二级模块',
      maxDiagrams: 0,
      groupCountByHeader: counts,
    });
    expect(res.hasCompleteCounts).toBe(true);
    expect(res.rawTotal).toBe(1 + 4 + 23);
    expect(res.effectiveTotal).toBe(28);
    expect(res.capped).toBe(false);
    expect(formatDiagramEstimateDetail(res)).toBe(
      '系统功能架构图 1 张 · 业务用例图 4 张（按「一级模块」） · 业务时序图 23 张（按「二级模块」）',
    );
  });

  it('applies maxDiagrams cap in backend allocation order (architecture -> useCase -> sequence)', () => {
    const res = estimateDiagramCounts({
      includeArchitecture: true,
      includeUseCase: true,
      useCaseGroupByHeader: '二级模块',
      includeSequence: true,
      sequenceGroupByHeader: '二级模块',
      maxDiagrams: 10,
      groupCountByHeader: counts,
    });
    expect(res.rawTotal).toBe(47);
    expect(res.effectiveTotal).toBe(10);
    expect(res.capped).toBe(true);
    expect(res.capLimit).toBe(10);
    expect(res.architectureCount).toBe(1);
    expect(res.useCaseCount).toBe(9);
    expect(res.sequenceCount).toBe(0);
    expect(formatDiagramEstimateDetail(res)).toBe(
      '系统功能架构图 1 张 · 业务用例图 9 张（按「二级模块」） · 业务时序图 0 张（受上限限制）',
    );
  });

  it('gracefully marks incomplete counts on legacy cards missing groupCountByHeader', () => {
    const res = estimateDiagramCounts({
      includeArchitecture: true,
      includeUseCase: true,
      useCaseGroupByHeader: '二级模块',
      includeSequence: false,
      sequenceGroupByHeader: '二级模块',
      maxDiagrams: 0,
    });
    expect(res.hasSelection).toBe(true);
    expect(res.hasCompleteCounts).toBe(false);
  });
});
