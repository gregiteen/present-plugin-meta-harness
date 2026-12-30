/* --ph-bg --ph-ink --ph-surface --ph-border --ph-accent */
const template = document.createElement('template');
template.innerHTML = `
  <style>
    :host { overscroll-behavior: contain;
      display: block;
      color: var(--color-text, #f1f5f9);
      font: 14px/1.5 var(--typography-body-font-family, system-ui, -apple-system, sans-serif);
    }
    * { box-sizing: border-box; }
    .home {
      background: var(--color-canvas, #0c1427);
      border: 1px solid var(--color-line, #334155);
      border-radius: var(--radius-frame, 8px);
      padding: var(--spacing-inset, 14px);
      display: grid;
      gap: 12px;
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .logo {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      background: rgba(56, 189, 248, 0.14);
      border: 1px solid rgba(56, 189, 248, 0.35);
      display: grid;
      place-items: center;
      flex-shrink: 0;
    }
    h2 {
      font-size: var(--typography-title-font-size, 17px);
      font-weight: var(--typography-title-font-weight, 650);
      margin: 0;
      line-height: 1.2;
    }
    h3 {
      font-size: 13px;
      font-weight: 650;
      margin: 0;
      letter-spacing: 0.02em;
    }
    p { margin: 0.2rem 0; }
    .subtle { color: var(--color-muted, #94a3b8); font-size: 12.5px; }
    .mono {
      font-family: var(--typography-label-font-family, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 11.5px;
    }
    .label {
      color: var(--color-signal, #38bdf8);
      font: 600 11px/1.3 var(--typography-label-font-family, ui-monospace, monospace);
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    [data-error] { color: var(--color-danger, #ef4444); }

    /* Summary KPI strip */
    .kpis {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    .kpi {
      background: var(--color-surface, #1e293b);
      border: 1px solid var(--color-line, #334155);
      border-radius: 8px;
      padding: 8px 10px;
      min-width: 0;
    }
    .kpi-val {
      font-size: 15px;
      font-weight: 700;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Tabs */
    .tabs {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      border-bottom: 1px solid var(--color-line, #334155);
      padding-bottom: 8px;
    }
    .tab {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 7px;
      color: var(--color-muted, #94a3b8);
      font: 600 12.5px/1.2 inherit;
      min-height: 34px;
      padding: 6px 10px;
      cursor: pointer;
    }
    .tab:hover { color: var(--color-text, #f1f5f9); background: rgba(148, 163, 184, 0.1); }
    .tab[aria-selected="true"] {
      color: var(--color-text, #f1f5f9);
      background: rgba(56, 189, 248, 0.14);
      border-color: rgba(56, 189, 248, 0.45);
    }
    .panel[hidden] { display: none; }
    .panel { display: grid; gap: 10px; }

    /* Cards & rows */
    .card {
      background: var(--color-surface, #1e293b);
      border: 1px solid var(--color-line, #334155);
      border-radius: 8px;
      padding: 10px 12px;
      display: grid;
      gap: 8px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .list {
      display: grid;
      gap: 6px;
    }
    .item {
      background: rgba(12, 20, 39, 0.55);
      border: 1px solid var(--color-line, #334155);
      border-radius: 7px;
      padding: 8px 10px;
      display: grid;
      gap: 4px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      border: 1px solid var(--color-line, #334155);
      background: rgba(148, 163, 184, 0.12);
      color: var(--color-text, #f1f5f9);
      white-space: nowrap;
    }
    .pill.ok { background: rgba(16, 185, 129, 0.15); border-color: rgba(16, 185, 129, 0.4); color: #34d399; }
    .pill.warn { background: rgba(245, 158, 11, 0.15); border-color: rgba(245, 158, 11, 0.4); color: #fbbf24; }
    .pill.err { background: rgba(239, 68, 68, 0.15); border-color: rgba(239, 68, 68, 0.4); color: #f87171; }
    .pill.info { background: rgba(56, 189, 248, 0.15); border-color: rgba(56, 189, 248, 0.4); color: #38bdf8; }
    .active-tasks {
      background: var(--color-surface, #1e293b);
      border: 1px solid rgba(56, 189, 248, 0.4);
      border-radius: 8px;
      padding: 10px 12px;
      display: grid;
      gap: 8px;
    }
    .live-dot {
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: var(--color-success, #10b981);
      margin-right: 6px;
    }

    .bar-track {
      height: 6px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.18);
      overflow: hidden;
    }
    .bar-fill {
      height: 100%;
      border-radius: 999px;
      background: var(--color-signal, #38bdf8);
    }
    .bar-fill.warn { background: var(--color-warning, #f59e0b); }
    .bar-fill.err { background: var(--color-danger, #ef4444); }

    a.link {
      color: var(--color-signal, #38bdf8);
      text-decoration: none;
      font-size: 12px;
      font-weight: 500;
    }
    a.link:hover { text-decoration: underline; }

    /* Chat Default section */
    .route {
      border-inline-start: 2px solid var(--color-signal, #38bdf8);
      background: var(--color-surface, #1e293b);
      padding: 0.6rem 0.75rem;
      border-radius: 0 6px 6px 0;
    }
    .fields {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
      gap: 10px;
    }
    label { display: block; font-weight: 600; font-size: 13px; }
    input, select, button {
      background: var(--color-surface, #1e293b);
      border: 1px solid var(--color-line, #334155);
      border-radius: var(--radius-frame, 8px);
      color: inherit;
      font: inherit;
      min-height: 38px;
      padding: 0.35rem 0.7rem;
    }
    button.sm { min-height: 30px; padding: 0.2rem 0.55rem; font-size: 12px; }
    input, select { width: 100%; min-width: 0; margin-top: 0.3rem; }
    button { cursor: pointer; }
    button:disabled { cursor: default; opacity: 0.55; }
    button:focus-visible, input:focus-visible, select:focus-visible, a:focus-visible {
      outline: 2px solid var(--color-signal, #38bdf8);
      outline-offset: 2px;
    }
    .actions {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
    }
    #save { border-color: var(--color-signal, #38bdf8); }

    .ctx-graph-wrap {
      margin-top: 6px;
      padding: 10px;
      border-radius: 7px;
      background: rgba(8, 13, 26, 0.85);
      border: 1px solid rgba(56, 189, 248, 0.3);
      display: grid;
      gap: 8px;
    }
    .ctx-svg {
      width: 100%;
      height: auto;
      max-height: 170px;
      display: block;
      background: rgba(15, 23, 42, 0.65);
      border-radius: 6px;
      border: 1px solid rgba(51, 65, 85, 0.7);
    }
    .ctx-legend {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      font-size: 11px;
      color: var(--color-muted, #94a3b8);
    }
    .ctx-swatch {
      display: inline-block;
      width: 9px;
      height: 9px;
      border-radius: 2px;
      margin-right: 4px;
      vertical-align: middle;
    }
    .ctx-slices {
      display: grid;
      gap: 4px;
      max-height: 210px;
      overflow-y: auto;
    }
    .ctx-slice {
      display: grid;
      grid-template-columns: 52px minmax(0, 1fr) auto;
      align-items: center;
      gap: 8px;
      padding: 4px 7px;
      border-radius: 5px;
      background: rgba(30, 41, 59, 0.55);
      border-inline-start: 3px solid #38bdf8;
      font-size: 11.5px;
    }
    .ctx-slice.dup { border-inline-start-color: #ef4444; background: rgba(127, 29, 29, 0.22); }
    .ctx-slice.dead { border-inline-start-color: #f59e0b; }
    .analytics-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }

    @media (max-width: 560px) {
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .fields { grid-template-columns: 1fr; }
      .analytics-grid { grid-template-columns: 1fr; }
    }
  </style>

  <section class="home" aria-labelledby="mh-title">
    <header>
      <div class="brand">
        <div class="logo" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="7" height="7" rx="1.5"></rect>
            <rect x="14" y="3" width="7" height="7" rx="1.5"></rect>
            <rect x="14" y="14" width="7" height="7" rx="1.5"></rect>
            <rect x="3" y="14" width="7" height="7" rx="1.5"></rect>
            <path d="M10 6.5h4M6.5 10v4M17.5 10v4M10 17.5h4"></path>
          </svg>
        </div>
        <div>
          <h2 id="mh-title">Metaharness</h2>
          <p class="subtle">Fleet harnesses, quotas, failover, and Chat handoff</p>
        </div>
      </div>
      <button type="button" id="refresh">Refresh</button>
    </header>

    <div class="active-tasks" aria-label="Active tasks" aria-live="polite">
      <div class="row">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <span class="live-dot" aria-hidden="true"></span>
          <h3>Active Tasks</h3>
          <span class="pill ok" id="sessions-count">0</span>
          <span class="subtle mono" id="sessions-updated">Auto-refresh 5s</span>
        </div>
        <button type="button" class="sm" id="reload-sessions">Refresh</button>
      </div>
      <div class="list" id="sessions-list">
        <div class="subtle">Checking active tasks…</div>
      </div>
      <details id="recent-wrap" open>
        <summary class="label" style="cursor:pointer;user-select:none">Recent Tasks (<span id="recent-count">0</span>)</summary>
        <div class="list" id="recent-list" style="margin-top:6px">
          <div class="subtle">Loading recent tasks…</div>
        </div>
      </details>
    </div>

    <div class="kpis" aria-label="Metaharness summary">
      <div class="kpi">
        <div class="label">Installed</div>
        <div class="kpi-val" id="kpi-installed">—</div>
      </div>
      <div class="kpi">
        <div class="label">Signed in</div>
        <div class="kpi-val" id="kpi-auth">—</div>
      </div>
      <div class="kpi">
        <div class="label">Active runs</div>
        <div class="kpi-val" id="kpi-sessions">—</div>
      </div>
      <div class="kpi">
        <div class="label">Failover</div>
        <div class="kpi-val" id="kpi-failover">—</div>
      </div>
    </div>

    <nav class="tabs" role="tablist" aria-label="Metaharness views">
      <button type="button" class="tab" role="tab" data-tab="fleet" aria-selected="true">Fleet</button>
      <button type="button" class="tab" role="tab" data-tab="analytics" aria-selected="false">Analytics</button>
      <button type="button" class="tab" role="tab" data-tab="quotas" aria-selected="false">Quotas &amp; Mesh</button>
      <button type="button" class="tab" role="tab" data-tab="reasoning" aria-selected="false">Failover</button>
      <button type="button" class="tab" role="tab" data-tab="storage" aria-selected="false">Storage</button>
      <button type="button" class="tab" role="tab" data-tab="chat" aria-selected="false">Chat Default</button>
    </nav>

    <!-- Analytics Tab -->
    <div class="panel" data-panel="analytics" hidden>
      <div class="row">
        <span class="label" id="analytics-meta">Context Loading, Burn Velocity &amp; CTO Learnings (14d)</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="sm" id="sync-pm-learnings">Sync to Project Manager</button>
          <button type="button" class="sm" id="load-analytics">Refresh analytics</button>
        </div>
      </div>
      <div class="kpis" aria-label="Analytics summary">
        <div class="kpi"><div class="label">Verified runs</div><div class="kpi-val" id="an-verified">—</div></div>
        <div class="kpi"><div class="label">Tok / verified run</div><div class="kpi-val" id="an-tok-per-run">—</div></div>
        <div class="kpi"><div class="label">Prompt cache hit</div><div class="kpi-val" id="an-cache-hit">—</div></div>
        <div class="kpi"><div class="label">Duplicate waste</div><div class="kpi-val" id="an-dup-waste">—</div></div>
      </div>
      <div class="analytics-grid">
        <div class="card">
          <h3>Allowance &amp; Burn Velocity</h3>
          <div class="list" id="an-burn-list"><div class="subtle">Loading burn velocity…</div></div>
        </div>
        <div class="card">
          <h3>Pipeline Stage Latencies (p50 / p95)</h3>
          <div class="list" id="an-stages-list"><div class="subtle">Loading stage latencies…</div></div>
        </div>
      </div>
      <div class="analytics-grid">
        <div class="card">
          <h3>Context Sources &amp; Dead-Slice Detector</h3>
          <div class="list" id="an-context-list"><div class="subtle">Loading context slice efficiency…</div></div>
        </div>
        <div class="card">
          <h3>Empirical Harness &amp; Model Leaderboard</h3>
          <div class="list" id="an-leaderboard-list"><div class="subtle">Loading empirical scorecard…</div></div>
        </div>
      </div>
      <div class="card">
        <div class="row">
          <h3>Recent Run Context Loading Graphs</h3>
          <span class="subtle mono" id="an-graphs-count">Select any run to plot its Context Loading Graph</span>
        </div>
        <div class="list" id="an-graphs-list"><div class="subtle">No recorded event graphs yet.</div></div>
      </div>
    </div>

    <!-- Fleet Tab -->
    <div class="panel" data-panel="fleet">
      <div class="row">
        <span class="label" id="fleet-meta">Checking installed harnesses…</span>
        <button type="button" class="sm" id="jump-quotas">Inspect quotas</button>
      </div>
      <div class="list" id="fleet-list">
        <div class="subtle">Loading harness inventory…</div>
      </div>
    </div>

    <!-- Quotas & Mesh Tab -->
    <div class="panel" data-panel="quotas" hidden>
      <div class="row">
        <span class="label" id="quota-meta">Live usage and mesh telemetry</span>
        <button type="button" class="sm" id="load-quotas">Refresh quotas</button>
      </div>
      <div class="card">
        <h3>Mesh Nodes</h3>
        <div class="list" id="mesh-list">
          <div class="subtle">Select Refresh quotas to probe mesh nodes.</div>
        </div>
      </div>
      <div class="card">
        <h3>Harness Quotas</h3>
        <div class="list" id="quota-list">
          <div class="subtle">Select Refresh quotas to check usage windows.</div>
        </div>
      </div>
    </div>

    <!-- Reasoning Failover Tab -->
    <div class="panel" data-panel="reasoning" hidden>
      <div class="card">
        <div class="row">
          <h3>Background Reasoning Failover</h3>
          <span class="pill info" id="reasoning-threshold">—</span>
        </div>
        <div class="list" id="reasoning-list">
          <div class="subtle">Loading reasoning order…</div>
        </div>
      </div>
    </div>

    <!-- Storage Tab -->
    <div class="panel" data-panel="storage" hidden>
      <div class="row">
        <div>
          <h3>Managed Codex storage</h3>
          <p class="subtle" id="storage-meta" role="status">Run a read-only inventory on this node.</p>
        </div>
        <button type="button" class="sm" id="load-storage">Scan storage</button>
      </div>
      <div class="kpis" aria-label="Storage summary">
        <div class="kpi"><div class="label">Managed files</div><div class="kpi-val" id="storage-files">—</div></div>
        <div class="kpi"><div class="label">Managed bytes</div><div class="kpi-val" id="storage-bytes">—</div></div>
        <div class="kpi"><div class="label">Interactive IDs</div><div class="kpi-val" id="storage-interactive">—</div></div>
        <div class="kpi"><div class="label">Incomplete metadata</div><div class="kpi-val" id="storage-incomplete">—</div></div>
      </div>
      <div class="card">
        <div class="row">
          <h3>Protection reasons</h3>
          <span class="pill info">Read-only</span>
        </div>
        <div class="list" id="storage-list"><div class="subtle">Scan storage to inspect the ownership inventory.</div></div>
        <p class="subtle">No archive or deletion is authorized by this report. Native interactive and uncertain ownership records remain protected.</p>
      </div>
    </div>

    <!-- Chat Default Tab -->
    <div class="panel" data-panel="chat" hidden>
      <div class="route" aria-live="polite">
        <div class="label">Saved handoff</div>
        <strong id="saved">Reading Chat settings…</strong>
        <p class="subtle" id="mode"></p>
      </div>
      <div class="fields">
        <label>Registered harness
          <select id="adapter" disabled><option value="">Choose a harness</option></select>
        </label>
        <label>Optional launch URL
          <input id="url" type="text" inputmode="url" autocomplete="off" maxlength="2048" disabled>
        </label>
      </div>
      <p class="subtle">Use a trusted HTTPS page or a supported native Chat link.</p>
      <div class="actions">
        <p id="notice" class="subtle" role="status"></p>
        <button type="button" id="save" disabled>Save default</button>
      </div>
    </div>
  </section>
`;

