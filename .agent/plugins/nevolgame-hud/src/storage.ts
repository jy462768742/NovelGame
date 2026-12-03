import fs from 'node:fs';
import path from 'node:path';

export type StatKey = '胆魄' | '城府' | '人缘' | '气运' | '劫数' | '剧力';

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
    body_state?: string;
    aptitude?: string;
    bag_summary?: string;
    leftover_items?: string;
    active_npcs_upsert?: Array<{ name: string; line: string }>;
    active_npcs_remove?: string[];
    event_log?: { label: string; text: string };
  };
  critic?: {
    title?: string;
    comment?: string;
    deltas?: Partial<Record<StatKey | 'courage' | 'scheming' | 'affinity' | 'luck' | 'karma' | 'drama', number>>;
    triggered_events?: string[];
    routine?: boolean;
    region_shift?: boolean;
  };
}

export interface LoadContextOptions {
  include_world?: boolean;
  include_npcs?: boolean;
  include_full_critic?: boolean;
  reset_session_turn?: boolean;
}

export interface ResetHudInput {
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

interface CooldownEntry {
  event: string;
  triggeredTurn: number;
  cooldownUntil: number;
}

type ThresholdCategory = 'passive' | 'fortune' | 'tension' | 'pressure';

interface ThresholdDef {
  name: string;
  category: ThresholdCategory;
  cooldownTurns: number;
  priority: number;
  hint: string;
  onTrigger?: Partial<Record<StatKey, number>>;
  check: (s: Record<StatKey, number>) => boolean;
}

const STAT_KEYS: StatKey[] = ['胆魄', '城府', '人缘', '气运', '劫数', '剧力'];

const STAT_ALIAS: Record<string, StatKey> = {
  胆魄: '胆魄',
  courage: '胆魄',
  城府: '城府',
  scheming: '城府',
  人缘: '人缘',
  affinity: '人缘',
  气运: '气运',
  luck: '气运',
  劫数: '劫数',
  karma: '劫数',
  剧力: '剧力',
  drama: '剧力',
};

const THRESHOLD_DEFS: ThresholdDef[] = [
  // 1. 资格/被动型（不扣分、无冷却，仅提供微妙描写质感）
  {
    name: '洞若观火',
    category: 'passive',
    cooldownTurns: 0,
    priority: 10,
    hint: '五感描写中可自然呈现更细微的人物微表情、器物破绽与潜台词',
    check: (s) => s['城府'] >= 75,
  },
  // 2. 因果风险压力型（高优先预警；不因触发预警而白扣，随危机实际化解由负向劫数结算）
  {
    name: '十死无生',
    category: 'pressure',
    cooldownTurns: 5,
    priority: 100,
    hint: '多重因果已逼近合围；若世界因果成熟且主角无提前后手或强援，致命绝境随时爆发',
    check: (s) => s['劫数'] >= 95,
  },
  {
    name: '死劫临门',
    category: 'pressure',
    cooldownTurns: 5,
    priority: 90,
    hint: '高烈度致命危机已在暗处成形；若当前环境与仇怨逻辑契合，可爆发截杀、锁拿或重创危机',
    check: (s) => s['劫数'] >= 80,
  },
  {
    name: '暗流逼近',
    category: 'pressure',
    cooldownTurns: 5,
    priority: 80,
    hint: '视野外已有针对主角的祸事或杀机酝酿；若情理通顺，可自然给出感官或人情预警',
    check: (s) => s['劫数'] >= 55,
  },
  // 3. 节奏/低位纠偏型
  {
    name: '江湖波澜',
    category: 'tension',
    cooldownTurns: 5,
    priority: 70,
    hint: '近期节奏趋于平缓，可自然飘来一则远方大传闻、街头插曲或过客带入的新线头（不强行按头，去留自便）',
    onTrigger: { 剧力: 14 },
    check: (s) => s['剧力'] <= 35,
  },
  {
    name: '四面楚歌',
    category: 'tension',
    cooldownTurns: 6,
    priority: 65,
    hint: '若当地人情已损，坊间可传开不利流言、商铺抬价或熟人避见，关键处有人顺水推舟',
    check: (s) => s['人缘'] <= 25,
  },
  {
    name: '鼠目寸光',
    category: 'tension',
    cooldownTurns: 6,
    priority: 60,
    hint: '因近期过于保守避让，本可触及的线索或便宜可被旁人抢先截走，或遭势利者轻慢',
    check: (s) => s['胆魄'] <= 25,
  },
  // 4. 机缘/人情兑现型（实际触发后消耗势能并视情况附带少量树大招风因果）
  {
    name: '险中富贵',
    category: 'fortune',
    cooldownTurns: 6,
    priority: 55,
    hint: '若当前正涉险境且因果契合，可出现高危高回报的突发截胡或捡漏契机；无合适场景则忽略',
    onTrigger: { 气运: -10, 劫数: 3 },
    check: (s) => s['胆魄'] >= 75 && s['劫数'] >= 45,
  },
  {
    name: '天命垂青',
    category: 'fortune',
    cooldownTurns: 8,
    priority: 50,
    hint: '若当前场景与世界因果高度契合，可自然浮现一处高阶机缘钩子（仍需主角自行接住）；无合理因果则忽略',
    onTrigger: { 气运: -22, 劫数: 4 },
    check: (s) => s['气运'] >= 85,
  },
  {
    name: '机缘暗涌',
    category: 'fortune',
    cooldownTurns: 6,
    priority: 40,
    hint: '若当前场景与世界逻辑契合，可自然浮现一处小奇遇或漏网线索；无合理因果则忽略',
    onTrigger: { 气运: -14, 劫数: 2 },
    check: (s) => s['气运'] >= 70,
  },
  {
    name: '贵人相助',
    category: 'fortune',
    cooldownTurns: 7,
    priority: 35,
    hint: '若当地有结过善缘的熟人且情理通顺，对方可主动通风报信、让利或引荐门路；若身处陌生环境则忽略',
    onTrigger: { 人缘: -6 },
    check: (s) => s['人缘'] >= 75,
  },
];

const THRESHOLD_BY_NAME = new Map<string, ThresholdDef>(THRESHOLD_DEFS.map((d) => [d.name, d]));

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
    return defaultHudState();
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
    return content.replace(pattern, `$1${newValue}`);
  }
  return content;
}

