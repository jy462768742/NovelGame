import fs from 'node:fs';
import path from 'node:path';
import type { HudState } from './storage.js';

// Private creation data never goes into the public HUD or the prose journal.
export interface Genesis {
  core: string;
  edge: string;
  world: string;
  cast: string;
  active: string[];
  threads?: Record<string, string>;
}

export const THREADS = '## 未决因果';
export const MARKER = '<!-- NovelGame:v3 -->';

export function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

// Keyed updates keep outstanding commitments out of the rolling history window.
export function mergeThreads(state: string, changes: Record<string, string>): string {
  const eol = state.includes('\r\n') ? '\r\n' : '\n';
  const lines = state.split(/\r?\n/);
  let start = lines.indexOf(THREADS);
  if (start < 0) {
    start = lines.findIndex(l => /^## (?:近期|世界)大事记/.test(l));
    if (start < 0) start = lines.length;
    lines.splice(start, 0, THREADS, '');
  }
  let end = start + 1;
  while (end < lines.length && !/^## /.test(lines[end])) end++;
  const body = lines.slice(start + 1, end);
  for (const [id, value] of Object.entries(changes)) {
    const key = oneLine(id).replace(/\*/g, '');
    if (!key) continue;
    const prefix = '- **' + key + '**：';
    const at = body.findIndex(l => l.startsWith(prefix));
    const next = oneLine(value);
    if (at >= 0) body.splice(at, 1);
    if (next) body.push(prefix + next);
  }
  lines.splice(start + 1, end - start - 1, ...body.filter(l => l.trim()), '');
  return lines.join(eol);
}

export function hotState(state: string): string {
  // An old campaign can have a debt or deadline anywhere. Never silently trim it.
  if (!state.includes(MARKER)) return state;
  const lines = state.split(/\r?\n/);
  const start = lines.findIndex(l => /^## (?:近期|世界)大事记/.test(l));
  if (start < 0) return state;
  let end = start + 1;
  while (end < lines.length && !/^## /.test(lines[end])) end++;
  const history = lines.slice(start + 1, end).filter(l => l.trim());
  if (history.length <= 4) return state;
  lines.splice(start + 1, end - start - 1, '（旧事按需查找）', ...history.slice(-4));
  return lines.join('\n');
}

// Assemble in a separate slot first. Switch only after all new files exist.
// Keep both save directories together, including files added by the player.
export function startCampaign(root: string, g: Genesis, hud: HudState): void {
  if (![g.core, g.edge, g.world, g.cast].every(s => typeof s === 'string' && s.trim())
      || !Array.isArray(g.active) || !hud.notes.some(n => n.text?.trim())) {
    throw new Error('新局须有世界根基、异禀、设定、人物、现场与公开开篇手记。');
  }
  const bullet = (k: string, v: string) => '- **' + k + '**：' + oneLine(v || '无');
  const state = [
    '# 当前世界状态', MARKER, '', '## 本局根基',
    bullet('世界与难度', g.core), bullet('异禀边界', g.edge),
    '', '## 时间与位置', bullet('累计回合数', '1'), bullet('当前时间', hud.time),
    bullet('当前天气', hud.weather), bullet('主角所在', hud.location),
    '', '## 主角状态与物品', bullet('主角姓名', hud.playerName),
    bullet('身体状态', hud.status[0]?.text || '正常'), bullet('已测明资质', '未明'),
    bullet('随身银钱', hud.money), bullet('随身物品', hud.bag.map(b => b.name).join('；')),
    bullet('遗留原处物品', '无'), '', '## 当前区域活跃 NPC',
    ...g.active.map(l => '- ' + oneLine(l).replace(/^[-*] +/, '')),
    '', THREADS, '', '## 近期大事记与暗线', '',
  ].join('\n');
  const initial = mergeThreads(state, g.threads ?? {});
  const notes = ['# 穿越者手记'];
  let day = '';
  for (const n of [...hud.notes].reverse()) {
    if (n.day && day !== n.day) {
      day = n.day;
      notes.push('', '## ' + oneLine(day));
    }
    notes.push(bullet(n.label, (n.kind === 'rumor' ? '（传闻待证）' : '') + n.text));
  }

  fs.mkdirSync(root, { recursive: true });
  const base = fs.realpathSync(root);
  const archive = path.join(base, '.novelgame-archive');
  const slots = ['.gm_secret', 'my_journal'];
  for (const dir of [archive, ...slots.map(name => path.join(base, name))]) {
    if (fs.existsSync(dir) && (!fs.lstatSync(dir).isDirectory() || fs.realpathSync(dir) !== dir)) {
      throw new Error('存档目录不是普通本地目录，未切换新局。');
    }
  }
  fs.mkdirSync(archive, { recursive: true });
  const slot = fs.mkdtempSync(path.join(archive, Date.now() + '-'));
  const pending = path.join(slot, 'pending');
  for (const name of slots) fs.mkdirSync(path.join(pending, name), { recursive: true });
  const write = (name: string, text: string) =>
    fs.writeFileSync(path.join(pending, name), text.trimEnd() + '\n', 'utf8');
  write('.gm_secret/state.md', initial);
  write('.gm_secret/world_bible.md', g.world);
  write('.gm_secret/npcs.md', g.cast);
  write('my_journal/notes.md', notes.join('\n'));
  write('my_journal/hud_state.json', JSON.stringify(hud, null, 2));

  const moved: [string, string][] = [];
  function move(from: string, to: string) {
    fs.renameSync(from, to);
    moved.push([from, to]);
  }
  try {
    for (const name of slots) {
      const dest = path.join(base, name);
      if (fs.existsSync(dest)) move(dest, path.join(slot, name));
      move(path.join(pending, name), dest);
    }
  } catch (err) {
    for (const [from, to] of moved.reverse()) fs.renameSync(to, from);
    throw err;
  }
  // Empty staging directory is harmless if the host still has a handle open.
  try { fs.rmdirSync(pending); } catch { /* already committed */ }
}
