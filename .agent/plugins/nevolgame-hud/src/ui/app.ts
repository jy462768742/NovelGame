import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import type { BagItem, HudNote, HudNpc, HudPlace, HudState, HudStatusItem } from '../storage.js';

let currentHud: HudState | null = null;
let activeTab: 'bag' | 'npcs' | 'notes' | 'vitals' = 'bag';
let bagTagFilter = '全部';
let npcQuery = '';
let npcNearbyOnly = false;
let noteQuery = '';
let noteKindFilter = '全部';
let canUpdateContext = false;
let receivedToolResult = false;
let toastTimer: number | null = null;

const el = (id: string) => document.getElementById(id)!;

function showToast(msg: string) {
  const toast = el('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toast.classList.add('hidden');
  }, 2200);
}

function setLoading(loading: boolean) {
  const dot = el('sync-dot');
  dot.classList.toggle('loading', loading);
}

function createTextSpan(className: string, text: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = className;
  s.textContent = text;
  return s;
}

function createEmpty(text: string): HTMLDivElement {
  const div = document.createElement('div');
  div.className = 'empty-state';
  div.textContent = text;
  return div;
}

async function attachMention(label: string, detail?: string) {
  if (!canUpdateContext) return;
  const text = detail ? `玩家参考手账提及【${label}】：${detail}` : `玩家参考手账提及【${label}】`;
  try {
    await app.updateModelContext({
      content: [{ type: 'text', text }],
    });
    showToast(`已将「${label}」附到下条消息`);
  } catch {
    showToast('当前视图不支持挂载上下文');
  }
}

function renderHeader(hud: HudState) {
  el('player-name').textContent = hud.playerName || '旅人';
  el('badge-total-turn').textContent = `总第 ${hud.totalTurn} 回合`;
  el('badge-session-turn').textContent = `本窗第 ${hud.sessionTurn} 轮`;
  el('meta-time').textContent = hud.time || '未知';
  el('meta-weather').textContent = hud.weather || '—';
  el('meta-location').textContent = hud.location || '未知地点';
  el('meta-money').textContent = hud.money || '无';

  el('count-bag').textContent = String(hud.bag.length);
  el('count-npcs').textContent = String(hud.npcs.length);
  el('count-notes').textContent = String(hud.notes.length);

  const strip = el('vitals-strip');
  strip.replaceChildren();
  (hud.status ?? []).slice(0, 4).forEach((st) => {
    const chip = document.createElement('span');
    chip.className = `vital-chip tone-${st.tone ?? 'normal'}`;
    chip.title = `${st.label}：${st.text}`;
    chip.textContent = `${st.label}·${st.text}`;
    strip.appendChild(chip);
  });
}

