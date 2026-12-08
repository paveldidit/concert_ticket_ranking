// Logik-Tests ohne Abhängigkeiten. Aufruf: node app/test/core.test.js
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const K = require('../core.js');

let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const mk = (n, pre = 't') => Array.from({ length: n }, (_, i) => ({ id: pre + i, name: 'Name ' + i, artist: 'A', plays: 100 - i }));
const exp = (tracks, extra = {}) => ({ tracks, albums: mk(3, 'al'), artists: mk(3, 'ar'), merges: [], flags: [], ...extra });
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok  ' + name); };

test('Glicko: Gewinner steigt, Verlierer fällt, Unsicherheit sinkt', () => {
  const a = { r: 1500, rd: 350, vol: 0.06 }, b = { r: 1500, rd: 350, vol: 0.06 };
  const na = K.glicko(a, b, 1), nb = K.glicko(b, a, 0);
  assert.ok(na.r > 1500 && nb.r < 1500);
  assert.ok(Math.abs((na.r - 1500) + (nb.r - 1500)) < 1e-6);
  assert.ok(na.rd < 350 && nb.rd < 350);
});

test('Glicko: Überraschungssieg bewegt mehr als erwarteter Sieg', () => {
  const strong = { r: 1800, rd: 80, vol: 0.06 }, weak = { r: 1300, rd: 80, vol: 0.06 };
  const upset = K.glicko(weak, strong, 1).r - weak.r;
  const expected = K.glicko(strong, weak, 1).r - strong.r;
  assert.ok(upset > expected * 3);
});

test('Import legt Daten an, Ranking startet mit allen Einträgen', () => {
  const s = K.emptyState();
  const r = K.importExport(s, exp(mk(10)));
  assert.equal(r.newItems.tracks, 10);
  const rk = K.newRanking(s, 'tracks');
  assert.equal(Object.keys(rk.players).length, 10);
  // vor dem ersten Duell: Reihenfolge nach Plays
  assert.deepEqual(K.sortedIds(s, 'tracks').slice(0, 3), ['t0', 't1', 't2']);
});

test('Erneuter Import nimmt neue Einträge in laufende Rankings auf, Rausgeworfene bleiben raus', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(10)));
  const rk = K.newRanking(s, 'tracks');
  K.throwOut(rk, 't3');
  const r = K.importExport(s, exp(mk(13)));
  assert.equal(r.added.tracks, 3);
  assert.equal(Object.keys(rk.players).length, 12);
  assert.ok(rk.out.t3 && !rk.players.t3);
  assert.equal(rk.players.t12.rd, K.CFG.rd0);
});

test('Merges übertragen Wertung, Verlauf und Paare auf merge_into', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(6)));
  const rk = K.newRanking(s, 'tracks');
  rk.current = { a: 't5', b: 't0' };
  K.decide(rk, 't5');
  const rated = { ...rk.players.t5 };
  // R führt t5 in neu99 zusammen; t5 verschwindet aus der Liste
  const list = mk(5).concat([{ id: 'neu99', name: 'Name 5', plays: 50 }]);
  const r = K.importExport(s, exp(list, { merges: [{ type: 'tracks', id: 't5', merge_into: 'neu99' }] }));
  assert.equal(r.merged, 1);
  assert.equal(r.added.tracks, 0);
  assert.ok(!rk.players.t5 && !s.data.tracks.t5);
  assert.deepEqual(rk.players.neu99, rated);
  assert.equal(rk.history[0].w, 'neu99');
  assert.ok(rk.recent.includes(K.pairKey('neu99', 't0')));
  // Rückgängig nach dem Merge trifft den neuen Eintrag
  K.undo(rk);
  assert.equal(rk.players.neu99.n, 0);
  // Merge ist idempotent
  assert.equal(K.importExport(s, exp(list, { merges: [{ type: 'tracks', id: 't5', merge_into: 'neu99' }] })).merged, 0);
});

test('Merge in einen vorhandenen Eintrag behält die sicherere Wertung', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(4)));
  const rk = K.newRanking(s, 'tracks');
  for (let i = 0; i < 5; i++) { rk.current = { a: 't1', b: 't2' }; K.decide(rk, 't1'); }
  const sure = { ...rk.players.t1 };
  K.importExport(s, exp(mk(4), { merges: [{ type: 'tracks', id: 't1', merge_into: 't0' }] }));
  assert.ok(!rk.players.t1);
  assert.deepEqual(rk.players.t0, sure);
});

test('Rückgängig stellt Duell, Später, Raus und Zurückholen wieder her', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(5)));
  const rk = K.newRanking(s, 'tracks');
  const before = JSON.stringify(rk.players);
  rk.current = { a: 't0', b: 't1' }; K.decide(rk, 't1');
  rk.current = { a: 't2', b: 't3' }; K.skip(rk);
  rk.current = { a: 't2', b: 't4' }; K.throwOut(rk, 't4');
  K.restore(rk, 't4');
  assert.equal(rk.history.length, 4);
  K.undo(rk); assert.ok(rk.out.t4);
  K.undo(rk); assert.ok(rk.players.t4); assert.deepEqual(rk.current, { a: 't2', b: 't4' });
  K.undo(rk); assert.equal(Object.keys(rk.skipped).length, 0);
  K.undo(rk); assert.equal(rk.duels, 0); assert.deepEqual(rk.current, { a: 't0', b: 't1' });
  assert.equal(JSON.stringify(rk.players), before);
  assert.equal(K.undo(rk), null);
});

