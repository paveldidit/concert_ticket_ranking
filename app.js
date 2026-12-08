/* Konzertticket – Oberfläche. Speichert den gesamten Stand in localStorage. */
(function () {
  'use strict';
  const K = window.KT;
  const STORE = 'konzertticket.v1';
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  let storageBroken = false;
  let state = load();
  let busy = false;
  let outMode = false;
  let arriveSide = '';
  let lastSay = '';

  /* ---------- Speicher ---------- */
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(STORE); } catch (e) { storageBroken = true; return K.emptyState(); }
    if (!raw) return K.emptyState();
    try { return K.migrate(JSON.parse(raw)); }
    catch (e) {
      storageBroken = true;
      try { localStorage.setItem(STORE + '.defekt', raw); } catch (_) { /* egal */ }
      return K.emptyState();
    }
  }
  function save() {
    if (storageBroken) { toast('Saved state was unreadable. Import a backup under Data.', true); return false; }
    try { localStorage.setItem(STORE, JSON.stringify(state)); return true; }
    catch (e) { toast('Storage full: the last step was not saved. Export a backup under Data.', true); return false; }
  }

  /* ---------- Hilfen ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad3 = n => String(n).padStart(3, '0');
  const pct = x => Math.round(x * 100);
  const wait = ms => new Promise(r => setTimeout(r, reduced.matches ? Math.min(ms, 120) : ms));
  const hasData = () => K.TYPES.some(t => Object.keys(state.data[t]).length > 0);
  const item = (type, id) => {
    const it = state.data[type][id];
    if (!it) return { id, name: '(unknown)', plays: 0 };
    const name = K.displayName(state, type, id);
    return name === it.name ? it : Object.assign({}, it, { name });
  };
  const fmtDate = s => { if (!s) return '–'; const d = new Date(s); return isNaN(d) ? String(s) : d.toLocaleDateString('en-GB'); };
  const buzz = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) { /* nicht verfügbar */ } };

  function subline(type, it) {
    if (type === 'tracks') return [it.artist, it.album].filter(Boolean).join(' — ');
    if (type === 'albums') return it.artist || '';
    return '';
  }
  function motif(it, size) {
    const url = size === 'thumb' ? (it.thumb || it.image) : (it.image || it.thumb);
    // Vorschaubild: nur Initialen, sonst der ganze Name als Schriftmotiv
    const label = size === 'thumb'
      ? String(it.name).split(/\s+/).filter(w => /\w/.test(w)).slice(0, 2).map(w => w.replace(/^\W+/, '')[0] || '').join('').toUpperCase()
      : String(it.name);
    const txt = `<span class="motif-text${label.length > 24 ? ' small' : ''}">${esc(label)}</span>`;
    if (!url) return txt;
    return `<img src="${esc(url)}" alt="" decoding="async" loading="${size === 'thumb' ? 'lazy' : 'eager'}" referrerpolicy="no-referrer" data-name="${esc(label)}">`;
  }
  // Bild lädt nicht → reines Schriftmotiv
  document.addEventListener('error', e => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.dataset.name != null) {
      const span = document.createElement('span');
      span.className = 'motif-text' + (img.dataset.name.length > 24 ? ' small' : '');
      span.textContent = img.dataset.name;
      img.replaceWith(span);
    }
  }, true);

  let toastTimer = 0;
  function toast(msg, isError) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, isError ? 6000 : 3200);
  }

  function rankMap(type) {
    const m = {};
    K.sortedIds(state, type).forEach((id, i) => { m[id] = i + 1; });
    return m;
  }

  /* ---------- Router ---------- */
  function route() {
    outMode = false;
    const [screen, type] = location.hash.replace(/^#\/?/, '').split('/');
    const okType = K.TYPES.includes(type);
    window.scrollTo(0, 0);
    if (screen === 'daten') return renderData();
    if (!hasData()) return renderStart();
    if (screen === 'duell' && okType) return renderDuel(type);
    if (screen === 'liste') return renderList(okType ? type : 'tracks');
    return renderStart();
  }
  window.addEventListener('hashchange', route);

  /* ---------- Start ---------- */
  function renderStart() {
    document.title = 'Concert Ticket';
    let body;
    if (!hasData()) {
      body = `
        <div class="empty">
          <p>No data yet. Import <code>ranking_export.json</code> from R (folder <code>data_out</code>).</p>
          <label class="btn btn-primary">Import file<input type="file" accept="application/json,.json" data-import></label>
        </div>`;
    } else {
      body = `<section class="types">${K.TYPES.map(miniTicket).join('')}</section>
        <nav class="footer-nav"><a class="btn" href="#daten">Data</a></nav>`;
    }
    const total = K.TYPES.reduce((s, t) => s + Object.keys(state.data[t]).length, 0);
    app.innerHTML = `
      <main class="start">
        <header class="brand">
          <div class="brand-kicker">Personal ranking</div>
          <h1>Concert Ticket</h1>
          <div class="brand-meta">${hasData() ? `Export of ${esc(fmtDate(state.meta && state.meta.generated_at))} · ${total} entries` : 'Your Spotify history, head to head'}</div>
        </header>
        ${body}
      </main>`;
  }

  function miniTicket(type) {
    const rk = state.rankings[type];
    const n = Object.keys(state.data[type]).length;
    let lines, go;
    if (!rk) {
      lines = `<div class="mini-line">${n} entries · not started</div>`;
      go = 'Start';
    } else {
      const c = K.rankingCertainty(rk);
      const sure = Object.values(rk.players).filter(K.isSure).length;
      const outN = Object.keys(rk.out).length;
      lines = `<div class="mini-line"><b>${rk.duels}</b> duels · <b>${pct(c)} %</b> certain<br>${sure} of ${Object.keys(rk.players).length} punched${outN ? ` · ${outN} out` : ''}</div>
        <div class="bar"><i style="width:${pct(c)}%"></i></div>`;
      go = 'Continue';
    }
    return `
      <article class="mini notched">
        <div class="mini-main">
          <div class="mini-kind">${K.LABELS[type]}</div>
          ${lines}
        </div>
        <div class="mini-stub">
          <a class="btn btn-go" href="#duell/${type}">${go}</a>
          <a class="btn btn-list" href="#liste/${type}">Ranking</a>
        </div>
      </article>`;
  }

  /* ---------- Duell ---------- */
  function getRanking(type) {
    return state.rankings[type] || K.newRanking(state, type);
  }

  function ticketHTML(type, rk, id, side, ranks) {
    const it = item(type, id), p = rk.players[id];
    const sub = subline(type, it);
    const len = String(it.name).length;
    const cls = len > 70 ? 'xlong' : len > 38 ? 'long' : '';
    const sure = K.isSure(p);
    return `
      <button class="ticket" type="button" data-side="${side}" data-id="${esc(id)}" aria-label="${esc(it.name)} wins">
        <span class="t-main">
          <span class="t-motif">${motif(it, 'image')}</span>
          <span class="t-info">
            <span class="t-kicker">Admit one · ${K.SINGULAR[type]}</span>
            <span class="t-title ${cls}">${esc(it.name)}</span>
            ${sub ? `<span class="t-sub">${esc(sub)}</span>` : ''}
            <span class="t-meta">${it.plays} plays · ${p.n} duels</span>
          </span>
        </span>
        <span class="t-perf" aria-hidden="true"></span>
        <span class="t-stub"><span>No.</span><b>${pad3(ranks[id] || 0)}</b><span class="t-state ${sure ? 'sure' : ''}">${sure ? 'punched' : 'open'}</span><span class="t-ser">${esc(String(id).slice(-6).toUpperCase())}</span></span>
        <span class="stamp" aria-hidden="true">ADMIT</span>
        <span class="out-mark" aria-hidden="true">OUT</span>
      </button>`;
  }

  function preloadPair(type, rk) {
    const c = rk.current;
    if (!c) return;
    for (const id of [c.a, c.b]) {
      const it = item(type, id);
      if (it.image) { const im = new Image(); im.referrerPolicy = 'no-referrer'; im.src = it.image; }
    }
  }

  function renderDuel(type, restoreFx) {
    const rk = getRanking(type);
    const c = K.ensureCurrent(rk);
    save();
    document.title = 'Duel · ' + K.LABELS[type];
    const cert = K.rankingCertainty(rk);
    const ranks = rankMap(type);
    let arena;
    if (!c) {
      arena = `<div class="noduel"><p>Too few entries for a duel.<br>Bring back removed entries under <a href="#daten">Data</a>.</p></div>`;
    } else {
      arena = ticketHTML(type, rk, c.a, 'a', ranks) + ticketHTML(type, rk, c.b, 'b', ranks);
      if (c.relaxed === 2 && !restoreFx) lastSay = 'All open pairs were skipped. They are back in play now.';
    }
    app.innerHTML = `
      <main class="duel" data-type="${type}">
        <header class="topbar">
          <a class="icon-btn" href="#start" aria-label="Home">‹</a>
          <div class="tb-title">${K.LABELS[type]}<small>Duel ${rk.duels + 1} · ${pct(cert)} % certain</small></div>
          <a class="text-btn" href="#liste/${type}">Ranking</a>
        </header>
        <div class="meter" aria-hidden="true"><i style="width:${pct(cert)}%"></i></div>
        <div class="arena">${arena}</div>
        <div class="say" aria-live="polite">${esc(lastSay || 'Tap = wins · Swipe = tears off')}</div>
        <nav class="actions">
          <button class="btn" type="button" data-act="undo" ${rk.history.length ? '' : 'disabled'}>Undo</button>
          <button class="btn" type="button" data-act="skip" ${c ? '' : 'disabled'}>Later</button>
          <button class="btn btn-red" type="button" data-act="out" ${c ? '' : 'disabled'}>Out</button>
        </nav>
        <p class="keys"><kbd>↑</kbd>/<kbd>↓</kbd> or <kbd>1</kbd>/<kbd>2</kbd> wins · <kbd>→</kbd>/<kbd>Space</kbd> later · <kbd>X</kbd> out · <kbd>U</kbd>/<kbd>Z</kbd> undo · <kbd>Esc</kbd> cancel</p>
      </main>`;
    lastSay = '';
    preloadPair(type, rk);
    app.querySelectorAll('.ticket').forEach(el => bindTicket(el, type));
    app.querySelector('[data-act=undo]').onclick = () => doUndo(type);
    app.querySelector('[data-act=skip]').onclick = () => doSkip(type);
    app.querySelector('[data-act=out]').onclick = e => toggleOut(e.currentTarget);
    if (restoreFx) playRestore(restoreFx);
    if (arriveSide) { const n = app.querySelector(`.ticket[data-side="${arriveSide}"]`); if (n) n.classList.add('arrive'); arriveSide = ''; }
  }

  function bindTicket(el, type) {
    let pid = null, sx = 0, sy = 0, dx = 0, dragging = false;
    el.addEventListener('pointerdown', e => {
      if (busy || (e.pointerType === 'mouse' && e.button !== 0)) return;
      pid = e.pointerId; sx = e.clientX; sy = e.clientY; dx = 0; dragging = false;
      try { el.setPointerCapture(pid); } catch (_) { /* egal */ }
    });
    el.addEventListener('pointermove', e => {
      if (e.pointerId !== pid) return;
      dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (!dragging && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) { dragging = true; el.classList.add('dragging'); }
      if (dragging) el.style.transform = `translateX(${dx}px) rotate(${dx / 28}deg)`;
    });
    const end = e => {
      if (e.pointerId !== pid) return;
      pid = null;
      el.classList.remove('dragging');
      if (e.type === 'pointercancel') { el.style.transform = ''; return; }
      if (dragging) {
        if (Math.abs(dx) > el.offsetWidth * 0.28) swipeLose(type, el, dx);
        else el.style.transform = '';
      } else {
        activate(type, el);
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('click', e => { if (e.detail === 0) activate(type, el); }); // Tastatur (Enter/Leertaste)
  }

  function activate(type, el) {
    if (busy) return;
    if (outMode) return doOut(type, el);
    doWin(type, el.dataset.id, null);
  }

  function swipeLose(type, el, dx) {
    if (busy) return;
    const other = app.querySelector(`.ticket:not([data-id="${CSS.escape(el.dataset.id)}"])`);
    if (!other) return;
    doWin(type, other.dataset.id, { el, dir: dx > 0 ? 1 : -1 });
  }

  async function doWin(type, winnerId, swipe) {
    const rk = state.rankings[type];
    busy = true;
    const res = K.decide(rk, winnerId);
    if (!res) { busy = false; return; }
    K.ensureCurrent(rk);
    save();
    preloadPair(type, rk);
    buzz(18);
    const wEl = app.querySelector(`.ticket[data-id="${CSS.escape(res.winnerId)}"]`);
    const lEl = app.querySelector(`.ticket[data-id="${CSS.escape(res.loserId)}"]`);
    wEl.classList.add('stamped');
    if (swipe) {
      lEl.style.setProperty('--dir', swipe.dir);
      lEl.style.transform = '';
      lEl.classList.add('swiped');
    } else {
      lEl.style.setProperty('--dir', lEl.dataset.side === 'a' ? -1 : 1);
      lEl.classList.add('torn');
    }
    lastSay = 'Admitted: ' + item(type, res.winnerId).name;
    await wait(300);
    busy = false;
    renderDuel(type);
  }

  async function doSkip(type) {
    if (busy) return;
    const rk = state.rankings[type];
    busy = true;
    if (K.skip(rk) == null) { busy = false; return; }
    K.ensureCurrent(rk);
    save();
    app.querySelector('.arena').classList.add('fade-next');
    lastSay = 'Later: this pair will come back.';
    await wait(120);
    busy = false;
    renderDuel(type);
  }

  function toggleOut(btn) {
    if (busy) return;
    outMode = !outMode;
    btn.classList.toggle('on', outMode);
    app.querySelector('.arena').classList.toggle('picking', outMode);
    app.querySelector('.say').textContent = outMode ? 'Which ticket is out? Tap it.' : 'Tap = wins · Swipe = tears off';
  }

  async function doOut(type, el) {
    const rk = state.rankings[type];
    busy = true;
    outMode = false;
    const id = el.dataset.id;
    K.throwOut(rk, id);
    K.ensureCurrent(rk);
    arriveSide = el.dataset.side; // nur dort erscheint der neue Gegner
    save();
    el.classList.add('ejected');
    buzz([10, 40, 10]);
    lastSay = 'Out: ' + item(type, id).name + ' (restore under Data)';
    await wait(280);
    busy = false;
    renderDuel(type);
  }

  function doUndo(type) {
    if (busy) return;
    const rk = state.rankings[type];
    const h = K.undo(rk);
    if (!h) return;
    save();
    const names = { duel: 'Duel', skip: 'Later', out: 'Out', restore: 'Restore' };
    lastSay = 'Undone: ' + names[h.k];
    renderDuel(type, h.k === 'duel' ? h : null);
  }

  // stub reattaches, stamp disappears
  function playRestore(h) {
    const wEl = app.querySelector(`.ticket[data-id="${CSS.escape(h.w)}"]`);
    const lEl = app.querySelector(`.ticket[data-id="${CSS.escape(h.l)}"]`);
    if (!wEl || !lEl) return;
    lEl.style.setProperty('--dir', lEl.dataset.side === 'a' ? -1 : 1);
    wEl.classList.add('stamped');
    lEl.classList.add('torn');
    const lMain = lEl.querySelector('.t-main');
    lMain.style.transition = 'none';
    wEl.querySelector('.stamp').style.transition = 'none';
    void lEl.offsetWidth;
    lMain.style.transition = '';
    wEl.querySelector('.stamp').style.transition = '';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      wEl.classList.remove('stamped');
      lEl.classList.remove('torn');
    }));
  }

  document.addEventListener('keydown', e => {
    const duel = app.querySelector('.duel');
    if (!duel || e.altKey || e.ctrlKey || e.metaKey) return;
    const type = duel.dataset.type;
    const t = app.querySelectorAll('.ticket');
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const onControl = e.target.closest && e.target.closest('button, a, input, select, textarea');
    if (k === ' ' && onControl) return; // Leertaste auf fokussiertem Knopf bleibt dessen Klick
    let hit = true;
    if ((k === '1' || k === 'ArrowUp') && t[0]) activate(type, t[0]);
    else if ((k === '2' || k === 'ArrowDown') && t[1]) activate(type, t[1]);
    else if (k === 'Backspace' || k === 'z' || k === 'u') doUndo(type);
    else if (k === 's' || k === 'ArrowRight' || k === ' ') doSkip(type);
    else if (k === 'x') { const b = app.querySelector('[data-act=out]'); if (b && !b.disabled) toggleOut(b); }
    else if (k === 'Escape' && outMode) toggleOut(app.querySelector('[data-act=out]'));
    else hit = false;
    if (hit) e.preventDefault(); // kein Scrollen durch Pfeile/Leertaste
  });

  /* ---------- Rangliste ---------- */
  function renderList(type) {
    document.title = 'Ranking · ' + K.LABELS[type];
    const rk = state.rankings[type];
    const tabs = K.TYPES.map(t => `<a href="#liste/${t}" ${t === type ? 'aria-current="page"' : ''}>${K.LABELS[t]}</a>`).join('');
    let summary, list = '';
    if (!rk) {
      summary = `No ranking yet. Until the first duel, entries are ordered by plays. <a href="#duell/${type}">Start now</a>`;
    } else {
      const ps = Object.values(rk.players);
      const sure = ps.filter(K.isSure).length;
      const outN = Object.keys(rk.out).length;
      summary = `<b>${pct(K.rankingCertainty(rk))} %</b> certain · <b>${rk.duels}</b> duels · ${sure} of ${ps.length} punched${outN ? ` · <a href="#daten">${outN} out</a>` : ''}`;
    }
    const ids = K.sortedIds(state, type);
    list = ids.map((id, i) => {
      const it = item(type, id);
      const p = rk && rk.players[id];
      const sure = p && K.isSure(p);
      const url = K.spotifyUrl(type, id);
      return `<li class="stub ${sure ? 'is-sure' : 'is-open'}" data-stub>
        <span class="s-no">${pad3(i + 1)}</span>
        <span class="s-thumb">${motif(it, 'thumb')}</span>
        <span class="s-text"><b>${esc(it.name)}</b><small>${esc(subline(type, it) || it.plays + ' plays')}</small></span>
        <span class="s-mark">${sure ? 'Punched' : 'Not yet<br>punched'}</span>
        <span class="s-acts">
          ${url ? `<a class="s-act" href="${esc(url)}" target="_blank" rel="noopener">Spotify ↗</a>` : ''}
          <button class="s-act" type="button" data-rename="${type}|${esc(id)}">Rename</button>
        </span>
      </li>`;
    }).join('');
    app.innerHTML = `
      <main class="list">
        <header class="topbar">
          <a class="icon-btn" href="#start" aria-label="Home">‹</a>
          <h1>Ranking</h1>
          <a class="text-btn" href="#duell/${type}">Duel</a>
        </header>
        <nav class="tabs">${tabs}</nav>
        <div class="summary">${summary}</div>
        <ol class="stubs">${list}</ol>
      </main>`;
  }

  /* ---------- Daten ---------- */
  function renderData() {
    document.title = 'Data · Concert Ticket';
    const m = state.meta;
    const counts = K.TYPES.map(t => `${Object.keys(state.data[t]).length} ${K.LABELS[t]}`).join(' · ');
    const flags = state.flags || [];
    const outs = K.TYPES.map(t => {
      const rk = state.rankings[t];
      const ids = rk ? Object.keys(rk.out).sort((a, b) => rk.out[b].at - rk.out[a].at) : [];
      const li = ids.map(id => `<li><span>${esc(item(t, id).name)}</span><button class="btn" type="button" data-restore="${t}|${esc(id)}">Restore</button></li>`).join('');
      return `<h3 class="sub">${K.LABELS[t]} (${ids.length})</h3>${ids.length ? `<ul class="outlist">${li}</ul>` : ''}`;
    }).join('');
    const resets = K.TYPES.filter(t => state.rankings[t])
      .map(t => `<button class="btn btn-red" type="button" data-reset="${t}">Reset ${K.LABELS[t]}</button>`).join('');
    let bytes = 0;
    try { bytes = (localStorage.getItem(STORE) || '').length * 2; } catch (_) { /* egal */ }

    app.innerHTML = `
      <main class="data">
        <header class="topbar">
          <a class="icon-btn" href="#start" aria-label="Home">‹</a>
          <h1>Data</h1><span></span>
        </header>
        ${storageBroken ? `<section class="panel"><h2>Storage unreadable</h2><p>The saved state could not be read and was kept as a backup copy. Import a backup or the export to start over.</p><button class="btn btn-red" type="button" data-unbreak>Start over</button></section>` : ''}
        <section class="panel">
          <h2>Import</h2>
          <p>Takes <code>ranking_export.json</code> from R or an exported backup. New entries join running rankings; duplicates listed in <code>merges</code> are merged.</p>
          <label class="btn btn-primary">Choose file<input type="file" accept="application/json,.json" data-import></label>
        </section>
        <section class="panel">
          <h2>Dataset</h2>
          <dl class="kv">
            <dt>Export</dt><dd>${esc(fmtDate(m && m.generated_at))}</dd>
            <dt>Period</dt><dd>${esc(fmtDate(m && m.data_from))} – ${esc(fmtDate(m && m.data_until))}</dd>
            <dt>Imported</dt><dd>${esc(fmtDate(m && m.imported_at))}</dd>
            <dt>Entries</dt><dd>${esc(counts)}</dd>
            <dt>Merges</dt><dd>${(state.merges || []).length}</dd>
            <dt>Storage</dt><dd>${(bytes / 1024).toFixed(0)} KB</dd>
            <dt>Offline covers</dt><dd data-covers>…</dd>
          </dl>
          ${flags.length ? `<h3 class="sub">Open duplicates (${flags.length}) – decide in R</h3><ul class="flags">${flags.map(f => `<li>${esc(f.type)}: ${esc(f.name)}</li>`).join('')}</ul>` : ''}
        </section>
        <section class="panel">
          <h2>Backup</h2>
          <p>Saves all rankings and data as a file. To load one, use “Choose file” above.</p>
          <button class="btn" type="button" data-export>Export</button>
        </section>
        <section class="panel">
          <h2>Removed</h2>
          ${outs}
        </section>
        ${resets ? `<section class="panel"><h2>Reset a ranking</h2><p>Deletes all duels of that type. Export a backup first.</p><div class="row">${resets}</div></section>` : ''}
      </main>`;

    countCovers();
  }

  async function countCovers() {
    const el = app.querySelector('[data-covers]');
    if (!el) return;
    if (!('caches' in window)) { el.textContent = 'not available'; return; }
    try {
      const c = await caches.open('kt-img-v1');
      const keys = await c.keys();
      el.textContent = keys.length + ' saved';
    } catch (_) { el.textContent = 'not available'; }
  }

  async function importFile(file) {
    if (!file) return;
    let obj;
    try { obj = JSON.parse(await file.text()); }
    catch (e) { toast('Import failed: the file is not valid JSON.', true); return; }
    try {
      if (K.isStateFile(obj)) {
        if (hasData() && !confirm('Load this backup? The current state in this browser will be replaced.')) return;
        state = K.importState(obj);
        storageBroken = false;
        save();
        toast('Backup loaded.');
      } else {
        if (storageBroken) { state = K.emptyState(); storageBroken = false; }
        const r = K.importExport(state, obj);
        save();
        const added = K.TYPES.map(t => r.added[t]).reduce((a, b) => a + b, 0);
        const fresh = K.TYPES.map(t => r.newItems[t]).reduce((a, b) => a + b, 0);
        toast(`Import done: ${fresh} new entries, ${added} added to running rankings, ${r.merged} merged.`);
      }
    } catch (e) {
      toast('Import failed: ' + e.message, true);
      return;
    }
    route();
  }

  function exportFile() {
    const blob = new Blob([JSON.stringify(K.exportState(state))], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `concert-ticket-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  app.addEventListener('change', e => {
    if (e.target.matches('[data-import]')) { importFile(e.target.files[0]); e.target.value = ''; }
  });
  function renameEntry(btn) {
    const i = btn.dataset.rename.indexOf('|');
    const type = btn.dataset.rename.slice(0, i), id = btn.dataset.rename.slice(i + 1);
    const orig = state.data[type][id] ? state.data[type][id].name : '';
    const v = prompt(`New name (leave empty for “${orig}”):`, K.displayName(state, type, id) || '');
    if (v == null) return;
    const name = K.setRename(state, type, id, v);
    save();
    const b = btn.closest('[data-stub]').querySelector('.s-text b');
    if (b) b.textContent = name;
    toast(name === orig ? 'Original name restored.' : 'Renamed: ' + name);
  }

  app.addEventListener('click', e => {
    const stub = e.target.closest('[data-stub]');
    if (stub && !e.target.closest('.s-acts')) { stub.classList.toggle('open'); return; }
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.rename) renameEntry(t);
    else if (t.matches('[data-export]')) exportFile();
    else if (t.dataset.restore) {
      const i = t.dataset.restore.indexOf('|');
      const type = t.dataset.restore.slice(0, i), id = t.dataset.restore.slice(i + 1);
      K.restore(state.rankings[type], id);
      save();
      toast('Restored: ' + item(type, id).name);
      renderData();
    } else if (t.dataset.reset) {
      const type = t.dataset.reset;
      if (confirm(`${K.LABELS[type]}: delete all duels and start over? This cannot be undone.`)) {
        delete state.rankings[type];
        save();
        renderData();
      }
    } else if (t.matches('[data-unbreak]')) {
      if (confirm('Start over? The unreadable state stays in this browser as a backup copy.')) {
        storageBroken = false; state = K.emptyState(); save(); route();
      }
    }
  });

  /* ---------- Offline ---------- */
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Offline weiter */ });
  }

  window.KTApp = { get state() { return state; }, route, importObject: o => { const r = K.importExport(state, o); save(); route(); return r; } };
  route();
})();
