import fs from 'node:fs';
import path from 'node:path';
import { type Genesis, MARKER, hotState, mergeThreads, oneLine, startCampaign } from './campaign.js';

export interface BagItem {
  name: string;
  desc: string;
  tag?: string;
}

export interface HudNpc {
  name: string;
  desc: string;
  location?: string;
  nearby?: boolean;
}

export interface HudNote {
  id?: string;
  label: string;
  text: string;
  kind?: 'clue' | 'rumor' | 'journal' | 'timeline';
  day?: string;
  turn?: number;
}

export interface HudStatusItem {
  label: string;
  text: string;
  tone?: 'normal' | 'good' | 'warn' | 'danger';
}

export interface HudPlace {
  name: string;
  desc: string;
}

export interface HudState {
  version: 1;
  playerName: string;
  sessionTurn: number;
  totalTurn: number;
  time: string;
  weather: string;
  location: string;
  money: string;
  bag: BagItem[];
  bagNote?: string;
  npcs: HudNpc[];
  notes: HudNote[];
  status: HudStatusItem[];
  places: HudPlace[];
  updatedAt: string;
}

export interface SyncTurnInput {
  advance_turn?: boolean;
  reset_session_turn?: boolean;
  session_turn?: number;
  player_name?: string;
  time?: string;
  weather?: string;
  location?: string;
  money?: string;
  bag_add?: BagItem[];
  bag_remove?: string[];
  bag_note?: string;
  npcs_upsert?: HudNpc[];
  npcs_remove?: string[];
  notes_add?: HudNote[];
  status_set?: HudStatusItem[];
  places_upsert?: HudPlace[];
  state_patch?: {
    edge?: string;
    threads?: Record<string, string>;
    body_state?: string;
    aptitude?: string;
    bag_summary?: string;
    leftover_items?: string;
    active_npcs_upsert?: Array<{ name: string; line: string }>;
    active_npcs_remove?: string[];
    event_log?: { label: string; text: string };
  };
}

export interface LoadContextOptions {
  focus?: string;
  include_history?: boolean;
  include_world?: boolean;
  include_npcs?: boolean;
  include_full_critic?: boolean;
  reset_session_turn?: boolean;
}

export interface ResetHudInput {
  genesis: Genesis;
  player_name?: string;
  time?: string;
  weather?: string;
  location?: string;
  money?: string;
  bag?: BagItem[];
  bag_note?: string;
  npcs?: HudNpc[];
  notes?: HudNote[];
  status?: HudStatusItem[];
  places?: HudPlace[];
}

export function resolvePaths(workspaceRoot: string) {
  return {
    root: workspaceRoot,
    hudJson: path.join(workspaceRoot, 'my_journal', 'hud_state.json'),
    notesMd: path.join(workspaceRoot, 'my_journal', 'notes.md'),
    stateMd: path.join(workspaceRoot, '.gm_secret', 'state.md'),
    criticMd: path.join(workspaceRoot, '.gm_secret', 'critic_state.md'),
    worldMd: path.join(workspaceRoot, '.gm_secret', 'world_bible.md'),
    npcsMd: path.join(workspaceRoot, '.gm_secret', 'npcs.md'),
  };
}

function defaultHudState(): HudState {
  return {
    version: 1,
    playerName: '旅人',
    sessionTurn: 0,
    totalTurn: 1,
    time: '待同步',
    weather: '未知',
    location: '未知地点',
    money: '无',
    bag: [],
    bagNote: '',
    npcs: [],
    notes: [],
    status: [{ label: '体感', text: '正常', tone: 'normal' }],
    places: [],
    updatedAt: new Date().toISOString(),
  };
}

export function readHudState(workspaceRoot: string): HudState {
  const { hudJson } = resolvePaths(workspaceRoot);
  if (!fs.existsSync(hudJson)) {
    return defaultHudState();
  }
  try {
    const raw = fs.readFileSync(hudJson, 'utf8');
    const parsed = JSON.parse(raw) as Partial<HudState>;
    return {
      ...defaultHudState(),
      ...parsed,
      bag: Array.isArray(parsed.bag) ? parsed.bag : [],
      npcs: Array.isArray(parsed.npcs) ? parsed.npcs : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      status: Array.isArray(parsed.status) ? parsed.status : [],
      places: Array.isArray(parsed.places) ? parsed.places : [],
    };
  } catch {
    throw new Error('公开手账读取失败，请检查 hud_state.json。');
  }
}

