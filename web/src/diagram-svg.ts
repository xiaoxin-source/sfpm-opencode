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

interface ArchJsonNode {
  title?: string;
  items?: string[];
}

interface ArchJsonSection {
  title?: string;
  nodes?: ArchJsonNode[];
}

interface ArchJsonGroup {
  title?: string;
  sections?: ArchJsonSection[];
}

interface ArchJsonPayload {
  groups?: ArchJsonGroup[];
}

export function renderOfflineDiagramSvg(syntax: DiagramSyntax, rawCode: string): string {
  const code = String(rawCode || '').trim();
  if (!code) return '';

  if (syntax === 'architecture-json') {
    let source: ArchJsonPayload;
    try {
      source = JSON.parse(code) as ArchJsonPayload;
    } catch {
      return '';
    }
    const group = Array.isArray(source?.groups) ? source.groups[0] : null;
    if (!group) return '';
    const sections: ArchJsonSection[] = Array.isArray(group.sections) ? group.sections : [];
    const width = 1160;
    let y = 68;
    const parts: string[] = [];

    for (const sec of sections) {
      const nodes: ArchJsonNode[] = Array.isArray(sec.nodes) ? sec.nodes : [];
      const cols = Math.min(3, Math.max(1, nodes.length));
      const rows = Math.ceil(Math.max(1, nodes.length) / cols);
      const colW = (width - 72 - (cols - 1) * 14) / cols;
      const nodeH = 108;
      const secH = 44 + rows * nodeH + Math.max(0, rows - 1) * 12 + 14;
      parts.push(`<rect x="24" y="${y}" width="${width - 48}" height="${secH}" rx="10" fill="#eff6ff" stroke="#93c5fd" stroke-width="1.5"/>`);
      parts.push(`<text x="42" y="${y + 28}" font-family="Arial,'Microsoft YaHei',sans-serif" font-size="15" font-weight="700" fill="#1d4ed8">${escapeXml(sec.title || '业务域')}</text>`);
      nodes.forEach((node: ArchJsonNode, idx: number) => {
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
    | { kind: 'divider'; text: string }
    | { kind: 'frame_open'; keyword: string; label: string }
    | { kind: 'frame_else'; label: string }
    | { kind: 'frame_end' }
    | { kind: 'activate'; alias: string }
    | { kind: 'deactivate'; alias: string }
    | { kind: 'message'; from: string; to: string; label: string; dashed: boolean; activateTarget?: boolean; deactivateSource?: boolean };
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
      seqEvents.push({ kind: 'divider', text: dividerMatch[1].trim() });
      continue;
    }
    const noteOverMatch = trimmed.match(/^note\s+over\s+[^:]+:\s*(.+)$/i);
    if (noteOverMatch) {
      seqEvents.push({ kind: 'divider', text: noteOverMatch[1].trim() });
      continue;
    }
    const actMatch = trimmed.match(/^(activate|deactivate)\s+([\w\u4e00-\u9fa5-]+)\b/i);
    if (actMatch) {
      seqEvents.push({
        kind: actMatch[1].toLowerCase() === 'activate' ? 'activate' : 'deactivate',
        alias: actMatch[2],
      });
      continue;
    }
    const frameOpen = trimmed.match(/^(alt|opt|loop|par|break|critical|group)\b\s*(.*)$/i);
    if (frameOpen) {
      seqEvents.push({
        kind: 'frame_open',
        keyword: frameOpen[1].toLowerCase(),
        label: (frameOpen[2] || '').trim(),
      });
      continue;
    }
    const frameElse = trimmed.match(/^else\b\s*(.*)$/i);
    if (frameElse) {
      seqEvents.push({ kind: 'frame_else', label: (frameElse[1] || '').trim() });
      continue;
    }
    if (/^end$/i.test(trimmed)) {
      seqEvents.push({ kind: 'frame_end' });
      continue;
    }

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
    const revMsgWithLabel = trimmed.match(/^([\w\u4e00-\u9fa5-]+)\s*(<-{1,2}|<\.{1,2})\s*([\w\u4e00-\u9fa5-]+)\s*(?:(\+\+|--))?\s*:\s*(.+)$/);
    if (revMsgWithLabel) {
      const dashed = revMsgWithLabel[2].includes('--') || revMsgWithLabel[2].includes('..');
      const m = { from: revMsgWithLabel[3], to: revMsgWithLabel[1], label: revMsgWithLabel[5].trim(), dashed };
      messages.push(m);
      seqEvents.push({
        kind: 'message',
        ...m,
        activateTarget: revMsgWithLabel[4] === '++',
        deactivateSource: revMsgWithLabel[4] === '--',
      });
      ucLinks.push({ from: m.from, to: m.to, dashed, label: m.label });
      continue;
    }
    const msgWithLabel = trimmed.match(/^([\w\u4e00-\u9fa5-]+)\s*((?:-{1,2}|\.{1,2})>)\s*([\w\u4e00-\u9fa5-]+)\s*(?:(\+\+|--))?\s*:\s*(.+)$/);
    if (msgWithLabel) {
      const dashed = msgWithLabel[2].includes('--') || msgWithLabel[2].includes('..');
      const m = { from: msgWithLabel[1], to: msgWithLabel[3], label: msgWithLabel[5].trim(), dashed };
      messages.push(m);
      seqEvents.push({
        kind: 'message',
        ...m,
        activateTarget: msgWithLabel[4] === '++',
        deactivateSource: msgWithLabel[4] === '--',
      });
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
    const lastAlias = participants[participants.length - 1]?.alias;
    const hasRightmostSelfCall = Boolean(
      lastAlias &&
        seqEvents.some((ev) => ev.kind === 'message' && ev.from === lastAlias && ev.to === lastAlias),
    );
    const colGap = participants.length <= 3 ? 255 : participants.length === 4 ? 215 : participants.length === 5 ? 188 : 168;
    const padX = 96;
    const rightExtra = hasRightmostSelfCall ? 110 : 0;
    const width = Math.max(820, padX * 2 + Math.max(1, participants.length - 1) * colGap + 36 + rightExtra);
    const usableW = width - padX * 2 - 20 - rightExtra;
    const positions = new Map(
      participants.map((p, i) => [p.alias, padX + 10 + i * (usableW / Math.max(participants.length - 1, 1))]),
    );
    const TITLE_H = title ? 32 : 0;
    const HEADER_BOTTOM = 94 + TITLE_H;
    let curY = HEADER_BOTTOM + 18;
    let lastMessageY = HEADER_BOTTOM + 24;
    let stepNum = 0;

    interface FrameBox {
      keyword: string;
      label: string;
      startY: number;
      dividers: Array<{ y: number; label: string }>;
      endY: number;
      depth: number;
    }
    const openFrames: FrameBox[] = [];
    const completedFrames: FrameBox[] = [];

    interface ActivationSpan {
      alias: string;
      startY: number;
      endY: number;
      depth: number;
    }
    const activeStacks = new Map<string, Array<{ startY: number; depth: number }>>();
    const activationSpans: ActivationSpan[] = [];

    const openActivation = (alias: string, startY: number) => {
      if (!positions.has(alias)) return;
      const stack = activeStacks.get(alias) || [];
      stack.push({ startY, depth: stack.length });
      activeStacks.set(alias, stack);
    };
    const closeActivation = (alias: string, endY: number) => {
      const stack = activeStacks.get(alias);
      if (!stack || stack.length === 0) return;
      const popped = stack.pop()!;
      activationSpans.push({
        alias,
        startY: popped.startY,
        endY: Math.max(popped.startY + 14, endY),
        depth: popped.depth,
      });
    };
    const isActive = (alias: string) => (activeStacks.get(alias)?.length || 0) > 0;

    const msgParts: string[] = [];

    for (let evIdx = 0; evIdx < seqEvents.length; evIdx++) {
      const ev = seqEvents[evIdx];

      if (ev.kind === 'activate') {
        openActivation(ev.alias, lastMessageY);
        continue;
      }
      if (ev.kind === 'deactivate') {
        closeActivation(ev.alias, lastMessageY);
        continue;
      }
      if (ev.kind === 'frame_open') {
        openFrames.push({
          keyword: ev.keyword,
          label: ev.label,
          startY: curY,
          dividers: [],
          endY: curY + 48,
          depth: openFrames.length,
        });
        curY += 36;
        continue;
      }
      if (ev.kind === 'frame_else') {
        const top = openFrames[openFrames.length - 1];
        if (top) {
          top.dividers.push({ y: curY + 2, label: ev.label });
          curY += 28;
        }
        continue;
      }
      if (ev.kind === 'frame_end') {
        const closed = openFrames.pop();
        if (closed) {
          closed.endY = Math.max(closed.startY + 42, curY + 6);
          completedFrames.push(closed);
          curY = closed.endY + 18;
        }
        continue;
      }
      if (ev.kind === 'divider') {
        const bx = 26;
        const bw = width - 52;
        const lines = wrapLabelByWidth(ev.text, bw - 36, 2);
        const effH = Math.max(28, lines.length * 16 + 10);
        msgParts.push(
          `<g>` +
            `<rect x="${bx}" y="${curY}" width="${bw}" height="${effH}" rx="4" fill="#f1f5f9" stroke="#94a3b8" stroke-width="1.1"/>` +
            lines
              .map(
                (ln, li) =>
                  `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12" font-weight="700" fill="#334155" text-anchor="middle" x="${width / 2}" y="${curY + 18 + li * 16 - (lines.length > 1 ? 4 : 0)}">${escapeXml(ln)}</text>`,
              )
              .join('') +
            `</g>`,
        );
        curY += effH + 16;
        continue;
      }

      stepNum++;
      const rawFrom = positions.get(ev.from) ?? padX + 10;
      const rawTo = positions.get(ev.to) ?? width - padX - 10;
      const cleanLabel = ev.label
        .replace(/^\d+[.)、]\s*/, '')
        .replace(/\\n/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const dashAttr = ev.dashed ? ' stroke-dasharray="5 3"' : '';

      const nextEv = seqEvents[evIdx + 1];
      const willActivateTarget = ev.activateTarget || (nextEv?.kind === 'activate' && nextEv.alias === ev.to);
      const fromActive = isActive(ev.from);
      const toActive = isActive(ev.to) || willActivateTarget;

      if (Math.abs(rawFrom - rawTo) < 2) {
        const barOffset = fromActive ? 5 : 0;
        const xBase = rawFrom + barOffset;
        const loopW = 34;
        const loopH = 20;
        const maxSelfW = Math.max(150, width - xBase - loopW - 28);
        const lines = wrapLabelByWidth(`${stepNum} ${cleanLabel}`, maxSelfW, 4);
        const topY = curY + lines.length * 16 + 4;
        const firstLineY = topY - 6 - (lines.length - 1) * 16;
        msgParts.push(
          `<g>` +
            lines
              .map((ln, li) => {
                if (li === 0 && ln.startsWith(`${stepNum} `)) {
                  const rest = ln.slice(String(stepNum).length + 1);
                  return `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12.5" fill="#0f172a" x="${xBase + 8}" y="${firstLineY}"><tspan font-weight="700">${stepNum}</tspan> ${escapeXml(rest)}</text>`;
                }
                return `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12.5" fill="#0f172a" x="${xBase + 8}" y="${firstLineY + li * 16}">${escapeXml(ln)}</text>`;
              })
              .join('') +
            `<path fill="none" stroke="#0f172a" stroke-width="1.4"${dashAttr} d="M ${xBase} ${topY} L ${xBase + loopW} ${topY} L ${xBase + loopW} ${topY + loopH} L ${xBase} ${topY + loopH}"/>` +
            `<polygon points="${xBase},${topY + loopH} ${xBase + 10},${topY + loopH - 4.5} ${xBase + 7},${topY + loopH} ${xBase + 10},${topY + loopH + 4.5}" fill="#0f172a"/>` +
            `</g>`,
        );
        lastMessageY = topY;
        if (ev.activateTarget) openActivation(ev.to, topY);
        if (ev.deactivateSource) closeActivation(ev.from, topY + loopH);
        curY = topY + loopH + 20;
      } else {
        const dir = rawFrom < rawTo ? 1 : -1;
        const x1 = rawFrom + (fromActive ? dir * 5 : 0);
        const x2 = rawTo - (toActive ? dir * 5 : 0);
        const spanW = Math.abs(x2 - x1);
        const availW = Math.max(135, spanW - 18);
        const lines = wrapLabelByWidth(`${stepNum} ${cleanLabel}`, availW, 4);
        const y = curY + lines.length * 16 + 6;
        const leftX = Math.min(x1, x2) + 8;
        const firstLineY = y - 7 - (lines.length - 1) * 16;
        msgParts.push(
          `<g>` +
            lines
              .map((ln, li) => {
                if (li === 0 && ln.startsWith(`${stepNum} `)) {
                  const rest = ln.slice(String(stepNum).length + 1);
                  return `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12.5" fill="#0f172a" x="${leftX}" y="${firstLineY}"><tspan font-weight="700">${stepNum}</tspan> ${escapeXml(rest)}</text>`;
                }
                return `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12.5" fill="#0f172a" x="${leftX}" y="${firstLineY + li * 16}">${escapeXml(ln)}</text>`;
              })
              .join('') +
            `<line stroke="#0f172a" stroke-width="1.4"${dashAttr} x1="${x1}" y1="${y}" x2="${x2 - dir * 5}" y2="${y}"/>` +
            `<polygon points="${x2},${y} ${x2 - dir * 10},${y - 4.5} ${x2 - dir * 7},${y} ${x2 - dir * 10},${y + 4.5}" fill="#0f172a"/>` +
            `</g>`,
        );
        lastMessageY = y;
        if (ev.activateTarget) openActivation(ev.to, y);
        if (ev.deactivateSource) closeActivation(ev.from, y);
        curY = y + 18;
      }
    }

    while (openFrames.length > 0) {
      const f = openFrames.pop()!;
      f.endY = Math.max(f.startY + 42, curY + 6);
      completedFrames.push(f);
      curY = f.endY + 14;
    }
    for (const [alias, stack] of activeStacks.entries()) {
      while (stack.length > 0) {
        const popped = stack.pop()!;
        activationSpans.push({
          alias,
          startY: popped.startY,
          endY: Math.max(popped.startY + 14, lastMessageY + 6),
          depth: popped.depth,
        });
      }
    }

    const FOOTER_TOP = Math.max(HEADER_BOTTOM + 72, curY + 12);
    const height = FOOTER_TOP + 88;

    const drawDatabaseCylinder = (cx: number, topY: number, label: string) => {
      const rx = 24;
      const ry = 7.5;
      const bodyTop = topY + 10;
      const bodyBot = topY + 38;
      return (
        `<g>` +
        `<path d="M ${cx - rx} ${bodyTop} L ${cx - rx} ${bodyBot} A ${rx} ${ry} 0 0 0 ${cx + rx} ${bodyBot} L ${cx + rx} ${bodyTop} Z" fill="#e2e8f0" stroke="#334155" stroke-width="1.4"/>` +
        `<ellipse cx="${cx}" cy="${bodyTop}" rx="${rx}" ry="${ry}" fill="#f1f5f9" stroke="#334155" stroke-width="1.4"/>` +
        svgText(label, cx, topY + 58, 'label', 124, 14, 2) +
        `</g>`
      );
    };

    const renderParticipantNode = (p: { alias: string; label: string; type: string }, baseTopY: number) => {
      const x = positions.get(p.alias)!;
      if (p.type === 'actor') {
        return `<g>${drawStickActor(x, baseTopY + 26, 0.95)}${svgText(p.label, x, baseTopY + 58, 'label', 120, 14, 2)}</g>`;
      }
      if (p.type === 'database') {
        return drawDatabaseCylinder(x, baseTopY, p.label);
      }
      const boxW = Math.min(144, Math.max(106, p.label.length * 13 + 26));
      return `<g><rect fill="#f1f5f9" stroke="#475569" stroke-width="1.4" x="${x - boxW / 2}" y="${baseTopY + 12}" width="${boxW}" height="38" rx="3"/>${svgText(p.label, x, baseTopY + 35, 'label', boxW - 14, 14, 2)}</g>`;
    };

    const frameBgParts: string[] = [];
    const frameBorderParts: string[] = [];
    for (const f of completedFrames) {
      const inset = 16 + f.depth * 10;
      const fx = inset;
      const fw = width - inset * 2;
      const fh = f.endY - f.startY;
      const firstBandEndY = f.dividers.length > 0 ? f.dividers[0].y : f.endY;
      frameBgParts.push(
        `<rect x="${fx}" y="${f.startY}" width="${fw}" height="${Math.max(24, firstBandEndY - f.startY)}" fill="#f1f5f9" fill-opacity="0.72"/>`,
      );
      const tabW = Math.max(54, f.keyword.length * 9 + 24);
      const tabH = 22;
      const tabPath = `M ${fx} ${f.startY} L ${fx + tabW} ${f.startY} L ${fx + tabW} ${f.startY + tabH - 8} L ${fx + tabW - 8} ${f.startY + tabH} L ${fx} ${f.startY + tabH} Z`;
      const condText = f.label ? `[${f.label.replace(/^\[|\]$/g, '')}]` : '';
      const dividersSvg = f.dividers
        .map((d) => {
          const dCond = d.label ? `[${d.label.replace(/^\[|\]$/g, '')}]` : '';
          return (
            `<line x1="${fx}" y1="${d.y}" x2="${fx + fw}" y2="${d.y}" stroke="#0f172a" stroke-width="1.2" stroke-dasharray="4 3"/>` +
            (dCond
              ? `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="11.5" font-weight="700" fill="#0f172a" x="${fx + 8}" y="${d.y + 15}">${escapeXml(dCond)}</text>`
              : '')
          );
        })
        .join('');

      frameBorderParts.push(
        `<g>` +
          `<rect x="${fx}" y="${f.startY}" width="${fw}" height="${fh}" fill="none" stroke="#0f172a" stroke-width="1.5"/>` +
          `<path d="${tabPath}" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.3"/>` +
          `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="12" font-weight="700" fill="#0f172a" text-anchor="middle" x="${fx + (tabW - 6) / 2}" y="${f.startY + 15}">${escapeXml(f.keyword)}</text>` +
          (condText
            ? `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="11.5" font-weight="700" fill="#0f172a" x="${fx + tabW + 12}" y="${f.startY + 15}">${escapeXml(condText)}</text>`
            : '') +
          dividersSvg +
          `</g>`,
      );
    }

    const lifelines = participants
      .map((p) => {
        const x = positions.get(p.alias)!;
        return `<line stroke="#64748b" stroke-dasharray="5 4" stroke-width="1.15" x1="${x}" y1="${HEADER_BOTTOM}" x2="${x}" y2="${FOOTER_TOP}"/>`;
      })
      .join('');

    const activationSvg = activationSpans
      .map((sp) => {
        const x = positions.get(sp.alias)! + sp.depth * 4;
        return `<rect x="${x - 5}" y="${sp.startY}" width="10" height="${sp.endY - sp.startY}" fill="#ffffff" stroke="#0f172a" stroke-width="1.3"/>`;
      })
      .join('');

    const pTop = participants.map((p) => renderParticipantNode(p, 16 + TITLE_H)).join('');
    const pBottom = participants.map((p) => renderParticipantNode(p, FOOTER_TOP + 4)).join('');

    const titleEl = title
      ? `<text font-family="Arial,'Microsoft YaHei',sans-serif" font-size="15" font-weight="700" fill="#0f172a" x="${width / 2}" y="24" text-anchor="middle">${escapeXml(title)}</text>`
      : '';

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;max-height:640px;">
      <style>
        .actor-head{fill:#fff;stroke:#334155;stroke-width:1.6}
        .actor-line{fill:none;stroke:#334155;stroke-width:1.8;stroke-linecap:round}
        .label{font-family:Arial,'Microsoft YaHei',sans-serif;font-size:12.5px;font-weight:600;fill:#0f172a}
      </style>
      <rect width="100%" height="100%" fill="#ffffff"/>
      ${titleEl}${frameBgParts.join('')}${lifelines}${activationSvg}${frameBorderParts.join('')}${pTop}${msgParts.join('')}${pBottom}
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
