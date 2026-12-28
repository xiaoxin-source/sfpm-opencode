export type DiagramSyntax = 'html' | 'architecture-json' | 'plantuml' | 'plantuml-sequence';

const escapeXml = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const charUnit = (ch: string) => (ch.charCodeAt(0) > 0x2e7f ? 12 : 6.5);

function wrapLabelByWidth(value: string, maxWidth: number, maxLines: number): string[] {
  const chars = Array.from(String(value || '-'));
  const rows: string[] = [];
  let row = '';
  let rowWidth = 0;
  for (let i = 0; i < chars.length; i++) {
    const w = charUnit(chars[i]);
    if (row && rowWidth + w > maxWidth) {
      if (rows.length === maxLines - 1) {
        rows.push(`${row.slice(0, Math.max(1, row.length - 1))}…`);
        row = '';
        break;
      }
      rows.push(row);
      row = '';
      rowWidth = 0;
    }
    row += chars[i];
    rowWidth += w;
  }
  if (row) rows.push(row);
  return rows.slice(0, maxLines);
}

function svgText(value: string, x: number, y: number, className: string, max = 12, lineHeight = 16): string {
  const text = String(value || '-');
  const raw = Array.from({ length: Math.max(1, Math.ceil(text.length / max)) }, (_, idx) =>
    text.slice(idx * max, (idx + 1) * max),
  );
  const values =
    raw.length > 3
      ? raw.slice(0, 3).map((line, idx) => (idx === 2 ? `${line.slice(0, Math.max(1, line.length - 1))}…` : line))
      : raw;
  const startY = y - ((values.length - 1) * lineHeight) / 2;
  return `<text class="${className}" text-anchor="middle" x="${x}">${values
    .map((line, idx) => `<tspan x="${x}" y="${(startY + idx * lineHeight).toFixed(1)}">${escapeXml(line)}</tspan>`)
    .join('')}</text>`;
}

function drawStickActor(cx: number, cy: number, scale = 1): string {
  return (
    `<g>` +
    `<circle class="actor-head" cx="${cx}" cy="${cy - 17 * scale}" r="${8 * scale}"/>` +
    `<line class="actor-line" x1="${cx}" y1="${cy - 9 * scale}" x2="${cx}" y2="${cy + 5 * scale}"/>` +
    `<line class="actor-line" x1="${cx - 12 * scale}" y1="${cy - 1 * scale}" x2="${cx + 12 * scale}" y2="${cy - 1 * scale}"/>` +
    `<line class="actor-line" x1="${cx}" y1="${cy + 5 * scale}" x2="${cx - 9 * scale}" y2="${cy + 18 * scale}"/>` +
    `<line class="actor-line" x1="${cx}" y1="${cy + 5 * scale}" x2="${cx + 9 * scale}" y2="${cy + 18 * scale}"/>` +
    `</g>`
  );
}

