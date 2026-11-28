/* =============================================================
 * DoseCheck Plus v2 — Suite de testes (Node, zero-dependência)
 * Executa: node test.js
 *
 * Extrai o JS inline de <script id="app-script"> do index.html e
 * roda em sandbox `vm` com stubs de DOM + IndexedDB em memória.
 * Funções/vars de topo (function esc / var Store…) ficam no global.
 *
 * Cobertura:
 *   LOTE A → esc() vs XSS, validação de ranges                 [ATIVO]
 *   LOTE B → migrações 1→5, rollback da escrita dupla          [ATIVO]
 *   v2.5   → pausa/retomada exclusiva das aplicações           [ATIVO]
 *   LOTE C → checksum export/import, regressão analyzeCase()   [ATIVO]
 *   v2.6.1 → APP_VERSION ↔ CACHE do sw.js ↔ ASSETS existentes  [ATIVO]
 * ============================================================= */

'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ---------- harness (sync + async) ---------- */
let pass = 0, fail = 0, skipped = 0;
const failures = [];
const delay = (ms) => new Promise(r => setTimeout(r, ms));

async function test(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (err) { fail++; failures.push({ name, err }); console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function todo(name) { skipped++; console.log(`  ○ ${name}  (TODO — lote correspondente)`); }
function eq(a, e, msg) { if (a !== e) throw new Error(`${msg || 'esperado igual'}: esperado ${JSON.stringify(e)}, recebido ${JSON.stringify(a)}`); }
function ok(c, msg) { if (!c) throw new Error(msg || 'esperado verdadeiro'); }
function notContains(h, n, msg) { if (String(h).includes(n)) throw new Error(`${msg || 'não deveria conter'}: ${JSON.stringify(n)} em ${JSON.stringify(h)}`); }
function section(t) { console.log(`\n── ${t} ──`); }

/* ---------- fake IndexedDB (em memória, callbacks assíncronos reais) ---------- */
function makeFakeIDB() {
  const dbs = {};
  function FDB(name) { this.name = name; this.objectStoreNames = { _s: {}, contains(n) { return !!this._s[n]; } }; this._data = {}; }
  FDB.prototype.createObjectStore = function (n) { this.objectStoreNames._s[n] = true; this._data[n] = this._data[n] || {}; };
  FDB.prototype.transaction = function (store) {
    const db = this;
    const tx = { oncomplete: null, onerror: null };
    tx.objectStore = (n) => ({
      put(val, key) { db._data[n] = db._data[n] || {}; db._data[n][key] = val; setTimeout(() => tx.oncomplete && tx.oncomplete(), 0); return {}; },
      get(key) { const rq = { onsuccess: null, onerror: null, result: undefined }; setTimeout(() => { rq.result = (db._data[n] || {})[key]; rq.onsuccess && rq.onsuccess(); }, 0); return rq; },
    });
    return tx;
  };
  return {
    open(name) {
      const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null };
      setTimeout(() => {
        const fresh = !dbs[name];
        const db = dbs[name] || (dbs[name] = new FDB(name));
        req.result = db;
        if (fresh && req.onupgradeneeded) req.onupgradeneeded();
        req.onsuccess && req.onsuccess();
      }, 0);
      return req;
    },
    _dbs: dbs,
  };
}

/* ---------- stubs de DOM ---------- */
function makeNode() {
  const n = { style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, children: [], attributes: {}, _html: '', _text: '' };
  Object.defineProperty(n, 'innerHTML', { set(v) { this._html = String(v); }, get() { return this._html; } });
  Object.defineProperty(n, 'textContent', { set(v) { this._text = String(v); }, get() { return this._text; } });
  Object.assign(n, { appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attributes[k] = String(v); }, getAttribute(k) { return this.attributes[k]; }, addEventListener() {}, removeEventListener() {}, querySelector() { return makeNode(); }, querySelectorAll() { return []; }, getContext() { return {}; }, focus() {}, click() {}, insertAdjacentHTML() {}, closest() { return null; }, remove() {}, replaceChild() {} });
  return n;
}
function buildSandbox() {
  const storage = new Map();
  const nodes = new Map();
  let failNextSet = false;
  const localStorageStub = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { if (failNextSet) { failNextSet = false; throw new Error('QuotaExceeded (simulado)'); } storage.set(k, String(v)); },
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
    key: (i) => Array.from(storage.keys())[i] ?? null,
    get length() { return storage.size; },
  };
  const documentStub = { getElementById: (id) => { if(!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); }, querySelector: () => makeNode(), querySelectorAll: () => [], createElement: () => makeNode(), addEventListener: () => {}, body: makeNode(), documentElement: makeNode() };
  const sandbox = {
    console, document: documentStub, localStorage: localStorageStub,
    navigator: { userAgent: 'node', storage: { persist: async () => false, persisted: async () => false }, share: undefined },
    location: { href: '', search: '', hash: '' },
    setTimeout: (fn) => { try { fn(); } catch (_) {} return 0; }, clearTimeout: () => {},
    setInterval: () => 0, clearInterval: () => {},
    requestAnimationFrame: (fn) => { try { fn(); } catch (_) {} return 0; },
    indexedDB: makeFakeIDB(),
    crypto: globalThis.crypto, fetch: async () => { throw new Error('offline'); },
    Chart: undefined, jspdf: undefined, Papa: undefined,
    alert: () => {}, confirm: () => true, prompt: () => null,
    URL, Blob: globalThis.Blob, TextEncoder, TextDecoder,
    __storage: storage, __failNextLocalStorageSet: () => { failNextSet = true; },
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
  return sandbox;
}