export function writeHudState(workspaceRoot: string, state: HudState): void {
  const { hudJson } = resolvePaths(workspaceRoot);
  fs.mkdirSync(path.dirname(hudJson), { recursive: true });
  const tmpPath = `${hudJson}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, hudJson);
}

function detectEol(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceBulletField(content: string, fieldName: string, newValue: string): string {
  const pattern = new RegExp(`^([-*]\\s*\\*\\*${escapeRegExp(fieldName)}\\*\\*\\s*[：:]\\s*).*$`, 'm');
  if (pattern.test(content)) {
    return content.replace(pattern, (_, prefix) => prefix + oneLine(newValue));
  }
  return content;
}

function readBulletNumber(content: string, fieldName: string): number | null {
  const pattern = new RegExp(`^[-*]\\s*\\*\\*${escapeRegExp(fieldName)}\\*\\*\\s*[：:]\\s*(\\d+)`, 'm');
  const m = content.match(pattern);
  return m ? Number(m[1]) : null;
}

function renderState(
  raw: string,
  hud: HudState,
  input: SyncTurnInput
): string {
  const eol = detectEol(raw);
  const totalTurn = hud.totalTurn;

  const setField = (key: string, val?: string) => {
    if (val === undefined) return;
    raw = replaceBulletField(raw, key, val);
  };

  raw = replaceBulletField(raw, '累计回合数', String(totalTurn));
  setField('异禀边界', input.state_patch?.edge);
  setField('当前时间', input.time);
  setField('当前天气', input.weather);
  setField('主角所在', input.location);
  setField('主角姓名', input.player_name);
  setField('随身银钱', input.money);
  setField('身体状态', input.state_patch?.body_state ?? input.status_set?.[0]?.text);
  setField('已测明资质', input.state_patch?.aptitude);
  const changedBag = input.bag_add?.length || input.bag_remove?.length;
  const summary = changedBag && raw.includes(MARKER)
    ? hud.bag.map(b => b.tag ? `${b.name}(${b.tag})` : b.name).join('；') || '无'
    : undefined;
  setField('随身物品', input.state_patch?.bag_summary ?? summary);
  setField('遗留原处物品', input.state_patch?.leftover_items);

  if (input.state_patch?.threads) raw = mergeThreads(raw, input.state_patch.threads);

  // Re-split after field replacements for section-level edits
  let updatedLines = raw.split(/\r?\n/);

  const findSectionRange = (headingPrefix: string): [number, number] | null => {
    const startIdx = updatedLines.findIndex((l) => l.trim().startsWith(headingPrefix));
    if (startIdx === -1) return null;
    let endIdx = updatedLines.length;
    for (let i = startIdx + 1; i < updatedLines.length; i++) {
      if (/^##\s+/.test(updatedLines[i])) {
        endIdx = i;
        break;
      }
    }
    return [startIdx, endIdx];
  };

  // Upsert or remove active NPCs
  if (input.state_patch?.active_npcs_remove?.length || input.state_patch?.active_npcs_upsert?.length) {
    const range = findSectionRange('## 当前区域活跃 NPC');
    if (range) {
      let [startIdx, endIdx] = range;
      const removeNames = new Set(input.state_patch?.active_npcs_remove ?? []);
      if (removeNames.size > 0) {
        const before = updatedLines.slice(0, startIdx + 1);
        const body = updatedLines.slice(startIdx + 1, endIdx).filter((line) => {
          const m = line.match(/^[-*]\s*\*\*([^*]+)\*\*/);
          if (!m) return true;
          const fullName = m[1].trim();
          const baseName = fullName.split(/[（(]/)[0].trim();
          return !removeNames.has(fullName) && !removeNames.has(baseName);
        });
        const after = updatedLines.slice(endIdx);
        updatedLines = [...before, ...body, ...after];
      }

      const newRange = findSectionRange('## 当前区域活跃 NPC');
      if (newRange && input.state_patch?.active_npcs_upsert?.length) {
        let [sIdx, eIdx] = newRange;
        for (const item of input.state_patch.active_npcs_upsert) {
          const targetBase = item.name.split(/[（(]/)[0].trim();
          let matchedIdx = -1;
          for (let i = sIdx + 1; i < eIdx; i++) {
            const m = updatedLines[i].match(/^[-*]\s*\*\*([^*]+)\*\*/);
            if (!m) continue;
            const fullName = m[1].trim();
            const baseName = fullName.split(/[（(]/)[0].trim();
            if (fullName === item.name || baseName === targetBase) {
              matchedIdx = i;
              break;
            }
          }
          const formatted = '- ' + oneLine(item.line).replace(/^[-*] +/, '');
          if (matchedIdx !== -1) {
            updatedLines[matchedIdx] = formatted;
          } else {
            // Insert before trailing blank lines of the section
            let insertAt = eIdx;
            while (insertAt > sIdx + 1 && updatedLines[insertAt - 1].trim() === '') {
              insertAt--;
            }
            updatedLines.splice(insertAt, 0, formatted);
            eIdx++;
          }
        }
      }
    }
  }

  // Append event log under 近期大事记与暗线 / 世界大事记与暗线
  if (input.state_patch?.event_log) {
    const range =
      findSectionRange('## 近期大事记与暗线') ??
      findSectionRange('## 世界大事记与暗线');
    const logLine = `- **${oneLine(input.state_patch.event_log.label)}**：${oneLine(input.state_patch.event_log.text)}`;
    if (range) {
      let [sIdx, eIdx] = range;
      let insertAt = eIdx;
      while (insertAt > sIdx + 1 && updatedLines[insertAt - 1].trim() === '') {
        insertAt--;
      }
      updatedLines.splice(insertAt, 0, logLine);
    } else {
      updatedLines.push(logLine);
    }
  }

  return updatedLines.join(eol);
}

function appendNotesMarkdown(workspaceRoot: string, notesAdd?: HudNote[]): void {
  if (!notesAdd || notesAdd.length === 0) return;
  const { notesMd } = resolvePaths(workspaceRoot);
  fs.mkdirSync(path.dirname(notesMd), { recursive: true });
  let raw = fs.existsSync(notesMd) ? fs.readFileSync(notesMd, 'utf8') : '# 穿越者手记\n';
  const eol = detectEol(raw);

  // Check last heading in notes.md
  const headingMatches = [...raw.matchAll(/^##\s+(.+)$/gm)];
  let lastHeading = headingMatches.length > 0 ? headingMatches[headingMatches.length - 1][1].trim() : '';

  const chunks: string[] = [];
  for (const n of notesAdd) {
    if (n.day && n.day !== lastHeading) {
      chunks.push('', `## ${n.day}`);
      lastHeading = n.day;
    }
    const prefix = n.kind === 'rumor' ? '（传闻待证）' : '';
    chunks.push(`- **${n.label}**：${prefix}${n.text}`);
  }

  raw = raw.trimEnd() + eol + chunks.join(eol) + eol;
  fs.writeFileSync(notesMd, raw, 'utf8');
}

