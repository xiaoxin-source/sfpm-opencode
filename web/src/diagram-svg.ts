export type DiagramSyntax = 'html' | 'architecture-json' | 'plantuml' | 'plantuml-sequence';

const escapeXml = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const charUnit = (ch: string) => (ch.charCodeAt(0) > 0x2e7f ? 12 : 6.6);

function wrapLabelByWidth(value: string, maxWidth: number, maxLines = 4): string[] {
  const text = String(value || '-').replace(/\\n/g, ' ').replace(/\s+/g, ' ').trim() || '-';
  const tokens = text.match(/[A-Za-z0-9_.-]+|./gu) || ['-'];
  const tokenWidth = (tok: string) => {
    let sum = 0;
    for (const ch of tok) sum += charUnit(ch);
    return sum;
  };
  const rows: string[] = [];
  let row = '';
  let rowWidth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const w = tokenWidth(tok);
    if (row && rowWidth + w > maxWidth) {
      if (rows.length >= maxLines - 1) {
        rows.push(`${row.trimEnd().slice(0, Math.max(1, row.trimEnd().length - 1))}…`);
        row = '';
        break;
      }
      rows.push(row.trimEnd());
      row = tok.trimStart();
      rowWidth = tokenWidth(row);
      continue;
    }
    row += tok;
    rowWidth += w;
  }
  if (row.trim()) rows.push(row.trim());
  return rows.length > 0 ? rows.slice(0, maxLines) : ['-'];
}

