import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  applyTurnSync,
  loadGmContext,
  readHudState,
  resetHud,
  type LoadContextOptions,
  type ResetHudInput,
  type SyncTurnInput,
} from './storage.js';

const APP_URI = 'ui://nevolgame/hud.html';
const RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseArgs(): { workspaceRoot: string; htmlPath: string } {
  const args = process.argv.slice(2);
  let workspaceArg: string | undefined;
  let htmlArg: string | undefined;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--workspace' && args[i + 1]) {
      workspaceArg = args[++i];
    } else if (args[i].startsWith('--workspace=')) {
      workspaceArg = args[i].slice('--workspace='.length);
    } else if (args[i] === '--html' && args[i + 1]) {
      htmlArg = args[++i];
    }
  }

  // dist/server.mjs sits at <workspace>/.agent/plugins/nevolgame-hud/dist/server.mjs
  const defaultWorkspace = path.resolve(__dirname, '../../../..');
  const workspaceRoot = path.resolve(workspaceArg ?? process.env.NEVOLGAME_WORKSPACE ?? defaultWorkspace);
  const defaultHtml = path.resolve(__dirname, 'app.html');
  const htmlPath = path.resolve(htmlArg ?? process.env.NEVOLGAME_HUD_HTML ?? defaultHtml);

  return { workspaceRoot, htmlPath };
}

const { workspaceRoot, htmlPath } = parseArgs();

// Initialize sessionTurn from disk if available, otherwise 0
const initialHud = readHudState(workspaceRoot);
const runtimeSessionRef = { current: initialHud.sessionTurn ?? 0 };