function mergeHudState(current: HudState, input: SyncTurnInput, nextTotalTurn: number, nextSessionTurn: number): HudState {
  const next: HudState = {
    ...current,
    playerName: input.player_name ?? current.playerName,
    totalTurn: nextTotalTurn,
    sessionTurn: nextSessionTurn,
    time: input.time ?? current.time,
    weather: input.weather ?? current.weather,
    location: input.location ?? current.location,
    money: input.money ?? current.money,
    bagNote: input.bag_note !== undefined ? input.bag_note : current.bagNote,
    updatedAt: new Date().toISOString(),
  };

  // Bag remove & upsert
  let bag = [...current.bag];
  if (input.bag_remove?.length) {
    const rm = new Set(input.bag_remove);
    bag = bag.filter((item) => !rm.has(item.name));
  }
  if (input.bag_add?.length) {
    for (const item of input.bag_add) {
      const idx = bag.findIndex((b) => b.name === item.name);
      if (idx !== -1) {
        bag[idx] = { ...bag[idx], ...item };
      } else {
        bag.push(item);
      }
    }
  }
  next.bag = bag;

  // NPCs remove & upsert
  let npcs = [...current.npcs];
  if (input.npcs_remove?.length) {
    const rm = new Set(input.npcs_remove);
    npcs = npcs.filter((n) => !rm.has(n.name));
  }
  if (input.npcs_upsert?.length) {
    for (const npc of input.npcs_upsert) {
      const idx = npcs.findIndex((n) => n.name === npc.name);
      if (idx !== -1) {
        npcs[idx] = { ...npcs[idx], ...npc };
      } else {
        npcs.push(npc);
      }
    }
  }
  next.npcs = npcs;

  // Notes append (stored newest-first or tagged with turn; keep chronological or prepend)
  if (input.notes_add?.length) {
    const added = input.notes_add.map((n, idx) => ({
      id: n.id ?? `t${nextTotalTurn}-${Date.now()}-${idx}`,
      kind: n.kind ?? 'journal',
      turn: n.turn ?? nextTotalTurn,
      ...n,
    }));
    // Prepend newest notes so latest appears at top
    next.notes = [...added.reverse(), ...current.notes];
  } else {
    next.notes = [...current.notes];
  }

  // Status replace if provided
  if (input.status_set) {
    next.status = input.status_set;
  }

  // Places upsert
  let places = [...current.places];
  if (input.places_upsert?.length) {
    for (const p of input.places_upsert) {
      const idx = places.findIndex((x) => x.name === p.name);
      if (idx !== -1) {
        places[idx] = { ...places[idx], ...p };
      } else {
        places.push(p);
      }
    }
  }
  next.places = places;

  return next;
}

