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
    version: '3.0.0',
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
          '只交增量，advance_turn 为真则推进一回合。state_patch 私有，其余字段只放亲历。{} 仅刷新。',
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
              description: '行动设 true，刷新省略。',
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
              description: '按时间顺序。短记选择与结果，可嵌入原话。传闻标 rumor 并记来源。',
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
                edge: { type: 'string', description: '异禀变化才替换，保留原理和限制。' },
                threads: { type: 'object', additionalProperties: { type: 'string' }, description: '按短名增改未决因果，含当事人、条件和进度，空串销项。' },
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
                      line: { type: 'string', description: '**稳定姓名**｜位置、所知、意图' },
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
          },
        },
      },
      {
        name: 'load_gm_context',
        description:
          '新窗或压缩后读当前状态。focus 只查一项，整档选项按需。',
        inputSchema: {
          type: 'object',
          properties: {
            focus: { type: 'string', description: '按人名或词查片段，优先于整档选项。' },
            include_history: { type: 'boolean', description: '读旧事全文' },
            include_world: { type: 'boolean', description: '是否附带 world_bible.md' },
            include_npcs: { type: 'boolean', description: '是否附带 npcs.md' },
            reset_session_turn: { type: 'boolean', description: '新窗加载时可设为 true 将本窗轮数先归 0' },
          },
        },
      },
      {
        name: 'reset_hud',
        description: '仅在明确新开局时传 genesis，封存旧局并初始化第 1 回合。其余字段仅放可见事实。',
        inputSchema: {
          type: 'object',
          required: ['genesis', 'notes'],
          properties: {
            genesis: {
              type: 'object', description: '私密创世材料，仅读取 /new-game 工作流后填写。',
              properties: {
                core: { type: 'string' }, edge: { type: 'string' },
                world: { type: 'string' }, cast: { type: 'string' },
                active: { type: 'array', items: { type: 'string' } },
                threads: { type: 'object', additionalProperties: { type: 'string' } },
              },
              required: ['core', 'edge', 'world', 'cast', 'active'],
            },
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
              type: 'array', minItems: 1,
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

// Only counters and a receipt go in the model-facing result.
function hudResult(hud: ReturnType<typeof readHudState>, receipt: string) {
  const { totalTurn, sessionTurn, updatedAt } = hud;
  return {
    content: [{ type: 'text' as const, text: receipt }],
    structuredContent: { totalTurn, sessionTurn, updatedAt },
    _meta: { hud },
  };
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;

  if (name === 'sync_turn') {
    const { hud, receipt } = applyTurnSync(workspaceRoot, args as SyncTurnInput, runtimeSessionRef);
    return hudResult(hud, receipt);
  }

  if (name === 'load_gm_context') {
    const text = loadGmContext(workspaceRoot, args as LoadContextOptions, runtimeSessionRef);
    return {
      content: [{ type: 'text', text }],
    };
  }

  if (name === 'reset_hud') {
    const hud = resetHud(workspaceRoot, args as ResetHudInput, runtimeSessionRef);
    return hudResult(hud, '已初始化第 1 回合。');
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
  // Editors without a sidebar use the same implementation via UTF-8 JSON stdin.
  const local = process.argv.indexOf('--local');
  if (local !== -1) {
    const op = process.argv[local + 1];
    const args = JSON.parse(fs.readFileSync(0, 'utf8').trim() || '{}');
    if (op === 'sync_turn') {
      console.log(applyTurnSync(workspaceRoot, args, runtimeSessionRef).receipt);
    } else if (op === 'load_gm_context') {
      console.log(loadGmContext(workspaceRoot, args, runtimeSessionRef));
    } else if (op === 'reset_hud' && args.genesis) {
      resetHud(workspaceRoot, args, runtimeSessionRef);
      console.log('已初始化第 1 回合。');
    } else {
      throw new Error('未知本地操作或缺少新局材料。');
    }
    return;
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('nevolgame-hud server fatal error:', err);
  process.exit(1);
});
