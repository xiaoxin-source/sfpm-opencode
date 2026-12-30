import { describe, expect, it } from 'vitest';
import {
  cleanDisplayFileName,
  formatBytes,
  formatCompactTokens,
  formatFullDateTime,
  formatMessageTime,
  getConversationTooltip,
  getSkillAvatarLetter,
  getSkillAvatarTone,
  renderMarkdown,
} from '../utils/formatters';

describe('formatters utilities', () => {
  it('cleans uploaded random hash suffix and path segments from file names', () => {
    expect(cleanDisplayFileName('uploads/订单需求清单_my82pucw.xlsx')).toBe('订单需求清单.xlsx');
    expect(cleanDisplayFileName('C:\\tmp\\标准模板_ab12cd34.docx')).toBe('标准模板.docx');
    expect(cleanDisplayFileName('普通文件名_20261230.xlsx')).toBe('普通文件名_20261230.xlsx');
    expect(cleanDisplayFileName('')).toBe('');
  });

  it('formats Chinese message timestamps and full date-time tooltips', () => {
    const nowYear = new Date().getFullYear();
    const sameYearIso = new Date(nowYear, 7, 10, 15, 41, 5).toISOString();
    expect(formatMessageTime(sameYearIso)).toBe('8月10日 15:41');
    expect(formatFullDateTime(sameYearIso)).toBe(`${nowYear}年8月10日 15:41:05`);

    const prevYearIso = new Date(nowYear - 1, 0, 5, 9, 4, 30).toISOString();
    expect(formatMessageTime(prevYearIso)).toBe(`${nowYear - 1}年1月5日 09:04`);
    expect(formatMessageTime('invalid')).toBe('');
  });

  it('formats compact tokens and byte sizes accurately', () => {
    expect(formatCompactTokens(0)).toBe('0');
    expect(formatCompactTokens(9800)).toBe('9,800');
    expect(formatCompactTokens(12500)).toBe('12.5K');
    expect(formatCompactTokens(2_450_000)).toBe('2.45M');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
  });

  it('builds conversation tooltip with stages and token totals', () => {
    const tip = getConversationTooltip({
      id: 'c1',
      title: '订单结算系统',
      createdAt: '2026-12-30T08:00:00.000Z',
      updatedAt: '2026-12-30T08:30:00.000Z',
      messageCount: 4,
      artifactCount: 2,
      stages: { cosmic: true, reqDoc: true, diagrams: false },
      totalTokenUsage: {
        promptTokens: 1000,
        completionTokens: 500,
        totalTokens: 1500,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        requestCount: 2,
      },
      isRunning: false,
    });
    expect(tip).toContain('订单结算系统');
    expect(tip).toContain('已产出: COSMIC / 需求文档');
    expect(tip).toContain('1,500 tokens');
  });

  it('maps skill avatars and renders markdown safely', () => {
    expect(getSkillAvatarLetter('cosmic-methodology')).toBe('C');
    expect(getSkillAvatarTone('requirement')).toBe('tone-rose');
    expect(getSkillAvatarTone('unknown')).toBe('tone-slate');
    expect(renderMarkdown('**SFPM**')).toContain('<strong>SFPM</strong>');
  });
});