export function applyTurnSync(
  workspaceRoot: string,
  input: SyncTurnInput,
  runtimeSessionRef: { current: number }
): { hud: HudState; receipt: string; mutated: boolean } {
  const currentHud = readHudState(workspaceRoot);
  const { stateMd } = resolvePaths(workspaceRoot);
  const stateRaw = fs.existsSync(stateMd) ? fs.readFileSync(stateMd, 'utf8') : '';
  if (input.advance_turn && !stateRaw.trim()) {
    throw new Error('没有当前世界，请先开局或载入存档。');
  }
  const stateTurn = readBulletNumber(stateRaw, '累计回合数');
  const baseTotalTurn = stateTurn ?? currentHud.totalTurn ?? 1;

  // Empty call `{}` from UI entrypoint or panel reopen: read-only
  const hasAnyKey = Object.keys(input).length > 0;
  if (!hasAnyKey) {
    return {
      hud: { ...currentHud, totalTurn: baseTotalTurn },
      receipt: `侧边栏手账已同步（总第 ${baseTotalTurn} 回合 / 本窗第 ${currentHud.sessionTurn} 轮 · ${currentHud.location}）。`,
      mutated: false,
    };
  }

  // Session turn reset only (e.g. "继续存档" without taking an action)
  if (input.reset_session_turn && !input.advance_turn) {
    runtimeSessionRef.current = 0;
    const nextHud: HudState = {
      ...currentHud,
      totalTurn: baseTotalTurn,
      sessionTurn: 0,
      updatedAt: new Date().toISOString(),
    };
    writeHudState(workspaceRoot, nextHud);
    return {
      hud: nextHud,
      receipt: `已重置本窗轮数为 0，当前存档停留在总第 ${baseTotalTurn} 回合（${nextHud.time} · ${nextHud.location}）。`,
      mutated: true,
    };
  }

  const nextTotalTurn = input.advance_turn ? baseTotalTurn + 1 : baseTotalTurn;
  const nextSessionTurn =
    input.session_turn !== undefined
      ? input.session_turn
      : input.advance_turn
      ? runtimeSessionRef.current + 1
      : currentHud.sessionTurn;

  const nextHud = mergeHudState(currentHud, input, nextTotalTurn, nextSessionTurn);
  // Prepare private changes before writing anything, including in local mode.
  const nextState = stateRaw ? renderState(stateRaw, nextHud, input) : '';
  if (stateRaw && readBulletNumber(nextState, '累计回合数') !== nextTotalTurn) {
    throw new Error('存档回合字段异常，未推进。');
  }
  writeHudState(workspaceRoot, nextHud);
  appendNotesMarkdown(workspaceRoot, input.notes_add);
  if (nextState) fs.writeFileSync(stateMd, nextState, 'utf8');
  runtimeSessionRef.current = nextSessionTurn;

  const receipt = `已同步｜总第 ${nextTotalTurn} 回合 · 本窗第 ${nextSessionTurn} 轮｜${nextHud.time} · ${nextHud.location}`;
  return { hud: nextHud, receipt, mutated: true };
}

