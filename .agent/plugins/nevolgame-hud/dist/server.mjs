// src/server.ts
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema
} from "@modelcontextprotocol/sdk/types.js";

// src/storage.ts
import fs from "node:fs";
import path from "node:path";
var STAT_KEYS = ["\u80C6\u9B44", "\u57CE\u5E9C", "\u4EBA\u7F18", "\u6C14\u8FD0", "\u52AB\u6570", "\u5267\u529B"];
var STAT_ALIAS = {
  \u80C6\u9B44: "\u80C6\u9B44",
  courage: "\u80C6\u9B44",
  \u57CE\u5E9C: "\u57CE\u5E9C",
  scheming: "\u57CE\u5E9C",
  \u4EBA\u7F18: "\u4EBA\u7F18",
  affinity: "\u4EBA\u7F18",
  \u6C14\u8FD0: "\u6C14\u8FD0",
  luck: "\u6C14\u8FD0",
  \u52AB\u6570: "\u52AB\u6570",
  karma: "\u52AB\u6570",
  \u5267\u529B: "\u5267\u529B",
  drama: "\u5267\u529B"
};
var THRESHOLD_DEFS = [
  { name: "\u673A\u7F18\u6697\u6D8C", check: (s) => s["\u6C14\u8FD0"] >= 70 },
  { name: "\u5929\u547D\u5782\u9752", check: (s) => s["\u6C14\u8FD0"] >= 85 },
  { name: "\u9669\u4E2D\u5BCC\u8D35", check: (s) => s["\u80C6\u9B44"] >= 75 && s["\u52AB\u6570"] >= 45 },
  { name: "\u9F20\u76EE\u5BF8\u5149", check: (s) => s["\u80C6\u9B44"] <= 25 },
  { name: "\u6D1E\u82E5\u89C2\u706B", passive: true, check: (s) => s["\u57CE\u5E9C"] >= 75 },
  { name: "\u8D35\u4EBA\u76F8\u52A9", check: (s) => s["\u4EBA\u7F18"] >= 75 },
  { name: "\u56DB\u9762\u695A\u6B4C", check: (s) => s["\u4EBA\u7F18"] <= 25 },
  { name: "\u6697\u6D41\u903C\u8FD1", check: (s) => s["\u52AB\u6570"] >= 55 },
  { name: "\u6B7B\u52AB\u4E34\u95E8", check: (s) => s["\u52AB\u6570"] >= 80 },
  { name: "\u5341\u6B7B\u65E0\u751F", check: (s) => s["\u52AB\u6570"] >= 95 },
  { name: "\u6C5F\u6E56\u6CE2\u6F9C", check: (s) => s["\u5267\u529B"] <= 30 }
];
function resolvePaths(workspaceRoot2) {
  return {
    root: workspaceRoot2,
    hudJson: path.join(workspaceRoot2, "my_journal", "hud_state.json"),
    notesMd: path.join(workspaceRoot2, "my_journal", "notes.md"),
    stateMd: path.join(workspaceRoot2, ".gm_secret", "state.md"),
    criticMd: path.join(workspaceRoot2, ".gm_secret", "critic_state.md"),
    worldMd: path.join(workspaceRoot2, ".gm_secret", "world_bible.md"),
    npcsMd: path.join(workspaceRoot2, ".gm_secret", "npcs.md")
  };
}
function defaultHudState() {
  return {
    version: 1,
    playerName: "\u65C5\u4EBA",
    sessionTurn: 0,
    totalTurn: 1,
    time: "\u5F85\u540C\u6B65",
    weather: "\u672A\u77E5",
    location: "\u672A\u77E5\u5730\u70B9",
    money: "\u65E0",
    bag: [],
    bagNote: "",
    npcs: [],
    notes: [],
    status: [{ label: "\u4F53\u611F", text: "\u6B63\u5E38", tone: "normal" }],
    places: [],
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function readHudState(workspaceRoot2) {
  const { hudJson } = resolvePaths(workspaceRoot2);
  if (!fs.existsSync(hudJson)) {
    return defaultHudState();
  }
  try {
    const raw = fs.readFileSync(hudJson, "utf8");
    const parsed = JSON.parse(raw);
    return {
      ...defaultHudState(),
      ...parsed,
      bag: Array.isArray(parsed.bag) ? parsed.bag : [],
      npcs: Array.isArray(parsed.npcs) ? parsed.npcs : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      status: Array.isArray(parsed.status) ? parsed.status : [],
      places: Array.isArray(parsed.places) ? parsed.places : []
    };
  } catch {
    return defaultHudState();
  }
}
function writeHudState(workspaceRoot2, state) {
  const { hudJson } = resolvePaths(workspaceRoot2);
  fs.mkdirSync(path.dirname(hudJson), { recursive: true });
  const tmpPath = `${hudJson}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, hudJson);
}
function detectEol(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function replaceBulletField(content, fieldName, newValue) {
  const pattern = new RegExp(`^([-*]\\s*\\*\\*${escapeRegExp(fieldName)}\\*\\*\\s*[\uFF1A:]\\s*).*$`, "m");
  if (pattern.test(content)) {
    return content.replace(pattern, `$1${newValue}`);
  }
  return content;
}
function readBulletNumber(content, fieldName) {
  const pattern = new RegExp(`^[-*]\\s*\\*\\*${escapeRegExp(fieldName)}\\*\\*\\s*[\uFF1A:]\\s*(\\d+)`, "m");
  const m = content.match(pattern);
  return m ? Number(m[1]) : null;
}
function updateStateMarkdown(workspaceRoot2, totalTurn, input) {
  const { stateMd } = resolvePaths(workspaceRoot2);
  if (!fs.existsSync(stateMd)) {
    return { activeNpcLines: [], bodyState: "" };
  }
  let raw = fs.readFileSync(stateMd, "utf8");
  const eol = detectEol(raw);
  const lines = raw.split(/\r?\n/);
  const setField = (key, val) => {
    if (val === void 0) return;
    raw = replaceBulletField(raw, key, val);
  };
  raw = replaceBulletField(raw, "\u7D2F\u8BA1\u56DE\u5408\u6570", String(totalTurn));
  setField("\u5F53\u524D\u65F6\u95F4", input.time);
  setField("\u5F53\u524D\u5929\u6C14", input.weather);
  setField("\u4E3B\u89D2\u6240\u5728", input.location);
  setField("\u4E3B\u89D2\u59D3\u540D", input.player_name);
  setField("\u968F\u8EAB\u94F6\u94B1", input.money);
  setField("\u8EAB\u4F53\u72B6\u6001", input.state_patch?.body_state);
  setField("\u5DF2\u6D4B\u660E\u8D44\u8D28", input.state_patch?.aptitude);
  setField("\u968F\u8EAB\u7269\u54C1", input.state_patch?.bag_summary);
  setField("\u9057\u7559\u539F\u5904\u7269\u54C1", input.state_patch?.leftover_items);
  let updatedLines = raw.split(/\r?\n/);
  const findSectionRange = (headingPrefix) => {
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
  if (input.state_patch?.active_npcs_remove?.length || input.state_patch?.active_npcs_upsert?.length) {
    const range = findSectionRange("## \u5F53\u524D\u533A\u57DF\u6D3B\u8DC3 NPC");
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
      const newRange = findSectionRange("## \u5F53\u524D\u533A\u57DF\u6D3B\u8DC3 NPC");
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
          const formatted = item.line.trim().startsWith("-") ? item.line.trim() : `- ${item.line.trim()}`;
          if (matchedIdx !== -1) {
            updatedLines[matchedIdx] = formatted;
          } else {
            let insertAt = eIdx;
            while (insertAt > sIdx + 1 && updatedLines[insertAt - 1].trim() === "") {
              insertAt--;
            }
            updatedLines.splice(insertAt, 0, formatted);
            eIdx++;
          }
        }
      }
    }
  }
  if (input.state_patch?.event_log) {
    const range = findSectionRange("## \u8FD1\u671F\u5927\u4E8B\u8BB0\u4E0E\u6697\u7EBF") ?? findSectionRange("## \u4E16\u754C\u5927\u4E8B\u8BB0\u4E0E\u6697\u7EBF");
    const logLine = `- **${input.state_patch.event_log.label}**\uFF1A${input.state_patch.event_log.text}`;
    if (range) {
      let [sIdx, eIdx] = range;
      let insertAt = eIdx;
      while (insertAt > sIdx + 1 && updatedLines[insertAt - 1].trim() === "") {
        insertAt--;
      }
      updatedLines.splice(insertAt, 0, logLine);
    } else {
      updatedLines.push(logLine);
    }
  }
  const finalState = updatedLines.join(eol);
  fs.writeFileSync(stateMd, finalState, "utf8");
  const npcRange = findSectionRange("## \u5F53\u524D\u533A\u57DF\u6D3B\u8DC3 NPC");
  const activeNpcLines = [];
  if (npcRange) {
    for (let i = npcRange[0] + 1; i < npcRange[1]; i++) {
      const line = updatedLines[i].trim();
      if (line.startsWith("-")) {
        activeNpcLines.push(line.replace(/^[-*]\s*/, "").slice(0, 72));
      }
    }
  }
  const bodyMatch = finalState.match(/^[-*]\s*\*\*身体状态\*\*[：:]\s*(.+)$/m);
  return {
    activeNpcLines,
    bodyState: bodyMatch ? bodyMatch[1].trim() : ""
  };
}
function parseCriticStats(content) {
  const stats = {
    \u80C6\u9B44: 50,
    \u57CE\u5E9C: 50,
    \u4EBA\u7F18: 50,
    \u6C14\u8FD0: 40,
    \u52AB\u6570: 15,
    \u5267\u529B: 50
  };
  for (const key of STAT_KEYS) {
    const m = content.match(new RegExp(`\\*\\*${key}\\*\\*\\s*[\uFF1A:]\\s*(\\d+)\\s*/\\s*100`));
    if (m) {
      stats[key] = Number(m[1]);
    }
  }
  return stats;
}
function parseCriticCooldowns(content) {
  const lineMatch = content.match(/^[-*]\s*\*\*事件冷却记录\*\*[：:]\s*(.*)$/m);
  if (!lineMatch) return [];
  const rawLine = lineMatch[1].trim();
  if (!rawLine || rawLine === "\u65E0" || rawLine === "\u6682\u65E0") return [];
  const entries = [];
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
function updateCriticMarkdown(workspaceRoot2, totalTurn, input) {
  const { criticMd } = resolvePaths(workspaceRoot2);
  if (!fs.existsSync(criticMd)) {
    const fallbackStats = parseCriticStats("");
    return { stats: fallbackStats, readyEvents: [], passiveEvents: [], coolingEvents: [] };
  }
  let raw = fs.readFileSync(criticMd, "utf8");
  const eol = detectEol(raw);
  const stats = parseCriticStats(raw);
  const deltaLogParts = [];
  if (input.critic?.deltas) {
    for (const [rawKey, deltaVal] of Object.entries(input.critic.deltas)) {
      if (typeof deltaVal !== "number" || Number.isNaN(deltaVal) || deltaVal === 0) continue;
      const key = STAT_ALIAS[rawKey];
      if (!key) continue;
      const next = Math.max(0, Math.min(100, stats[key] + Math.round(deltaVal)));
      const diff = next - stats[key];
      stats[key] = next;
      if (diff !== 0) {
        deltaLogParts.push(`${key} ${diff > 0 ? `+${diff}` : diff}`);
      }
    }
  }
  const cooldownMap = /* @__PURE__ */ new Map();
  for (const entry of parseCriticCooldowns(raw)) {
    cooldownMap.set(entry.event, entry);
  }
  if (input.critic?.triggered_events) {
    for (const ev of input.critic.triggered_events) {
      const clean = ev.trim();
      if (!clean) continue;
      cooldownMap.set(clean, {
        event: clean,
        triggeredTurn: totalTurn,
        cooldownUntil: totalTurn + 5
      });
    }
  }
  const passiveEvents = [];
  const readyEvents = [];
  const coolingEvents = [];
  const thresholdParts = [];
  for (const def of THRESHOLD_DEFS) {
    if (!def.check(stats)) continue;
    if (def.passive) {
      passiveEvents.push(def.name);
      thresholdParts.push(`\`${def.name}\uFF08\u5E38\u9A7B\u751F\u6548\uFF09\``);
      continue;
    }
    const cd = cooldownMap.get(def.name);
    if (cd && cd.cooldownUntil > totalTurn) {
      coolingEvents.push(`${def.name}(\u81F3\u7B2C${cd.cooldownUntil}\u56DE\u5408)`);
      thresholdParts.push(`\`${def.name}\uFF08\u51B7\u5374\u4E2D\u81F3\u7B2C${cd.cooldownUntil}\u56DE\u5408\uFF09\``);
    } else {
      readyEvents.push(def.name);
      thresholdParts.push(`\`${def.name}\uFF08\u5C31\u7EEA\uFF09\``);
    }
  }
  const cooldownParts = [];
  for (const entry of cooldownMap.values()) {
    if (entry.cooldownUntil > totalTurn) {
      cooldownParts.push(`\`${entry.event}\`\uFF1A\u7B2C ${entry.triggeredTurn} \u56DE\u5408\u89E6\u53D1\uFF0C\u51B7\u5374\u81F3\u7B2C ${entry.cooldownUntil} \u56DE\u5408`);
    }
  }
  raw = replaceBulletField(raw, "\u7D2F\u8BA1\u56DE\u5408\u6570", String(totalTurn));
  for (const key of STAT_KEYS) {
    raw = raw.replace(
      new RegExp(`^(\\s*[-*]\\s*\\*\\*${key}\\*\\*\\s*[\uFF1A:]\\s*)\\d+\\s*/\\s*100.*$`, "m"),
      `$1${stats[key]} / 100`
    );
  }
  raw = replaceBulletField(
    raw,
    "\u5F53\u524D\u751F\u6548\u9608\u503C\u72B6\u6001",
    thresholdParts.length > 0 ? thresholdParts.join("\u3001") : "\u65E0"
  );
  raw = replaceBulletField(
    raw,
    "\u4E8B\u4EF6\u51B7\u5374\u8BB0\u5F55",
    cooldownParts.length > 0 ? cooldownParts.join("\uFF1B") : "\u65E0"
  );
  if (input.critic?.comment || deltaLogParts.length > 0 || input.critic?.triggered_events?.length) {
    const title = input.critic?.title?.trim() || "\u56DE\u5408\u63A8\u8FDB";
    const comment = input.critic?.comment?.trim() || "\u987A\u52BF\u63A8\u8FDB\u3002";
    const statTuple = STAT_KEYS.map((k) => stats[k]).join(" / ");
    const deltaStr = deltaLogParts.length > 0 ? deltaLogParts.join(", ") : "\u6570\u503C\u65E0\u53D8\u52A8";
    const trigStr = input.critic?.triggered_events?.length ? ` \u3014\u89E6\u53D1 ${input.critic.triggered_events.map((e) => `\`${e}\``).join("\u3001")}\u3015` : "";
    const entryLines = [
      `- **\u7B2C ${totalTurn} \u56DE\u5408\uFF08${title}\uFF09**\uFF1A${comment}`,
      `  - \u53D8\u52A8\uFF1A\`${deltaStr}\` \u2192\uFF08${statTuple}\uFF09${trigStr}`
    ];
    raw = raw.trimEnd() + eol + entryLines.join(eol) + eol;
  }
  fs.writeFileSync(criticMd, raw, "utf8");
  return { stats, readyEvents, passiveEvents, coolingEvents };
}
function appendNotesMarkdown(workspaceRoot2, notesAdd) {
  if (!notesAdd || notesAdd.length === 0) return;
  const { notesMd } = resolvePaths(workspaceRoot2);
  fs.mkdirSync(path.dirname(notesMd), { recursive: true });
  let raw = fs.existsSync(notesMd) ? fs.readFileSync(notesMd, "utf8") : "# \u7A7F\u8D8A\u8005\u624B\u8BB0\n";
  const eol = detectEol(raw);
  const headingMatches = [...raw.matchAll(/^##\s+(.+)$/gm)];
  let lastHeading = headingMatches.length > 0 ? headingMatches[headingMatches.length - 1][1].trim() : "";
  const chunks = [];
  for (const n of notesAdd) {
    if (n.day && n.day !== lastHeading) {
      chunks.push("", `## ${n.day}`);
      lastHeading = n.day;
    }
    const prefix = n.kind === "rumor" ? "\uFF08\u4F20\u95FB\u5F85\u8BC1\uFF09" : "";
    chunks.push(`- **${n.label}**\uFF1A${prefix}${n.text}`);
  }
  raw = raw.trimEnd() + eol + chunks.join(eol) + eol;
  fs.writeFileSync(notesMd, raw, "utf8");
}
function mergeHudState(current, input, nextTotalTurn, nextSessionTurn) {
  const next = {
    ...current,
    playerName: input.player_name ?? current.playerName,
    totalTurn: nextTotalTurn,
    sessionTurn: nextSessionTurn,
    time: input.time ?? current.time,
    weather: input.weather ?? current.weather,
    location: input.location ?? current.location,
    money: input.money ?? current.money,
    bagNote: input.bag_note !== void 0 ? input.bag_note : current.bagNote,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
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
  if (input.notes_add?.length) {
    const added = input.notes_add.map((n, idx) => ({
      id: n.id ?? `t${nextTotalTurn}-${Date.now()}-${idx}`,
      kind: n.kind ?? "journal",
      turn: n.turn ?? nextTotalTurn,
      ...n
    }));
    next.notes = [...added.reverse(), ...current.notes];
  } else {
    next.notes = [...current.notes];
  }
  if (input.status_set) {
    next.status = input.status_set;
  }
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
function applyTurnSync(workspaceRoot2, input, runtimeSessionRef2) {
  const currentHud = readHudState(workspaceRoot2);
  const { stateMd } = resolvePaths(workspaceRoot2);
  const stateRaw = fs.existsSync(stateMd) ? fs.readFileSync(stateMd, "utf8") : "";
  const stateTurn = readBulletNumber(stateRaw, "\u7D2F\u8BA1\u56DE\u5408\u6570");
  const baseTotalTurn = stateTurn ?? currentHud.totalTurn ?? 1;
  const hasAnyKey = Object.keys(input).length > 0;
  if (!hasAnyKey) {
    return {
      hud: { ...currentHud, totalTurn: baseTotalTurn },
      receipt: `\u4FA7\u8FB9\u680F\u624B\u8D26\u5DF2\u540C\u6B65\uFF08\u603B\u7B2C ${baseTotalTurn} \u56DE\u5408 / \u672C\u7A97\u7B2C ${currentHud.sessionTurn} \u8F6E \xB7 ${currentHud.location}\uFF09\u3002`,
      mutated: false
    };
  }
  if (input.reset_session_turn && !input.advance_turn) {
    runtimeSessionRef2.current = 0;
    const nextHud2 = {
      ...currentHud,
      totalTurn: baseTotalTurn,
      sessionTurn: 0,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    writeHudState(workspaceRoot2, nextHud2);
    return {
      hud: nextHud2,
      receipt: `\u5DF2\u91CD\u7F6E\u672C\u7A97\u8F6E\u6570\u4E3A 0\uFF0C\u5F53\u524D\u5B58\u6863\u505C\u7559\u5728\u603B\u7B2C ${baseTotalTurn} \u56DE\u5408\uFF08${nextHud2.time} \xB7 ${nextHud2.location}\uFF09\u3002`,
      mutated: true
    };
  }
  const nextTotalTurn = input.advance_turn ? baseTotalTurn + 1 : baseTotalTurn;
  const nextSessionTurn = input.session_turn !== void 0 ? input.session_turn : input.advance_turn ? runtimeSessionRef2.current + 1 : currentHud.sessionTurn;
  runtimeSessionRef2.current = nextSessionTurn;
  const nextHud = mergeHudState(currentHud, input, nextTotalTurn, nextSessionTurn);
  writeHudState(workspaceRoot2, nextHud);
  appendNotesMarkdown(workspaceRoot2, input.notes_add);
  const stateSummary = updateStateMarkdown(workspaceRoot2, nextTotalTurn, input);
  const criticSummary = updateCriticMarkdown(workspaceRoot2, nextTotalTurn, input);
  const statLine = STAT_KEYS.map((k) => `${k}${criticSummary.stats[k]}`).join(" ");
  const readyStr = criticSummary.readyEvents.length > 0 ? criticSummary.readyEvents.join("\u3001") : "\u65E0";
  const passiveStr = criticSummary.passiveEvents.length > 0 ? `\uFF5C\u5E38\u9A7B\uFF1A${criticSummary.passiveEvents.join("\u3001")}` : "";
  const coolingStr = criticSummary.coolingEvents.length > 0 ? `\uFF5C\u51B7\u5374\uFF1A${criticSummary.coolingEvents.join("\u3001")}` : "";
  const npcShort = stateSummary.activeNpcLines.length > 0 ? stateSummary.activeNpcLines.slice(0, 6).join("\n  - ") : "\u6682\u65E0\u6D3B\u8DC3\u8BB0\u5F55";
  const receipt = [
    `\u3010GM \u7CBE\u51C6\u56DE\u6267\uFF5C\u603B\u7B2C ${nextTotalTurn} \u56DE\u5408 \xB7 \u672C\u7A97\u7B2C ${nextSessionTurn} \u8F6E\u3011`,
    `- \u65F6\u5730\u94B1\uFF1A${nextHud.time}\uFF5C${nextHud.weather}\uFF5C${nextHud.location}\uFF5C\u76D8\u7F20\uFF1A${nextHud.money}`,
    stateSummary.bodyState ? `- \u8EAB\u4F53\uFF1A${stateSummary.bodyState}` : "",
    `- \u516D\u7EF4\u6697\u503C\uFF1A${statLine}`,
    `- \u9608\u503C\u5C31\u7EEA\uFF1A${readyStr}${passiveStr}${coolingStr}`,
    `- \u5F53\u524D\u6D3B\u8DC3 NPC\uFF1A
  - ${npcShort}`
  ].filter(Boolean).join("\n");
  return { hud: nextHud, receipt, mutated: true };
}
function loadGmContext(workspaceRoot2, opts, runtimeSessionRef2) {
  const paths = resolvePaths(workspaceRoot2);
  const chunks = [];
  if (opts.reset_session_turn) {
    runtimeSessionRef2.current = 0;
    const hud2 = readHudState(workspaceRoot2);
    hud2.sessionTurn = 0;
    hud2.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    writeHudState(workspaceRoot2, hud2);
  }
  if (fs.existsSync(paths.stateMd)) {
    chunks.push("=== .gm_secret/state.md ===\n" + fs.readFileSync(paths.stateMd, "utf8").trim());
  } else {
    chunks.push("=== .gm_secret/state.md ===\n\uFF08\u5C1A\u672A\u521B\u5EFA\u5B58\u6863\uFF0C\u53EF\u80FD\u5904\u4E8E\u65B0\u5F00\u5C40\u9636\u6BB5\uFF09");
  }
  if (fs.existsSync(paths.criticMd)) {
    const criticRaw = fs.readFileSync(paths.criticMd, "utf8");
    if (opts.include_full_critic) {
      chunks.push("=== .gm_secret/critic_state.md\uFF08\u5168\u6587\uFF09 ===\n" + criticRaw.trim());
    } else {
      const head = criticRaw.split(/\r?\n/).slice(0, 22).join("\n");
      chunks.push("=== .gm_secret/critic_state.md\uFF08\u5934\u90E8\u7EDF\u8BA1\uFF09 ===\n" + head);
    }
  }
  if (opts.include_world && fs.existsSync(paths.worldMd)) {
    chunks.push("=== .gm_secret/world_bible.md ===\n" + fs.readFileSync(paths.worldMd, "utf8").trim());
  }
  if (opts.include_npcs && fs.existsSync(paths.npcsMd)) {
    chunks.push("=== .gm_secret/npcs.md ===\n" + fs.readFileSync(paths.npcsMd, "utf8").trim());
  }
  const hud = readHudState(workspaceRoot2);
  chunks.push(
    `=== HUD \u8BA1\u6570 ===
\u603B\u56DE\u5408\uFF1A${hud.totalTurn}\uFF5C\u672C\u7A97\u8F6E\u6570\uFF1A${hud.sessionTurn}\uFF5C\u6700\u8FD1\u66F4\u65B0\uFF1A${hud.updatedAt}`
  );
  return chunks.join("\n\n");
}
function resetHud(workspaceRoot2, input, runtimeSessionRef2) {
  runtimeSessionRef2.current = 1;
  const fresh = {
    version: 1,
    playerName: input.player_name ?? "\u65E0\u540D\u65C5\u4EBA",
    sessionTurn: 1,
    totalTurn: 1,
    time: input.time ?? "\u521D\u9192\u65F6\u5206",
    weather: input.weather ?? "\u672A\u77E5",
    location: input.location ?? "\u672A\u77E5\u4E4B\u5730",
    money: input.money ?? "\u65E0",
    bag: input.bag ?? [],
    bagNote: input.bag_note ?? "",
    npcs: input.npcs ?? [],
    notes: input.notes ?? [],
    status: input.status ?? [{ label: "\u4F53\u611F", text: "\u521A\u82CF\u9192\uFF0C\u4E00\u5207\u5982\u5E38", tone: "normal" }],
    places: input.places ?? [],
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  writeHudState(workspaceRoot2, fresh);
  return fresh;
}

// src/server.ts
var APP_URI = "ui://nevolgame/hud.html";
var RESOURCE_MIME_TYPE = "text/html;profile=mcp-app";
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
function parseArgs() {
  const args = process.argv.slice(2);
  let workspaceArg;
  let htmlArg;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--workspace" && args[i + 1]) {
      workspaceArg = args[++i];
    } else if (args[i].startsWith("--workspace=")) {
      workspaceArg = args[i].slice("--workspace=".length);
    } else if (args[i] === "--html" && args[i + 1]) {
      htmlArg = args[++i];
    }
  }
  const defaultWorkspace = path2.resolve(__dirname, "../../../..");
  const workspaceRoot2 = path2.resolve(workspaceArg ?? process.env.NEVOLGAME_WORKSPACE ?? defaultWorkspace);
  const defaultHtml = path2.resolve(__dirname, "app.html");
  const htmlPath2 = path2.resolve(htmlArg ?? process.env.NEVOLGAME_HUD_HTML ?? defaultHtml);
  return { workspaceRoot: workspaceRoot2, htmlPath: htmlPath2 };
}
var { workspaceRoot, htmlPath } = parseArgs();
var initialHud = readHudState(workspaceRoot);
var runtimeSessionRef = { current: initialHud.sessionTurn ?? 0 };
var server = new Server(
  {
    name: "nevolgame-hud",
    version: "1.0.0"
  },
  {
    capabilities: {
      tools: {},
      resources: {}
    }
  }
);
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  return {
    resources: [
      {
        uri: APP_URI,
        name: "\u65E0\u9650\u76F2\u76D2 \xB7 \u5192\u9669\u624B\u8D26",
        description: "\u5E38\u9A7B\u4FA7\u8FB9\u680F\u73A9\u5BB6 HUD\uFF08\u884C\u56CA\u3001\u4EBA\u7269\u3001\u624B\u8BB0\u3001\u72B6\u6001\u4E0E\u8DB3\u8FF9\uFF0C\u4E25\u683C\u96F6\u5267\u900F\uFF09",
        mimeType: RESOURCE_MIME_TYPE,
        _meta: {
          ui: {
            prefersBorder: false
          }
        }
      }
    ]
  };
});
server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  if (!fs2.existsSync(htmlPath)) {
    throw new Error(`HUD HTML bundle not found at ${htmlPath}. Run npm run build first.`);
  }
  const html = fs2.readFileSync(htmlPath, "utf8");
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: html
      }
    ]
  };
});
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "sync_turn",
        description: "\u539F\u5B50\u63D0\u4EA4\u672C\u56DE\u5408\u6E38\u620F\u72B6\u6001\u589E\u91CF\uFF1A\u81EA\u52A8\u9012\u589E\u56DE\u5408\u6570\u3001\u5C40\u90E8\u66F4\u65B0 state.md/critic_state.md/notes.md \u4E0E hud_state.json\u3001\u5237\u65B0\u4FA7\u8FB9\u680F\u5192\u9669\u624B\u8D26\u9762\u677F\uFF0C\u5E76\u8FD4\u56DE\u4E0B\u4E00\u56DE\u5408\u300AGM \u7CBE\u51C6\u56DE\u6267\u300B\u3002\u7A7A\u53C2 {} \u8C03\u7528\u4EC5\u6253\u5F00/\u5237\u65B0\u4FA7\u8FB9\u680F\u800C\u4E0D\u6539\u52A8\u5B58\u6863\u3002",
        _meta: {
          ui: { resourceUri: APP_URI },
          "com.google.antigravity/ui": {
            entrypoints: [
              { type: "aux_pane", title: "\u5192\u9669\u624B\u8D26" },
              { type: "global", title: "\u5192\u9669\u624B\u8D26" }
            ]
          }
        },
        inputSchema: {
          type: "object",
          properties: {
            advance_turn: {
              type: "boolean",
              description: "\u6B63\u5F0F\u6E38\u620F\u56DE\u5408\u63A8\u8FDB\u65F6\u8BBE\u4E3A true\uFF08\u4E25\u683C\u4EE4\u603B\u56DE\u5408\u4E0E\u672C\u7A97\u8F6E\u6570\u5404 +1\uFF09\uFF1B\u4EC5\u5237\u65B0\u9762\u677F\u6216\u91CD\u7F6E\u8F6E\u6570\u65F6\u7701\u7565\u6216\u8BBE\u4E3A false\u3002"
            },
            reset_session_turn: {
              type: "boolean",
              description: "\u65B0\u7A97\u4EC5\u56DE\u987E\u524D\u60C5\u672A\u884C\u52A8\u65F6\u8BBE\u4E3A true\uFF0C\u5C06\u672C\u7A97\u8F6E\u6570\u91CD\u7F6E\u4E3A 0 \u4E14\u4E0D\u589E\u52A0\u603B\u56DE\u5408\u6570\u3002"
            },
            session_turn: { type: "number", description: "\u53EF\u9009\uFF1A\u663E\u5F0F\u6307\u5B9A\u672C\u7A97\u8F6E\u6570" },
            player_name: { type: "string", description: "\u4E3B\u89D2\u59D3\u540D\uFF08\u53D8\u5316\u65F6\u4F20\uFF09" },
            time: { type: "string", description: "\u5F53\u524D\u65F6\u95F4\uFF08\u4EC5\u73A9\u5BB6\u53EF\u77E5\u65F6\u95F4\uFF09" },
            weather: { type: "string", description: "\u5F53\u524D\u5929\u6C14" },
            location: { type: "string", description: "\u4E3B\u89D2\u5F53\u524D\u6240\u5728\u4F4D\u7F6E" },
            money: { type: "string", description: "\u5F53\u524D\u968F\u8EAB\u94F6\u94B1/\u8D27\u5E01\u603B\u989D" },
            bag_add: {
              type: "array",
              description: "\u65B0\u589E\u6216\u66F4\u65B0\u7684\u968F\u8EAB/\u91CD\u8981/\u9057\u7559\u7269\u54C1\uFF08\u6309 name \u5408\u5E76\uFF09",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  desc: { type: "string" },
                  tag: { type: "string", description: "\u5982 \u968F\u8EAB / \u91CD\u8981 / \u5BC4\u5B58 / \u9057\u7559" }
                },
                required: ["name", "desc"]
              }
            },
            bag_remove: {
              type: "array",
              description: "\u6D88\u8017\u6216\u79FB\u9664\u7684\u7269\u54C1\u540D\u79F0\u5217\u8868",
              items: { type: "string" }
            },
            bag_note: { type: "string", description: "\u884C\u56CA\u8865\u5145\u8BF4\u660E" },
            npcs_upsert: {
              type: "array",
              description: "\u65B0\u589E\u6216\u66F4\u65B0\u7684\u73A9\u5BB6\u53EF\u89C1\u4EBA\u7269\u5370\u8C61\uFF08\u4E25\u7981\u5305\u542B\u9690\u85CF\u52A8\u673A\u6216\u79D8\u5BC6\u8EAB\u4EFD\uFF09",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  desc: { type: "string" },
                  location: { type: "string" },
                  nearby: { type: "boolean" }
                },
                required: ["name", "desc"]
              }
            },
            npcs_remove: {
              type: "array",
              items: { type: "string" }
            },
            notes_add: {
              type: "array",
              description: '\u672C\u56DE\u5408\u65B0\u589E\u7684\u73A9\u5BB6\u624B\u8BB0\u8981\u70B9\uFF08\u540C\u6B65\u8FFD\u52A0\u5230 notes.md \u4E0E\u4FA7\u8FB9\u680F\uFF1B\u672A\u8BC1\u5B9E\u4F20\u95FB\u6807\u6CE8 kind="rumor"\uFF09',
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  text: { type: "string" },
                  kind: { type: "string", enum: ["clue", "rumor", "journal", "timeline"] },
                  day: { type: "string" }
                },
                required: ["label", "text"]
              }
            },
            status_set: {
              type: "array",
              description: "\u66F4\u65B0\u540E\u7684\u73A9\u5BB6\u5F53\u524D\u4F53\u611F\u4E0E\u516C\u5F00\u72B6\u6001\u5217\u8868",
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  text: { type: "string" },
                  tone: { type: "string", enum: ["normal", "good", "warn", "danger"] }
                },
                required: ["label", "text"]
              }
            },
            places_upsert: {
              type: "array",
              description: "\u65B0\u589E\u6216\u66F4\u65B0\u5DF2\u8E0F\u8DB3\u5730\u70B9\u8DB3\u8FF9",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  desc: { type: "string" }
                },
                required: ["name", "desc"]
              }
            },
            state_patch: {
              type: "object",
              description: "\u53EF\u9009\uFF1A\u540C\u6B65\u5199\u5165 .gm_secret/state.md \u7684\u7CBE\u51C6\u5C40\u90E8\u66F4\u65B0",
              properties: {
                body_state: { type: "string" },
                aptitude: { type: "string" },
                bag_summary: { type: "string" },
                leftover_items: { type: "string" },
                active_npcs_upsert: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      name: { type: "string" },
                      line: { type: "string", description: "\u5B8C\u6574\u7684\u4E00\u884C\u5217\u8868\u9879\uFF0C\u5982 **\u8C22\u666F\u660E**\uFF5C\u9752\u7AF9\u5C0F\u9662\uFF5C...\uFF5C\u6001\u5EA6\uFF1A**\u771F\u8BDA\u7ED3\u4EA4**" }
                    },
                    required: ["name", "line"]
                  }
                },
                active_npcs_remove: {
                  type: "array",
                  items: { type: "string" }
                },
                event_log: {
                  type: "object",
                  properties: {
                    label: { type: "string" },
                    text: { type: "string" }
                  },
                  required: ["label", "text"]
                }
              }
            },
            critic: {
              type: "object",
              description: "\u53EF\u9009\uFF1A\u8001\u4E66\u866B\u8BC4\u59D4\u58A8\u8BC4\u9759\u9ED8\u8BC4\u4F30\uFF08\u4E25\u683C\u4FDD\u5BC6\uFF0C\u7EDD\u4E0D\u8FDB HUD\uFF09",
              properties: {
                title: { type: "string" },
                comment: { type: "string" },
                deltas: {
                  type: "object",
                  properties: {
                    \u80C6\u9B44: { type: "number" },
                    \u57CE\u5E9C: { type: "number" },
                    \u4EBA\u7F18: { type: "number" },
                    \u6C14\u8FD0: { type: "number" },
                    \u52AB\u6570: { type: "number" },
                    \u5267\u529B: { type: "number" }
                  }
                },
                triggered_events: {
                  type: "array",
                  description: "\u672C\u56DE\u5408\u5B9E\u9645\u81EA\u7136\u89E6\u53D1\u7684\u9608\u503C\u4E8B\u4EF6\u540D\uFF08\u81EA\u52A8\u8BB0\u5F55 5 \u56DE\u5408\u51B7\u5374\uFF09",
                  items: { type: "string" }
                }
              }
            }
          }
        }
      },
      {
        name: "load_gm_context",
        description: "\u4E00\u6B21\u6027\u52A0\u8F7D\u5F53\u524D\u5B58\u6863\u4E0A\u4E0B\u6587\uFF08state.md \u4E0E critic_state.md \u5934\u90E8\u7EDF\u8BA1\uFF0C\u6309\u9700\u9644\u5E26 world_bible.md / npcs.md / \u5B8C\u6574 critic \u8D26\u672C\uFF09\u3002\u4EC5\u5728\u65B0\u5BF9\u8BDD\u7A97\u9996\u8F6E\u6216 /compact \u540E\u9996\u8F6E\u8C03\u7528\u4E00\u6B21\uFF0C\u540C\u7A97\u540E\u7EED\u56DE\u5408\u65E0\u9700\u91CD\u590D\u8C03\u7528\u3002",
        inputSchema: {
          type: "object",
          properties: {
            include_world: { type: "boolean", description: "\u662F\u5426\u9644\u5E26 world_bible.md" },
            include_npcs: { type: "boolean", description: "\u662F\u5426\u9644\u5E26 npcs.md" },
            include_full_critic: { type: "boolean", description: "\u7ED3\u5C40\u590D\u76D8\u65F6\u8BBE\u4E3A true \u4EE5\u8BFB\u53D6\u5B8C\u6574\u8BC4\u8BED\u8D26\u672C" },
            reset_session_turn: { type: "boolean", description: "\u65B0\u7A97\u52A0\u8F7D\u65F6\u53EF\u8BBE\u4E3A true \u5C06\u672C\u7A97\u8F6E\u6570\u5148\u5F52 0" }
          }
        }
      },
      {
        name: "reset_hud",
        description: "\u914D\u5408 /new-game \u521D\u59CB\u5316\u7B2C 1 \u56DE\u5408\u7684\u5168\u65B0\u73A9\u5BB6\u53EF\u89C1 HUD \u72B6\u6001\uFF08my_journal/hud_state.json\uFF09\u3002",
        inputSchema: {
          type: "object",
          properties: {
            player_name: { type: "string" },
            time: { type: "string" },
            weather: { type: "string" },
            location: { type: "string" },
            money: { type: "string" },
            bag: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  desc: { type: "string" },
                  tag: { type: "string" }
                },
                required: ["name", "desc"]
              }
            },
            bag_note: { type: "string" },
            npcs: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  desc: { type: "string" },
                  location: { type: "string" },
                  nearby: { type: "boolean" }
                },
                required: ["name", "desc"]
              }
            },
            notes: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  text: { type: "string" },
                  kind: { type: "string", enum: ["clue", "rumor", "journal", "timeline"] },
                  day: { type: "string" }
                },
                required: ["label", "text"]
              }
            },
            status: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  label: { type: "string" },
                  text: { type: "string" },
                  tone: { type: "string", enum: ["normal", "good", "warn", "danger"] }
                },
                required: ["label", "text"]
              }
            },
            places: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  desc: { type: "string" }
                },
                required: ["name", "desc"]
              }
            }
          }
        }
      },
      {
        name: "app_get_hud",
        description: "\u4EC5\u9650\u4FA7\u8FB9\u680F UI \u8C03\u7528\uFF1A\u8BFB\u53D6\u516C\u5F00\u7684 my_journal/hud_state.json\u3002",
        _meta: {
          ui: { visibility: ["app"] }
        },
        inputSchema: {
          type: "object",
          properties: {}
        }
      }
    ]
  };
});
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = request.params.arguments ?? {};
  if (name === "sync_turn") {
    const { hud, receipt } = applyTurnSync(workspaceRoot, args, runtimeSessionRef);
    return {
      content: [{ type: "text", text: receipt }],
      structuredContent: hud
    };
  }
  if (name === "load_gm_context") {
    const text = loadGmContext(workspaceRoot, args, runtimeSessionRef);
    return {
      content: [{ type: "text", text }]
    };
  }
  if (name === "reset_hud") {
    const hud = resetHud(workspaceRoot, args, runtimeSessionRef);
    return {
      content: [
        {
          type: "text",
          text: `\u5DF2\u521D\u59CB\u5316\u5168\u65B0\u5192\u9669\u624B\u8D26\uFF08\u7B2C 1 \u56DE\u5408 \xB7 ${hud.location}\uFF09\u3002`
        }
      ],
      structuredContent: hud
    };
  }
  if (name === "app_get_hud") {
    const hud = readHudState(workspaceRoot);
    return {
      content: [{ type: "text", text: "OK" }],
      structuredContent: hud
    };
  }
  throw new Error(`Unknown tool: ${name}`);
});
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
main().catch((err) => {
  console.error("nevolgame-hud server fatal error:", err);
  process.exit(1);
});