function readBulletNumber(content: string, fieldName: string): number | null {
  const pattern = new RegExp(`^[-*]\\s*\\*\\*${escapeRegExp(fieldName)}\\*\\*\\s*[：:]\\s*(\\d+)`, 'm');
  const m = content.match(pattern);
  return m ? Number(m[1]) : null;
}

function updateStateMarkdown(
  workspaceRoot: string,
  totalTurn: number,
  input: SyncTurnInput
): {
  activeNpcLines: string[];
  bodyState: string;
} {
  const { stateMd } = resolvePaths(workspaceRoot);
  if (!fs.existsSync(stateMd)) {
    return { activeNpcLines: [], bodyState: '' };
  }

  let raw = fs.readFileSync(stateMd, 'utf8');
  const eol = detectEol(raw);
  const lines = raw.split(/\r?\n/);

  const setField = (key: string, val?: string) => {
    if (val === undefined) return;
    raw = replaceBulletField(raw, key, val);
  };

  raw = replaceBulletField(raw, '累计回合数', String(totalTurn));
  setField('当前时间', input.time);
  setField('当前天气', input.weather);
  setField('主角所在', input.location);
  setField('主角姓名', input.player_name);
  setField('随身银钱', input.money);
  setField('身体状态', input.state_patch?.body_state);
  setField('已测明资质', input.state_patch?.aptitude);
  setField('随身物品', input.state_patch?.bag_summary);
  setField('遗留原处物品', input.state_patch?.leftover_items);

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
          const formatted = item.line.trim().startsWith('-') ? item.line.trim() : `- ${item.line.trim()}`;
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
    const logLine = `- **${input.state_patch.event_log.label}**：${input.state_patch.event_log.text}`;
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

  const finalState = updatedLines.join(eol);
  fs.writeFileSync(stateMd, finalState, 'utf8');

  // Extract concise active NPC summary & body state for GM receipt
  const npcRange = findSectionRange('## 当前区域活跃 NPC');
  const activeNpcLines: string[] = [];
  if (npcRange) {
    for (let i = npcRange[0] + 1; i < npcRange[1]; i++) {
      const line = updatedLines[i].trim();
      if (line.startsWith('-')) {
        activeNpcLines.push(line.replace(/^[-*]\s*/, '').slice(0, 72));
      }
    }
  }
  const bodyMatch = finalState.match(/^[-*]\s*\*\*身体状态\*\*[：:]\s*(.+)$/m);
  return {
    activeNpcLines,
    bodyState: bodyMatch ? bodyMatch[1].trim() : '',
  };
}