test('Paarwahl: nie gleicher Eintrag, nie Rausgeworfene, übersprungene Paare ruhen', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(30)));
  const rk = K.newRanking(s, 'tracks');
  K.throwOut(rk, 't7');
  for (let i = 0; i < 400; i++) {
    const c = K.ensureCurrent(rk, rand);
    assert.notEqual(c.a, c.b);
    assert.ok(rk.players[c.a] && rk.players[c.b]);
    if (i === 10) { const k = K.pairKey(c.a, c.b); K.skip(rk); rk._sk = k; rk._at = rk.duels; continue; }
    if (rk._sk && rk.duels - rk._at < K.CFG.skipCooldown) assert.notEqual(K.pairKey(c.a, c.b), rk._sk);
    K.decide(rk, rand() < 0.5 ? c.a : c.b);
  }
  assert.ok(K.rankingCertainty(rk) > 0.3);
});

test('Paarwahl bei nur zwei Einträgen und lauter übersprungenen Paaren', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(2)));
  const rk = K.newRanking(s, 'tracks');
  K.ensureCurrent(rk, rand); K.skip(rk);
  const c = K.ensureCurrent(rk, rand);
  assert.ok(c && c.relaxed === 2);
  K.throwOut(rk, 't0');
  assert.equal(K.ensureCurrent(rk, rand), null);
});

test('Ranking lernt eine feste Reihenfolge', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(40)));
  const rk = K.newRanking(s, 'tracks');
  for (let i = 0; i < 1500; i++) {
    const c = K.ensureCurrent(rk, rand);
    // wahre Reihenfolge umgekehrt zu den Plays: t39 ist der beste
    K.decide(rk, Number(c.a.slice(1)) > Number(c.b.slice(1)) ? c.a : c.b);
  }
  const order = K.sortedIds(s, 'tracks').map(id => Number(id.slice(1)));
  let inversions = 0;
  for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) if (order[i] < order[j]) inversions++;
  assert.ok(inversions < 40, 'Fehlstellungen: ' + inversions);
});

test('Zwischenstand: Export und Import ergeben denselben Stand', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(5)));
  K.newRanking(s, 'tracks');
  const back = K.importState(JSON.parse(JSON.stringify(K.exportState(s))));
  assert.deepEqual(back, s);
  assert.throws(() => K.importState({ foo: 1 }));
  assert.throws(() => K.importExport(K.emptyState(), { tracks: [] }), /albums/);
});

const real = path.join(__dirname, '../../data_out/ranking_export.json');
if (fs.existsSync(real)) {
  test('Echter Export lässt sich importieren (nur Zählungen)', () => {
    const s = K.emptyState();
    const r = K.importExport(s, JSON.parse(fs.readFileSync(real, 'utf8')));
    for (const t of K.TYPES) assert.equal(r.newItems[t], 256);
    const rk = K.newRanking(s, 'tracks');
    assert.ok(K.ensureCurrent(rk, rand));
    console.log('    Größe des Speicherstands: ' + Math.round(JSON.stringify(s).length / 1024) + ' KB');
  });
}

test('Rauswerfen: verbliebener Eintrag bleibt auf seiner Seite, Undo holt altes Paar', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(12)));
  const rk = K.newRanking(s, 'tracks');
  for (let i = 0; i < 50; i++) {
    const c = K.ensureCurrent(rk, rand);
    const goSide = rand() < 0.5 ? 'a' : 'b', stay = goSide === 'a' ? 'b' : 'a';
    const old = { a: c.a, b: c.b };
    K.throwOut(rk, c[goSide], rand);
    const n = rk.current;
    assert.ok(n, 'neues Paar vorhanden');
    assert.equal(n[stay], old[stay]);
    assert.notEqual(n[goSide], old[goSide]);
    assert.ok(rk.players[n.a] && rk.players[n.b] && n.a !== n.b);
    K.undo(rk);
    assert.deepEqual(rk.current, old);
    K.decide(rk, c.a);
  }
});

test('Eigener Name überlebt Import, leer setzt zurück, Merge nimmt ihn mit', () => {
  const s = K.emptyState();
  K.importExport(s, exp(mk(3)));
  assert.equal(K.setRename(s, 'tracks', 't1', '  Neuer   Name '), 'Neuer Name');
  K.importExport(s, exp(mk(3)));
  assert.equal(s.data.tracks.t1.name, 'Name 1');
  assert.equal(K.displayName(s, 'tracks', 't1'), 'Neuer Name');
  assert.equal(K.setRename(s, 'tracks', 't1', ''), 'Name 1');
  assert.equal(s.renames.tracks.t1, undefined);
  K.setRename(s, 'tracks', 't2', 'Name 2');
  assert.equal(s.renames.tracks.t2, undefined); // gleich wie Import-Name: nichts speichern
  K.setRename(s, 'tracks', 't2', 'Mein Titel');
  K.importExport(s, exp(mk(3), { merges: [{ type: 'tracks', id: 't2', merge_into: 't0' }] }));
  assert.equal(K.displayName(s, 'tracks', 't0'), 'Mein Titel');
  assert.equal(s.renames.tracks.t2, undefined);
  // alter Speicherstand ohne renames
  const old = JSON.parse(JSON.stringify(s)); delete old.renames;
  assert.deepEqual(K.migrate(old).renames, { tracks: {}, albums: {}, artists: {} });
});

test('Spotify-Link je Typ, keiner bei ungültiger ID', () => {
  assert.equal(K.spotifyUrl('albums', '4aawyAB9vmqN3uQ7FjRGTy'), 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy');
  assert.equal(K.spotifyUrl('tracks', 'abc'), 'https://open.spotify.com/track/abc');
  assert.equal(K.spotifyUrl('artists', 'abc'), 'https://open.spotify.com/artist/abc');
  assert.equal(K.spotifyUrl('albums', 'x/../y'), null);
});

console.log(`\n${passed} Tests bestanden`);
