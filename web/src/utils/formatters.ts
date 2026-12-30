import { marked } from 'marked';
import type { ConversationSummary } from '../api';

export function cleanDisplayFileName(raw?: string): string {
  if (!raw) return '';
  const base = String(raw).split(/[\\/]/).pop() || String(raw);
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) {
    return base.replace(/_(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,9}$/i, '');
  }
  const stem = base.slice(0, dotIdx);
  const ext = base.slice(dotIdx);
  const cleanStem = stem.replace(/_(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{7,9}$/i, '');
  return `${cleanStem || stem}${ext}`;
}

export function renderMarkdown(md: string): string {
  if (!md) return '';
  return marked.parse(md, { async: false }) as string;
}

export function formatTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours(),
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatMessageTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const nowYear = new Date().getFullYear();
  const yearPrefix = d.getFullYear() !== nowYear ? `${d.getFullYear()}年` : '';
  return `${yearPrefix}${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}`;
}

export function formatFullDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function formatRelativeTime(iso: string): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  const d = new Date(iso);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatCompactTokens(n?: number): string {
  const val = Number(n || 0);
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 10_000) return `${(val / 1_000).toFixed(1)}K`;
  return val.toLocaleString();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function getConversationTooltip(c: ConversationSummary): string {
  const parts: string[] = [c.title, `更新于 ${formatTime(c.updatedAt)}`];
  const stages: string[] = [];
  if (c.stages?.cosmic) stages.push('COSMIC');
  if (c.stages?.reqDoc) stages.push('需求文档');
  if (c.stages?.diagrams) stages.push('架构图/UML');
  if (stages.length) parts.push(`已产出: ${stages.join(' / ')}`);
  if (c.totalTokenUsage?.totalTokens) {
    parts.push(`消耗: ${c.totalTokenUsage.totalTokens.toLocaleString()} tokens`);
  }
  return parts.join(' · ');
}

export function getSkillAvatarLetter(slug: string): string {
  const clean = (slug || 'S').trim();
  return clean.charAt(0).toUpperCase() || 'S';
}

export function getSkillAvatarTone(category: string): string {
  const map: Record<string, string> = {
    requirement: 'tone-rose',
    engineering: 'tone-indigo',
    quality: 'tone-emerald',
    office: 'tone-amber',
    custom: 'tone-slate',
  };
  return map[category] || 'tone-slate';
}

export async function copyToClipboard(text: string): Promise<boolean> {
  const content = String(text || '');
  if (!content) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(content);
      return true;
    }
  } catch {
    // Fallback below
  }
  const ta = document.createElement('textarea');
  ta.value = content;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(ta);
  }
}
