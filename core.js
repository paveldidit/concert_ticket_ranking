/* Konzertticket – Kernlogik ohne Oberfläche (Glicko-2, Paarwahl, Import, Merges, Rückgängig).
   Läuft im Browser (window.KT) und in Node (module.exports) für Tests. */
(function (root) {
  'use strict';

  const TYPES = ['tracks', 'albums', 'artists'];
  const LABELS = { tracks: 'Tracks', albums: 'Albums', artists: 'Artists' };
  const SINGULAR = { tracks: 'Track', albums: 'Album', artists: 'Artist' };

  // Feinwerte. rd = Unsicherheit (Glicko-Skala). Ein Eintrag gilt als „entwertet“ (sicher), sobald rd <= rdSure.
  const CFG = {
    r0: 1500, rd0: 350, vol0: 0.06, tau: 0.5,
    rdMin: 40, rdSure: 100,
    skipCooldown: 25,   // übersprungenes Paar kommt frühestens nach so vielen Duellen wieder
    recentLen: 40,      // so viele zuletzt gezeigte Paare werden nicht sofort wiederholt
    historyMax: 500,    // Schritte für Rückgängig
  };
  const SCALE = 173.7178;

  /* ---------- Glicko-2 für ein einzelnes Duell ---------- */
  function gfn(phi) { return 1 / Math.sqrt(1 + 3 * phi * phi / (Math.PI * Math.PI)); }

  function glicko(p, o, s) {
    const mu = (p.r - 1500) / SCALE, phi = p.rd / SCALE;
    const muj = (o.r - 1500) / SCALE, phij = o.rd / SCALE;
    const g = gfn(phij);
    const e = 1 / (1 + Math.exp(-g * (mu - muj)));
    const v = 1 / (g * g * e * (1 - e));
    const delta = v * g * (s - e);
    const a = Math.log(p.vol * p.vol), tau = CFG.tau;
    const f = x => {
      const ex = Math.exp(x), d = phi * phi + v + ex;
      return ex * (delta * delta - phi * phi - v - ex) / (2 * d * d) - (x - a) / (tau * tau);
    };
    let A = a, B;
    if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
    else { let k = 1; while (f(a - k * tau) < 0 && k < 100) k++; B = a - k * tau; }
    let fA = f(A), fB = f(B), it = 0;
    while (Math.abs(B - A) > 1e-6 && it++ < 100) {
      const C = A + (A - B) * fA / (fB - fA), fC = f(C);
      if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
      B = C; fB = fC;
    }
    const vol = Math.exp(A / 2);
    const phiStar = Math.sqrt(phi * phi + vol * vol);
    const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
    const muNew = mu + phiNew * phiNew * g * (s - e);
    return {
      r: 1500 + SCALE * muNew,
      rd: Math.max(CFG.rdMin, Math.min(CFG.rd0, SCALE * phiNew)),
      vol,
    };
  }

  /* ---------- Grundbausteine ---------- */
  const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
  const freshPlayer = () => ({ r: CFG.r0, rd: CFG.rd0, vol: CFG.vol0, n: 0, w: 0, l: 0 });
  const clamp01 = x => Math.max(0, Math.min(1, x));
  const certainty = p => clamp01((CFG.rd0 - p.rd) / (CFG.rd0 - CFG.rdSure));
  const isSure = p => p.rd <= CFG.rdSure;

  function emptyState() {
    return { schema: 1, data: { tracks: {}, albums: {}, artists: {} }, meta: null, merges: [], flags: [], rankings: {}, renames: { tracks: {}, albums: {}, artists: {} } };
  }

  function migrate(s) {
    if (!s || typeof s !== 'object' || s.schema !== 1) throw new Error('Unknown storage format');
    for (const t of TYPES) { s.data[t] = s.data[t] || {}; }
    s.rankings = s.rankings || {}; s.flags = s.flags || []; s.merges = s.merges || [];
    s.renames = s.renames || {};
    for (const t of TYPES) s.renames[t] = s.renames[t] || {};
    return s;
  }

  function newRanking(state, type) {
    const now = Date.now();
    const rk = { type, created: now, updated: now, players: {}, out: {}, history: [], skipped: {}, recent: [], duels: 0, current: null };
    for (const id of Object.keys(state.data[type])) rk.players[id] = freshPlayer();
    state.rankings[type] = rk;
    return rk;
  }

  function sortedIds(state, type) {
    const rk = state.rankings[type], D = state.data[type];
    const ids = rk ? Object.keys(rk.players) : Object.keys(D);
    const P = rk ? rk.players : {};
    return ids.sort((a, b) =>
      ((P[b] ? P[b].r : 0) - (P[a] ? P[a].r : 0)) ||
      (((D[b] && D[b].plays) || 0) - ((D[a] && D[a].plays) || 0)) ||
      String((D[a] && D[a].name) || a).localeCompare(String((D[b] && D[b].name) || b)));
  }

  function rankingCertainty(rk) {
    const ps = Object.values(rk.players);
    if (!ps.length) return 0;
    return ps.reduce((s, p) => s + certainty(p), 0) / ps.length;
  }

  /* ---------- Paarwahl ---------- */
  function weightedPick(ids, weight, rand) {
    let total = 0; const w = new Array(ids.length);
    for (let i = 0; i < ids.length; i++) { w[i] = weight(ids[i]); total += w[i]; }
    if (!(total > 0)) return null;
    let x = rand() * total;
    for (let i = 0; i < ids.length; i++) { x -= w[i]; if (x <= 0 && w[i] > 0) return ids[i]; }
    for (let i = ids.length - 1; i >= 0; i--) if (w[i] > 0) return ids[i];
    return null;
  }

  // Bevorzugt unsichere Einträge (A) gegen nahe, ebenfalls unsichere Gegner (B).
  // relaxed: 0 normal, 1 kürzlich gezeigte Paare erlaubt, 2 übersprungene Paare erlaubt.
  // keep = { id, side }: dieser Eintrag bleibt auf seiner Seite, gesucht wird nur ein Gegner.
  function pickPair(rk, rand, keep) {
    rand = rand || Math.random;
    const ids = Object.keys(rk.players);
    if (ids.length < 2) return null;
    if (keep && !rk.players[keep.id]) keep = null;
    const P = rk.players, recent = new Set(rk.recent);
    const skippedNow = k => rk.skipped[k] != null && rk.duels - rk.skipped[k] < CFG.skipCooldown;
    const passes = [k => !recent.has(k) && !skippedNow(k), k => !skippedNow(k), () => true];
    for (let level = 0; level < passes.length; level++) {
      const ok = passes[level];
      for (let attempt = 0; attempt < 16; attempt++) {
        const a = keep ? keep.id : weightedPick(ids, id => P[id].rd * P[id].rd, rand);
        const pa = P[a];
        const b = weightedPick(ids, id => {
          if (id === a || !ok(pairKey(a, id))) return 0;
          const pb = P[id], d = pa.r - pb.r, s2 = pa.rd * pa.rd + pb.rd * pb.rd + 2500;
          return Math.max(1e-12, Math.exp(-d * d / (2 * s2)) * (pb.rd / CFG.rd0 + 0.15));
        }, rand);
        if (b && keep) return keep.side === 'a' ? { a, b, relaxed: level } : { a: b, b: a, relaxed: level };
        if (b) return rand() < 0.5 ? { a, b, relaxed: level } : { a: b, b: a, relaxed: level };
      }
    }
    return null;
  }

  function currentValid(rk) {
    const c = rk.current;
    return !!(c && c.a !== c.b && rk.players[c.a] && rk.players[c.b]);
  }

  function ensureCurrent(rk, rand) {
    if (!currentValid(rk)) rk.current = pickPair(rk, rand);
    return rk.current;
  }

  /* ---------- Aktionen ---------- */
  function pushRecent(rk, key) {
    rk.recent.push(key);
    if (rk.recent.length > CFG.recentLen) rk.recent.splice(0, rk.recent.length - CFG.recentLen);
  }
  function popRecent(rk, key) {
    const i = rk.recent.lastIndexOf(key);
    if (i >= 0) rk.recent.splice(i, 1);
  }
  function pushHistory(rk, h) {
    rk.history.push(h);
    if (rk.history.length > CFG.historyMax) rk.history.splice(0, rk.history.length - CFG.historyMax);
    rk.updated = Date.now();
  }
  const pairOf = c => (c ? { a: c.a, b: c.b } : null);

  function decide(rk, winnerId) {
    const c = rk.current;
    if (!currentValid(rk) || (winnerId !== c.a && winnerId !== c.b)) return null;
    const loserId = winnerId === c.a ? c.b : c.a;
    const W = rk.players[winnerId], L = rk.players[loserId];
    pushHistory(rk, { k: 'duel', pair: pairOf(c), w: winnerId, l: loserId, before: { w: { ...W }, l: { ...L } } });
    const nW = glicko(W, L, 1), nL = glicko(L, W, 0);
    rk.players[winnerId] = { ...W, ...nW, n: W.n + 1, w: W.w + 1 };
    rk.players[loserId] = { ...L, ...nL, n: L.n + 1, l: L.l + 1 };
    rk.duels++;
    pushRecent(rk, pairKey(winnerId, loserId));
    rk.current = null;
    return { winnerId, loserId };
  }

  function skip(rk) {
    const c = rk.current;
    if (!currentValid(rk)) return null;
    const key = pairKey(c.a, c.b);
    pushHistory(rk, { k: 'skip', pair: pairOf(c), key, prev: rk.skipped[key] == null ? null : rk.skipped[key] });
    rk.skipped[key] = rk.duels;
    pushRecent(rk, key);
    rk.current = null;
    return key;
  }

  // Der verbliebene Eintrag des Paars bleibt auf seiner Seite und bekommt einen neuen Gegner.
  function throwOut(rk, id, rand) {
    if (!rk.players[id]) return null;
    pushHistory(rk, { k: 'out', pair: pairOf(rk.current), id });
    rk.out[id] = { ...rk.players[id], at: Date.now() };
    delete rk.players[id];
    const c = rk.current;
    if (c && (c.a === id || c.b === id)) {
      const keep = c.a === id ? { id: c.b, side: 'b' } : { id: c.a, side: 'a' };
      rk.current = pickPair(rk, rand, keep);
    }
    return id;
  }

  function restore(rk, id) {
    const o = rk.out[id];
    if (!o) return null;
    pushHistory(rk, { k: 'restore', pair: pairOf(rk.current), id, at: o.at });
    const { at, ...p } = o;
    rk.players[id] = p;
    delete rk.out[id];
    return id;
  }

  function undo(rk) {
    const h = rk.history.pop();
    if (!h) return null;
    if (h.k === 'duel') {
      if (rk.players[h.w]) rk.players[h.w] = h.before.w;
      if (rk.players[h.l]) rk.players[h.l] = h.before.l;
      rk.duels = Math.max(0, rk.duels - 1);
      popRecent(rk, pairKey(h.w, h.l));
    } else if (h.k === 'skip') {
      if (h.prev == null) delete rk.skipped[h.key]; else rk.skipped[h.key] = h.prev;
      popRecent(rk, h.key);
    } else if (h.k === 'out') {
      if (rk.out[h.id]) { const { at, ...p } = rk.out[h.id]; rk.players[h.id] = p; delete rk.out[h.id]; }
    } else if (h.k === 'restore') {
      if (rk.players[h.id]) { rk.out[h.id] = { ...rk.players[h.id], at: h.at }; delete rk.players[h.id]; }
    }
    rk.current = h.pair;
    if (!currentValid(rk)) rk.current = null;
    rk.updated = Date.now();
    return h;
  }

  /* ---------- Merges (Duplikate aus R) ---------- */
  function renameId(rk, from, to) {
    if (from === to) return false;
    let changed = false;
    if (rk.players[from]) {
      const p = rk.players[from];
      delete rk.players[from];
      changed = true;
      if (rk.players[to]) { if (p.rd < rk.players[to].rd) rk.players[to] = p; } // sicherere Wertung behalten
      else if (!rk.out[to]) rk.players[to] = p;                                   // Ziel rausgeworfen: bleibt raus
    }
    if (rk.out[from]) {
      const o = rk.out[from];
      delete rk.out[from];
      changed = true;
      if (!rk.players[to] && !rk.out[to]) rk.out[to] = o;
    }
    const m = x => (x === from ? to : x);
    for (const h of rk.history) {
      if (h.pair) { h.pair.a = m(h.pair.a); h.pair.b = m(h.pair.b); }
      if (h.w) h.w = m(h.w);
      if (h.l) h.l = m(h.l);
      if (h.id) h.id = m(h.id);
      if (h.key) { const [x, y] = h.key.split('|'); h.key = pairKey(m(x), m(y)); }
    }
    const sk = {};
    for (const [k, v] of Object.entries(rk.skipped)) {
      const [x, y] = k.split('|');
      const nk = pairKey(m(x), m(y));
      sk[nk] = sk[nk] == null ? v : Math.max(sk[nk], v);
    }
    rk.skipped = sk;
    rk.recent = rk.recent.map(k => { const [x, y] = k.split('|'); return pairKey(m(x), m(y)); });
    if (rk.current) { rk.current.a = m(rk.current.a); rk.current.b = m(rk.current.b); if (!currentValid(rk)) rk.current = null; }
    return changed;
  }

  function addNew(rk, dataOfType) {
    let n = 0;
    for (const id of Object.keys(dataOfType)) {
      if (!rk.players[id] && !rk.out[id]) { rk.players[id] = freshPlayer(); n++; }
    }
    return n;
  }

  /* ---------- Eigene Namen (überleben Importe) ---------- */
  function displayName(state, type, id) {
    const own = state.renames && state.renames[type] && state.renames[type][id];
    if (own) return own;
    const it = state.data[type][id];
    return it ? it.name : null;
  }

  // Leerer Name oder der Name aus dem Import setzt auf den Import-Namen zurück.
  function setRename(state, type, id, name) {
    state.renames = state.renames || {};
    const R = state.renames[type] = state.renames[type] || {};
    const v = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    const orig = state.data[type][id] ? state.data[type][id].name : null;
    if (!v || v === orig) delete R[id]; else R[id] = v;
    return displayName(state, type, id);
  }

  function spotifyUrl(type, id) {
    const kind = { tracks: 'track', albums: 'album', artists: 'artist' }[type];
    return kind && /^[A-Za-z0-9]+$/.test(String(id)) ? 'https://open.spotify.com/' + kind + '/' + id : null;
  }

  /* ---------- Import ---------- */
  function isStateFile(x) { return !!(x && x.app === 'konzertticket' && x.kind === 'state'); }

  function validateExport(x) {
    if (!x || typeof x !== 'object') throw new Error('The file does not contain a JSON object.');
    for (const t of TYPES) {
      if (!Array.isArray(x[t])) throw new Error('Field "' + t + '" is missing. Is this ranking_export.json?');
      for (const it of x[t]) if (!it || !it.id || it.name == null) throw new Error('Entry without id or name in "' + t + '".');
    }
  }

  function importExport(state, x) {
    validateExport(x);
    const rep = { newItems: {}, added: {}, merged: 0 };
    for (const t of TYPES) {
      rep.newItems[t] = 0;
      for (const it of x[t]) {
        if (!state.data[t][it.id]) rep.newItems[t]++;
        state.data[t][it.id] = {
          id: String(it.id), name: String(it.name),
          artist: it.artist == null ? null : String(it.artist),
          album: it.album == null ? null : String(it.album),
          plays: Number(it.plays) || 0,
          image: it.image || null, thumb: it.thumb || null, added: it.added || null,
        };
      }
    }
    const merges = Array.isArray(x.merges) ? x.merges.filter(m => m && TYPES.includes(m.type) && m.id && m.merge_into && m.id !== m.merge_into) : [];
    for (const mg of merges) {
      delete state.data[mg.type][mg.id];
      const R = state.renames && state.renames[mg.type];
      if (R && R[mg.id]) { if (!R[mg.merge_into]) R[mg.merge_into] = R[mg.id]; delete R[mg.id]; }
      const rk = state.rankings[mg.type];
      if (rk && renameId(rk, mg.id, mg.merge_into)) rep.merged++;
    }
    for (const t of TYPES) {
      const rk = state.rankings[t];
      rep.added[t] = rk ? addNew(rk, state.data[t]) : 0;
    }
    state.merges = merges;
    state.flags = Array.isArray(x.flags) ? x.flags : [];
    state.meta = {
      generated_at: x.generated_at || null, data_from: x.data_from || null, data_until: x.data_until || null,
      top_n: x.top_n || null, imported_at: new Date().toISOString(),
    };
    return rep;
  }

  function exportState(state) {
    return { app: 'konzertticket', kind: 'state', version: 1, exported_at: new Date().toISOString(), state };
  }

  function importState(x) {
    if (!isStateFile(x)) throw new Error('Not a Concert Ticket backup.');
    return migrate(JSON.parse(JSON.stringify(x.state)));
  }

  const KT = {
    TYPES, LABELS, SINGULAR, CFG,
    glicko, pairKey, certainty, isSure, emptyState, migrate, newRanking, sortedIds, rankingCertainty,
    pickPair, ensureCurrent, currentValid, decide, skip, throwOut, restore, undo,
    renameId, addNew, displayName, setRename, spotifyUrl, isStateFile, importExport, exportState, importState,
  };
  root.KT = KT;
  if (typeof module !== 'undefined' && module.exports) module.exports = KT;
})(typeof globalThis !== 'undefined' ? globalThis : this);
