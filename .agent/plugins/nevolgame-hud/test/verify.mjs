import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(pluginRoot, '../../..');
const serverEntry = path.join(pluginRoot, 'dist', 'server.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nevolgame-hud-test-'));

function copyDir(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

copyDir(path.join(workspaceRoot, '.gm_secret'), path.join(tmpDir, '.gm_secret'));
copyDir(path.join(workspaceRoot, 'my_journal'), path.join(tmpDir, 'my_journal'));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry, '--workspace', tmpDir],
  stderr: 'pipe',
});

const client = new Client({ name: 'verify-client', version: '1.0.0' }, { capabilities: {} });

try {
  await client.connect(transport);

  // 1. Verify Resource
  const resourcesRes = await client.listResources();
  const hudRes = resourcesRes.resources.find((r) => r.uri === 'ui://nevolgame/hud.html');
  assert.ok(hudRes, 'ui://nevolgame/hud.html resource must be listed');
  assert.equal(hudRes.mimeType, 'text/html;profile=mcp-app');

  const readRes = await client.readResource({ uri: 'ui://nevolgame/hud.html' });
  assert.equal(readRes.contents.length, 1);
  const html = readRes.contents[0].text;
  assert.ok(typeof html === 'string' && html.length > 500, 'app.html must be non-empty');
  assert.ok(Buffer.byteLength(html, 'utf8') < 1024 * 1024, 'app.html must be under 1 MiB');
  assert.ok(!/<script[^>]+src=["']https?:/i.test(html), 'must not reference external http(s) scripts');
  assert.ok(!/<link[^>]+href=["']https?:/i.test(html), 'must not reference external http(s) stylesheets');

  // 2. Verify Tools metadata
  const toolsRes = await client.listTools();
  const byName = new Map(toolsRes.tools.map((t) => [t.name, t]));
  assert.ok(byName.has('sync_turn'));
  assert.ok(byName.has('load_gm_context'));
  assert.ok(byName.has('reset_hud'));
  assert.ok(byName.has('app_get_hud'));

  const syncMeta = byName.get('sync_turn')._meta;
  assert.equal(syncMeta?.ui?.resourceUri, 'ui://nevolgame/hud.html');
  const entrypoints = syncMeta?.['com.google.antigravity/ui']?.entrypoints ?? [];
  assert.ok(entrypoints.some((e) => e.type === 'aux_pane'), 'sync_turn must declare aux_pane entrypoint');
  assert.deepEqual(byName.get('app_get_hud')._meta?.ui?.visibility, ['app']);

  // 3. Empty sync_turn({}) should not mutate state.md
  const beforeState = fs.readFileSync(path.join(tmpDir, '.gm_secret', 'state.md'), 'utf8');
  const emptyRes = await client.callTool({ name: 'sync_turn', arguments: {} });
  const afterEmptyState = fs.readFileSync(path.join(tmpDir, '.gm_secret', 'state.md'), 'utf8');
  assert.equal(afterEmptyState, beforeState, 'empty sync_turn({}) must be read-only');
  assert.equal(emptyRes.structuredContent.totalTurn, 26);

  // 4. Advance turn sync_turn
  const turnRes = await client.callTool({
    name: 'sync_turn',
    arguments: {
      advance_turn: true,
      time: '九月十一 · 酉中',
      weather: '暮色微凉',
      location: '青岚宗外山门·外门膳堂',
      money: '下品灵石二块、铜钱一百一十文',
      bag_add: [{ name: '测试竹签', desc: '用于验证增量添加的测试物品', tag: '随身' }],
      npcs_upsert: [{ name: '谢景明', desc: '同院炼气一层同门，约好九月十五同逛小集市。', location: '外门膳堂', nearby: true }],
      notes_add: [{ label: '测试晚膳见闻', text: '验证手记同步追加。', kind: 'journal', day: '九月十一' }],
      status_set: [{ label: '精力', text: '稳健充足', tone: 'good' }],
      places_upsert: [{ name: '外门膳堂', desc: '免费供弟子用膳之所。' }],
      state_patch: {
        body_state: '精力充沛，正在用晚膳',
        event_log: { label: '九月十一酉中', text: '入膳堂用晚膳。' },
      },
      critic: {
        title: '测试回合推进',
        comment: '稳步吃饭，节奏自然。',
        deltas: { 胆魄: 1, 城府: 2, 劫数: -1 },
      },
    },
  });

  const sc = turnRes.structuredContent;
  assert.equal(sc.totalTurn, 27);
  assert.equal(sc.sessionTurn, 1);
  assert.equal(sc.location, '青岚宗外山门·外门膳堂');
  assert.ok(sc.bag.some((b) => b.name === '测试竹签'));

  const scJson = JSON.stringify(sc);
  for (const forbidden of ['胆魄', '城府', '劫数', '墨评', 'critic']) {
    assert.ok(!scJson.includes(forbidden), `structuredContent must never leak secret token: ${forbidden}`);
  }

  const receiptText = turnRes.content[0].text;
  assert.ok(receiptText.includes('总第 27 回合 · 本窗第 1 轮'));
  assert.ok(receiptText.includes('胆魄72'));
  assert.ok(receiptText.includes('城府100')); // clamped 99+2 -> 100
  assert.ok(receiptText.includes('劫数26'));
  assert.ok(receiptText.includes('贵人相助'), 'turn 27 should mark 贵人相助 cooldown expired & ready');

  const updatedStateMd = fs.readFileSync(path.join(tmpDir, '.gm_secret', 'state.md'), 'utf8');
  assert.ok(updatedStateMd.includes('- **累计回合数**：27'));
  assert.ok(updatedStateMd.includes('- **主角所在**：青岚宗外山门·外门膳堂'));
  assert.ok(updatedStateMd.includes('入膳堂用晚膳'));

  const updatedCriticMd = fs.readFileSync(path.join(tmpDir, '.gm_secret', 'critic_state.md'), 'utf8');
  assert.ok(updatedCriticMd.includes('- **累计回合数**：27'));
  assert.ok(updatedCriticMd.includes('**城府**：100 / 100'));
  assert.ok(updatedCriticMd.includes('第 27 回合（测试回合推进）'));

  const updatedNotesMd = fs.readFileSync(path.join(tmpDir, 'my_journal', 'notes.md'), 'utf8');
  assert.ok(updatedNotesMd.includes('测试晚膳见闻'));

  // 5. Verify app_get_hud & load_gm_context & reset_hud
  const appHud = await client.callTool({ name: 'app_get_hud', arguments: {} });
  assert.equal(appHud.structuredContent.totalTurn, 27);

  const ctxRes = await client.callTool({
    name: 'load_gm_context',
    arguments: { reset_session_turn: true },
  });
  assert.ok(ctxRes.content[0].text.includes('=== .gm_secret/state.md ==='));

  const resetRes = await client.callTool({
    name: 'reset_hud',
    arguments: { player_name: '新旅人', location: '荒野古道', money: '碎银十文' },
  });
  assert.equal(resetRes.structuredContent.totalTurn, 1);
  assert.equal(resetRes.structuredContent.sessionTurn, 1);

  console.log('ALL VERIFICATION CHECKS PASSED!');
} finally {
  await client.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