function svgText(value: string, x: number, y: number, className: string, maxWidthPx = 140, lineHeight = 16, maxLines = 3): string {
  const values = wrapLabelByWidth(String(value || '-'), maxWidthPx, maxLines);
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
  type SeqEvent =
    | { kind: 'banner'; text: string; tone: 'process' | 'branch' }
    | { kind: 'message'; from: string; to: string; label: string; dashed: boolean };
  const seqEvents: SeqEvent[] = [];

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
    if (/^(?:autonumber|skinparam|hide\s+footbox|left\s+to\s+right\s+direction|title\s+)/i.test(trimmed)) continue;

    const dividerMatch = trimmed.match(/^==\s*(.+?)\s*==$/);
    if (dividerMatch) {
      seqEvents.push({ kind: 'banner', text: dividerMatch[1].trim(), tone: 'process' });
      continue;
    }
    const noteOverMatch = trimmed.match(/^note\s+over\s+[^:]+:\s*(.+)$/i);
    if (noteOverMatch) {
      seqEvents.push({ kind: 'banner', text: noteOverMatch[1].trim(), tone: 'process' });
      continue;
    }
    const blockStart = trimmed.match(/^(alt|else|opt|loop)\s*(.*)$/i);
    if (blockStart) {
      const kw = blockStart[1].toLowerCase();
      const lbl = blockStart[2]?.trim();
      seqEvents.push({ kind: 'banner', text: lbl ? `[${kw}] ${lbl}` : `[${kw}]`, tone: 'branch' });
      continue;
    }
    if (/^end$/i.test(trimmed)) continue;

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
      const m = { from: revMsgWithLabel[3], to: revMsgWithLabel[1], label: revMsgWithLabel[4].trim(), dashed };
      messages.push(m);
      seqEvents.push({ kind: 'message', ...m });
      ucLinks.push({ from: m.from, to: m.to, dashed, label: m.label });
      continue;
    }
    const msgWithLabel = trimmed.match(/^([\w\u4e00-\u9fa5-]+)\s*((?:-{1,2}|\.{1,2})>)\s*([\w\u4e00-\u9fa5-]+)\s*:\s*(.+)$/);
    if (msgWithLabel) {
      const dashed = msgWithLabel[2].includes('--') || msgWithLabel[2].includes('..');
      const m = { from: msgWithLabel[1], to: msgWithLabel[3], label: msgWithLabel[4].trim(), dashed };
      messages.push(m);
      seqEvents.push({ kind: 'message', ...m });
      ucLinks.push({ from: m.from, to: m.to, dashed, label: m.label });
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
    const colGap = participants.length <= 3 ? 270 : participants.length === 4 ? 225 : 205;
    const padX = 115;
    const width = Math.max(880, padX * 2 + Math.max(1, participants.length - 1) * colGap + 40);
    const usableW = width - padX * 2 - 40;
    const positions = new Map(
      participants.map((p, i) => [p.alias, padX + i * (usableW / Math.max(participants.length - 1, 1))]),
    );
    const TITLE_H = title ? 32 : 0;
    const HEADER_BOTTOM = 94 + TITLE_H;
    let curY = HEADER_BOTTOM + 26;
    const eventParts: string[] = [];
    let stepNum = 0;

    for (const ev of seqEvents) {
      if (ev.kind === 'banner') {
        const isProc = ev.tone === 'process';
        const bannerH = isProc ? 32 : 24;
        const fill = isProc ? '#fef9c3' : '#f1f5f9';
        const stroke = isProc ? '#d97706' : '#94a3b8';
        const txtCol = isProc ? '#854d0e' : '#475569';
        const bx = 24;
        const bw = width - 48;
        const lines = wrapLabelByWidth(ev.text, bw - 36, 2);
        const effH = Math.max(bannerH, lines.length * 16 + 14);
        eventParts.push(
          `<g>` +
            `<rect x="${bx}" y="${curY}" width="${bw}" height="${effH}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>` +
            lines
              .map(
                (ln, li) =>
                  `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="${isProc ? 12.5 : 11.5}" font-weight="700" fill="${txtCol}" text-anchor="middle" x="${width / 2}" y="${curY + 20 + li * 16 - (lines.length > 1 ? 4 : 0)}">${escapeXml(ln)}</text>`,
              )
              .join('') +
            `</g>`,
        );
        curY += effH + 22;
        continue;
      }

      stepNum++;
      const from = positions.get(ev.from) ?? padX;
      const to = positions.get(ev.to) ?? width - padX;
      const cleanLabel = ev.label
        .replace(/^\d+[\.\)、]\s*/, '')
        .replace(/\\n/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const dashAttr = ev.dashed ? ' stroke-dasharray="6 4"' : '';

      if (Math.abs(from - to) < 2) {
        const loopW = 36;
        const loopH = 22;
        const maxSelfW = Math.max(150, width - from - loopW - 36);
        const lines = wrapLabelByWidth(cleanLabel, maxSelfW, 4);
        const labelBlockH = lines.length * 16;
        const topY = curY + Math.max(12, labelBlockH - 4);
        const badgeCx = from + 14;
        const badgeCy = topY - 12 - (lines.length - 1) * 16;
        eventParts.push(
          `<g>` +
            `<circle cx="${badgeCx}" cy="${badgeCy}" r="9" fill="#0f172a"/>` +
            `<text font-family="Arial,sans-serif" font-size="10" font-weight="700" fill="#ffffff" text-anchor="middle" x="${badgeCx}" y="${badgeCy + 3.5}">${stepNum}</text>` +
            lines
              .map(
                (ln, li) =>
                  `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12" fill="#1e293b" x="${badgeCx + 15}" y="${badgeCy + 4 + li * 16}">${escapeXml(ln)}</text>`,
              )
              .join('') +
            `<path fill="none" stroke="#1d4ed8" stroke-width="1.8"${dashAttr} d="M ${from} ${topY} L ${from + loopW} ${topY} L ${from + loopW} ${topY + loopH} L ${from} ${topY + loopH}"/>` +
            `<path fill="none" stroke="#1d4ed8" stroke-width="1.8" d="M ${from} ${topY + loopH} l 8 -5 M ${from} ${topY + loopH} l 8 5"/>` +
            `</g>`,
        );
        curY = topY + loopH + 28;
      } else {
        const dir = from < to ? 1 : -1;
        const spanW = Math.abs(to - from);
        const availW = Math.max(160, spanW - 44);
        const lines = wrapLabelByWidth(cleanLabel, availW, 4);
        const y = curY + lines.length * 16 + 8;
        const leftX = Math.min(from, to) + 12;
        const badgeCx = leftX + 9;
        const firstLineY = y - 10 - (lines.length - 1) * 16;
        eventParts.push(
          `<g>` +
            `<circle cx="${badgeCx}" cy="${firstLineY - 4}" r="9" fill="#0f172a"/>` +
            `<text font-family="Arial,sans-serif" font-size="10" font-weight="700" fill="#ffffff" text-anchor="middle" x="${badgeCx}" y="${firstLineY - 0.5}">${stepNum}</text>` +
            lines
              .map(
                (ln, li) =>
                  `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12" fill="#1e293b" x="${badgeCx + 15}" y="${firstLineY + li * 16}">${escapeXml(ln)}</text>`,
              )
              .join('') +
            `<line stroke="#1d4ed8" stroke-width="1.8"${dashAttr} x1="${from}" y1="${y}" x2="${to}" y2="${y}"/>` +
            `<path fill="none" stroke="#1d4ed8" stroke-width="1.8" d="M ${to} ${y} l ${-dir * 8} -5 M ${to} ${y} l ${-dir * 8} 5"/>` +
            `</g>`,
        );
        curY = y + 24;
      }
    }

    const FOOTER_TOP = Math.max(HEADER_BOTTOM + 80, curY + 10);
    const height = FOOTER_TOP + 86;

    const renderParticipantNode = (p: { alias: string; label: string; type: string }, baseTopY: number) => {
      const x = positions.get(p.alias)!;
      if (p.type === 'actor') {
        return `<g>${drawStickActor(x, baseTopY + 26, 0.95)}${svgText(p.label, x, baseTopY + 58, 'label', 120, 14, 2)}</g>`;
      }
      const fill = p.type === 'database' ? '#f0fdf4' : '#eef2ff';
      const stroke = p.type === 'database' ? '#16a34a' : '#818cf8';
      return `<g><rect fill="${fill}" stroke="${stroke}" stroke-width="1.4" x="${x - 68}" y="${baseTopY + 6}" width="136" height="44" rx="6"/>${svgText(p.label, x, baseTopY + 32, 'label', 122, 14, 2)}</g>`;
    };

    const lifelines = participants
      .map((p) => {
        const x = positions.get(p.alias)!;
        return `<line stroke="#94a3b8" stroke-dasharray="5 4" stroke-width="1.2" x1="${x}" y1="${HEADER_BOTTOM}" x2="${x}" y2="${FOOTER_TOP}"/>`;
      })
      .join('');
    const pTop = participants.map((p) => renderParticipantNode(p, 16 + TITLE_H)).join('');
    const pBottom = participants.map((p) => renderParticipantNode(p, FOOTER_TOP + 4)).join('');

    const titleEl = title
      ? `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="15" font-weight="700" fill="#0f172a" x="${width / 2}" y="24" text-anchor="middle">${escapeXml(title)}</text>`
      : '';

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;max-height:640px;">
      <style>
        .actor-head{fill:#fff;stroke:#1e293b;stroke-width:1.6}
        .actor-line{fill:none;stroke:#1e293b;stroke-width:2;stroke-linecap:round}
        .label{font-family:Arial,'Microsoft YaHei',sans-serif;font-size:12px;font-weight:600;fill:#1e293b}
      </style>
      <rect width="100%" height="100%" fill="#ffffff"/>
      ${titleEl}${lifelines}${pTop}${eventParts.join('')}${pBottom}
    </svg>`;
  }

  // Use Case Diagram (Java-aligned crisp layout with wide ovals & word-boundary wrapping)
  const effActors = actors.length > 0 ? actors : [{ alias: 'A1', label: '业务角色', type: 'actor' }];
  const effUcs = useCases.length > 0 ? useCases : [{ alias: 'UC1', label: '核心业务用例' }];
  const TITLE_H = title ? 32 : 0;
  const cols = effUcs.length > 7 ? 2 : 1;
  const perCol = Math.ceil(effUcs.length / cols);
  const ovalRx = cols === 2 ? 148 : 195;
  const ovalRy = 27;
  const rowPitch = 74;
  const width = cols === 2 ? 1080 : 900;
  const height = Math.max(300, perCol * rowPitch + 72 + TITLE_H);

  const actorCoords = new Map<string, { x: number; y: number }>();
  const actorBandH = Math.max(100, height - 96 - TITLE_H);
  const actorStep = actorBandH / Math.max(1, effActors.length);
  const actorSvg = effActors
    .map((a, i) => {
      const y = 66 + TITLE_H + actorStep * (i + 0.5);
      actorCoords.set(a.alias, { x: 162, y });
      return `<g>${drawStickActor(132, y, 1.1)}${svgText(a.label, 132, y + 36, 'label', 150, 15, 2)}</g>`;
    })
    .join('');

  const ucCoords = new Map<string, { left: number; right: number; cx: number; cy: number }>();
  const ucSvg = effUcs
    .map((uc, idx) => {
      const c = Math.floor(idx / perCol);
      const r = idx % perCol;
      const cx = (cols === 2 ? 468 : 570) + c * 335;
      const cy = 66 + TITLE_H + r * rowPitch;
      ucCoords.set(uc.alias, { left: cx - ovalRx, right: cx + ovalRx, cx, cy });
      return `<g><ellipse fill="#f8fafc" stroke="#334155" stroke-width="1.5" cx="${cx}" cy="${cy}" rx="${ovalRx}" ry="${ovalRy}"/>${svgText(uc.label, cx, cy + 4, 'uc-label', ovalRx * 1.72, 15, 2)}</g>`;
    })
    .join('');

  const linkSvg = ucLinks
    .map((l) => {
      const dashAttr = l.dashed ? ' stroke-dasharray="5 4"' : '';
      const aFrom = actorCoords.get(l.from);
      const uTo = ucCoords.get(l.to);
      if (aFrom && uTo) {
        return `<line stroke="#334155" stroke-width="1.4"${dashAttr} x1="${aFrom.x}" y1="${aFrom.y}" x2="${uTo.left}" y2="${uTo.cy}"/>`;
      }
      const uFrom = ucCoords.get(l.from);
      const aTo = actorCoords.get(l.to);
      if (uFrom && aTo) {
        return `<line stroke="#334155" stroke-width="1.4"${dashAttr} x1="${aTo.x}" y1="${aTo.y}" x2="${uFrom.left}" y2="${uFrom.cy}"/>`;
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
      .uc-label{font-family:Arial,'Microsoft YaHei',sans-serif;font-size:12.5px;fill:#0f172a}
    </style>
    <rect width="100%" height="100%" fill="#ffffff"/>
    ${titleEl}
    ${linkSvg}${actorSvg}${ucSvg}
  </svg>`;
}
