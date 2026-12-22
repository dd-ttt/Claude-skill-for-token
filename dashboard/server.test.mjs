// node --test dashboard/server.test.mjs — segnali che muovono l’Ufficio virtuale, con agenti simulati (nessun token)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
const freePort = () => new Promise((ok) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

async function office(t, { args = ['--demo'], env = {} } = {}) {
  const port = await freePort(); const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [SERVER, ...args], { env: { ...process.env, ALLOWED_HOSTS: '', ...env, PORT: String(port), DEMO_SPEED: '40' } });
  t.after(() => child.kill());
  await new Promise((ok, ko) => { child.stdout.once('data', ok); child.once('exit', () => ko(new Error('server non partito'))); });
  const post = (url, data, headers = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...headers }, body: JSON.stringify(data) });
  // manda un messaggio e raccoglie gli eventi fino alla fine del turno
  async function turn(role, text, during) {
    const ctl = new AbortController(); const rd = (await fetch(base + '/events', { signal: ctl.signal })).body.getReader(); const dec = new TextDecoder();
    const got = { status: { capo: [], scout: [], dev: [], qa: [] }, logs: [], roles: {} }; let buf = '', turns;
    for (;;) {
      const { value, done } = await rd.read(); if (done) throw new Error('connessione chiusa'); buf += dec.decode(value, { stream: true });
      for (let k; (k = buf.indexOf('\n\n')) >= 0; buf = buf.slice(k + 2)) {
        const [, ev, json] = /event: (\w+)\ndata: (.*)/.exec(buf.slice(0, k)) || []; if (!ev) continue; const d = JSON.parse(json);
        if (ev === 'snapshot') { turns = d.roles[role].turns; const r = await post('/api/send', { role, text }); assert.equal(r.status, 200); during?.({ post }); }
        if (ev === 'log') got.logs.push({ role: d.role, ...d.entry });
        if (ev === 'role') { got.roles[d.id] = d; const s = got.status[d.id]; const v = d.status + (d.tool ? ':' + d.tool.name : ''); if (s.at(-1) !== v) s.push(v); if (d.id === role && d.turns > turns && !d.busy) { ctl.abort(); return got; } }
      }
    }
  }
  return { base, post, turn };
}

test('il piano finisce con una domanda e la risposta la spegne', async (t) => {
  const o = await office(t); const a = await o.turn('capo', 'Voglio una funzione');
  assert.equal(a.roles.capo.asks, true); assert.equal(a.roles.capo.failed, false);
  const b = await o.turn('capo', 'Sì, procedi'); assert.equal(b.roles.capo.asks, false);
  const steps = b.logs.filter((l) => l.role === 'capo' && l.kind.startsWith('handoff')).map((l) => (l.to ? '>' + l.to : '<' + l.from));
  assert.deepEqual(steps, ['>scout', '<scout', '>dev', '<dev', '>qa', '<qa', '>dev', '<dev', '>qa', '<qa']); // ogni risultato una volta sola
});

test('i sotto-agenti mostrano gli strumenti anche senza streaming e il Capo aspetta', async (t) => {
  const o = await office(t); const r = await o.turn('capo', 'tutti insieme');
  assert.ok(r.status.scout.includes('usa strumenti:Grep')); assert.ok(r.status.dev.includes('usa strumenti:Edit')); assert.ok(r.status.qa.includes('usa strumenti:Bash'));
  assert.ok(r.status.capo.includes('delega'));
  for (const id of ['capo', 'scout', 'dev', 'qa']) { assert.equal(r.roles[id].status, 'idle'); assert.equal(r.roles[id].tool, null); }
});

test('permesso negato, processo caduto e Ferma sono distinti', async (t) => {
  const o = await office(t);
  const p = await o.turn('capo', 'permesso'); assert.ok(p.logs.some((l) => l.role === 'qa' && l.kind === 'blocked' && /npm test/.test(l.text)));
  const e = await o.turn('capo', 'errore'); assert.equal(e.roles.capo.failed, true); assert.ok(e.logs.some((l) => l.kind === 'error'));
  const s = await o.turn('capo', 'sì, procedi', ({ post }) => setTimeout(() => post('/api/stop', { role: 'capo' }), 150));
  assert.equal(s.roles.capo.failed, false); assert.ok(s.logs.some((l) => l.kind === 'sys' && l.text === 'Fermato.'));
});

test('claude inesistente: errore leggibile e server vivo', async (t) => {
  const o = await office(t, { args: [], env: { CLAUDE_BIN: '/non/esiste/claude' } });
  const r = await o.turn('scout', 'ciao'); assert.equal(r.roles.scout.failed, true); assert.equal(r.logs.filter((l) => l.kind === 'error').length, 1);
  assert.equal((await fetch(o.base)).status, 200);
});

test('altre origini e altri host restano fuori', async (t) => {
  const o = await office(t, { env: { ALLOWED_HOSTS: 'nuc.esempio.ts.net' } });
  assert.equal((await o.post('/api/limits', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await o.post('/api/limits', {}, { origin: 'https://nuc.esempio.ts.net' })).status, 200);
  const get = (host) => new Promise((ok) => http.get(o.base, { headers: { host } }, (res) => { res.resume(); ok(res.statusCode); }));
  assert.equal(await get('nuc.esempio.ts.net'), 200); assert.equal(await get('evil.example'), 403);
});

test('riconosce le domande vere e ignora quelle citate', async () => {
  const src = (await import('node:fs')).readFileSync(SERVER, 'utf8');
  const isQuestion = new Function(src.slice(src.indexOf('function isQuestion'), src.indexOf('// Il risultato di un sotto-agente')) + 'return isQuestion;')();
  for (const s of ['Piano pronto.\n\nConfermi di procedere così?', 'Fatto. **Vuoi che lo unisca?**', '1. Autorizzi `node`? Se sì, lo lancia il QA.\n2. Dimmi se vuoi la modifica.', 'Confermi? Non parto finché non rispondi.', 'Attendo la tua conferma.']) assert.equal(isQuestion(s), true, s);
  for (const s of ['Ecco il risultato.', 'La stringa "perché?" è gestita.\nFine.', 'Ho usato `a ? b : c` nel codice.', '```js\nconst x = ok?\n```\nFatto.', '']) assert.equal(isQuestion(s), false, s);
});

test('il rapporto di un sotto-agente arriva pulito e il codice tiene i rientri', async () => {
  const src = (await import('node:fs')).readFileSync(SERVER, 'utf8');
  const cleanReport = new Function(src.slice(src.indexOf('function cleanReport'), src.indexOf('// ---------- avvio di claude')) + 'return cleanReport;')();
  const report = '[DEV]: Fatto.\n\n```js\nfunction f() {\n  return 1;\n}\n```';
  const framed = `  <tools-used-before-summary>Bash</tools-used-before-summary>\n  \n[Subagent hand-back] Nota tecnica. The report follows:\n${report.replace(/^/gm, '  ')}\nagentId: x1\n<usage>9</usage>`;
  assert.equal(cleanReport(framed), report); assert.equal(cleanReport(report), report);
});