function renderBag(hud: HudState) {
  const filtersEl = el('bag-filters');
  const listEl = el('list-bag');
  const noteBox = el('bag-note-box');

  const tags = Array.from(new Set(hud.bag.map((b) => b.tag || '随身')));
  const allTags = ['全部', ...tags];
  if (!allTags.includes(bagTagFilter)) {
    bagTagFilter = '全部';
  }

  filtersEl.replaceChildren();
  allTags.forEach((tag) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter-chip${bagTagFilter === tag ? ' active' : ''}`;
    btn.textContent = tag;
    btn.addEventListener('click', () => {
      bagTagFilter = tag;
      renderBag(hud);
    });
    filtersEl.appendChild(btn);
  });

  const items: BagItem[] = hud.bag.filter(
    (b) => bagTagFilter === '全部' || (b.tag || '随身') === bagTagFilter
  );

  listEl.replaceChildren();
  if (items.length === 0) {
    listEl.appendChild(createEmpty('行囊空空如也'));
  } else {
    items.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'item-card';

      const head = document.createElement('div');
      head.className = 'card-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'card-title-wrap';
      titleWrap.appendChild(createTextSpan('card-title', item.name));
      if (item.tag) {
        titleWrap.appendChild(createTextSpan('card-badge', item.tag));
      }
      head.appendChild(titleWrap);

      if (canUpdateContext) {
        const mention = document.createElement('button');
        mention.type = 'button';
        mention.className = 'mention-btn';
        mention.textContent = '+ 提及';
        mention.addEventListener('click', () => attachMention(item.name, item.desc));
        head.appendChild(mention);
      }

      card.appendChild(head);
      if (item.desc) {
        const desc = document.createElement('div');
        desc.className = 'card-desc';
        desc.textContent = item.desc;
        card.appendChild(desc);
      }
      listEl.appendChild(card);
    });
  }

  if (hud.bagNote && hud.bagNote.trim()) {
    noteBox.textContent = hud.bagNote;
    noteBox.classList.remove('hidden');
  } else {
    noteBox.classList.add('hidden');
  }
}

function renderNpcs(hud: HudState) {
  const listEl = el('list-npcs');
  const q = npcQuery.trim().toLowerCase();

  const npcs: HudNpc[] = hud.npcs.filter((n) => {
    if (npcNearbyOnly && !n.nearby) return false;
    if (!q) return true;
    return (
      n.name.toLowerCase().includes(q) ||
      (n.desc ?? '').toLowerCase().includes(q) ||
      (n.location ?? '').toLowerCase().includes(q)
    );
  });

  listEl.replaceChildren();
  if (npcs.length === 0) {
    listEl.appendChild(createEmpty(q || npcNearbyOnly ? '没有匹配的人物记录' : '尚未结识人物'));
    return;
  }

  npcs.forEach((npc) => {
    const card = document.createElement('article');
    card.className = 'item-card';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'card-title-wrap';
    titleWrap.appendChild(createTextSpan('card-title', npc.name));
    if (npc.nearby) {
      titleWrap.appendChild(createTextSpan('card-badge nearby', '在附近'));
    }
    head.appendChild(titleWrap);

    if (canUpdateContext) {
      const mention = document.createElement('button');
      mention.type = 'button';
      mention.className = 'mention-btn';
      mention.textContent = '+ 提及';
      mention.addEventListener('click', () => attachMention(npc.name, npc.location));
      head.appendChild(mention);
    }

    card.appendChild(head);

    if (npc.location) {
      const sub = document.createElement('div');
      sub.className = 'card-sub';
      sub.textContent = `常见/上次所在：${npc.location}`;
      card.appendChild(sub);
    }

    if (npc.desc) {
      const desc = document.createElement('div');
      desc.className = 'card-desc';
      desc.textContent = npc.desc;
      card.appendChild(desc);
    }

    listEl.appendChild(card);
  });
}

const KIND_LABELS: Record<string, string> = {
  全部: '全部',
  clue: '线索',
  rumor: '传闻',
  journal: '见闻',
  timeline: '历程',
};

function renderNotes(hud: HudState) {
  const filtersEl = el('notes-filters');
  const listEl = el('list-notes');

  const kinds = ['全部', 'clue', 'rumor', 'journal', 'timeline'];
  filtersEl.replaceChildren();
  kinds.forEach((k) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter-chip${noteKindFilter === k ? ' active' : ''}`;
    btn.textContent = KIND_LABELS[k] ?? k;
    btn.addEventListener('click', () => {
      noteKindFilter = k;
      renderNotes(hud);
    });
    filtersEl.appendChild(btn);
  });

  const q = noteQuery.trim().toLowerCase();
  const notes: HudNote[] = hud.notes.filter((n) => {
    const k = n.kind ?? 'journal';
    if (noteKindFilter !== '全部' && k !== noteKindFilter) return false;
    if (!q) return true;
    return (
      n.label.toLowerCase().includes(q) ||
      n.text.toLowerCase().includes(q) ||
      (n.day ?? '').toLowerCase().includes(q)
    );
  });

  listEl.replaceChildren();
  if (notes.length === 0) {
    listEl.appendChild(createEmpty(q ? '未搜到相关手记' : '暂无线索记录'));
    return;
  }

  notes.forEach((note) => {
    const card = document.createElement('article');
    card.className = 'item-card';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'card-title-wrap';
    titleWrap.appendChild(createTextSpan('card-title', note.label));

    if (note.kind === 'rumor') {
      titleWrap.appendChild(createTextSpan('card-badge rumor', '传闻待证'));
    } else if (note.kind && KIND_LABELS[note.kind]) {
      titleWrap.appendChild(createTextSpan('card-badge', KIND_LABELS[note.kind]));
    }
    if (note.day || note.turn) {
      const meta = [note.day, note.turn ? `第${note.turn}回合` : ''].filter(Boolean).join(' · ');
      titleWrap.appendChild(createTextSpan('card-badge', meta));
    }

    head.appendChild(titleWrap);
    card.appendChild(head);

    const desc = document.createElement('div');
    desc.className = 'card-desc';
    desc.textContent = note.text;
    card.appendChild(desc);

    listEl.appendChild(card);
  });
}