export function renderOfflineDiagramSvg(syntax: DiagramSyntax, rawCode: string): string {
  const code = String(rawCode || '').trim();
  if (!code) return '';

  if (syntax === 'architecture-json') {
    let source: any;
    try {
      source = JSON.parse(code);
    } catch {
      return '';
    }
    const group = Array.isArray(source?.groups) ? source.groups[0] : null;
    if (!group) return '';
    const sections: any[] = Array.isArray(group.sections) ? group.sections : [];
    const width = 1160;
    let y = 68;
    const parts: string[] = [];

    for (const sec of sections) {
      const nodes: any[] = Array.isArray(sec.nodes) ? sec.nodes : [];
      const cols = Math.min(3, Math.max(1, nodes.length));
      const rows = Math.ceil(Math.max(1, nodes.length) / cols);
      const colW = (width - 72 - (cols - 1) * 14) / cols;
      const nodeH = 108;
      const secH = 44 + rows * nodeH + Math.max(0, rows - 1) * 12 + 14;
      parts.push(`<rect x="24" y="${y}" width="${width - 48}" height="${secH}" rx="10" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.5"/>`);
      parts.push(`<text x="42" y="${y + 28}" font-family="Arial,'Microsoft YaHei',sans-serif" font-size="15" font-weight="700" fill="#1d4ed8">${escapeXml(sec.title || '业务域')}</text>`);
      nodes.forEach((node: any, idx: number) => {
        const c = idx % cols;
        const r = Math.floor(idx / cols);
        const nx = 36 + c * (colW + 14);
        const ny = y + 42 + r * (nodeH + 12);
        const items: string[] = Array.isArray(node.items) ? node.items : [];
        parts.push(`<rect x="${nx}" y="${ny}" width="${colW}" height="${nodeH}" rx="8" fill="#ffffff" stroke="#bfdbfe" stroke-width="1.2"/>`);
        parts.push(`<text x="${nx + 12}" y="${ny + 24}" font-family="Arial,'Microsoft YaHei',sans-serif" font-size="13" font-weight="700" fill="#0f172a">${escapeXml(node.title || '模块')}</text>`);
        const lines = wrapLabelByWidth(items.slice(0, 6).join(' ｜ ') || '-', colW - 24, 3);
        lines.forEach((line, li) => {
          parts.push(`<text x="${nx + 12}" y="${ny + 48 + li * 18}" font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12" fill="#334155">${escapeXml(line)}</text>`);
        });
      });
      y += secH + 16;
    }
    const height = Math.max(300, y + 16);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;max-height:520px;">
      <rect width="100%" height="100%" fill="#f8fafc"/>
      <text x="${width / 2}" y="40" text-anchor="middle" font-family="Arial,'Microsoft YaHei',sans-serif" font-size="19" font-weight="700" fill="#1e3a8a">${escapeXml(group.title || '系统功能架构图')}</text>
      ${parts.join('')}
    </svg>`;
  }

  if (syntax !== 'plantuml' && syntax !== 'plantuml-sequence') return '';

  const titleMatch = code.match(/^\s*title\s+(.+)$/im);
  const title = titleMatch ? titleMatch[1].trim().replace(/^["'“”]+|["'“”]+$/g, '') : '';
  const actors: Array<{ alias: string; label: string; type: string }> = [];
  const actorMap = new Map<string, { alias: string; label: string; type: string }>();
  const useCases: Array<{ alias: string; label: string }> = [];
  const ucAliasSet = new Set<string>();
  const ucLinks: Array<{ from: string; to: string; dashed: boolean; label?: string }> = [];
  const messages: Array<{ from: string; to: string; label: string; dashed: boolean }> = [];

  const addActor = (type: string, label: string, alias: string) => {
    if (!actorMap.has(alias)) {
      const entry = { type, label, alias };
      actorMap.set(alias, entry);
      actors.push(entry);
    }
  };
  const addUseCase = (label: string, alias: string) => {
    if (!ucAliasSet.has(alias)) {
      ucAliasSet.add(alias);
      useCases.push({ label, alias });
    }
  };

  for (const rawLine of code.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("'") || /^@(?:start|end)uml/i.test(trimmed)) continue;

    const actorQuoted = trimmed.match(/^(actor|participant|database)\s+"([^"]+)"(?:\s+as\s+([\w-]+))?/i);
    if (actorQuoted) {
      addActor(actorQuoted[1].toLowerCase(), actorQuoted[2], actorQuoted[3] || actorQuoted[2]);
      continue;
    }
    const actorPlain = trimmed.match(/^(actor|participant|database)\s+([\w\u4e00-\u9fa5-]+)(?:\s+as\s+([\w-]+))?$/i);
    if (actorPlain) {
      addActor(actorPlain[1].toLowerCase(), actorPlain[2], actorPlain[3] || actorPlain[2]);
      continue;
    }
    const ucQuoted = trimmed.match(/^usecase\s+"([^"]+)"(?:\s+as\s+([\w-]+))?/i);
    if (ucQuoted) {
      addUseCase(ucQuoted[1], ucQuoted[2] || ucQuoted[1]);
      continue;
    }
    const ucParen = trimmed.match(/^(?:usecase\s+)?\(([^)\n]+)\)(?:\s+as\s+([\w-]+))?/i);
    if (ucParen) {
      addUseCase(ucParen[1].trim(), ucParen[2] || ucParen[1].trim());
      continue;
    }
    const revMsgWithLabel = trimmed.match(/^([\w\u4e00-\u9fa5-]+)\s*(<-{1,2}|<\.{1,2})\s*([\w\u4e00-\u9fa5-]+)\s*:\s*(.+)$/);
    if (revMsgWithLabel) {
      const dashed = revMsgWithLabel[2].includes('--') || revMsgWithLabel[2].includes('..');
      messages.push({ from: revMsgWithLabel[3], to: revMsgWithLabel[1], label: revMsgWithLabel[4].trim(), dashed });
      ucLinks.push({ from: revMsgWithLabel[3], to: revMsgWithLabel[1], dashed, label: revMsgWithLabel[4].trim() });
      continue;
    }
    const msgWithLabel = trimmed.match(/^([\w\u4e00-\u9fa5-]+)\s*((?:-{1,2}|\.{1,2})>)\s*([\w\u4e00-\u9fa5-]+)\s*:\s*(.+)$/);
    if (msgWithLabel) {
      const dashed = msgWithLabel[2].includes('--') || msgWithLabel[2].includes('..');
      messages.push({ from: msgWithLabel[1], to: msgWithLabel[3], label: msgWithLabel[4].trim(), dashed });
      ucLinks.push({ from: msgWithLabel[1], to: msgWithLabel[3], dashed, label: msgWithLabel[4].trim() });
      continue;
    }
    const revSimpleLink = trimmed.match(/^([\w\u4e00-\u9fa5-]+)\s*(<-{1,2}|<\.{1,2})\s*([\w\u4e00-\u9fa5-]+)$/);
    if (revSimpleLink) {
      ucLinks.push({ from: revSimpleLink[3], to: revSimpleLink[1], dashed: revSimpleLink[2].includes('.') });
      continue;
    }
    const simpleLink = trimmed.match(/^([\w\u4e00-\u9fa5-]+)\s*((?:-{1,2}|\.{1,2})>?)\s*([\w\u4e00-\u9fa5-]+)$/);
    if (simpleLink) {
      ucLinks.push({ from: simpleLink[1], to: simpleLink[3], dashed: simpleLink[2].includes('.') });
    }
  }

  const isSeq = syntax === 'plantuml-sequence' || (messages.length > 0 && useCases.length === 0);
  if (isSeq) {
    const participants =
      actors.length > 0
        ? actors
        : [
            { alias: 'A1', label: '发起角色', type: 'actor' },
            { alias: 'S1', label: '业务服务', type: 'participant' },
          ];
    const width = Math.max(880, participants.length * 195);
    const positions = new Map(
      participants.map((p, i) => [p.alias, 125 + i * ((width - 250) / Math.max(participants.length - 1, 1))]),
    );
    const TITLE_H = title ? 32 : 0;
    const TOP_H = 138 + TITLE_H;
    const ROW_H = 54;
    const height = Math.max(280, TOP_H + messages.length * ROW_H + 70);

    const pTop = participants
      .map((p) => {
        const x = positions.get(p.alias)!;
        const life = `<line stroke="#94a3b8" stroke-dasharray="5 4" x1="${x}" y1="${86 + TITLE_H}" x2="${x}" y2="${height - 42}"/>`;
        if (p.type === 'actor') {
          return `<g>${drawStickActor(x, 46 + TITLE_H, 1)}${svgText(p.label, x, 78 + TITLE_H, 'label', 10)}${life}</g>`;
        }
        const fill = p.type === 'database' ? '#f0fdf4' : '#eff6ff';
        const stroke = p.type === 'database' ? '#16a34a' : '#3b82f6';
        return `<g><rect fill="${fill}" stroke="${stroke}" stroke-width="1.5" x="${x - 64}" y="${20 + TITLE_H}" width="128" height="42" rx="6"/>${svgText(p.label, x, 44 + TITLE_H, 'label', 10)}${life}</g>`;
      })
      .join('');

    const msgSvg = messages
      .map((m, idx) => {
        const from = positions.get(m.from) ?? 125;
        const to = positions.get(m.to) ?? width - 125;
        const y = TOP_H + idx * ROW_H;
        const dir = from <= to ? 1 : -1;
        const dashAttr = m.dashed ? ' stroke-dasharray="6 4"' : '';
        const lx = Math.min(from, to) + 16;
        const maxW = Math.max(85, Math.abs(to - from) - 28);
        const cleanLabel = m.label.replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim();
        const lines = wrapLabelByWidth(`${idx + 1}. ${cleanLabel}`, maxW, 2);
        return (
          `<g>` +
          `<line stroke="#1d4ed8" stroke-width="2"${dashAttr} x1="${from}" y1="${y}" x2="${to}" y2="${y}"/>` +
          `<path fill="none" stroke="#1d4ed8" stroke-width="2" d="M ${to} ${y} l ${-dir * 8} -5 M ${to} ${y} l ${-dir * 8} 5"/>` +
          lines
            .map(
              (ln, li) =>
                `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12" fill="#1e293b" x="${lx}" y="${y - 7 - (lines.length - 1 - li) * 14}">${escapeXml(ln)}</text>`,
            )
            .join('') +
          `</g>`
        );
      })
      .join('');

    const titleEl = title
      ? `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="15" font-weight="700" fill="#0f172a" x="${width / 2}" y="24" text-anchor="middle">${escapeXml(title)}</text>`
      : '';

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;max-height:500px;">
      <style>
        .actor-head{fill:#fff;stroke:#1e293b;stroke-width:1.6}
        .actor-line{fill:none;stroke:#1e293b;stroke-width:2;stroke-linecap:round}
        .label{font-family:Arial,'Microsoft YaHei',sans-serif;font-size:12px;font-weight:600;fill:#1e293b}
      </style>
      <rect width="100%" height="100%" fill="#ffffff"/>
      ${titleEl}${pTop}${msgSvg}
    </svg>`;
  }

  // Use Case Diagram
  const effActors = actors.length > 0 ? actors : [{ alias: 'A1', label: '业务角色', type: 'actor' }];
  const effUcs = useCases.length > 0 ? useCases : [{ alias: 'UC1', label: '核心业务用例' }];
  const TITLE_H = title ? 32 : 0;
  const cols = effUcs.length > 6 ? 2 : 1;
  const perCol = Math.ceil(effUcs.length / cols);
  const width = cols === 2 ? 1020 : 800;
  const height = Math.max(340, perCol * 72 + 105 + TITLE_H);

  const actorCoords = new Map<string, { x: number; y: number }>();
  const actorStep = (height - 105 - TITLE_H) / Math.max(1, effActors.length);
  const actorSvg = effActors
    .map((a, i) => {
      const y = 82 + TITLE_H + i * actorStep + (effActors.length === 1 ? (height - 180 - TITLE_H) / 2 : 0);
      actorCoords.set(a.alias, { x: 144, y });
      return `<g>${drawStickActor(118, y, 1.15)}${svgText(a.label, 118, y + 38, 'label', 10)}</g>`;
    })
    .join('');

  const ucCoords = new Map<string, { left: number; right: number; cx: number; cy: number }>();
  const ucSvg = effUcs
    .map((uc, idx) => {
      const c = Math.floor(idx / perCol);
      const r = idx % perCol;
      const cx = 450 + c * 320;
      const cy = 88 + TITLE_H + r * 72;
      ucCoords.set(uc.alias, { left: cx - 132, right: cx + 132, cx, cy });
      return `<g><ellipse fill="#eff6ff" stroke="#2563eb" stroke-width="1.6" cx="${cx}" cy="${cy}" rx="132" ry="25"/>${svgText(uc.label, cx, cy + 4, 'uc-label', 15, 14)}</g>`;
    })
    .join('');

  const linkSvg = ucLinks
    .map((l) => {
      const dashAttr = l.dashed ? ' stroke-dasharray="5 4"' : '';
      const aFrom = actorCoords.get(l.from);
      const uTo = ucCoords.get(l.to);
      if (aFrom && uTo) {
        return `<line stroke="#475569" stroke-width="1.5"${dashAttr} x1="${aFrom.x}" y1="${aFrom.y}" x2="${uTo.left}" y2="${uTo.cy}"/>`;
      }
      const uFrom = ucCoords.get(l.from);
      const aTo = actorCoords.get(l.to);
      if (uFrom && aTo) {
        return `<line stroke="#475569" stroke-width="1.5"${dashAttr} x1="${aTo.x}" y1="${aTo.y}" x2="${uFrom.left}" y2="${uFrom.cy}"/>`;
      }
      if (uFrom && uTo && l.from !== l.to) {
        const sameCol = Math.abs(uFrom.cx - uTo.cx) < 10;
        const x1 = sameCol ? uFrom.right : uFrom.cx < uTo.cx ? uFrom.right : uFrom.left;
        const x2 = sameCol ? uTo.right : uFrom.cx < uTo.cx ? uTo.left : uTo.right;
        const midX = sameCol ? x1 + 24 : (x1 + x2) / 2;
        const midY = (uFrom.cy + uTo.cy) / 2;
        const pathD = sameCol
          ? `M ${x1} ${uFrom.cy} Q ${midX} ${midY} ${x2} ${uTo.cy}`
          : `M ${x1} ${uFrom.cy} L ${x2} ${uTo.cy}`;
        const lblSvg = l.label
          ? `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="11" fill="#64748b" text-anchor="middle" x="${midX}" y="${midY - 4}">${escapeXml(l.label)}</text>`
          : '';
        return `<g><path fill="none" stroke="#64748b" stroke-width="1.4" stroke-dasharray="5 4" d="${pathD}"/>${lblSvg}</g>`;
      }
      return '';
    })
    .join('');

  const titleEl = title
    ? `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="15" font-weight="700" fill="#0f172a" x="${width / 2}" y="24" text-anchor="middle">${escapeXml(title)}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;max-height:480px;">
    <style>
      .actor-head{fill:#fff;stroke:#1e293b;stroke-width:1.6}
      .actor-line{fill:none;stroke:#1e293b;stroke-width:2;stroke-linecap:round}
      .label{font-family:Arial,'Microsoft YaHei',sans-serif;font-size:12.5px;font-weight:600;fill:#1e293b}
      .uc-label{font-family:Arial,'Microsoft YaHei',sans-serif;font-size:11.5px;fill:#1e3a8a}
    </style>
    <rect width="100%" height="100%" fill="#ffffff"/>
    ${titleEl}
    <rect fill="#f8fafc" stroke="#94a3b8" stroke-width="1.4" stroke-dasharray="6 4" x="270" y="${42 + TITLE_H}" width="${width - 296}" height="${height - 64 - TITLE_H}" rx="10"/>
    ${linkSvg}${actorSvg}${ucSvg}
  </svg>`;
}
