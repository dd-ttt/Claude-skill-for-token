// node --test dashboard/server.test.mjs — segnali che muovono l’Ufficio virtuale, con agenti simulati (nessun token)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
const freePort = () => new Promise((ok) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

async function office(t, { args = ['--demo'], env = {} } = {}) {
  const port = await freePort(); const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [SERVER, ...args], { env: { ...process.env, ALLOWED_HOSTS: '', ...env, PORT: String(port), DEMO_SPEED: '40' } });
  t.after(() => child.kill());
  await new Promise((ok, ko) => { child.stdout.once('data', ok); child.once('exit', () => ko(new Error('server non partito'))); });
  const post = (url, data, headers = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...headers }, body: JSON.stringify(data) });
  // manda un messaggio (o la richiesta req) e raccoglie gli eventi fino alla fine del turno
  async function turn(role, text, during, req = { url: '/api/send', data: { role, text } }) {
    const ctl = new AbortController(); const rd = (await fetch(base + '/events', { signal: ctl.signal })).body.getReader(); const dec = new TextDecoder();
    const got = { status: { capo: [], scout: [], dev: [], qa: [] }, logs: [], roles: {} }; let buf = '', turns;
    for (;;) {
      const { value, done } = await rd.read(); if (done) throw new Error('connessione chiusa'); buf += dec.decode(value, { stream: true });
      for (let k; (k = buf.indexOf('\n\n')) >= 0; buf = buf.slice(k + 2)) {
        const [, ev, json] = /event: (\w+)\ndata: (.*)/.exec(buf.slice(0, k)) || []; if (!ev) continue; const d = JSON.parse(json);
        if (ev === 'snapshot') { turns = d.roles[role].turns; const r = await post(req.url, req.data); assert.equal(r.status, 200); during?.({ post }); }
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

test('riconosce le domande vere e ignora quelle citate', () => {
  const src = readFileSync(SERVER, 'utf8');
  const isQuestion = new Function(src.slice(src.indexOf('function isQuestion'), src.indexOf('// Il risultato di un sotto-agente')) + 'return isQuestion;')();
  for (const s of ['Piano pronto.\n\nConfermi di procedere così?', 'Fatto. **Vuoi che lo unisca?**', '1. Autorizzi `node`? Se sì, lo lancia il QA.\n2. Dimmi se vuoi la modifica.', 'Confermi? Non parto finché non rispondi.', 'Attendo la tua conferma.',
    'Ci sono tre strade. Quale preferisci?\n1. SQLite\n2. JSON\n3. Un file di testo', 'Dimmi se vuoi la modifica.', 'Ho due dubbi: dimmi se serve il login e quale lingua usare.', 'Aspetto il tuo ok prima di partire.']) assert.equal(isQuestion(s), true, s);
  for (const s of ['Ecco il risultato.', 'La stringa "perché?" è gestita.\nFine.', 'Ho usato `a ? b : c` nel codice.', '```js\nconst x = ok?\n```\nFatto.', '', 'Finito, 6 test passati. Se vuoi altre modifiche, fammi sapere.']) assert.equal(isQuestion(s), false, s);
});

test('il rapporto di un sotto-agente arriva pulito e il codice tiene i rientri', () => {
  const src = readFileSync(SERVER, 'utf8');
  const cleanReport = new Function(src.slice(src.indexOf('function cleanReport'), src.indexOf('// ---------- avvio di claude')) + 'return cleanReport;')();
  const report = '[DEV]: Fatto.\n\n```js\nfunction f() {\n  return 1;\n}\n```';
  const framed = `  <tools-used-before-summary>Bash</tools-used-before-summary>\n  \n[Subagent hand-back] Nota tecnica. The report follows:\n${report.replace(/^/gm, '  ')}\nagentId: x1\n<usage>9</usage>`;
  assert.equal(cleanReport(framed), report); assert.equal(cleanReport(report), report);
});

test('un errore o un «Ferma» vecchio non resta addosso a chi lavora per il Capo', async (t) => {
  const o = await office(t); assert.equal((await o.turn('scout', 'errore')).roles.scout.failed, true);
  const r = await o.turn('capo', 'sì, procedi'); assert.equal(r.roles.scout.failed, false); assert.equal(r.roles.scout.status, 'idle');
});

test('limiti: accetta «95%» e la virgola, e un valore sbagliato non tocca quello buono', async (t) => {
  const o = await office(t); const limits = async (day) => (await o.post('/api/limits', { day })).status;
  const now = async () => { const ctl = new AbortController(); const rd = (await fetch(o.base + '/events', { signal: ctl.signal })).body.getReader(); let b = ''; while (!/\n\n/.test(b.replace(/^retry.*\n/, ''))) b += new TextDecoder().decode((await rd.read()).value); ctl.abort(); return JSON.parse(/data: (.*)/.exec(b)[1]); };
  assert.equal(await limits('95%'), 200); assert.equal((await now()).mode, 'CRITICA');
  assert.equal(await limits('tanto'), 409); const s = await now(); assert.equal(s.mode, 'CRITICA'); assert.equal(s.limits.manual.day, 95);
  assert.equal(await limits('22,5'), 200); assert.equal((await now()).limits.manual.day, 22.5);
});

test('richieste storte: risposta chiara e server vivo', async (t) => {
  const o = await office(t);
  assert.equal((await o.post('/api/send', null)).status, 400); assert.equal((await o.post('/api/send', { role: 'scout', text: { toString: 1 } })).status, 500);
  const big = await o.post('/api/send', { role: 'scout', text: 'à'.repeat(120_000) }); assert.equal(big.status, 413); assert.match((await big.json()).error, /troppo lungo/);
  assert.equal((await fetch(o.base)).status, 200);
});

test('«Nuova»: se l’handoff non riesce la conversazione resta, il secondo clic riparte da zero', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ufficio-')); t.after(() => rmSync(dir, { recursive: true }));
  const bin = path.join(dir, 'claude'); // finto claude: risponde, ma cade quando gli si chiede l’handoff
  writeFileSync(bin, `#!${process.execPath}\nlet p='';process.stdin.on('data',(d)=>p+=d).on('end',()=>{const bad=/SOLO l'handoff/.test(p);const o=(x)=>console.log(JSON.stringify(x));o({type:'system',subtype:'init',session_id:'22222222-2222-4222-8222-222222222222'});o({type:'assistant',message:{id:'m',content:[{type:'text',text:bad?'Limite raggiunto':'Ciao.'}]}});process.exitCode=bad?1:0;});\n`, { mode: 0o755 });
  const o = await office(t, { args: [], env: { CLAUDE_BIN: bin } });
  assert.ok((await o.turn('dev', 'ciao')).roles.dev.sessionId);
  const bad = await o.turn('dev', '', null, { url: '/api/new', data: { role: 'dev', handoff: true } });
  assert.ok(bad.roles.dev.sessionId); assert.equal(bad.roles.dev.failed, true);
  assert.equal((await o.post('/api/new', { role: 'dev', handoff: true })).status, 200);
  const again = await o.turn('dev', 'ciao'); assert.equal(again.roles.dev.turns, 1); assert.ok(again.roles.dev.sessionId);
});

test('un handoff già scritto non si perde se il primo messaggio fallisce', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ufficio-')); t.after(() => rmSync(dir, { recursive: true }));
  const bin = path.join(dir, 'claude'); // finto claude: «cade» muore subito, altrimenti dice se ha ricevuto l’handoff
  writeFileSync(bin, `#!${process.execPath}\nlet p='';process.stdin.on('data',(d)=>p+=d).on('end',()=>{if(/cade/.test(p)){process.exitCode=1;return;}const o=(x)=>console.log(JSON.stringify(x));o({type:'system',subtype:'init',session_id:'22222222-2222-4222-8222-222222222222'});o({type:'assistant',message:{id:'m',content:[{type:'text',text:/SOLO l'handoff/.test(p)?'Obiettivo: X.':/Obiettivo: X/.test(p)?'Ricordo.':'Ciao.'}]}});});\n`, { mode: 0o755 });
  const o = await office(t, { args: [], env: { CLAUDE_BIN: bin } }); const again = { url: '/api/new', data: { role: 'dev', handoff: true } };
  await o.turn('dev', 'ciao'); await o.turn('dev', '', null, again);
  assert.equal((await o.turn('dev', 'cade')).roles.dev.failed, true);
  assert.equal((await o.post(again.url, again.data)).status, 200);
  assert.ok((await o.turn('dev', 'ciao')).logs.some((l) => l.text === 'Ricordo.'));
});