const adapterId = /^[a-z][a-z0-9-]{0,63}$/;
const nativeDraft = /^codex:\/\/threads\/new(?:\?|$)/;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = String(v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of children) {
    if (child !== null && child !== undefined) node.append(child);
  }
  return node;
}

function pctBar(percent) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const tone = clamped >= 85 ? 'err' : clamped >= 65 ? 'warn' : '';
  const track = el('div', { class: 'bar-track' });
  const fill = el('div', { class: `bar-fill ${tone}`.trim() });
  fill.style.width = `${clamped}%`;
  track.append(fill);
  return track;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

function fmtTok(n) {
  const v = Number(n || 0);
  if (!Number.isFinite(v)) return '0';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return String(Math.round(v));
}

function fmtDur(ms) {
  const v = Number(ms || 0);
  if (!Number.isFinite(v) || v <= 0) return '0s';
  if (v >= 60_000) return `${(v / 60_000).toFixed(1)}m`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}s`;
  return `${Math.round(v)}ms`;
}

class MetaharnessHome extends HTMLElement {
  #target = null;
  #working = false;
  #quotaLoaded = false;
  #quotaLoading = false;
  #analyticsLoaded = false;
  #analyticsLoading = false;
  #sessionsLoading = false;
  #storageLoading = false;
  #sessionsTimer = null;
  #expandedGraphs = new Set();
  #graphStreams = new Map();
  #activeTab = 'fleet';

  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).append(template.content.cloneNode(true));
    this.#field('refresh').addEventListener('click', () => void this.load());
    this.#field('save').addEventListener('click', () => void this.#save());
    this.#field('load-quotas').addEventListener('click', () => void this.#loadQuotas());
    this.#field('load-analytics').addEventListener('click', () => void this.#loadAnalytics());
    this.#field('sync-pm-learnings').addEventListener('click', () => void this.#syncPmLearnings());
    this.#field('load-storage').addEventListener('click', () => void this.#loadStorage());
    this.#field('reload-sessions').addEventListener('click', () => void this.#loadSessions());
    this.#field('jump-quotas').addEventListener('click', () => this.#selectTab('quotas'));
    this.#field('adapter').addEventListener('change', () => {
      this.#fillUrl();
      this.#syncControls();
    });
    for (const tab of this.shadowRoot.querySelectorAll('.tab')) {
      tab.addEventListener('click', () => this.#selectTab(tab.dataset.tab));
    }
  }

  connectedCallback() {
    this.#startAutoRefresh();
  }

  disconnectedCallback() {
    if (this.#sessionsTimer !== null) {
      clearInterval(this.#sessionsTimer);
      this.#sessionsTimer = null;
    }
    for (const es of this.#graphStreams.values()) {
      try { es.close(); } catch { /* ignore */ }
    }
    this.#graphStreams.clear();
  }

  #startAutoRefresh() {
    if (this.#sessionsTimer !== null) return;
    this.#sessionsTimer = setInterval(() => {
      if (this.host?.run) void this.#loadSessions({ silent: true });
    }, 5000);
  }

  #field(id) {
    return this.shadowRoot.getElementById(id);
  }

  #selectTab(name) {
    this.#activeTab = name;
    for (const tab of this.shadowRoot.querySelectorAll('.tab')) {
      tab.setAttribute('aria-selected', String(tab.dataset.tab === name));
    }
    for (const panel of this.shadowRoot.querySelectorAll('.panel')) {
      panel.hidden = panel.dataset.panel !== name;
    }
    if (name === 'quotas' && !this.#quotaLoaded && !this.#quotaLoading) {
      void this.#loadQuotas();
    }
    if (name === 'analytics' && !this.#analyticsLoaded && !this.#analyticsLoading) {
      void this.#loadAnalytics();
    }
  }

  #notice(text, error = false) {
    const notice = this.#field('notice');
    notice.textContent = text;
    notice.toggleAttribute('data-error', error);
  }

  #syncControls() {
    const adapter = this.#field('adapter');
    const locked = this.#working || !this.#target;
    adapter.disabled = locked;
    this.#field('url').disabled = locked || !adapter.value;
    this.#field('save').disabled = locked || !adapter.value;
    this.#field('refresh').disabled = this.#working;
  }

  #fillUrl() {
    const { harness, href } = this.#target || {};
    this.#field('url').value = harness?.id === this.#field('adapter').value && typeof href === 'string' && !nativeDraft.test(href)
      ? href : '';
  }

  #showTarget(target) {
    if (target?.ok !== true || typeof target.configured !== 'boolean' || !Array.isArray(target.choices)) {
      throw new Error('Invalid Chat target');
    }
    const choices = target.choices.filter(choice => typeof choice?.id === 'string' &&
      adapterId.test(choice.id) && typeof choice.name === 'string');
    const selected = choices.find(choice => choice.id === target.harness?.id);
    if (target.configured && !selected) throw new Error('Invalid saved Chat adapter');
    this.#target = { choices, harness: selected, href: target.href };
    const picker = this.#field('adapter');
    picker.replaceChildren(new Option('Choose a harness', ''), ...choices.map(choice => new Option(choice.name, choice.id)));
    picker.value = selected?.id || '';
    this.#fillUrl();
    this.#field('saved').textContent = selected?.name || 'Choose a default harness';
    this.#field('mode').textContent = !selected
      ? target.warning || `${choices.length} registered harnesses`
      : nativeDraft.test(target.href) ? 'Opens a reviewable native draft'
        : target.href ? 'Opens the saved destination' : 'Copy context from the Chat drawer';
  }

  #renderFleet(data) {
    const agents = Array.isArray(data?.agents) ? data.agents : [];
    const installed = agents.filter(a => a.installed);
    const authed = installed.filter(a => a.authenticated === true);
    this.#field('kpi-installed').textContent = `${installed.length}/${agents.length}`;
    this.#field('kpi-auth').textContent = `${authed.length} ready`;
    this.#field('fleet-meta').textContent = `${installed.length} installed · ${authed.length} signed in`;

    const rank = a => (a.installed ? 0 : 10) + (a.authenticated === true ? 0 : a.authenticated === 'unknown' ? 1 : 2) + (a.blockedBy ? 3 : 0);
    const sorted = [...agents].sort((a, b) => rank(a) - rank(b));

    const list = this.#field('fleet-list');
    if (!sorted.length) {
      list.replaceChildren(el('div', { class: 'subtle', text: 'No harnesses reported.' }));
      return;
    }

    const docsMap = new Map((data?.documentation?.agents || []).map(d => [d.id, d]));
    list.replaceChildren(...sorted.map(agent => {
      const authClass = !agent.installed ? 'err' : agent.blockedBy ? 'warn' : agent.authenticated === true ? 'ok' : agent.authenticated === 'unknown' ? 'warn' : 'err';
      const authLabel = !agent.installed ? 'Missing' : agent.blockedBy ? agent.blockedBy : agent.authenticated === true ? 'Signed in' : agent.authenticated === 'unknown' ? 'Unverified' : 'Signed out';
      const doc = docsMap.get(agent.id);

      const header = el('div', { class: 'row' },
        el('div', {},
          el('strong', { text: agent.name || agent.id }),
          agent.version ? el('span', { class: 'subtle mono', text: ` v${agent.version}` }) : null,
        ),
        el('span', { class: `pill ${authClass}`, text: authLabel }),
      );

      const meta = el('div', { class: 'row' },
        el('span', {
          class: 'subtle mono',
          text: doc ? `${doc.pages} doc pages cached` : agent.id,
        }),
        typeof agent.docs === 'string' && agent.docs.startsWith('https://')
          ? el('a', { class: 'link', href: agent.docs, target: '_blank', rel: 'noopener noreferrer', text: 'Docs ↗' })
          : null,
      );

      return el('div', { class: 'item' }, header, meta);
    }));
  }

  #renderReasoning(data) {
    const order = Array.isArray(data?.order) ? data.order : [];
    const maxPct = typeof data?.maxUsagePercent === 'number' ? data.maxUsagePercent : null;
    const holdMin = typeof data?.holdMinutes === 'number' ? data.holdMinutes : null;
    this.#field('reasoning-threshold').textContent = maxPct !== null ? `Cap ${maxPct}%` : 'Default';
    this.#field('kpi-failover').textContent = order.length
      ? `${order.slice(0, 2).map(o => o.harness).join('→')}${order.length > 2 ? ` +${order.length - 2}` : ''}`
      : 'None';

    const list = this.#field('reasoning-list');
    if (!order.length) {
      list.replaceChildren(el('div', { class: 'subtle', text: 'No reasoning failover order configured.' }));
      return;
    }

    list.replaceChildren(...order.map((entry, idx) =>
      el('div', { class: 'item' },
        el('div', { class: 'row' },
          el('span', {},
            el('strong', { text: `${idx + 1}. ${entry.harness}` }),
            entry.model ? el('span', { class: 'subtle mono', text: ` · ${entry.model}` }) : null,
          ),
          el('span', { class: `pill ${idx < 3 ? 'ok' : 'info'}`, text: idx < 3 ? 'Primary' : 'Fallback' }),
        ),
      ),
    ));
    if (holdMin !== null) {
      list.append(el('div', { class: 'subtle', text: `Usage threshold: ${maxPct ?? 80}% · Hold window: ${holdMin}m` }));
    }
  }

  #buildContextGraphNode(graph) {
    if (!graph || graph.ok === false) {
      return el('div', { class: 'ctx-graph-wrap' },
        el('div', { class: 'subtle', text: graph?.error || 'Context Loading Graph unavailable for this run.' }),
      );
    }

    const t = graph.totals || {};
    const series = Array.isArray(graph.series) && graph.series.length ? graph.series : [{ offsetMs: 0, cumulativeContextTokens: 0, promptTokens: 0, cachedTokens: 0, outputTokens: 0 }];
    const maxOffset = Math.max(1000, ...series.map(p => Number(p.offsetMs || 0)), Number(graph.elapsedMs || 0));
    const maxY = Math.max(
      Number(graph.budgetTarget || 7000),
      Number(graph.maxTokens || 0),
      ...series.map(p => Math.max(Number(p.cumulativeContextTokens || 0), Number(p.promptTokens || 0))),
      1000,
    );

    const W = 520;
    const H = 136;
    const padL = 42;
    const padR = 14;
    const padT = 12;
    const padB = 20;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const xFor = ms => padL + Math.min(1, Math.max(0, Number(ms || 0) / maxOffset)) * plotW;
    const yFor = tok => padT + plotH - Math.min(1, Math.max(0, Number(tok || 0) / maxY)) * plotH;

    const svg = svgEl('svg', { class: 'ctx-svg', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Context loading graph for ${graph.jobId}` });

    // 7,000-token Stage 0 target guide
    const budgetY = yFor(graph.budgetTarget || 7000);
    svg.append(
      svgEl('line', { x1: padL, y1: budgetY, x2: W - padR, y2: budgetY, stroke: 'rgba(245,158,11,0.45)', 'stroke-dasharray': '3,3', 'stroke-width': '1' }),
      svgEl('text', { x: padL + 4, y: Math.max(10, budgetY - 3), fill: '#fbbf24', 'font-size': '9', 'font-family': 'ui-monospace, monospace' }),
    );
    svg.lastChild.textContent = `${fmtTok(graph.budgetTarget || 7000)} target`;

    if (graph.maxTokens) {
      const capY = yFor(graph.maxTokens);
      const capLabel = svgEl('text', { x: W - padR - 64, y: Math.max(10, capY + 10), fill: '#f87171', 'font-size': '9', 'font-family': 'ui-monospace, monospace' });
      capLabel.textContent = `${fmtTok(graph.maxTokens)} cap`;
      svg.append(
        svgEl('line', { x1: padL, y1: capY, x2: W - padR, y2: capY, stroke: 'rgba(239,68,68,0.55)', 'stroke-dasharray': '4,2', 'stroke-width': '1' }),
        capLabel,
      );
    }

    // Build stepped polyline for cumulative Present context tokens & prompt window
    const stepPts = [];
    const promptPts = [];
    let prevX = xFor(0);
    let prevCtxY = yFor(0);
    let prevPromptY = yFor(0);
    for (const pt of series) {
      const cx = xFor(pt.offsetMs);
      const cy = yFor(pt.cumulativeContextTokens || 0);
      const py = yFor(Math.max(pt.promptTokens || 0, pt.cumulativeContextTokens || 0));
      stepPts.push(`${cx.toFixed(1)},${prevCtxY.toFixed(1)}`, `${cx.toFixed(1)},${cy.toFixed(1)}`);
      promptPts.push(`${cx.toFixed(1)},${prevPromptY.toFixed(1)}`, `${cx.toFixed(1)},${py.toFixed(1)}`);
      prevX = cx;
      prevCtxY = cy;
      prevPromptY = py;
    }
    const endX = xFor(maxOffset);
    if (endX > prevX) {
      stepPts.push(`${endX.toFixed(1)},${prevCtxY.toFixed(1)}`);
      promptPts.push(`${endX.toFixed(1)},${prevPromptY.toFixed(1)}`);
    }

    const baseBottom = (padT + plotH).toFixed(1);
    const areaPoints = [`${padL.toFixed(1)},${baseBottom}`, ...stepPts, `${endX.toFixed(1)},${baseBottom}`].join(' ');
    svg.append(
      svgEl('polygon', { points: areaPoints, fill: 'rgba(56,189,248,0.16)' }),
      svgEl('polyline', { points: promptPts.join(' '), fill: 'none', stroke: '#34d399', 'stroke-width': '1.4', 'stroke-opacity': '0.8' }),
      svgEl('polyline', { points: stepPts.join(' '), fill: 'none', stroke: '#38bdf8', 'stroke-width': '2' }),
    );

    for (const sl of (graph.slices || [])) {
      const sx = xFor(sl.offsetMs);
      const sy = yFor(sl.cumulativeContextTokens);
      const color = sl.isDuplicate ? '#ef4444' : sl.isDead ? '#f59e0b' : '#38bdf8';
      const dot = svgEl('circle', { cx: sx.toFixed(1), cy: sy.toFixed(1), r: '3.2', fill: color, stroke: '#0c1427', 'stroke-width': '1' });
      const title = svgEl('title');
      title.textContent = `${sl.label} (+${fmtTok(sl.tokensAdded)} tok @ ${fmtDur(sl.offsetMs)})`;
      dot.append(title);
      svg.append(dot);
    }

    const yTopTxt = svgEl('text', { x: '4', y: String(padT + 7), fill: '#94a3b8', 'font-size': '9', 'font-family': 'ui-monospace, monospace' });
    yTopTxt.textContent = fmtTok(maxY);
    const yZeroTxt = svgEl('text', { x: '12', y: String(padT + plotH), fill: '#94a3b8', 'font-size': '9', 'font-family': 'ui-monospace, monospace' });
    yZeroTxt.textContent = '0';
    const xEndTxt = svgEl('text', { x: String(W - padR - 34), y: String(H - 4), fill: '#94a3b8', 'font-size': '9', 'font-family': 'ui-monospace, monospace' });
    xEndTxt.textContent = fmtDur(maxOffset);
    svg.append(yTopTxt, yZeroTxt, xEndTxt);

    const legend = el('div', { class: 'ctx-legend' },
      el('span', {}, el('span', { class: 'ctx-swatch', style: 'background:#38bdf8' }), `Context ${fmtTok(t.presentContextTokens)} tok (${t.sliceCount || 0} slices)`),
      el('span', {}, el('span', { class: 'ctx-swatch', style: 'background:#34d399' }), `Peak prompt ${fmtTok(t.peakPromptTokens)} · Cache ${t.cacheHitPercent || 0}%`),
      el('span', {}, el('span', { class: 'ctx-swatch', style: 'background:#ef4444' }), `Dup waste ${fmtTok(t.duplicateContextTokens)} (${t.duplicateWastePercent || 0}%)`),
    );

    const slicesWrap = el('div', { class: 'ctx-slices' });
    const slices = Array.isArray(graph.slices) ? graph.slices : [];
    if (!slices.length) {
      slicesWrap.append(el('div', { class: 'subtle', text: 'Waiting for first Present context load or turn telemetry…' }));
    } else {
      for (const sl of slices) {
        const cls = `ctx-slice${sl.isDuplicate ? ' dup' : sl.isDead ? ' dead' : ''}`;
        const badgeText = sl.isDuplicate
          ? `+${fmtTok(sl.tokensAdded)} DUP`
          : sl.isDead
            ? `+${fmtTok(sl.tokensAdded)} UNUSED`
            : `+${fmtTok(sl.tokensAdded)} tok`;
        slicesWrap.append(
          el('div', { class: cls },
            el('span', { class: 'subtle mono', text: fmtDur(sl.offsetMs) }),
            el('span', { text: sl.label }),
            el('span', { class: `pill ${sl.isDuplicate ? 'err' : sl.isDead ? 'warn' : 'info'}`, text: badgeText }),
          ),
        );
      }
    }

    const sd = graph.stageDurationsMs || {};
    const stageStrip = el('div', { class: 'subtle mono', text: `Stages: preflight ${fmtDur(sd.preflight)} · coding ${fmtDur(sd.coding)} · gate ${fmtDur(sd.gate)} · deploy ${fmtDur(sd.deploy)}` });

    return el('div', { class: 'ctx-graph-wrap' }, legend, svg, slicesWrap, stageStrip);
  }

  async #attachGraphView(jobId, mountNode, { live = false } = {}) {
    mountNode.replaceChildren(el('div', { class: 'subtle mono', text: 'Loading Context Loading Graph…' }));
    const refreshGraph = async () => {
      try {
        const data = await this.host.run('analytics', ['--job', String(jobId)]);
        mountNode.replaceChildren(this.#buildContextGraphNode(data));
      } catch {
        mountNode.replaceChildren(el('div', { class: 'subtle', text: 'Could not load Context Loading Graph.' }));
      }
    };
    await refreshGraph();

    if (live && typeof EventSource === 'function' && !this.#graphStreams.has(jobId)) {
      try {
        const es = new EventSource(`/api/meta-harness/jobs/${encodeURIComponent(jobId)}/events`);
        let debounce = null;
        const schedule = () => {
          if (debounce) return;
          debounce = setTimeout(() => { debounce = null; void refreshGraph(); }, 800);
        };
        es.addEventListener('message', schedule);
        es.addEventListener('event', schedule);
        es.addEventListener('result', () => {
          schedule();
          es.close();
          this.#graphStreams.delete(jobId);
        });
        es.onerror = () => {
          es.close();
          this.#graphStreams.delete(jobId);
        };
        this.#graphStreams.set(jobId, es);
      } catch { /* fallback 5s session poll stays active */ }
    }
  }

  #makeGraphToggle(jobId, mountNode, { live = false } = {}) {
    const isOpen = this.#expandedGraphs.has(jobId);
    const btn = el('button', { type: 'button', class: 'sm', text: isOpen ? 'Hide Graph' : 'Context Graph' });
    if (isOpen) void this.#attachGraphView(jobId, mountNode, { live });
    btn.addEventListener('click', () => {
      if (this.#expandedGraphs.has(jobId)) {
        this.#expandedGraphs.delete(jobId);
        const es = this.#graphStreams.get(jobId);
        if (es) { try { es.close(); } catch { /* ignore */ } this.#graphStreams.delete(jobId); }
        mountNode.replaceChildren();
        btn.textContent = 'Context Graph';
      } else {
        this.#expandedGraphs.add(jobId);
        btn.textContent = 'Hide Graph';
        void this.#attachGraphView(jobId, mountNode, { live });
      }
    });
    return btn;
  }

  #renderSessions(data) {
    const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    this.#field('kpi-sessions').textContent = String(sessions.length);
    const countPill = this.#field('sessions-count');
    if (countPill) {
      countPill.textContent = String(sessions.length);
      countPill.className = `pill ${sessions.length ? 'ok' : 'info'}`;
    }
    const updated = this.#field('sessions-updated');
    if (updated) {
      const ts = data?.observedAt ? new Date(data.observedAt) : new Date();
      updated.textContent = `Live · ${ts.toLocaleTimeString()}`;
    }
    const list = this.#field('sessions-list');
    if (!sessions.length) {
      list.replaceChildren(el('div', { class: 'subtle', text: 'No active tasks running right now.' }));
    } else {
      list.replaceChildren(...sessions.map(s => {
        const id = String(s.job || s.jobId || s.id || s.sessionId || 'unknown');
        const graphMount = el('div', {});
        const graphBtn = this.#makeGraphToggle(id, graphMount, { live: true });
        const cancelBtn = el('button', { type: 'button', class: 'sm', text: 'Cancel' });
        cancelBtn.addEventListener('click', async () => {
          cancelBtn.disabled = true;
          cancelBtn.textContent = 'Cancelling…';
          try {
            await this.host.run('cancel', [id]);
            await this.#loadSessions();
          } catch {
            cancelBtn.disabled = false;
            cancelBtn.textContent = 'Cancel';
          }
        });

        const headline = s.title || s.task || `${s.agent || s.harness || 'harness'} · ${id}`;
        const started = s.startedAt ? `Started ${new Date(s.startedAt).toLocaleTimeString()}` : '';
        const metaParts = [s.agent || s.harness || 'starting', s.repo, s.status || 'running', started].filter(Boolean);

        return el('div', { class: 'item' },
          el('div', { class: 'row' },
            el('strong', { text: headline }),
            el('div', { style: 'display:flex;gap:6px;align-items:center' }, graphBtn, cancelBtn),
          ),
          el('div', { class: 'subtle mono', text: metaParts.join(' · ') }),
          graphMount,
        );
      }));
    }

    this.#renderRecent(Array.isArray(data?.recent) ? data.recent : []);
  }

  #renderRecent(recent) {
    const countEl = this.#field('recent-count');
    if (countEl) countEl.textContent = String(recent.length);
    const list = this.#field('recent-list');
    if (!list) return;
    if (!recent.length) {
      list.replaceChildren(el('div', { class: 'subtle', text: 'No recent finished tasks.' }));
      return;
    }

    list.replaceChildren(...recent.slice(0, 6).map(r => {
      const tone = r.status === 'completed' ? 'ok' : r.status === 'cancelled' ? 'warn' : 'err';
      const label = r.status === 'completed' ? 'Done' : r.status === 'cancelled' ? 'Cancelled' : 'Failed';
      const finished = r.finishedAt ? new Date(r.finishedAt).toLocaleTimeString() : '';
      const metaParts = [r.harness, r.repo, finished].filter(Boolean);
      const graphMount = el('div', {});
      const controls = [el('span', { class: `pill ${tone}`, text: label })];
      if (r.job) {
        controls.unshift(this.#makeGraphToggle(String(r.job), graphMount, { live: false }));
      }
      if (r.canResume && r.job) {
        const resumeBtn = el('button', { type: 'button', class: 'sm', text: 'Resume' });
        resumeBtn.addEventListener('click', async () => {
          resumeBtn.disabled = true;
          resumeBtn.textContent = 'Resuming…';
          try {
            await this.host.run('resume', [String(r.job), 'Continue from saved session and finish the task.', '--background']);
            await this.#loadSessions();
          } catch {
            resumeBtn.disabled = false;
            resumeBtn.textContent = 'Resume';
          }
        });
        controls.push(resumeBtn);
      }

      return el('div', { class: 'item' },
        el('div', { class: 'row' },
          el('strong', { text: r.title || r.job }),
          el('div', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap' }, ...controls),
        ),
        el('div', { class: 'subtle mono', text: metaParts.join(' · ') }),
        r.error ? el('div', { class: 'subtle', 'data-error': true, text: r.error }) : null,
        graphMount,
      );
    }));
  }

  #renderAnalytics(data) {
    const sum = data?.summary || {};
    this.#field('an-verified').textContent = `${sum.verifiedRuns ?? 0}/${sum.totalRuns ?? 0} (${sum.passRatePercent ?? 0}%)`;
    this.#field('an-tok-per-run').textContent = fmtTok(sum.avgTokensPerVerifiedRun || 0);
    this.#field('an-cache-hit').textContent = `${sum.cacheHitPercent ?? 0}%`;
    this.#field('an-dup-waste').textContent = `${sum.duplicateWastePercent ?? 0}%`;

    const bv = data?.burnVelocity || {};
    const cw = bv.codexWindows || {};
    const burnItems = [
      el('div', { class: 'item' },
        el('div', { class: 'row' }, el('strong', { text: '24h / 7d Token Burn' }), el('span', { class: 'mono', text: `${fmtTok(bv.tokensLast24h)} / ${fmtTok(bv.tokensLast7d)}` })),
        el('div', { class: 'subtle mono', text: `Projected 7d pace: ${fmtTok(bv.projectedWeeklyTokens)} · Stage 0 median: ${fmtTok(sum.medianStage0Tokens)}` }),
      ),
    ];
    if (typeof cw.weeklyUsedPercent === 'number' || typeof cw.fiveHourUsedPercent === 'number') {
      const pct = typeof cw.weeklyUsedPercent === 'number' ? cw.weeklyUsedPercent : cw.fiveHourUsedPercent;
      burnItems.push(el('div', { class: 'item' },
        el('div', { class: 'row' }, el('strong', { text: 'Codex Plan Window' }), el('span', { class: 'mono', text: `5h ${cw.fiveHourUsedPercent ?? '—'}% · 7d ${cw.weeklyUsedPercent ?? '—'}%` })),
        pctBar(pct),
      ));
    }
    const wallKeys = Object.keys(bv.quotaWalls || {});
    if (wallKeys.length) {
      burnItems.push(el('div', { class: 'item' },
        el('div', { class: 'row' }, el('strong', { text: 'Active Quota Walls' }), el('span', { class: 'pill warn', text: wallKeys.join(', ') })),
      ));
    }
    this.#field('an-burn-list').replaceChildren(...burnItems);

    const sl = data?.stageLatencies || {};
    const stageRows = [
      ['Preflight & Context', sl.preflightMs],
      ['Agent Coding', sl.codingMs],
      ['Code Quality Gates', sl.gateMs],
      ['Deploy & Closeout', sl.deployMs],
      ['End-to-End Run', sl.totalMs],
    ].map(([label, val]) => el('div', { class: 'item' },
      el('div', { class: 'row' },
        el('strong', { text: label }),
        el('span', { class: 'mono', text: `p50 ${fmtDur(val?.p50)} · p95 ${fmtDur(val?.p95)}` }),
      ),
    ));
    this.#field('an-stages-list').replaceChildren(...stageRows);

    const ce = data?.contextEfficiency || {};
    const ctxRows = [];
    for (const src of (ce.bySource || []).slice(0, 5)) {
      ctxRows.push(el('div', { class: 'item' },
        el('div', { class: 'row' },
          el('strong', { text: src.source }),
          el('span', { class: 'mono', text: `${src.loads}× · avg ${fmtTok(src.avgTokens)} · p95 ${fmtTok(src.p95Tokens)}` }),
        ),
        src.duplicateTokens > 0 ? el('div', { class: 'subtle', 'data-error': true, text: `Duplicate waste: ${fmtTok(src.duplicateTokens)} tok` }) : null,
      ));
    }
    for (const dead of (ce.topDeadSlices || []).slice(0, 4)) {
      ctxRows.push(el('div', { class: 'item' },
        el('div', { class: 'row' },
          el('strong', { text: `Unused slice: ${dead.slice}` }),
          el('span', { class: 'pill warn', text: `${dead.count} run(s)` }),
        ),
      ));
    }
    this.#field('an-context-list').replaceChildren(...(ctxRows.length ? ctxRows : [el('div', { class: 'subtle', text: 'No context-slice telemetry recorded in window yet.' })]));

    const lb = Array.isArray(data?.leaderboard) ? data.leaderboard : [];
    this.#field('an-leaderboard-list').replaceChildren(...(lb.length ? lb.slice(0, 6).map(m => el('div', { class: 'item' },
      el('div', { class: 'row' },
        el('span', {}, el('strong', { text: m.harness }), el('span', { class: 'subtle mono', text: ` · ${m.model}` })),
        el('span', { class: `pill ${m.firstPassRatePercent >= 70 ? 'ok' : m.firstPassRatePercent >= 40 ? 'warn' : 'err'}`, text: `${m.firstPassRatePercent}% (${m.passed}/${m.runs})` }),
      ),
      el('div', { class: 'subtle mono', text: `p50 ${fmtDur(m.avgDurationMs)} · ${fmtTok(m.avgTokens)} tok · quota walls ${m.quotaFailures}` }),
    )) : [el('div', { class: 'subtle', text: 'No harness receipts in selected window.' })]));

    const graphs = Array.isArray(data?.recentGraphs) ? data.recentGraphs : [];
    this.#field('an-graphs-count').textContent = `${graphs.length} recorded event stream(s)`;
    this.#field('an-graphs-list').replaceChildren(...(graphs.length ? graphs.slice(0, 8).map(g => {
      const mount = el('div', {});
      const toggle = this.#makeGraphToggle(String(g.jobId), mount, { live: g.state === 'running' });
      return el('div', { class: 'item' },
        el('div', { class: 'row' },
          el('span', {}, el('strong', { text: g.repo ? `${g.repo} · ${g.jobId}` : g.jobId }), el('span', { class: 'subtle mono', text: ` (${g.harness || 'job'} · ${g.state})` })),
          toggle,
        ),
        el('div', { class: 'subtle mono', text: `Context ${fmtTok(g.totals?.presentContextTokens)} tok · ${g.sliceCount || 0} slices · ${fmtDur(g.elapsedMs)}` }),
        mount,
      );
    }) : [el('div', { class: 'subtle', text: 'No job event streams recorded on this node yet.' })]));

    this.#field('analytics-meta').textContent = data?.generatedAt
      ? `Observed ${new Date(data.generatedAt).toLocaleTimeString()} · ${data.windowDays || 14}d window`
      : 'Context Loading, Burn Velocity & CTO Learnings';
  }

  async #loadAnalytics() {
    if (this.#analyticsLoading) return;
    this.#analyticsLoading = true;
    const btn = this.#field('load-analytics');
    btn.disabled = true;
    btn.textContent = 'Loading…';
    try {
      const data = await this.host.run('analytics');
      this.#analyticsLoaded = true;
      this.#renderAnalytics(data);
    } catch {
      this.#field('analytics-meta').textContent = 'Could not read Metaharness analytics.';
    } finally {
      this.#analyticsLoading = false;
      btn.disabled = false;
      btn.textContent = 'Refresh analytics';
    }
  }

  async #syncPmLearnings() {
    const btn = this.#field('sync-pm-learnings');
    btn.disabled = true;
    btn.textContent = 'Syncing…';
    try {
      const data = await this.host.run('analytics', ['--sync-pm']);
      this.#analyticsLoaded = true;
      this.#renderAnalytics(data);
      const synced = data?.pmSync?.syncedReceipts ?? 0;
      this.#field('analytics-meta').textContent = `Synced ${synced} receipt(s) into Project Manager CTO Learnings · ${new Date().toLocaleTimeString()}`;
    } catch {
      this.#field('analytics-meta').textContent = 'Project Manager learnings sync failed.';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sync to Project Manager';
    }
  }

  #renderQuotas(data) {
    const nodes = Array.isArray(data?.fleet?.nodes) ? data.fleet.nodes : [];
    const meshList = this.#field('mesh-list');
    if (!nodes.length) {
      meshList.replaceChildren(el('div', { class: 'subtle', text: 'No mesh telemetry returned.' }));
    } else {
      meshList.replaceChildren(...nodes.map(n => {
        const memPct = typeof n.memoryUtilizationPercent === 'number' ? Math.round(n.memoryUtilizationPercent) : null;
        const load = typeof n.loadAvg1m === 'number' ? n.loadAvg1m.toFixed(2) : '—';
        return el('div', { class: 'item' },
          el('div', { class: 'row' },
            el('strong', { text: n.hostname || n.ip }),
            el('span', { class: `pill ${n.online ? 'ok' : 'err'}`, text: n.self ? 'Local' : n.online ? 'Online' : 'Offline' }),
          ),
          el('div', {
            class: 'subtle mono',
            text: `${n.cpuCores ?? '?'} CPU · load ${load} · ${n.freeMemGB ?? '?'} / ${n.totalMemGB ?? '?'} GB free`,
          }),
          memPct !== null ? pctBar(memPct) : null,
        );
      }));
    }

    const quotas = data?.quotas || {};
    const entries = Object.entries(quotas).filter(([k, v]) => k !== 'system' && v && typeof v === 'object');
    const quotaList = this.#field('quota-list');
    if (!entries.length) {
      quotaList.replaceChildren(el('div', { class: 'subtle', text: 'No harness quota data available.' }));
    } else {
      quotaList.replaceChildren(...entries.map(([id, q]) => {
        const pillClass = q.status === 'ready' ? 'ok' : q.status === 'unverified' ? 'warn' : 'info';
        const used = typeof q.usagePercent === 'number' ? q.usagePercent
          : typeof q.weeklyUsedPercent === 'number' ? q.weeklyUsedPercent
            : typeof q.rolling5hUsedPercent === 'number' ? q.rolling5hUsedPercent : null;

        return el('div', { class: 'item' },
          el('div', { class: 'row' },
            el('span', {},
              el('strong', { text: id }),
              q.billingModel ? el('span', { class: 'subtle mono', text: ` · ${q.billingModel}` }) : null,
            ),
            el('span', { class: `pill ${pillClass}`, text: used !== null ? `${Math.round(used)}% used` : (q.status || 'unknown') }),
          ),
          used !== null ? pctBar(used) : null,
          q.quotaNote ? el('div', { class: 'subtle', text: q.quotaNote }) : null,
        );
      }));
    }

    this.#field('quota-meta').textContent = data?.timestamp
      ? `Observed ${new Date(data.timestamp).toLocaleTimeString()}`
      : 'Live usage and mesh telemetry';
  }

  async #loadQuotas() {
    if (this.#quotaLoading) return;
    this.#quotaLoading = true;
    const btn = this.#field('load-quotas');
    btn.disabled = true;
    btn.textContent = 'Probing…';
    try {
      const data = await this.host.run('quota');
      this.#quotaLoaded = true;
      this.#renderQuotas(data);
    } catch {
      this.#field('quota-meta').textContent = 'Could not read quota telemetry.';
    } finally {
      this.#quotaLoading = false;
      btn.disabled = false;
      btn.textContent = 'Refresh quotas';
    }
  }

  async #loadStorage() {
    if (this.#storageLoading) return;
    this.#storageLoading = true;
    const button = this.#field('load-storage');
    const meta = this.#field('storage-meta');
    button.disabled = true;
    button.textContent = 'Scanning…';
    meta.textContent = 'Reading local ownership evidence…';
    try {
      const report = await this.host.run('storage-inventory');
      const counts = report?.managedCodex;
      if (report?.ok !== true || report.dryRun !== true || report.archiveAuthorized !== false ||
          !counts || !Number.isSafeInteger(counts.files) || counts.files < 0 ||
          !Number.isSafeInteger(counts.bytes) || counts.bytes < 0 ||
          !Number.isSafeInteger(counts.interactiveIdentities) || counts.interactiveIdentities < 0 ||
          !Number.isSafeInteger(report.incompleteMetadata) || report.incompleteMetadata < 0 ||
          !report.classification || typeof report.classification !== 'object') throw new Error('Invalid inventory');
      const number = value => new Intl.NumberFormat().format(value);
      const size = bytes => bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + ' GB'
        : bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + ' MB' : number(bytes) + ' B';
      const labels = {
        'interactive-overlap': 'Interactive overlap',
        'interactive-inventory-incomplete': 'Incomplete interactive inventory',
        'duplicate-native-id': 'Duplicate native ID',
        'active-or-unresolved': 'Active or unresolved',
        'retained-or-recoverable': 'Retained or recoverable',
        'ambiguous-owner-metadata': 'Ambiguous owner metadata',
        'unknown-owner': 'Unknown owner',
        'incomplete-receipt': 'Incomplete receipt',
        'terminal-owner-needs-archive-verification': 'Terminal owner — archive verification required',
      };
      const rows = Object.entries(report.classification);
      if (rows.some(([key, row]) => !Object.hasOwn(labels, key) || !Number.isSafeInteger(row?.files) ||
          row.files < 0 || !Number.isSafeInteger(row.bytes) || row.bytes < 0) ||
          rows.reduce((sum, [,row]) => sum + row.files, 0) !== counts.files ||
          rows.reduce((sum, [,row]) => sum + row.bytes, 0) !== counts.bytes) throw new Error('Invalid classifications');
      this.#field('storage-files').textContent = number(counts.files);
      this.#field('storage-bytes').textContent = size(counts.bytes);
      this.#field('storage-interactive').textContent = number(counts.interactiveIdentities);
      this.#field('storage-incomplete').textContent = number(report.incompleteMetadata);
      this.#field('storage-list').replaceChildren(...(rows.length ? rows.sort((a,b) => b[1].bytes - a[1].bytes).map(([reason,row]) =>
        el('div', { class: 'item' }, el('div', { class: 'row' },
          el('strong', { text: labels[reason] }), el('span', { class: 'mono', text: number(row.files) + ' files · ' + size(row.bytes) })),
          el('div', { class: 'bar-track', role: 'meter', 'aria-label': labels[reason] + ' share of managed bytes',
            'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': counts.bytes ? Math.round(row.bytes * 100 / counts.bytes) : 0 },
            el('div', { class: 'bar-fill', style: 'width:' + (counts.bytes ? row.bytes * 100 / counts.bytes : 0) + '%' }))))
        : [el('div', { class: 'subtle', text: 'No managed rollout files found.' })]));
      meta.textContent = 'Scanned at ' + new Date().toLocaleTimeString() + ' · no changes made';
    } catch {
      for (const id of ['storage-files','storage-bytes','storage-interactive','storage-incomplete']) this.#field(id).textContent = '—';
      this.#field('storage-list').replaceChildren(el('div', { class: 'subtle', text: 'Storage inventory unavailable. No archive or deletion is authorized.' }));
      meta.textContent = 'Could not verify the storage inventory.';
    } finally {
      this.#storageLoading = false;
      button.disabled = false;
      button.textContent = 'Scan storage';
    }
  }

  async #loadSessions({ silent = false } = {}) {
    if (this.#sessionsLoading) return;
    this.#sessionsLoading = true;
    const btn = this.#field('reload-sessions');
    if (!silent && btn) btn.disabled = true;
    try {
      this.#renderSessions(await this.host.run('active-sessions'));
    } catch {
      if (!silent) {
        this.#field('sessions-list').replaceChildren(el('div', { class: 'subtle', text: 'Could not read active tasks.' }));
      }
    } finally {
      this.#sessionsLoading = false;
      if (btn) btn.disabled = false;
    }
  }

  async load() {
    if (this.#working) return;
    this.#working = true;
    this.#syncControls();
    this.#notice('Reading settings…');

    const [statusRes, reasoningRes, sessionsRes, chatRes] = await Promise.allSettled([
      this.host.run('status'),
      this.host.run('reasoning-config'),
      this.host.run('active-sessions'),
      this.host.run('chat-target'),
    ]);

    if (statusRes.status === 'fulfilled') {
      this.#renderFleet(statusRes.value);
    } else {
      this.#field('fleet-list').replaceChildren(el('div', { class: 'subtle', text: 'Harness status unavailable.' }));
    }

    if (reasoningRes.status === 'fulfilled') {
      this.#renderReasoning(reasoningRes.value);
    } else {
      this.#field('reasoning-list').replaceChildren(el('div', { class: 'subtle', text: 'Reasoning config unavailable.' }));
    }

    if (sessionsRes.status === 'fulfilled') {
      this.#renderSessions(sessionsRes.value);
    } else {
      this.#field('kpi-sessions').textContent = '—';
      this.#field('sessions-list').replaceChildren(el('div', { class: 'subtle', text: 'Active sessions unavailable.' }));
    }

    if (chatRes.status === 'fulfilled') {
      try {
        this.#showTarget(chatRes.value);
        this.#notice('');
      } catch {
        this.#target = null;
        this.#field('saved').textContent = 'Chat settings unavailable';
        this.#field('mode').textContent = '';
        this.#notice('Reload to try the owner read again.', true);
      }
    } else {
      this.#target = null;
      this.#field('saved').textContent = 'Chat settings unavailable';
      this.#field('mode').textContent = '';
      this.#notice('Reload to try the owner read again.', true);
    }

    if (this.#activeTab === 'quotas') {
      void this.#loadQuotas();
    }
    if (this.#activeTab === 'analytics') {
      void this.#loadAnalytics();
    }

    this.#working = false;
    this.#syncControls();
  }

  async #save() {
    const id = this.#field('adapter').value;
    if (this.#working || !this.#target?.choices.some(choice => choice.id === id)) return;
    const url = this.#field('url').value.trim();
    this.#working = true;
    this.#syncControls();
    this.#notice('Saving Chat default…');
    try {
      const target = await this.host.run('chat-default', [id, ...(url ? ['--url', url] : [])]);
      this.#showTarget(target);
      this.#notice('Chat default saved.');
    } catch {
      this.#notice('Could not save the default. Check the harness and launch URL.', true);
    } finally {
      this.#working = false;
      this.#syncControls();
    }
  }
}

if (!customElements.get('tr-metaharness-home')) customElements.define('tr-metaharness-home', MetaharnessHome);

/* host.surface.theme() host.surface.onThemeChange() */