function loadApp() {
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const m = html.match(/<script id="app-script">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Não encontrei <script id="app-script"> no index.html');
  const sandbox = buildSandbox();
  vm.createContext(sandbox);
  try { vm.runInContext(m[1], sandbox, { filename: 'app-script.js', timeout: 5000 }); }
  catch (err) { /* init pode falhar sem DOM real — funções já estão no global */ }
  return sandbox;
}

/* ============================================================= */
async function main() {
  console.log('DoseCheck Plus v2 — test suite\n==============================');
  const app = loadApp();

  /* ---------------- LOTE A ---------------- */
  section('LOTE A · esc() contra XSS');
  const XSS = [
    { raw: `<img src=x onerror=alert(1)>`, banned: ['<', '>'] },
    { raw: `<script>alert(1)</script>`, banned: ['<', '>'] },
    { raw: `"><svg/onload=alert(1)>`, banned: ['<', '>', '"'] },
    { raw: `'><iframe src=javascript:alert(1)>`, banned: ['<', '>', "'"] },
    { raw: `& < > " '`, banned: ['<', '>', '"'] },
  ];
  if (typeof app.esc === 'function') {
    await test('esc() escapa os 5 caracteres perigosos', () => eq(app.esc(`& < > " '`), '&amp; &lt; &gt; &quot; &#39;'));
    for (let i = 0; i < XSS.length; i++) {
      await test(`esc() neutraliza payload #${i + 1}`, () => XSS[i].banned.forEach(b => notContains(app.esc(XSS[i].raw), b, `cru não escapado (${b})`)));
    }
    await test('esc() idempotente em texto seguro', () => eq(app.esc('Paciente 123'), 'Paciente 123'));
    await test('esc() trata não-string', () => ok(app.esc(undefined) === '' && app.esc(null) === '' && app.esc(42) === '42'));
  } else todo('esc() — Lote A');

  section('LOTE A · validação de ranges');
  const V = app.clampSave;
  if (V) {
    await test('peso fora de 20–400 vira null', () => { const r = V({ peso: 999 }); ok(r.peso == null); });
    await test('peso válido preservado', () => eq(V({ peso: 85 }).peso, 85));
    await test('nome > 120 truncado', () => ok(V({ nome: 'x'.repeat(500) }).nome.length === 120));
    await test('notes > 500 truncado', () => ok(V({ notes: 'y'.repeat(900) }).notes.length === 500));
  } else todo('clampSave — Lote A');

  /* ---------------- LOTE B ---------------- */
  section('LOTE B · migrações 1→5 (sem perda de dados)');
  if (app.MIGRATIONS && typeof app.SCHEMA_VERSION === 'number' && typeof app.migrate === 'function') {
    await test('SCHEMA_VERSION === 5', () => eq(app.SCHEMA_VERSION, 5));

    // Fixtures reais de cada versão legada
    const fx1 = { cfg: { nome: 'Ana' }, apps: [{ date: '2024-01-01', time: '08:00', dose: '5', local: 'abdomen' }], pesos: [{ date: '2024-01-01', valor: 90 }] };
    const fx2 = { cfg: { nome: 'Bia', sexo: 'F' }, apps: [{ date: '2024-03-01', time: '09:00', dose: '2.5', local: 'coxa' }], pesos: [{ date: '2024-03-01', valor: 78 }] };
    const fx3 = { cfg: { nome: 'Cid', drugId: 'ozempic' }, apps: [{ drugId: 'ozempic', date: '2024-05-01', time: '07:00', dose: '1', local: 'abdomen' }], pesos: [{ date: '2024-05-01', valor: 102 }], medidas: [{ date: '2024-05-01', altura: 170 }], quizes: [] };

    await test('v1→v5: estampa _v, drugId, sexo default; preserva nome/apps/pesos', () => {
      const r = app.migrate(JSON.parse(JSON.stringify(fx1)), 1);
      eq(r._v, 5); eq(r.cfg.nome, 'Ana'); eq(r.cfg.drugId, 'mounjaro'); eq(r.cfg.sexo, 'M');
      eq(r.apps.length, 1); eq(r.apps[0].drugId, 'mounjaro'); eq(r.pesos[0].valor, 90);
      ok(Array.isArray(r.medidas) && Array.isArray(r.quizes) && Array.isArray(r.medHistory) && Array.isArray(r.applicationPauses));
    });
    await test('v2→v5: preserva sexo=F, adiciona drugId; sem perda', () => {
      const r = app.migrate(JSON.parse(JSON.stringify(fx2)), 2);
      eq(r._v, 5); eq(r.cfg.sexo, 'F'); eq(r.cfg.drugId, 'mounjaro'); eq(r.apps[0].drugId, 'mounjaro'); eq(r.pesos[0].valor, 78);
    });
    await test('v3→v5: preserva drugId=ozempic, auto-altura, alertas; sem perda', () => {
      const r = app.migrate(JSON.parse(JSON.stringify(fx3)), 3);
      eq(r._v, 5); eq(r.cfg.drugId, 'ozempic'); eq(r.cfg.altura_cm, 170);
      ok(r.cfg.alertas && r.cfg.alertas.janela_min === 60); eq(r.apps[0].drugId, 'ozempic'); eq(r.pesos[0].valor, 102);
    });
    await test('migração é idempotente (v5→v5 estável)', () => {
      const once = app.migrate(JSON.parse(JSON.stringify(fx3)), 3);
      const twice = app.migrate(JSON.parse(JSON.stringify(once)), once._v);
      eq(JSON.stringify(once), JSON.stringify(twice));
    });
    await test('migração com fixture inválida não destrói (read-only fallback)', () => {
      const r = app.migrate(null, 1); ok(r && typeof r === 'object'); // defaultState, não lança
    });
  } else todo('LOTE B — expor MIGRATIONS/SCHEMA_VERSION/migrate');

  section('v2.5 · pausa exclusiva das aplicações');
  if (typeof app.startApplicationPause === 'function' && typeof app.endApplicationPause === 'function') {
    await test('pausa preserva aplicações e acompanhamento corporal', () => {
      app.state = app.defaultState();
      app.state.apps.push({ id: 'a1', drugId: 'mounjaro', date: '2026-01-01', time: '08:00', dose: '5', local: 'abdomen' });
      app.state.pesos.push({ id: 'p1', date: '2026-01-01', valor: 90 });
      app.state.medidas.push({ id: 'm1', date: '2026-01-01', abd: 100 });
      const r = app.startApplicationPause({ date: app.todayISO(), reason: 'orientacao_medica', notes: 'Pausa temporária' });
      ok(r.ok); ok(app.applicationsArePaused('mounjaro')); eq(app.state.apps.length, 1); eq(app.state.pesos.length, 1); eq(app.state.medidas.length, 1);
    });
    await test('pausa é isolada por medicamento', () => {
      ok(app.applicationsArePaused('mounjaro')); ok(!app.applicationsArePaused('ozempic'));
    });
    await test('retomada encerra a pausa sem apagar histórico', () => {
      const r = app.endApplicationPause({ date: app.todayISO(), notes: 'Retomada orientada' });
      ok(r.ok); ok(!app.applicationsArePaused('mounjaro')); eq(app.state.applicationPauses.length, 1); eq(app.state.applicationPauses[0].resumeNotes, 'Retomada orientada');
    });
    await test('alertas aguardam a primeira aplicação após a retomada', () => {
      ok(!!app.getPendingApplicationResume('mounjaro'));
      app.state.apps.push({ id: 'a2', drugId: 'mounjaro', date: app.todayISO(), time: '12:00', dose: '5', local: 'coxa', createdAt: new Date(Date.now() + 1).toISOString() });
      ok(!app.getPendingApplicationResume('mounjaro'));
    });
    await test('data futura de pausa é rejeitada', () => {
      const future = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      const r = app.startApplicationPause({ date: future, reason: 'outro' }); ok(!r.ok);
    });
    await test('data malformada e pausa anterior à última aplicação são rejeitadas', () => {
      let r = app.startApplicationPause({ date: '2026-02-30', reason: 'outro' }); ok(!r.ok);
      const yesterday = new Date(app.todayISO() + 'T12:00:00'); yesterday.setDate(yesterday.getDate() - 1);
      r = app.startApplicationPause({ date: yesterday.getFullYear()+'-'+String(yesterday.getMonth()+1).padStart(2,'0')+'-'+String(yesterday.getDate()).padStart(2,'0'), reason: 'outro' }); ok(!r.ok);
    });
    await test('anotação da pausa é escapada antes de entrar no HTML', () => {
      app.state = app.defaultState();
      const payload = '<img src=x onerror=alert(1)>';
      const r = app.startApplicationPause({ date: app.todayISO(), reason: 'outro', notes: payload }); ok(r.ok);
      app.renderApplicationControl();
      const html = app.document.getElementById('application-control').innerHTML;
      ok(!html.includes(payload)); ok(html.includes('&lt;img'));
    });
  } else todo('v2.5 — funções de pausa/retomada');

  section('v2.7.0 · editar / excluir / desfazer aplicações');
  if (typeof app.updateApp === 'function' && typeof app.deleteApp === 'function' && typeof app.restoreApp === 'function') {
    const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
    const lastOf = () => [...app.state.apps].filter(a => a.drugId === 'mounjaro').sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))[0];
    const seed = () => {
      app.state = app.defaultState();
      app.state.cfg.drugId = 'mounjaro';
      app.state.apps.push(
        { id: 'e1', drugId: 'mounjaro', date: iso(21), time: '08:00', dose: '5', local: 'Coxa esq.', jejum: 'sim', notes: '', createdAt: '2026-01-01T08:00:00.000Z' },
        { id: 'e2', drugId: 'mounjaro', date: iso(14), time: '08:00', dose: '5', local: 'Coxa dir.', jejum: 'sim', notes: '', createdAt: '2026-01-08T08:00:00.000Z' },
        { id: 'e3', drugId: 'mounjaro', date: iso(7), time: '08:00', dose: '5', local: 'Abdome esq.', jejum: 'nao', notes: '', createdAt: '2026-01-15T08:00:00.000Z' },
      );
      app.state.pesos.push({ id: 'p1', date: iso(21), valor: 100 }, { id: 'p2', date: iso(1), valor: 97 });
    };
    await test('marcar errado → editar: data/dose atualizadas, próxima dose e adesão recalculadas', () => {
      seed();
      // marcação errada: registrada com data 4 dias após a anterior (intervalo fora da janela semanal)
      app.state.apps.push({ id: 'wrong', drugId: 'mounjaro', date: iso(3), time: '09:00', dose: '7.5', local: 'Abdome dir.', jejum: 'nao', notes: '', createdAt: new Date().toISOString() });
      const before = app.analyzeCase().adesao;
      eq(lastOf().date, iso(3));
      const r = app.updateApp('wrong', { date: iso(0), time: '09:30', dose: '7,5', local: 'Abdome dir.', jejum: 'sim', notes: 'corrigido' });
      ok(r.ok, r.error);
      const a = app.state.apps.find(x => x.id === 'wrong');
      eq(a.date, iso(0)); eq(a.time, '09:30'); eq(a.dose, '7.5'); eq(a.jejum, 'sim'); eq(a.notes, 'corrigido');
      ok(a.createdAt && a.updatedAt, 'mantém createdAt e grava updatedAt');
      eq(lastOf().id, 'wrong');
      const cd = app.computeCountdown(lastOf(), vm.runInContext('DRUGS.mounjaro', app));
      ok(cd, 'countdown calculado a partir do registro editado');
      const after = app.analyzeCase().adesao;
      ok(before && after, 'adesão calculada');
      ok(Number(before.pct) < 100, 'marcação errada deveria derrubar a adesão, veio ' + before.pct);
      eq(after.pct, '100', 'após corrigir o intervalo a adesão volta a 100%');
    });
    await test('editar rejeita dados inválidos sem alterar o registro', () => {
      seed();
      const snap = JSON.stringify(app.state.apps);
      ok(!app.updateApp('e3', { date: '2026-02-30', time: '08:00', dose: '5', local: 'Coxa esq.' }).ok);
      ok(!app.updateApp('e3', { date: iso(1), time: '25:00', dose: '5', local: 'Coxa esq.' }).ok);
      ok(!app.updateApp('e3', { date: iso(1), time: '08:00', dose: '999', local: 'Coxa esq.' }).ok);
      ok(!app.updateApp('e3', { date: iso(1), time: '08:00', dose: '', local: 'Coxa esq.' }).ok);
      ok(!app.updateApp('nao-existe', { date: iso(1), time: '08:00', dose: '5', local: 'Coxa esq.' }).ok);
      eq(JSON.stringify(app.state.apps), snap);
    });
    await test('desfazer recém-marcada: remove o registro e a última dose volta à anterior', () => {
      seed();
      app.state.apps.push({ id: 'new1', drugId: 'mounjaro', date: iso(0), time: '10:00', dose: '5', local: 'Coxa esq.', createdAt: new Date().toISOString() });
      const r = app.deleteApp('new1');
      ok(r.ok); eq(app.state.apps.length, 3); eq(lastOf().id, 'e3');
    });
    await test('excluir do histórico → Desfazer restaura mesmo id, createdAt e posição', () => {
      seed();
      const original = JSON.stringify(app.state.apps);
      const r = app.deleteApp('e2');
      ok(r.ok); eq(r.index, 1); eq(app.state.apps.length, 2); ok(!app.state.apps.some(a => a.id === 'e2'));
      const rr = app.restoreApp(r.removed, r.index);
      ok(rr.ok); eq(JSON.stringify(app.state.apps), original, 'array idêntico ao original');
      ok(!app.restoreApp(r.removed, r.index).ok, 'restaurar duas vezes não duplica');
    });
    await test('modo somente-leitura bloqueia editar/excluir/restaurar', () => {
      seed();
      vm.runInContext('_readOnly = true', app);
      try {
        const snap = JSON.stringify(app.state.apps);
        const u = app.updateApp('e1', { date: iso(1), time: '08:00', dose: '5', local: 'Coxa esq.' });
        const d = app.deleteApp('e1');
        ok(!u.ok && /somente-leitura/.test(u.error)); ok(!d.ok && /somente-leitura/.test(d.error));
        ok(!app.restoreApp({ id: 'x' }, 0).ok);
        eq(JSON.stringify(app.state.apps), snap);
      } finally { vm.runInContext('_readOnly = false', app); }
    });
    await test('registros legados sem id recebem id determinístico e único (sem perda)', () => {
      const legacy = { cfg: { nome: 'Leg' }, apps: [
        { date: '2024-01-01', time: '08:00', dose: '5', local: 'abdomen' },
        { date: '2024-01-01', time: '08:00', dose: '5', local: 'abdomen' },
        { id: 'keep', date: '2024-01-08', time: '08:00', dose: '5', local: 'coxa' },
      ] };
      const r1 = app.migrate(JSON.parse(JSON.stringify(legacy)), 1);
      const r2 = app.migrate(JSON.parse(JSON.stringify(legacy)), 1);
      eq(r1.apps.length, 3); ok(r1.apps.every(a => a.id)); eq(new Set(r1.apps.map(a => a.id)).size, 3);
      eq(r1.apps[2].id, 'keep'); eq(JSON.stringify(r1.apps.map(a => a.id)), JSON.stringify(r2.apps.map(a => a.id)));
      eq(r1.apps[0].dose, '5'); eq(r1.apps[0].local, 'abdomen');
    });
    await test('ids existentes nunca são reescritos (numérico e duplicado preservados)', () => {
      const fx = { _v: 5, cfg: { drugId: 'mounjaro' }, apps: [
        { date: '2024-01-01', time: '08:00', dose: '5', local: 'abdomen' },
        { id: 'abc', date: '2024-01-08', time: '08:00', dose: '5', local: 'coxa' },
        { id: 1704700800000, date: '2024-01-15', time: '08:00', dose: '5', local: 'coxa' },
        { id: 'abc', date: '2024-01-22', time: '08:00', dose: '7.5', local: 'coxa' },
        { id: 'lg4-202401290800', date: '2024-01-01', time: '08:00', dose: '5', local: 'coxa' },
        { date: '2024-01-01', time: '08:00', dose: '5', local: 'abdomen' },
      ], pesos: [], medidas: [], quizes: [], medHistory: [], applicationPauses: [] };
      const before = JSON.parse(JSON.stringify(fx.apps));
      const r = app.migrate(JSON.parse(JSON.stringify(fx)), 5);
      eq(r.apps[1].id, 'abc'); eq(r.apps[2].id, 1704700800000); eq(r.apps[3].id, 'abc'); eq(r.apps[4].id, 'lg4-202401290800');
      ok(r.apps[0].id && r.apps[5].id && r.apps[0].id !== r.apps[5].id, 'só os sem id ganham id, únicos');
      r.apps.forEach((a, i) => { const b = before[i]; Object.keys(b).forEach(k => { if (k !== 'id') eq(JSON.stringify(a[k]), JSON.stringify(b[k]), `campo ${k} do registro ${i}`); }); if (b.id !== undefined) eq(a.id, b.id); });
      eq(JSON.stringify(app.migrate(JSON.parse(JSON.stringify(r)), 5)), JSON.stringify(r), 'idempotente');
    });
    await test('id numérico pode ser editado/excluído; duplicado é bloqueado', () => {
      app.state = app.defaultState();
      app.state.apps.push(
        { id: 1704700800000, drugId: 'mounjaro', date: iso(14), time: '08:00', dose: '5', local: 'Coxa esq.' },
        { id: 'dup', drugId: 'mounjaro', date: iso(7), time: '08:00', dose: '5', local: 'Coxa dir.' },
        { id: 'dup', drugId: 'mounjaro', date: iso(1), time: '08:00', dose: '7.5', local: 'Coxa dir.' },
      );
      const u = app.updateApp('1704700800000', { date: iso(14), time: '09:00', dose: '5', local: 'Coxa esq.' });
      ok(u.ok, u.error); eq(app.state.apps[0].id, 1704700800000, 'id numérico mantido'); eq(app.state.apps[0].time, '09:00');
      const snap = JSON.stringify(app.state.apps.slice(1));
      ok(!app.updateApp('dup', { date: iso(2), time: '08:00', dose: '5', local: 'Coxa dir.' }).ok);
      ok(!app.deleteApp('dup').ok);
      eq(JSON.stringify(app.state.apps.slice(1)), snap, 'duplicados intactos');
      ok(app.timelineApp(app.state.apps[1]).includes('aria-disabled="true"'), 'botões desabilitados no duplicado');
      const d = app.deleteApp('1704700800000'); ok(d.ok);
      ok(app.restoreApp(d.removed, d.index).ok); eq(app.state.apps[0].id, 1704700800000);
    });
    await test('dose/local/notes maliciosos são escapados na lista (XSS)', () => {
      const payload = '<img src=x onerror=alert(1)>';
      const html = app.timelineApp({ id: '"><svg onload=1>', drugId: 'mounjaro', date: iso(1), time: '08:00', dose: payload, local: payload, notes: payload, jejum: 'nao' });
      ok(!html.includes(payload), 'payload cru no HTML'); ok(html.includes('&lt;img')); ok(html.includes('data-app-id="&quot;&gt;&lt;svg'), 'id escapado no atributo');
      ok(html.includes('data-app-action="edit"') && html.includes('data-app-action="delete"'));
    });
    await test('edição persiste: Store.save → Store.load devolve registro editado', async () => {
      seed();
      ok(app.updateApp('e3', { date: iso(6), time: '07:15', dose: '7.5', local: 'Coxa dir.', jejum: 'sim', notes: 'ok' }).ok);
      ok(app.deleteApp('e1').ok);
      app.Store.save(app.state); await delay(400);
      const back = await app.Store.load();
      eq(back.apps.length, 2); const e3 = back.apps.find(a => a.id === 'e3');
      eq(e3.time, '07:15'); eq(e3.dose, '7.5'); eq(e3.createdAt, '2026-01-15T08:00:00.000Z');
      ok(!back.apps.some(a => a.id === 'e1'));
    });
  } else todo('v2.7.0 — updateApp/deleteApp/restoreApp');

  section('v2.8.0 · dose digitável e analyzeCase com dose fora da escala');
  if (typeof app.parseDoseInput === 'function' && typeof app.addApp === 'function') {
    const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
    const caso = (dose, quizes) => {
      app.state = {
        _v: 5, cfg: { drugId: 'mounjaro', nome: 'Reg', sexo: 'M', indic: 'obesidade', peso_inicial: 100, inicio: iso(189), altura_cm: 170, alertas: {} },
        apps: [120, 60, 32, 4].map((d, i) => ({ id: 'r' + i, drugId: 'mounjaro', date: iso(d), time: '08:00', dose: i === 0 ? '2.5' : dose, local: 'abdomen' })),
        pesos: [[189, 100], [120, 92], [60, 88], [30, 87.5], [1, 87.4]].map(([d, v]) => ({ date: iso(d), valor: v })),
        medidas: [], quizes: quizes || [], medHistory: [], applicationPauses: [],
      };
      return app.analyzeCase().doseRec;
    };
    const intensos = [3, 8, 13].map(d => ({ date: iso(d), efeitos: 5 }));
    await test('regressão: dose na escala (platô a 10 mg) continua "escalada para 12.5mg"', () => {
      const r = caso('10'); eq(r.acao, 'escalar'); ok(/escalada para \*\*12\.5mg\*\*/.test(r.texto), r.texto.slice(0, 120));
    });
    await test('regressão: efeitos intensos a 10 mg continua "redução para 7.5mg"', () => {
      const r = caso('10', intensos); eq(r.acao, 'manter_ou_reduzir'); ok(/redução para 7\.5mg/.test(r.texto));
    });
    await test('3,75 mg no platô → escalada para o 1º degrau acima (5 mg), não "dose máxima"', () => {
      const r = caso('3.75'); eq(r.acao, 'escalar'); ok(/escalada para \*\*5mg\*\*/.test(r.texto), r.texto.slice(0, 120)); ok(!/dose máxima/.test(r.texto));
    });
    await test('3,75 mg com efeitos intensos → redução para o último degrau abaixo (2,5 mg)', () => {
      const r = caso('3.75', intensos); eq(r.acao, 'manter_ou_reduzir'); ok(/redução para 2\.5mg/.test(r.texto), r.texto);
    });
    await test('abaixo do 1º degrau (1 mg) no platô → escalada para 2,5 mg', () => {
      const r = caso('1'); eq(r.acao, 'escalar'); ok(/escalada para \*\*2\.5mg\*\*/.test(r.texto));
    });
    await test('acima do máximo (20 mg) no platô → "Platô em dose máxima" (não há degrau acima)', () => {
      const r = caso('20'); eq(r.acao, 'reavaliar'); ok(/Platô em dose máxima \(15mg/.test(r.texto));
    });
    await test('parseDoseInput: vírgula, ponto e rejeições', () => {
      eq(app.parseDoseInput('3,75'), 3.75); eq(app.parseDoseInput('3.75'), 3.75); eq(app.parseDoseInput(' 5 '), 5); eq(app.parseDoseInput(',5'), 0.5);
      ['0', '0,0', '-1', '-3,75', '', '   ', 'abc', '3,7,5', '1e3', '5mg', 'NaN', 'Infinity', null, undefined].forEach(v => ok(Number.isNaN(app.parseDoseInput(v)), 'deveria rejeitar ' + JSON.stringify(v)));
    });
    await test('doseScaleStatus: na escala, fora da escala, acima do máximo', () => {
      const d = vm.runInContext('DRUGS.mounjaro', app);
      eq(app.doseScaleStatus(5, d), 'in_scale'); eq(app.doseScaleStatus(3.75, d), 'off_scale'); eq(app.doseScaleStatus(20, d), 'above_max'); eq(app.doseScaleStatus(NaN, d), 'invalid');
    });
    const base = () => { app.state = app.defaultState(); app.state.cfg.drugId = 'mounjaro'; };
    const f = (dose) => ({ date: iso(0), time: '08:00', dose, local: 'Coxa esq.', jejum: 'sim', notes: '' });
    await test('registrar 3,75 (vírgula) grava "3.75" no mesmo formato de hoje', () => {
      base(); const r = app.addApp(f('3,75')); ok(r.ok, r.error); eq(r.app.dose, '3.75'); eq(typeof r.app.dose, 'string'); eq(app.state.apps.length, 1);
    });
    await test('registrar rejeita 0, negativo, vazio e texto sem gravar nada', () => {
      base(); ['0', '-2', '', 'abc'].forEach(v => ok(!app.addApp(f(v)).ok, 'deveria rejeitar ' + v)); eq(app.state.apps.length, 0);
    });
    await test('acima do máximo só grava com confirmação explícita', () => {
      base();
      const r = app.addApp(f('20')); ok(!r.ok); eq(r.code, 'above_max'); eq(r.doseNum, 20); eq(app.state.apps.length, 0);
      const r2 = app.addApp(f('20'), { confirmAboveMax: true }); ok(r2.ok); eq(r2.app.dose, '20');
      ok(app.addApp(f('60'), { confirmAboveMax: true }).ok, 'antigo bloqueio de 2× substituído pela confirmação');
    });
    await test('editar para 3,75 e para acima do máximo (com/sem confirmação)', () => {
      base(); const a = app.addApp(f('5')).app;
      ok(app.updateApp(a.id, f('3,75')).ok); eq(app.state.apps[0].dose, '3.75');
      const u = app.updateApp(a.id, f('16')); ok(!u.ok); eq(u.code, 'above_max'); eq(app.state.apps[0].dose, '3.75', 'não altera sem confirmação');
      ok(app.updateApp(a.id, f('16'), { confirmAboveMax: true }).ok); eq(app.state.apps[0].dose, '16');
      ok(!app.updateApp(a.id, f('-1')).ok); ok(!app.updateApp(a.id, f('texto')).ok); eq(app.state.apps[0].dose, '16');
    });
    await test('Painel, adesão e relatório funcionam com dose intermediária', () => {
      caso('3.75');
      const a = app.analyzeCase(); ok(a.adesao, 'adesão calculada');
      try { app.renderDashboard(); } catch (e) { ok(/createLinearGradient/.test(e.message), e.message); } // sandbox sem canvas: só o gráfico falha, depois do herói
      eq(app.document.getElementById('hero-dose').innerHTML.split('<')[0], '3.75');
      const html = app.buildSOAPHTML(); ok(html.includes('3.75'), 'relatório mostra a dose');
    });
    await test('dose digitada maliciosa nunca chega crua ao HTML', () => {
      base();
      ok(!app.addApp(f('<img src=x onerror=alert(1)>')).ok, 'texto rejeitado na validação');
      app.state.apps.push({ id: 'x', drugId: 'mounjaro', date: iso(1), time: '08:00', dose: '<b>9</b>', local: 'x' }); // dado legado/importado
      ok(!app.timelineApp(app.state.apps[0]).includes('<b>9'), 'lista escapa');
      try { app.renderDashboard(); } catch (e) { ok(/createLinearGradient/.test(e.message), e.message); }
      ok(!app.document.getElementById('hero-dose').innerHTML.includes('<b>'), 'painel escapa');
      ok(!app.buildSOAPHTML().includes('<b>9'), 'relatório escapa');
    });
    await test('dose intermediária persiste: Store.save → Store.load', async () => {
      base(); ok(app.addApp(f('3,75')).ok);
      app.Store.save(app.state); await delay(400);
      const back = await app.Store.load(); eq(back.apps.length, 1); eq(back.apps[0].dose, '3.75');
    });
  } else todo('v2.8.0 — parseDoseInput/addApp');

  section('LOTE B · PATCH D — rollback da escrita dupla');
  if (app.Store && typeof app.Store.save === 'function') {
    // round-trip IndexedDB (fonte da verdade)
    await test('Store.save grava e Store.load recupera via IndexedDB', async () => {
      const st = { _v: 5, cfg: { nome: 'Dora', drugId: 'mounjaro' }, apps: [], pesos: [{ date: '2024-06-01', valor: 70 }], medidas: [], quizes: [], medHistory: [], applicationPauses: [] };
      app.state = st; app.Store.save(st); await delay(30);
      const back = await app.Store.load();
      eq(back.cfg.nome, 'Dora'); eq(back.pesos[0].valor, 70); eq(back._v, 5);
    });
    // falha parcial: localStorage falha, IndexedDB ok → integridade preservada
    await test('localStorage falha no save → IndexedDB mantém estado íntegro', async () => {
      const prev = { _v: 5, cfg: { nome: 'Eva', drugId: 'mounjaro' }, apps: [], pesos: [], medidas: [], quizes: [], medHistory: [], applicationPauses: [] };
      app.state = prev; app.Store.save(prev); await delay(30);
      const next = { _v: 5, cfg: { nome: 'Eva2', drugId: 'mounjaro' }, apps: [], pesos: [], medidas: [], quizes: [], medHistory: [], applicationPauses: [] };
      app.__failNextLocalStorageSet();
      let threw = false; try { app.Store.save(next); } catch (e) { threw = true; }
      await delay(30);
      ok(!threw, 'Store.save não deve propagar exception');
      const back = await app.Store.load(); // IndexedDB primário
      ok(back.cfg.nome === 'Eva2' || back.cfg.nome === 'Eva', 'estado íntegro, nunca híbrido');
      eq(back._v, 5);
    });
  } else todo('LOTE B — expor Store.save/load');

  /* ---------------- LOTE C ---------------- */
  section('LOTE C · integridade de export/import (envelope + checksum)');
  if (typeof app.buildExportEnvelope === 'function' && typeof app.parseImportEnvelope === 'function') {
    const sample = { _v: 5, cfg: { nome: 'Fá', drugId: 'mounjaro' }, apps: [{ date: '2024-01-01', dose: '10' }], pesos: [{ date: '2024-01-01', valor: 90 }], medidas: [], quizes: [], medHistory: [], applicationPauses: [] };
    await test('envelope tem app/schema/checksum/data', async () => {
      const env = await app.buildExportEnvelope(sample);
      eq(env.app, 'dosecheck-plus'); eq(env.schema, 5); ok(typeof env.checksum === 'string' && env.checksum.length === 64); ok(!!env.data);
    });
    await test('roundtrip export→import preserva dados', async () => {
      const env = await app.buildExportEnvelope(sample);
      const res = await app.parseImportEnvelope(env);
      ok(res.ok, res.error); eq(res.data.cfg.nome, 'Fá'); eq(res.data.pesos[0].valor, 90);
    });
    await test('checksum adulterado é detectado', async () => {
      const env = await app.buildExportEnvelope(sample);
      env.checksum = env.checksum.replace(/.$/, env.checksum.slice(-1) === '0' ? '1' : '0');
      const res = await app.parseImportEnvelope(env);
      ok(!res.ok && /checksum/i.test(res.error), 'deveria rejeitar checksum inválido');
    });
    await test('data adulterada (sem refazer checksum) é detectada', async () => {
      const env = await app.buildExportEnvelope(sample);
      env.data.pesos[0].valor = 999; // adultera sem recalcular checksum
      const res = await app.parseImportEnvelope(env);
      ok(!res.ok, 'payload adulterado deveria falhar a verificação');
    });
    await test('schema mais novo que o app é rejeitado', async () => {
      const env = await app.buildExportEnvelope(sample); env.schema = 99;
      const res = await app.parseImportEnvelope(env);
      ok(!res.ok, 'schema futuro não pode ser importado');
    });
  } else todo('LOTE C — expor buildExportEnvelope/parseImportEnvelope');

  section('LOTE C · regressão analyzeCase() — Mounjaro platô → 12,5 mg');
  if (typeof app.analyzeCase === 'function') {
    await test('27 semanas em 10mg com platô recomenda escalada para 12.5mg', () => {
      const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
      app.state = {
        _v: 5,
        cfg: { drugId: 'mounjaro', nome: 'Reg', sexo: 'M', indic: 'obesidade', peso_inicial: 100, inicio: iso(189), altura_cm: 170, alertas: {} },
        apps: [
          { drugId: 'mounjaro', date: iso(120), time: '08:00', dose: '7.5', local: 'abdomen' },
          { drugId: 'mounjaro', date: iso(60), time: '08:00', dose: '10', local: 'abdomen' },
          { drugId: 'mounjaro', date: iso(32), time: '08:00', dose: '10', local: 'abdomen' },
          { drugId: 'mounjaro', date: iso(4), time: '08:00', dose: '10', local: 'abdomen' },
        ],
        pesos: [
          { date: iso(189), valor: 100 }, { date: iso(120), valor: 92 },
          { date: iso(60), valor: 88 }, { date: iso(30), valor: 87.5 }, { date: iso(1), valor: 87.4 },
        ],
        medidas: [], quizes: [], medHistory: [], applicationPauses: [],
      };
      const r = app.analyzeCase();
      ok(r.plateau && r.plateau.isPlateau, 'platô deveria ser detectado');
      ok(r.doseRec && r.doseRec.acao === 'escalar', 'recomendação deveria ser escalar, veio: ' + JSON.stringify(r.doseRec && r.doseRec.acao));
      ok(/12\.5/.test(r.doseRec.texto), 'deveria sugerir 12.5mg, texto: ' + (r.doseRec && r.doseRec.texto || '').slice(0, 80));
    });
  } else todo('LOTE C — analyzeCase()/DRUGS indisponíveis');

  /* ---------------- v2.6.1 · sincronia de versão ---------------- */
  section('v2.6.1 · versão do app ↔ cache do SW ↔ assets');
  const swSrc = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  await test('APP_VERSION do index.html bate com o sufixo do CACHE do sw.js', () => {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    const v = (html.match(/const APP_VERSION\s*=\s*'([^']+)'/) || [])[1];
    const c = (swSrc.match(/const CACHE\s*=\s*'dosecheck-v([^']+)'/) || [])[1];
    ok(v, 'APP_VERSION não encontrado no index.html');
    ok(c, 'CACHE dosecheck-v* não encontrado no sw.js');
    eq(c, v, 'CACHE do sw.js deve ser dosecheck-v + APP_VERSION');
  });
  await test('todo arquivo listado em ASSETS do sw.js existe na pasta', () => {
    const m = swSrc.match(/const ASSETS\s*=\s*\[([\s\S]*?)\]/);
    ok(m, 'ASSETS não encontrado no sw.js');
    const files = (m[1].match(/'([^']+)'/g) || []).map(s => s.slice(1, -1)).filter(f => f !== './');
    ok(files.length > 0, 'ASSETS vazio');
    const missing = files.filter(f => !fs.existsSync(path.join(__dirname, f)));
    eq(missing.join(', '), '', 'arquivos ausentes');
  });

  /* ---------------- SUMMARY ---------------- */
  console.log(`\n==============================`);
  console.log(`Passou: ${pass}  |  Falhou: ${fail}  |  Pendente (TODO): ${skipped}`);
  if (fail > 0) { console.log('\nFalhas:'); failures.forEach(f => console.log(`  ✗ ${f.name}\n    ${f.err.message}`)); process.exit(1); }
  console.log('✓ Tudo verde (testes ativos).');
  process.exit(0);
}
main();