function parseCriticStats(content: string): Record<StatKey, number> {
  const stats: Record<StatKey, number> = {
    胆魄: 50,
    城府: 50,
    人缘: 50,
    气运: 40,
    劫数: 15,
    剧力: 50,
  };
  for (const key of STAT_KEYS) {
    const m = content.match(new RegExp(`\\*\\*${key}\\*\\*\\s*[：:]\\s*(\\d+)\\s*/\\s*100`));
    if (m) {
      stats[key] = Number(m[1]);
    }
  }
  return stats;
}

function parseCriticCooldowns(content: string): CooldownEntry[] {
  const lineMatch = content.match(/^[-*]\s*\*\*事件冷却记录\*\*[：:]\s*(.*)$/m);
  if (!lineMatch) return [];
  const rawLine = lineMatch[1].trim();
  if (!rawLine || rawLine === '无' || rawLine === '暂无') return [];

  const entries: CooldownEntry[] = [];
  const parts = rawLine.split(/[；;]/);
  for (const part of parts) {
    const nameMatch = part.match(/`([^`]+)`/);
    if (!nameMatch) continue;
    const event = nameMatch[1].trim();
    const trigMatch = part.match(/第\s*(\d+)\s*回合触发/);
    const untilMatch = part.match(/(?:冷却至|至)第\s*(\d+)\s*回合/);
    const triggeredTurn = trigMatch ? Number(trigMatch[1]) : 0;
    const cooldownUntil = untilMatch ? Number(untilMatch[1]) : triggeredTurn + 5;
    if (cooldownUntil > 0) {
      entries.push({ event, triggeredTurn, cooldownUntil });
    }
  }
  return entries;
}

function clampStat(val: number): number {
  return Math.max(0, Math.min(100, Math.round(val)));
}

function normalizeDelta(key: StatKey, current: number, rawDelta: number): number {
  const clamped = Math.max(-10, Math.min(6, Math.round(rawDelta)));
  if (clamped <= 0) return clamped;
  // 风险压力（劫数）不做高位折减，避免高危阶段风险失真
  if (key === '劫数') return clamped;
  if (current >= 90) {
    return clamped >= 5 ? 1 : 0;
  }
  if (current >= 75) {
    return clamped >= 2 ? Math.floor(clamped / 2) : 0;
  }
  return clamped;
}

function evaluateThresholds(
  stats: Record<StatKey, number>,
  cooldownMap: Map<string, CooldownEntry>,
  totalTurn: number
): {
  passiveDefs: ThresholdDef[];
  readyDefs: ThresholdDef[];
  coolingEvents: string[];
  thresholdParts: string[];
  chosenPermission: ThresholdDef | null;
} {
  const passiveDefs: ThresholdDef[] = [];
  const readyDefs: ThresholdDef[] = [];
  const coolingEvents: string[] = [];
  const thresholdParts: string[] = [];

  for (const def of THRESHOLD_DEFS) {
    if (!def.check(stats)) continue;
    if (def.category === 'passive') {
      passiveDefs.push(def);
      thresholdParts.push(`\`${def.name}（常驻生效）\``);
      continue;
    }
    const cd = cooldownMap.get(def.name);
    if (cd && cd.cooldownUntil > totalTurn) {
      coolingEvents.push(`${def.name}(至第${cd.cooldownUntil}回合)`);
      thresholdParts.push(`\`${def.name}（冷却中至第${cd.cooldownUntil}回合）\``);
    } else {
      readyDefs.push(def);
      thresholdParts.push(`\`${def.name}（就绪）\``);
    }
  }

  readyDefs.sort((a, b) => b.priority - a.priority);
  const chosenPermission = readyDefs.length > 0 ? readyDefs[0] : null;
  return { passiveDefs, readyDefs, coolingEvents, thresholdParts, chosenPermission };
}

