import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, '..');
const serverEntry = path.join(pluginRoot, 'dist', 'server.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nevolgame-hud-test-'));

function seedSyntheticFixture(root) {
  fs.mkdirSync(path.join(root, '.gm_secret'), { recursive: true });
  fs.mkdirSync(path.join(root, 'my_journal'), { recursive: true });

  fs.writeFileSync(
    path.join(root, '.gm_secret', 'state.md'),
    [
      '# 当前世界状态',
      '',
      '## 时间与位置',
      '- **累计回合数**：10',
      '- **当前时间**：秋月初十 · 午初',
      '- **当前天气**：微风晴朗',
      '- **主角所在**：青石驿站·客堂',
      '',
      '## 主角状态与物品',
      '- **主角姓名**：测试旅人',
      '- **身体状态**：精神平稳',
      '- **已测明资质**：未知',
      '- **随身银钱**：碎银二两',
      '- **随身物品**：粗布包袱、干粮两块',
      '- **遗留原处物品**：无',
      '',
      '## 当前区域活跃 NPC',
      '- **王掌柜**｜青石驿站｜擦拭柜台｜态度：**客气打量**',
      '',
      '## 近期大事记与暗线',
      '- **秋月初十**：旅人抵达青石驿站。',
      '',
    ].join('\n'),
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, '.gm_secret', 'critic_state.md'),
    [
      '# 老书虫评委后台账本（墨评 · 绝对保密）',
      '',
      '## 当前统计',
      '- **累计回合数**：10',
      '- **当前六维暗值**：',
      '  - **胆魄**：78 / 100',
      '  - **城府**：91 / 100',
      '  - **人缘**：80 / 100',
      '  - **气运**：88 / 100',
      '  - **劫数**：20 / 100',
      '  - **剧力**：60 / 100',
      '- **当前生效阈值状态**：`天命垂青（就绪）`、`洞若观火（常驻生效）`',
      '- **事件冷却记录**：无',
      '',
      '---',
      '',
      '## 逐回合毒舌评语与分值轨迹',
      '- **第 10 回合（入驿歇脚）**：中规中矩。',
      '',
    ].join('\n'),
    'utf8'
  );

  fs.writeFileSync(path.join(root, 'my_journal', 'notes.md'), '# 穿越者手记\n', 'utf8');

  fs.writeFileSync(
    path.join(root, 'my_journal', 'hud_state.json'),
    JSON.stringify(
      {
        version: 1,
        playerName: '测试旅人',
        sessionTurn: 0,
        totalTurn: 10,
        time: '秋月初十 · 午初',
        weather: '微风晴朗',
        location: '青石驿站·客堂',
        money: '碎银二两',
        bag: [{ name: '干粮', desc: '两块炊饼', tag: '随身' }],
        bagNote: '',
        npcs: [{ name: '王掌柜', desc: '驿站掌柜，眼明心亮。', location: '青石驿站', nearby: true }],
        notes: [],
        status: [{ label: '精力', text: '平稳', tone: 'normal' }],
        places: [{ name: '青石驿站', desc: '官道旁的歇脚驿站。' }],
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
}

seedSyntheticFixture(tmpDir);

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

  // 3. Empty sync_turn({}) must be read-only
  const beforeState = fs.readFileSync(path.join(tmpDir, '.gm_secret', 'state.md'), 'utf8');
  const emptyRes = await client.callTool({ name: 'sync_turn', arguments: {} });
  const afterEmptyState = fs.readFileSync(path.join(tmpDir, '.gm_secret', 'state.md'), 'utf8');
  assert.equal(afterEmptyState, beforeState, 'empty sync_turn({}) must be read-only');
  assert.equal(emptyRes.structuredContent.totalTurn, 10);

  // 4. Desensitized load_gm_context must NOT leak exact stats; full mode MUST return them
  const ctxRes = await client.callTool({
    name: 'load_gm_context',
    arguments: { reset_session_turn: true },
  });
  const ctxText = ctxRes.content[0].text;
  assert.ok(ctxText.includes('=== .gm_secret/state.md ==='));
  assert.ok(ctxText.includes('暗线可选许可：【天命垂青】'));
  assert.ok(!ctxText.includes('88 / 100'), 'desensitized context must not expose exact numeric stats');
  assert.ok(!ctxText.includes('六维暗值'), 'desensitized context must not expose raw stat headers');

  const fullCtxRes = await client.callTool({
    name: 'load_gm_context',
    arguments: { include_full_critic: true },
  });
  assert.ok(fullCtxRes.content[0].text.includes('88 / 100'), 'full critic mode must expose exact stats for debrief');

  // 5. Turn 11: verify high-tier diminishing returns, trigger consumption, and desensitized receipt
  // Starting stats: 胆魄78, 城府91, 人缘80, 气运88, 劫数20, 剧力60
  // Deltas: 胆魄+4 -> halved to +2 (80); 城府+3 (>=90 requires >=5 -> 0, stays 91); 剧力0 -> natural cooling -4 (56)
  // Trigger: 天命垂青 -> 气运-22 (66), 劫数+4 (24), cooldown until turn 19
  const turn11 = await client.callTool({
    name: 'sync_turn',
    arguments: {
      advance_turn: true,
      time: '秋月初十 · 申初',
      weather: '暮云微起',
      location: '青石驿站·后院',
      money: '碎银一两八钱',
      bag_add: [{ name: '测试玉片', desc: '用于验证增量同步的旧玉片', tag: '随身' }],
      notes_add: [{ label: '后院偶得', text: '于井栏缝中拾得一枚旧玉片。', kind: 'clue', day: '秋月初十' }],
      state_patch: {
        body_state: '神清气爽',
        event_log: { label: '秋月初十申初', text: '后院拾得旧玉片。' },
      },
      critic: {
        title: '后院拾遗',
        comment: '顺势落子，兑现一次高阶机缘。',
        deltas: { 胆魄: 4, 城府: 3 },
        triggered_events: ['天命垂青'],
      },
    },
  });

  const sc11 = turn11.structuredContent;
  assert.equal(sc11.totalTurn, 11);
  assert.equal(sc11.sessionTurn, 1);
  assert.ok(sc11.bag.some((b) => b.name === '测试玉片'));

  const scJson = JSON.stringify(sc11);
  for (const forbidden of ['胆魄', '城府', '劫数', '墨评', 'critic']) {
    assert.ok(!scJson.includes(forbidden), `structuredContent must never leak secret token: ${forbidden}`);
  }

  const receipt11 = turn11.content[0].text;
  assert.ok(receipt11.includes('总第 11 回合 · 本窗第 1 轮'));
  assert.ok(!receipt11.includes('六维暗值'), 'GM receipt must not leak numeric six-dim stats');
  assert.ok(!receipt11.includes('胆魄80'), 'GM receipt must not include stat numbers');
  assert.ok(receipt11.includes('叙事质感提示'), 'passive cue should appear when 城府>=75');

  const criticMd11 = fs.readFileSync(path.join(tmpDir, '.gm_secret', 'critic_state.md'), 'utf8');
  assert.ok(criticMd11.includes('**胆魄**：80 / 100'), '胆魄 78 + floor(4/2) = 80');
  assert.ok(criticMd11.includes('**城府**：91 / 100'), '城府 >=90 ignores small +3 delta');
  assert.ok(criticMd11.includes('**气运**：66 / 100'), '天命垂青 consumes 22 气运 (88 -> 66)');
  assert.ok(criticMd11.includes('**劫数**：24 / 100'), '天命垂青 adds +4 劫数 (20 -> 24)');
  assert.ok(criticMd11.includes('**剧力**：56 / 100'), 'calm turn cools 剧力 60 -> 56');
  assert.ok(criticMd11.includes('冷却至第 19 回合'), '天命垂青 cooldown should be 8 turns (11+8=19)');

  // 6. Turn 12: routine montage + region_shift should cool 剧力 by -8 and recalibrate 人缘 toward 50
  // 人缘: 80 -> 50 + (80-50)*0.4 = 62; 剧力: 56 - 8 = 48; 胆魄/城府 untouched
  await client.callTool({
    name: 'sync_turn',
    arguments: {
      advance_turn: true,
      time: '秋月十五 · 辰初',
      location: '沧水郡城·南门',
      critic: {
        title: '长途赶路入新郡',
        comment: '五日平淡赶路并初入陌生大城。',
        routine: true,
        region_shift: true,
      },
    },
  });

  const criticMd12 = fs.readFileSync(path.join(tmpDir, '.gm_secret', 'critic_state.md'), 'utf8');
  assert.ok(criticMd12.includes('**人缘**：62 / 100'), 'region_shift recalibrates 人缘 80 -> 62');
  assert.ok(criticMd12.includes('**剧力**：48 / 100'), 'routine cools 剧力 56 -> 48');
  assert.ok(criticMd12.includes('**胆魄**：80 / 100'), 'region_shift must not decay 胆魄');
  assert.ok(criticMd12.includes('**城府**：91 / 100'), 'region_shift must not decay 城府');

  // 7. Verify app_get_hud & reset_hud
  const appHud = await client.callTool({ name: 'app_get_hud', arguments: {} });
  assert.equal(appHud.structuredContent.totalTurn, 12);

  const resetRes = await client.callTool({
    name: 'reset_hud',
    arguments: { player_name: '新旅人', location: '荒野古道', money: '碎银十文' },
  });
  assert.equal(resetRes.structuredContent.totalTurn, 1);
  assert.equal(resetRes.structuredContent.sessionTurn, 1);

  console.log('ALL V3 VERIFICATION CHECKS PASSED!');
} finally {
  await client.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