const server = new Server(
  {
    name: 'nevolgame-hud',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => {
  return {
    resources: [
      {
        uri: APP_URI,
        name: '无限盲盒 · 冒险手账',
        description: '常驻侧边栏玩家 HUD（行囊、人物、手记、状态与足迹，严格零剧透）',
        mimeType: RESOURCE_MIME_TYPE,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`HUD HTML bundle not found at ${htmlPath}. Run npm run build first.`);
  }
  const html = fs.readFileSync(htmlPath, 'utf8');
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: html,
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'sync_turn',
        description:
          '原子提交本回合游戏状态增量：自动递增回合数、局部更新 state.md/critic_state.md/notes.md 与 hud_state.json、刷新侧边栏冒险手账面板，并返回下一回合《GM 精准回执》。空参 {} 调用仅打开/刷新侧边栏而不改动存档。',
        _meta: {
          ui: { resourceUri: APP_URI },
          'com.google.antigravity/ui': {
            entrypoints: [
              { type: 'aux_pane', title: '冒险手账' },
              { type: 'global', title: '冒险手账' },
            ],
          },
        },
        inputSchema: {
          type: 'object',
          properties: {
            advance_turn: {
              type: 'boolean',
              description: '正式游戏回合推进时设为 true（严格令总回合与本窗轮数各 +1）；仅刷新面板或重置轮数时省略或设为 false。',
            },
            reset_session_turn: {
              type: 'boolean',
              description: '新窗仅回顾前情未行动时设为 true，将本窗轮数重置为 0 且不增加总回合数。',
            },
            session_turn: { type: 'number', description: '可选：显式指定本窗轮数' },
            player_name: { type: 'string', description: '主角姓名（变化时传）' },
            time: { type: 'string', description: '当前时间（仅玩家可知时间）' },
            weather: { type: 'string', description: '当前天气' },
            location: { type: 'string', description: '主角当前所在位置' },
            money: { type: 'string', description: '当前随身银钱/货币总额' },
            bag_add: {
              type: 'array',
              description: '新增或更新的随身/重要/遗留物品（按 name 合并）',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  desc: { type: 'string' },
                  tag: { type: 'string', description: '如 随身 / 重要 / 寄存 / 遗留' },
                },
                required: ['name', 'desc'],
              },
            },
            bag_remove: {
              type: 'array',
              description: '消耗或移除的物品名称列表',
              items: { type: 'string' },
            },
            bag_note: { type: 'string', description: '行囊补充说明' },
            npcs_upsert: {
              type: 'array',
              description: '新增或更新的玩家可见人物印象（严禁包含隐藏动机或秘密身份）',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  desc: { type: 'string' },
                  location: { type: 'string' },
                  nearby: { type: 'boolean' },
                },
                required: ['name', 'desc'],
              },
            },
            npcs_remove: {
              type: 'array',
              items: { type: 'string' },
            },
            notes_add: {
              type: 'array',
              description: '本回合新增的玩家手记要点（同步追加到 notes.md 与侧边栏；未证实传闻标注 kind="rumor"）',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  text: { type: 'string' },
                  kind: { type: 'string', enum: ['clue', 'rumor', 'journal', 'timeline'] },
                  day: { type: 'string' },
                },
                required: ['label', 'text'],
              },
            },
            status_set: {
              type: 'array',
              description: '更新后的玩家当前体感与公开状态列表',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  text: { type: 'string' },
                  tone: { type: 'string', enum: ['normal', 'good', 'warn', 'danger'] },
                },
                required: ['label', 'text'],
              },
            },
            places_upsert: {
              type: 'array',
              description: '新增或更新已踏足地点足迹',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  desc: { type: 'string' },
                },
                required: ['name', 'desc'],
              },
            },
            state_patch: {
              type: 'object',
              description: '可选：同步写入 .gm_secret/state.md 的精准局部更新',
              properties: {
                body_state: { type: 'string' },
                aptitude: { type: 'string' },
                bag_summary: { type: 'string' },
                leftover_items: { type: 'string' },
                active_npcs_upsert: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      line: { type: 'string', description: '完整的一行列表项，如 **谢景明**｜青竹小院｜...｜态度：**真诚结交**' },
                    },
                    required: ['name', 'line'],
                  },
                },
                active_npcs_remove: {
                  type: 'array',
                  items: { type: 'string' },
                },
                event_log: {
                  type: 'object',
                  properties: {
                    label: { type: 'string' },
                    text: { type: 'string' },
                  },
                  required: ['label', 'text'],
                },
              },
            },
            critic: {
              type: 'object',
              description: '可选：老书虫评委墨评静默评估（严格保密，绝不进 HUD；平淡常规回合 deltas 可留空，由代码层执行限幅、高位递减与差异化结算）',
              properties: {
                title: { type: 'string' },
                comment: { type: 'string' },
                deltas: {
                  type: 'object',
                  description: '本回合各维变动（常规平稳回合可省略或留 0；代码层自动施加单回合限幅与高位边际递减）',
                  properties: {
                    胆魄: { type: 'number' },
                    城府: { type: 'number' },
                    人缘: { type: 'number' },
                    气运: { type: 'number' },
                    劫数: { type: 'number' },
                    剧力: { type: 'number' },
                  },
                },
                triggered_events: {
                  type: 'array',
                  description: '本回合在世界因果契合前提下实际自然融入的许可事件名（自动记录冷却并按事件类别结算消耗）',
                  items: { type: 'string' },
                },
                routine: {
                  type: 'boolean',
                  description: '本回合若为平淡日常或跨日蒙太奇（无激烈冲突），设为 true 以令剧力自然向中位回落',
                },
                region_shift: {
                  type: 'boolean',
                  description: '若主角首次跨入陌生新大区/全新势力圈，设为 true 以重估当地人缘认可度',
                },
              },
            },
          },
        },
      },
      {
        name: 'load_gm_context',
        description:
          '一次性加载当前存档上下文（state.md 与脱敏后的暗线叙事提示，按需附带 world_bible.md / npcs.md；仅结局复盘时传 include_full_critic: true 读取完整评语与数值账本）。仅在新对话窗首轮或 /compact 后首轮调用一次，同窗后续回合无需重复调用。',
        inputSchema: {
          type: 'object',
          properties: {
            include_world: { type: 'boolean', description: '是否附带 world_bible.md' },
            include_npcs: { type: 'boolean', description: '是否附带 npcs.md' },
            include_full_critic: { type: 'boolean', description: '结局复盘时设为 true 以读取完整评语账本' },
            reset_session_turn: { type: 'boolean', description: '新窗加载时可设为 true 将本窗轮数先归 0' },
          },
        },
      },
      {
        name: 'reset_hud',
        description: '配合 /new-game 初始化第 1 回合的全新玩家可见 HUD 状态（my_journal/hud_state.json）。',
        inputSchema: {
          type: 'object',
          properties: {
            player_name: { type: 'string' },
            time: { type: 'string' },
            weather: { type: 'string' },
            location: { type: 'string' },
            money: { type: 'string' },
            bag: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  desc: { type: 'string' },
                  tag: { type: 'string' },
                },
                required: ['name', 'desc'],
              },
            },
            bag_note: { type: 'string' },
            npcs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  desc: { type: 'string' },
                  location: { type: 'string' },
                  nearby: { type: 'boolean' },
                },
                required: ['name', 'desc'],
              },
            },
            notes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  text: { type: 'string' },
                  kind: { type: 'string', enum: ['clue', 'rumor', 'journal', 'timeline'] },
                  day: { type: 'string' },
                },
                required: ['label', 'text'],
              },
            },
            status: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  text: { type: 'string' },
                  tone: { type: 'string', enum: ['normal', 'good', 'warn', 'danger'] },
                },
                required: ['label', 'text'],
              },
            },
            places: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  desc: { type: 'string' },
                },
                required: ['name', 'desc'],
              },
            },
          },
        },
      },
      {
        name: 'app_get_hud',
        description: '仅限侧边栏 UI 调用：读取公开的 my_journal/hud_state.json。',
        _meta: {
          ui: { visibility: ['app'] },
        },
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;

  if (name === 'sync_turn') {
    const { hud, receipt } = applyTurnSync(workspaceRoot, args as SyncTurnInput, runtimeSessionRef);
    return {
      content: [{ type: 'text', text: receipt }],
      structuredContent: hud as unknown as Record<string, unknown>,
    };
  }

  if (name === 'load_gm_context') {
    const text = loadGmContext(workspaceRoot, args as LoadContextOptions, runtimeSessionRef);
    return {
      content: [{ type: 'text', text }],
    };
  }

  if (name === 'reset_hud') {
    const hud = resetHud(workspaceRoot, args as ResetHudInput, runtimeSessionRef);
    return {
      content: [
        {
          type: 'text',
          text: `已初始化全新冒险手账（第 1 回合 · ${hud.location}）。`,
        },
      ],
      structuredContent: hud as unknown as Record<string, unknown>,
    };
  }

  if (name === 'app_get_hud') {
    const hud = readHudState(workspaceRoot);
    return {
      content: [{ type: 'text', text: 'OK' }],
      structuredContent: hud as unknown as Record<string, unknown>,
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('nevolgame-hud server fatal error:', err);
  process.exit(1);
});