function renderVitalsAndPlaces(hud: HudState) {
  const statusEl = el('list-status');
  statusEl.replaceChildren();

  const statuses: HudStatusItem[] = hud.status ?? [];
  if (statuses.length === 0) {
    statusEl.appendChild(createEmpty('暂无状态记录'));
  } else {
    statuses.forEach((st) => {
      const card = document.createElement('article');
      card.className = 'item-card';

      const head = document.createElement('div');
      head.className = 'card-head';
      const wrap = document.createElement('div');
      wrap.className = 'card-title-wrap';
      wrap.appendChild(createTextSpan('card-title', st.label));
      if (st.tone && st.tone !== 'normal') {
        const toneText = st.tone === 'good' ? '良好' : st.tone === 'warn' ? '留意' : '危险';
        wrap.appendChild(
          createTextSpan(`card-badge ${st.tone === 'good' ? 'nearby' : st.tone === 'warn' ? 'rumor' : ''}`, toneText)
        );
      }
      head.appendChild(wrap);
      card.appendChild(head);

      const desc = document.createElement('div');
      desc.className = 'card-desc';
      desc.textContent = st.text;
      card.appendChild(desc);
      statusEl.appendChild(card);
    });
  }

  const placesEl = el('list-places');
  placesEl.replaceChildren();
  const places: HudPlace[] = hud.places ?? [];
  if (places.length === 0) {
    placesEl.appendChild(createEmpty('尚未记录地点足迹'));
  } else {
    places.forEach((p) => {
      const card = document.createElement('article');
      card.className = 'item-card';
      const title = document.createElement('div');
      title.className = 'card-title';
      title.textContent = p.name;
      card.appendChild(title);
      if (p.desc) {
        const desc = document.createElement('div');
        desc.className = 'card-desc';
        desc.textContent = p.desc;
        card.appendChild(desc);
      }
      placesEl.appendChild(card);
    });
  }
}

function renderAll(hud: HudState) {
  currentHud = hud;
  renderHeader(hud);
  renderBag(hud);
  renderNpcs(hud);
  renderNotes(hud);
  renderVitalsAndPlaces(hud);
}

function switchTab(tab: 'bag' | 'npcs' | 'notes' | 'vitals') {
  activeTab = tab;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const isActive = (btn as HTMLElement).dataset.tab === tab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `panel-${tab}`);
  });
}

function bindStaticEvents() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = (btn as HTMLElement).dataset.tab as 'bag' | 'npcs' | 'notes' | 'vitals';
      if (t) switchTab(t);
    });
  });

  const npcInput = el('search-npcs') as HTMLInputElement;
  npcInput.addEventListener('input', () => {
    npcQuery = npcInput.value;
    if (currentHud) renderNpcs(currentHud);
  });

  const nearbyBtn = el('toggle-nearby');
  nearbyBtn.addEventListener('click', () => {
    npcNearbyOnly = !npcNearbyOnly;
    nearbyBtn.classList.toggle('active', npcNearbyOnly);
    if (currentHud) renderNpcs(currentHud);
  });

  const noteInput = el('search-notes') as HTMLInputElement;
  noteInput.addEventListener('input', () => {
    noteQuery = noteInput.value;
    if (currentHud) renderNotes(currentHud);
  });

  el('btn-refresh').addEventListener('click', () => {
    void fetchLatestHud(true);
  });
}

const app = new App({ name: 'NevolGame HUD', version: '3.0.0' }, {}, { autoResize: true });

function applyHostContext(ctx?: ReturnType<App['getHostContext']>) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

app.ontoolinput = () => {
  setLoading(true);
};

function isHud(value: unknown): value is HudState {
  if (!value || typeof value !== 'object') return false;
  const hud = value as Partial<HudState>;
  return Array.isArray(hud.bag) && Array.isArray(hud.notes) && Array.isArray(hud.npcs);
}

app.ontoolresult = (result) => {
  setLoading(false);
  receivedToolResult = true;
  const snapshot = result?._meta?.hud;
  if (isHud(snapshot)) renderAll(snapshot);
  else if (isHud(result?.structuredContent)) renderAll(result.structuredContent);
  else void fetchLatestHud(false);
};

app.ontoolcancelled = () => {
  setLoading(false);
};

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

async function fetchLatestHud(manual = false) {
  if (!app.getHostCapabilities()?.serverTools) return;
  setLoading(true);
  try {
    const res = await app.callServerTool({ name: 'app_get_hud', arguments: {} });
    if (isHud(res?.structuredContent)) {
      if (currentHud && currentHud.updatedAt > res.structuredContent.updatedAt) return;
      renderAll(res.structuredContent);
      if (manual) showToast('已同步最新手账');
    }
  } catch {
    if (manual) showToast('同步失败，请稍后重试');
  } finally {
    setLoading(false);
  }
}

async function init() {
  bindStaticEvents();
  await app.connect();
  applyHostContext(app.getHostContext());
  canUpdateContext = Boolean(app.getHostCapabilities()?.updateModelContext);

  // If opened directly or host hasn't pushed toolresult immediately, fetch once
  window.setTimeout(() => {
    if (!receivedToolResult) {
      void fetchLatestHud(false);
    }
  }, 180);
}

void init();