function formatNarrativeGuidance(passiveDefs: ThresholdDef[], chosenPermission: ThresholdDef | null): string[] {
  const lines: string[] = [];
  if (passiveDefs.length > 0) {
    lines.push(`- 叙事质感提示：${passiveDefs.map((d) => d.hint).join('；')}。`);
  }
  if (chosenPermission) {
    lines.push(
      `- 暗线可选许可：【${chosenPermission.name}】${chosenPermission.hint}。（仅在世界因果与场景契合时自然融入，并在融入回合的 critic.triggered_events 中登记「${chosenPermission.name}」；若无合理因果请直接忽略。）`
    );
  } else {
    lines.push('- 暗线可选许可：无（按世界自然因果照常推进即可）。');
  }
  return lines;
}

function updateCriticMarkdown(
  workspaceRoot: string,
  totalTurn: number,
  input: SyncTurnInput
): {
  stats: Record<StatKey, number>;
  passiveDefs: ThresholdDef[];
  chosenPermission: ThresholdDef | null;
} {
  const { criticMd } = resolvePaths(workspaceRoot);
  if (!fs.existsSync(criticMd)) {
    const fallbackStats = parseCriticStats('');
    return { stats: fallbackStats, passiveDefs: [], chosenPermission: null };
  }

  let raw = fs.readFileSync(criticMd, 'utf8');
  const eol = detectEol(raw);
  const stats = parseCriticStats(raw);
  const deltaLogParts: string[] = [];
  const autoLogParts: string[] = [];
  let rawDramaDelta = 0;

  if (input.critic?.deltas) {
    for (const [rawKey, deltaVal] of Object.entries(input.critic.deltas)) {
      if (typeof deltaVal !== 'number' || Number.isNaN(deltaVal) || deltaVal === 0) continue;
      const key = STAT_ALIAS[rawKey];
      if (!key) continue;
      if (key === '剧力') rawDramaDelta = deltaVal;
      const effective = normalizeDelta(key, stats[key], deltaVal);
      if (effective === 0) continue;
      const next = clampStat(stats[key] + effective);
      const diff = next - stats[key];
      stats[key] = next;
      if (diff !== 0) {
        deltaLogParts.push(`${key} ${diff > 0 ? `+${diff}` : diff}`);
      }
    }
  }

  // 差异化动态结算（仅正式推进回合触发）
  if (input.advance_turn) {
    // 1. 剧力作为近期节奏温度计独立回落（平淡日常/蒙太奇加速回落，避免常年锁死 100）
    let dramaDrift = 0;
    if (input.critic?.routine) {
      dramaDrift = -8;
    } else if (rawDramaDelta <= 0) {
      if (stats['剧力'] > 55) dramaDrift = -4;
      else if (stats['剧力'] > 38 && rawDramaDelta === 0) dramaDrift = -2;
    } else if (rawDramaDelta <= 2 && stats['剧力'] > 75) {
      dramaDrift = -2;
    }
    if (dramaDrift !== 0) {
      const nextDrama = clampStat(stats['剧力'] + dramaDrift);
      const diff = nextDrama - stats['剧力'];
      stats['剧力'] = nextDrama;
      if (diff !== 0) {
        autoLogParts.push(`节奏回落 剧力 ${diff}`);
      }
    }

    // 2. 跨入全新大区/陌生势力圈时，重估当地人缘认可度（保留 40% 余荫，不碰胆魄与城府）
    if (input.critic?.region_shift) {
      const nextAffinity = clampStat(50 + (stats['人缘'] - 50) * 0.4);
      const diff = nextAffinity - stats['人缘'];
      stats['人缘'] = nextAffinity;
      if (diff !== 0) {
        autoLogParts.push(`跨区重估 人缘 ${diff > 0 ? `+${diff}` : diff}`);
      }
    }
  }

  const cooldownMap = new Map<string, CooldownEntry>();
  for (const entry of parseCriticCooldowns(raw)) {
    cooldownMap.set(entry.event, entry);
  }
  if (input.critic?.triggered_events) {
    for (const ev of input.critic.triggered_events) {
      const clean = ev.trim();
      if (!clean) continue;
      const def = THRESHOLD_BY_NAME.get(clean);
      if (!def || def.category !== 'passive') {
        const cdTurns = def?.cooldownTurns ?? 5;
        cooldownMap.set(clean, {
          event: clean,
          triggeredTurn: totalTurn,
          cooldownUntil: totalTurn + cdTurns,
        });
      }
      if (def?.onTrigger) {
        const consumeParts: string[] = [];
        for (const [statKey, adj] of Object.entries(def.onTrigger) as Array<[StatKey, number]>) {
          const next = clampStat(stats[statKey] + adj);
          const diff = next - stats[statKey];
          stats[statKey] = next;
          if (diff !== 0) {
            consumeParts.push(`${statKey} ${diff > 0 ? `+${diff}` : diff}`);
          }
        }
        if (consumeParts.length > 0) {
          autoLogParts.push(`兑现结算(${clean}: ${consumeParts.join(', ')})`);
        }
      }
    }
  }

  const { passiveDefs, thresholdParts, chosenPermission } = evaluateThresholds(
    stats,
    cooldownMap,
    totalTurn
  );

  const cooldownParts: string[] = [];
  for (const entry of cooldownMap.values()) {
    if (entry.cooldownUntil > totalTurn) {
      cooldownParts.push(`\`${entry.event}\`：第 ${entry.triggeredTurn} 回合触发，冷却至第 ${entry.cooldownUntil} 回合`);
    }
  }

  raw = replaceBulletField(raw, '累计回合数', String(totalTurn));
  for (const key of STAT_KEYS) {
    raw = raw.replace(
      new RegExp(`^(\\s*[-*]\\s*\\*\\*${key}\\*\\*\\s*[：:]\\s*)\\d+\\s*/\\s*100.*$`, 'm'),
      `$1${stats[key]} / 100`
    );
  }
  raw = replaceBulletField(
    raw,
    '当前生效阈值状态',
    thresholdParts.length > 0 ? thresholdParts.join('、') : '无'
  );
  raw = replaceBulletField(
    raw,
    '事件冷却记录',
    cooldownParts.length > 0 ? cooldownParts.join('；') : '无'
  );

  if (
    input.critic?.comment ||
    deltaLogParts.length > 0 ||
    autoLogParts.length > 0 ||
    input.critic?.triggered_events?.length
  ) {
    const title = input.critic?.title?.trim() || '回合推进';
    const comment = input.critic?.comment?.trim() || '顺势推进。';
    const statTuple = STAT_KEYS.map((k) => stats[k]).join(' / ');
    const combinedParts = [...deltaLogParts, ...autoLogParts];
    const deltaStr = combinedParts.length > 0 ? combinedParts.join('；') : '数值无变动';
    const trigStr =
      input.critic?.triggered_events?.length
        ? ` 〔触发 ${input.critic.triggered_events.map((e) => `\`${e}\``).join('、')}〕`
        : '';
    const entryLines = [
      `- **第 ${totalTurn} 回合（${title}）**：${comment}`,
      `  - 变动：\`${deltaStr}\` →（${statTuple}）${trigStr}`,
    ];
    raw = raw.trimEnd() + eol + entryLines.join(eol) + eol;
  }

  fs.writeFileSync(criticMd, raw, 'utf8');
  return { stats, passiveDefs, chosenPermission };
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

  runtimeSessionRef.current = nextSessionTurn;

  const nextHud = mergeHudState(currentHud, input, nextTotalTurn, nextSessionTurn);
  writeHudState(workspaceRoot, nextHud);
  appendNotesMarkdown(workspaceRoot, input.notes_add);

  const stateSummary = updateStateMarkdown(workspaceRoot, nextTotalTurn, input);
  const criticSummary = updateCriticMarkdown(workspaceRoot, nextTotalTurn, input);
  const guidanceLines = formatNarrativeGuidance(
    criticSummary.passiveDefs,
    criticSummary.chosenPermission
  );

  const npcShort =
    stateSummary.activeNpcLines.length > 0
      ? stateSummary.activeNpcLines.slice(0, 6).join('\n  - ')
      : '暂无活跃记录';

  const receipt = [
    `【GM 精准回执｜总第 ${nextTotalTurn} 回合 · 本窗第 ${nextSessionTurn} 轮】`,
    `- 时地钱：${nextHud.time}｜${nextHud.weather}｜${nextHud.location}｜盘缠：${nextHud.money}`,
    stateSummary.bodyState ? `- 身体：${stateSummary.bodyState}` : '',
    ...guidanceLines,
    `- 当前活跃 NPC：\n  - ${npcShort}`,
  ]
    .filter(Boolean)
    .join('\n');

  return { hud: nextHud, receipt, mutated: true };
}

