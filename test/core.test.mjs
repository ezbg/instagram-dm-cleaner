// À lancer avec : node --test
// Charge la région "core" de instagram-dm-cleaner.js telle quelle et la teste contre une fausse API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../instagram-dm-cleaner.js', import.meta.url), 'utf8');
const core = source.match(/\/\/ #region core[^\n]*\n([\s\S]*?)\/\/ #endregion core/)[1];

function load(fetch, screen = []) {
  return new Function('fetch', 'console', 'screen', `
    const S = { tpl: 'fb_dtsg=x', headers: {}, threads: {}, longIds: {}, pageThreadIds: {}, fetch };
    const ME = '1', DOC_LIST = 'list', DOC_UNSEND = 'unsend', INITIAL_CONCURRENCY = 8, MIN_CONCURRENCY = 2, RATE_LIMIT_PAUSE_MS = [40, 80, 120, 160], current = 't', startTs = 0;
    let removed = 0, failed = 0, unsure = 0, found = 0, total = 0, scannedTotal = 0, pending = null, job = null, totalHttpReqs = 0;
    const sleep = () => new Promise(r => setImmediate(r)), set = (...a) => screen.push(a), progress = () => {};
    const check = task => { if (task.stopped) throw Object.assign(new Error('Stopped.'), { stop: true }); };
    ${core.replace('let totalHttpReqs = 0;', '')}
    return {
      scan: (accept) => scanAll({ abort: new AbortController() }, 't', accept),
      clean: (ids, task = { abort: new AbortController() }) => {
        const queue = ids.map(id => ({ id })); pending = new Map(queue.map(m => [m.id, m]));
        return unsendAll(task, queue, 'long');
      },
      resume: () => unsendAll({ abort: new AbortController() }, [...pending.values()], 'long'),
      state: () => ({ removed, failed, unsure, left: [...pending.keys()], cooldownUntil }),
    };`)(fetch, { error() {}, warn() {} }, screen);
}
const res = (body, status = 200, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const vars = o => JSON.parse(new URLSearchParams(o.body).get('variables'));
const ok = () => res({ data: { direct_unsend_message: true } });
const ids = n => Array.from({ length: n }, (_, i) => 'm' + i);
const page = (list, next) => res({ data: { fetch__SlideThread: { as_ig_direct_thread: { thread_id: '42', slide_messages: {
  edges: list.map(([id, author]) => ({ node: { message_id: id, sender: { igid: author, user_dict: { username: 'u' + author } } } })),
  page_info: { has_next_page: !!next, end_cursor: next } } } } } });

test('le scan suit toutes les pages et ne garde que mes messages, du plus ancien au plus récent', async () => {
  const c = load(async (_, o) => vars(o).after ? page([['c', '1'], ['d', '2']]) : page([['a', '1'], ['b', '2']], 'next'));
  const r = await c.scan();
  assert.deepEqual(r.mine.map(m => m.id), ['c', 'a']);
  assert.equal(r.totalScanned, 4); assert.equal(r.incomplete, false); assert.ok(r.ids.has('42'));
});

test('une page illisible au milieu donne un scan marqué incomplet', async () => {
  const c = load(async (_, o) => vars(o).after ? res('boum', 500) : page([['a', '1']], 'next'));
  assert.equal((await c.scan()).incomplete, true);
});

test('un curseur qui boucle ne bloque pas le scan', async () => {
  const c = load(async () => page([['a', '1']], 'same'));
  assert.equal((await c.scan()).incomplete, true);
});

test('un fil refusé dès la première page n\'est pas lu plus loin', async () => {
  let calls = 0; const c = load(async () => { calls++; return page([['a', '1']], 'next'); });
  assert.equal((await c.scan(() => false)).valid, false); assert.equal(calls, 1);
});

test('Stop : aucune requête ensuite, et les messages en vol restent à faire', async () => {
  const task = { abort: new AbortController() }; let calls = 0;
  const c = load(async (_, o) => {
    if (++calls <= 3) return ok();
    if (calls === 4) setTimeout(() => { task.stopped = true; task.abort.abort(); }, 20);
    return new Promise((_, no) => { const cut = () => no(new DOMException('x', 'AbortError')); if (o.signal.aborted) cut(); else o.signal.addEventListener('abort', cut); });
  });
  await assert.rejects(c.clean(ids(20), task), { stop: true });
  const at = calls; await new Promise(r => setTimeout(r, 20));
  assert.equal(calls, at); assert.equal(c.state().removed, 3); assert.equal(c.state().left.length, 17);
});

test('les paliers de pause sont 30 s, 60 s, 2 min, 5 min', () => {
  assert.match(source, /RATE_LIMIT_PAUSE_MS = \[30000, 60000, 120000, 300000\]/);
});

test('429 : une seule pause pour toutes les requêtes, puis reprise seule avec moitié moins de parallèle', async () => {
  const log = [], screen = []; let limited = true, active = 0, peak = 0;
  const c = load(async (_, o) => {
    log.push(Date.now()); if (limited) { setTimeout(() => { limited = false; }, 5); return res({}, 429); }
    peak = Math.max(peak, ++active); await new Promise(r => setTimeout(r, 2)); active--; return ok();
  }, screen);
  await c.clean(ids(40)); const s = c.state();
  assert.equal(s.removed, 40); assert.equal(s.failed + s.unsure + s.left.length, 0);
  assert.equal(log.length, 48); assert.ok(log[8] - log[7] >= 38, `pause de ${log[8] - log[7]} ms`); assert.ok(peak <= 4, `parallèle ${peak}`);
  assert.ok(screen.some(a => a[0] === 'paused' && /resuming in \d+s \(4 parallel\) · pause 1\/4/.test(a[2])));
});

test('429 : un Retry-After plus long que le palier est respecté', async () => {
  const log = []; const c = load(async () => { log.push(Date.now()); return log.length === 1 ? res({}, 429, { 'retry-after': '1' }) : ok(); });
  await c.clean(['a']); assert.equal(c.state().removed, 1); assert.ok(log[1] - log[0] >= 1000);
});

test('429 : arrêt après 4 pauses, rien n\'est perdu, la reprise finit le travail', async () => {
  let limited = true; const sent = [], screen = [];
  const c = load(async (_, o) => { if (limited) return res({}, 429); sent.push(vars(o).message_id); return ok(); }, screen);
  await assert.rejects(c.clean(ids(9)), { is429: true });
  assert.ok(screen.some(a => /\(2 parallel\) · pause 4\/4/.test(a[2]))); assert.deepEqual(c.state().left.sort(), ids(9));
  limited = false; await c.resume();
  assert.deepEqual(sent.sort(), ids(9)); assert.equal(c.state().removed, 9); assert.equal(c.state().left.length, 0);
});

test('Stop pendant une pause : aucune requête ensuite, la liste reste exacte', async () => {
  const task = { abort: new AbortController() }; let calls = 0;
  const c = load(async () => { calls++; return res({}, 429, { 'retry-after': '60' }); });
  setTimeout(() => { task.stopped = true; task.abort.abort(); }, 60);
  await assert.rejects(c.clean(ids(20), task), { stop: true });
  assert.equal(calls, 8); assert.equal(c.state().left.length, 20); assert.ok(c.state().cooldownUntil > Date.now() + 50000);
});

test('réseau coupé ou serveur en erreur : les messages restent à faire, aucun faux échec', async () => {
  for (const reply of [async () => { throw new TypeError('offline'); }, async () => res('<html>', 500)]) {
    const c = load(reply); await assert.rejects(c.clean(ids(50)), { isNet: true });
    assert.equal(c.state().failed, 0); assert.equal(c.state().left.length, 50);
  }
});

test('un message en erreur est réessayé une fois puis compté en échec, sans bloquer les autres', async () => {
  const tries = {}; const c = load(async (_, o) => { const id = vars(o).message_id; tries[id] = (tries[id] || 0) + 1; return id === 'm2' ? res('x', 500) : ok(); });
  await c.clean(ids(12)); const s = c.state();
  assert.equal(tries.m2, 2); assert.equal(s.removed, 11); assert.equal(s.failed, 1); assert.equal(s.left.length, 0);
});

test('session refusée (401) : arrêt', async () => {
  const c = load(async () => res({}, 401)); await assert.rejects(c.clean(ids(5)), { isAuth: true }); assert.equal(c.state().left.length, 5);
});