export function loadGmContext(
  workspaceRoot: string,
  opts: LoadContextOptions,
  runtimeSessionRef: { current: number }
): string {
  const paths = resolvePaths(workspaceRoot);
  const chunks: string[] = [];

  if (opts.reset_session_turn && !opts.focus?.trim()) {
    runtimeSessionRef.current = 0;
    const hud = readHudState(workspaceRoot);
    hud.sessionTurn = 0;
    hud.updatedAt = new Date().toISOString();
    writeHudState(workspaceRoot, hud);
  }

  const read = (file: string) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  const state = read(paths.stateMd);
  const focus = opts.focus?.trim();
  if (focus) {
    // Literal lookup only. Do not echo an entire campaign for a single name.
    for (const file of [paths.stateMd, paths.npcsMd, paths.worldMd, paths.notesMd]) {
      const hits: string[] = [];
      let section = '';
      const source = file === paths.stateMd ? state : read(file);
      for (const line of source.split(/\r?\n/)) {
        if (/^#{1,3} /.test(line)) section = line;
        if (line.includes(focus) || section.includes(focus)) {
          if (line.trim()) hits.push(line);
        }
      }
      if (hits.length) {
        const excerpt = hits.slice(-6).join('\n');
        chunks.push(path.basename(file) + '\n' + (excerpt.length > 850 ? '…' : '') + excerpt.slice(-850));
      }
    }
    return chunks.join('\n\n') || '无对应条目。';
  }

  const hud = readHudState(workspaceRoot);
  chunks.push('=== .gm_secret/state.md ===\n' +
    (state ? (opts.include_history ? state : hotState(state)) : '（尚未创建存档）'));
  if (hud.notes.length) {
    chunks.push('近期亲历（新到旧）\n' + hud.notes.slice(0, 3).map(n =>
      [n.day, n.kind === 'rumor' ? '传闻' : '', n.label, n.text].filter(Boolean).join('·')
    ).join('\n'));
  }
  if (opts.include_full_critic && fs.existsSync(paths.criticMd)) {
    chunks.push('=== 旧版评委归档 ===\n' + read(paths.criticMd));
  }
  if (opts.include_world) chunks.push('=== world_bible.md ===\n' + read(paths.worldMd));
  if (opts.include_npcs) chunks.push('=== npcs.md ===\n' + read(paths.npcsMd));
  chunks.push(`总回合：${readBulletNumber(state, '累计回合数') ?? hud.totalTurn}｜本窗：${hud.sessionTurn}`);
  return chunks.join('\n\n');
}

export function resetHud(
  workspaceRoot: string,
  input: ResetHudInput,
  runtimeSessionRef: { current: number }
): HudState {
  const fresh: HudState = {
    version: 1,
    playerName: input.player_name ?? '无名旅人',
    sessionTurn: 1,
    totalTurn: 1,
    time: input.time ?? '初醒时分',
    weather: input.weather ?? '未知',
    location: input.location ?? '未知之地',
    money: input.money ?? '无',
    bag: input.bag ?? [],
    bagNote: input.bag_note ?? '',
    npcs: input.npcs ?? [],
    notes: input.notes ?? [],
    status: input.status ?? [{ label: '体感', text: '刚苏醒，一切如常', tone: 'normal' }],
    places: input.places ?? [],
    updatedAt: new Date().toISOString(),
  };
  if (!input.genesis) throw new Error('开局缺少 genesis，未修改存档。');
  fresh.notes = fresh.notes.map(n => ({ ...n, turn: 1 })).reverse();
  startCampaign(workspaceRoot, input.genesis, fresh);
  runtimeSessionRef.current = 1;
  return fresh;
}