export function loadGmContext(
  workspaceRoot: string,
  opts: LoadContextOptions,
  runtimeSessionRef: { current: number }
): string {
  const paths = resolvePaths(workspaceRoot);
  const chunks: string[] = [];

  if (opts.reset_session_turn) {
    runtimeSessionRef.current = 0;
    const hud = readHudState(workspaceRoot);
    hud.sessionTurn = 0;
    hud.updatedAt = new Date().toISOString();
    writeHudState(workspaceRoot, hud);
  }

  let baseTurn = readHudState(workspaceRoot).totalTurn ?? 1;
  if (fs.existsSync(paths.stateMd)) {
    const stateRaw = fs.readFileSync(paths.stateMd, 'utf8');
    baseTurn = readBulletNumber(stateRaw, '累计回合数') ?? baseTurn;
    chunks.push('=== .gm_secret/state.md ===\n' + stateRaw.trim());
  } else {
    chunks.push('=== .gm_secret/state.md ===\n（尚未创建存档，可能处于新开局阶段）');
  }

  if (fs.existsSync(paths.criticMd)) {
    const criticRaw = fs.readFileSync(paths.criticMd, 'utf8');
    if (opts.include_full_critic) {
      chunks.push('=== .gm_secret/critic_state.md（全文） ===\n' + criticRaw.trim());
    } else {
      const stats = parseCriticStats(criticRaw);
      const cooldownMap = new Map<string, CooldownEntry>();
      for (const entry of parseCriticCooldowns(criticRaw)) {
        cooldownMap.set(entry.event, entry);
      }
      const { passiveDefs, chosenPermission } = evaluateThresholds(stats, cooldownMap, baseTurn);
      const guidance = formatNarrativeGuidance(passiveDefs, chosenPermission).join('\n');
      chunks.push('=== 暗线叙事引导（已脱敏，严禁向玩家泄露） ===\n' + guidance);
    }
  }

  if (opts.include_world && fs.existsSync(paths.worldMd)) {
    chunks.push('=== .gm_secret/world_bible.md ===\n' + fs.readFileSync(paths.worldMd, 'utf8').trim());
  }
  if (opts.include_npcs && fs.existsSync(paths.npcsMd)) {
    chunks.push('=== .gm_secret/npcs.md ===\n' + fs.readFileSync(paths.npcsMd, 'utf8').trim());
  }

  const hud = readHudState(workspaceRoot);
  chunks.push(
    `=== HUD 计数 ===\n总回合：${hud.totalTurn}｜本窗轮数：${hud.sessionTurn}｜最近更新：${hud.updatedAt}`
  );

  return chunks.join('\n\n');
}

export function resetHud(
  workspaceRoot: string,
  input: ResetHudInput,
  runtimeSessionRef: { current: number }
): HudState {
  runtimeSessionRef.current = 1;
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
  writeHudState(workspaceRoot, fresh);
  return fresh;
}
