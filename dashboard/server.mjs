// Ufficio agenti: dashboard locale per il team di mini-Claude.
// Zero dipendenze: Node >= 18. Avvio: node dashboard/server.mjs "C:\percorso\progetto"
// Prova senza consumare token (agenti simulati): node dashboard/server.mjs --demo
import http from 'node:http';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import readline from 'node:readline';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const cfgPath = path.join(DIR, 'config.json');
const CFG = { port: 4317, permissionMode: 'acceptEdits', allowedTools: [], warnTurns: 15, warnCacheRead: 150000,
  ...readConfig() };
function readConfig() {
  if (!existsSync(cfgPath)) return {};
  try { return JSON.parse(readFileSync(cfgPath, 'utf8')); } catch (e) { console.error(`${cfgPath} non è un JSON valido (controlla virgole e virgolette): ${e.message}`); process.exit(1); }
}
const PORT = Number(process.env.PORT || CFG.port);
const DEMO = process.argv.includes('--demo');
const WORKSPACE = path.resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) || process.cwd());
if (!existsSync(WORKSPACE) || !statSync(WORKSPACE).isDirectory()) { console.error(`Cartella non trovata: ${WORKSPACE}`); process.exit(1); }

const ROLES = {
  capo:  { agent: 'capo-progetto', label: 'CAPO',  defModel: (m) => (m === 'ALTA' ? 'opus' : 'sonnet') },
  scout: { agent: 'scout',         label: 'SCOUT', defModel: () => 'haiku' },
  dev:   { agent: 'dev',           label: 'DEV',   defModel: () => 'sonnet' },
  qa:    { agent: 'qa',            label: 'QA',    defModel: () => 'haiku' },
};
const BY_AGENT = { 'capo-progetto': 'capo', scout: 'scout', dev: 'dev', qa: 'qa' };
const MODELS = new Set(['auto', 'haiku', 'sonnet', 'opus']);
const UUID = /^[0-9a-f-]{36}$/i;
const SAFE_TOOL = /^[\w.:*() /-]+$/;
const MAX_LOG = 300;

// ---------- stato ----------
const state = { workspace: WORKSPACE, demo: DEMO, limits: { manual: { day: null, week: null }, auto: { fiveHour: null, sevenDay: null } }, mode: 'MEDIA', roles: {} };
for (const [id, r] of Object.entries(ROLES)) {
  state.roles[id] = { id, label: r.label, agent: r.agent, status: 'idle', model: r.defModel('MEDIA'), modelPick: 'auto',
    sessionId: null, turns: 0, warn: false, busy: false, asks: false, failed: false, tool: null,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, lastCacheRead: 0 }, costUsd: 0, log: [] };
}
const procs = {}; // role -> child process (canale diretto o team del Capo)

function computeMode() {
  const { manual, auto } = state.limits;
  const day = manual.day ?? auto.fiveHour, week = manual.week ?? auto.sevenDay;
  const vals = [day, week].filter((v) => typeof v === 'number' && !Number.isNaN(v));
  if (vals.some((v) => v > 80)) return 'CRITICA';
  if (vals.length < 2 || vals.some((v) => v >= 50)) return 'MEDIA'; // valori mancanti = MEDIA
  return 'ALTA';
}
function limitsPrefix() {
  const { manual, auto } = state.limits;
  const f = (v) => (typeof v === 'number' ? `${Math.round(v)}%` : '?%');
  return `[LIMITI -> Oggi: ${f(manual.day ?? auto.fiveHour)} usato | Settimana: ${f(manual.week ?? auto.sevenDay)} usato] [MODALITÀ: ${state.mode}]\n`;
}

// ---------- SSE ----------
const clients = new Set();
setInterval(() => { for (const c of clients) c.write('event: ping\ndata: 1\n\n'); }, 20_000).unref(); // tiene viva la connessione attraverso i proxy
function send(type, data) { const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); }
function pushRole(id) { const r = state.roles[id]; const { log, ...rest } = r; send('role', rest); }
function pushGlobal() { state.mode = computeMode(); send('global', { limits: state.limits, mode: state.mode, workspace: WORKSPACE, demo: DEMO }); }
const MAX_TEXT = 20_000;
const clip = (t) => (t.length <= MAX_TEXT ? t : `${t.slice(0, MAX_TEXT - 1000)}\n\n… testo tagliato: mancano ${t.length - MAX_TEXT} caratteri …\n\n${t.slice(-1000)}`); // la fine conta: di solito c'è la domanda
function log(id, kind, text, extra = {}) {
  const r = state.roles[id]; if (!r || !text) return;
  const entry = { t: Date.now(), kind, text: clip(String(text).trim()), ...extra };
  r.log.push(entry); if (r.log.length > MAX_LOG) r.log.shift();
  send('log', { role: id, entry });
}
// tool: { name, text } dello strumento in uso, null quando non ne usa
function setStatus(id, status, tool = null) {
  const r = state.roles[id]; if (!r || (r.status === status && r.tool?.text === tool?.text)) return;
  r.status = status; r.tool = tool; pushRole(id);
}

// Un turno che finisce con una domanda o una richiesta di conferma accende la bolla (?) nell'Ufficio virtuale.
// Codice e testo tra virgolette non contano: un "perché?" citato non è una domanda per Davide.
function isQuestion(text) {
  const lines = String(text || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ').replace(/"[^"\n]*"|«[^»\n]*»|“[^”\n]*”/g, ' ')
    .split('\n').map((l) => l.trim()).filter(Boolean);
  // le opzioni elencate sotto la domanda ne fanno parte: si guarda anche la frase che le introduce
  const plain = lines.filter((l) => !/^([-*•|>]\s|\|)|^\(?\w{1,2}[.):]\s/.test(l));
  if (plain.slice(-3).some((l) => /\?[\s*_)\]]*$/.test(l))) return true;
  // «se ti serve altro, fammi sapere» è un saluto, non una domanda
  const tail = lines.slice(-3).join('\n').slice(-400).replace(/[^.!?\n]*\b(fammi sapere|dimmi)\b[^.!?\n]*([.!\n]|$)/gi,
    (f) => (/\bse (vuoi|hai|trovi|serve|servono|ti (serve|servono)|qualcosa)\b.*\b(altr[oaie]|ulteriori|domande|dubbi|bisogno|problemi|modifiche|qualcosa|convince)\b|\bper (altre|ulteriori|qualsiasi|qualunque)\b/i.test(f) ? ' ' : f));
  return /\?(?=[\s*_)\]]|$)/.test(tail)
    || /\b(confermi|autorizzi|preferisci|posso procedere|vuoi che|dimmi (se|quale|quali|come|cosa|quando)|fammi sapere|(attendo|aspetto|(in )?attesa d(i|el|ella)|dammi|serve) ?(il |la |un |una |l['’])?(tuo |tua )?(conferma|risposta|ok|approvazione|via libera))\b/i.test(tail);
}
// Il risultato di un sotto-agente arriva avvolto in note tecniche di Claude Code: si tiene solo il rapporto.
// Dentro quella cornice ogni riga è rientrata di due spazi; fuori no, e lì i rientri sono del testo (codice, elenchi).
function cleanReport(txt) {
  const t = txt.replace(/^\s*<tools-used-before-summary>[\s\S]*?<\/tools-used-before-summary>\s*/, '').replace(/\n*agentId:[\s\S]*$/, '');
  const body = t.replace(/^\s*\[Subagent hand-back\][\s\S]*?The report follows:[ \t]*\n/, '');
  return (body === t ? body : body.replace(/^ {2}/gm, '')).trim();
}

// ---------- avvio di claude ----------
function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  if (process.platform !== 'win32') return 'claude';
  try {
    const hits = execFileSync('where', ['claude'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
    return hits.find((h) => h.toLowerCase().endsWith('.exe')) || hits.find((h) => h.toLowerCase().endsWith('.cmd')) || 'claude';
  } catch { return 'claude'; }
}
const CLAUDE = findClaude();
const NEEDS_SHELL = process.platform === 'win32' && !CLAUDE.toLowerCase().endsWith('.exe');
// Su Windows claude può girare dentro una shell: si ferma tutto l'albero, non solo la shell
function stopProc(child) {
  if (process.platform !== 'win32') { child.kill(); return; }
  execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, (err) => { if (err) child.kill(); });
}
const q = (a) => (NEEDS_SHELL && /[^\w.:\/=-]/.test(a) ? `"${a}"` : a); // gli argomenti sono già validati

function toolSummary(name, input = {}) {
  const v = input.file_path || input.pattern || input.command || input.url || input.query || input.path || input.description || '';
  return `${name}${v ? ': ' + String(v).slice(0, 160) : ''}`;
}

// config.json si rilegge a ogni messaggio, così una regola aggiunta vale subito. Non se sta nella cartella del progetto:
// lì gli agenti possono scrivere, e non devono potersi dare permessi da soli.
const CFG_OUTSIDE = ((rel) => rel.startsWith('..') || path.isAbsolute(rel))(path.relative(WORKSPACE, cfgPath));
function allowedTools() {
  if (CFG_OUTSIDE) try { CFG.allowedTools = JSON.parse(readFileSync(cfgPath, 'utf8')).allowedTools || []; } catch (e) { if (e.code !== 'ENOENT') console.error('config.json non letto, valgono le regole di prima:', e.message); }
  return [].concat(CFG.allowedTools || []).filter((t) => SAFE_TOOL.test(t) || (console.warn(`Regola ignorata (caratteri non ammessi): ${t}`), false));
}
const ruleFor = (b) => { const r = b?.name === 'Bash' ? `Bash(${String(b.input?.command || '').trim()})` : b?.name; return r && SAFE_TOOL.test(r) ? r : ''; };

function run(role, prompt, { onText } = {}) {
  const r = state.roles[role];
  const model = r.modelPick !== 'auto' ? r.modelPick : ROLES[role].defModel(state.mode);
  const args = ['-p', '--agent', ROLES[role].agent, '--model', model, '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--permission-mode', CFG.permissionMode];
  const tools = allowedTools();
  if (tools.length) args.push('--allowedTools', ...tools);
  if (r.sessionId && UUID.test(r.sessionId)) args.push('--resume', r.sessionId);

  const child = DEMO
    ? spawn(process.execPath, [path.join(DIR, 'demo-claude.mjs'), ...args], { cwd: WORKSPACE, windowsHide: true })
    : spawn(NEEDS_SHELL ? `"${CLAUDE}"` : CLAUDE, args.map(q), { cwd: WORKSPACE, shell: NEEDS_SHELL, windowsHide: true });
  procs[role] = child;
  r.busy = true; r.asks = false; r.failed = false; r.stopped = false; r.model = model; r.status = 'avvio'; r.tool = null; pushRole(role);
  child.stdin.on('error', () => {}); // se claude non parte, l'errore lo racconta child.on('error')
  child.stdin.end(prompt); // il testo passa da stdin: mai dalla riga di comando

  const toolToRole = new Map(); const seen = new Set(); const usageSeen = new Map(); const resultDone = new Set(); const touched = new Set([role]);
  const toolUses = new Map(); // id strumento -> descrizione, per raccontare quelli bloccati
  let lastText = ''; let stderr = ''; let spawnFailed = false;
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  child.on('error', (err) => { spawnFailed = true; log(role, 'error', `Impossibile avviare "${CLAUDE}": ${err.message}`); });

  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let e; try { e = JSON.parse(line); } catch { return; }
    try { handle(e); } catch (err) { console.error('Evento ignorato:', err.message); }
  });
  const curMsg = {};
  // lo stesso messaggio arriva più volte con usage crescente: si somma solo la differenza
  function addUsage(who, id, u) {
    if (!id || !u) return;
    const wr = state.roles[who]; const prev = usageSeen.get(id) || {};
    const cur = { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens };
    const next = { ...prev };
    for (const [k, v] of Object.entries(cur)) {
      if (typeof v !== 'number') continue;
      wr.tokens[k] += Math.max(0, v - (prev[k] || 0)); next[k] = Math.max(v, prev[k] || 0);
    }
    usageSeen.set(id, next);
    if (typeof cur.cacheRead === 'number' && cur.cacheRead > 0) wr.tokens.lastCacheRead = cur.cacheRead;
  }
  const pending = (sub) => [...toolToRole].some(([id, s]) => !resultDone.has(id) && (!sub || s === sub));
  function startTask(id, sub) { // un incarico nuovo cancella l'errore o il «Ferma» di prima
    toolToRole.set(id, sub); touched.add(sub); const sr = state.roles[sub];
    if (sr.status === 'idle') { sr.failed = false; sr.stopped = false; setStatus(sub, 'lavora'); }
  }
  function endTask(id, text, bad = false) { // il risultato può arrivare due volte (notifica e tool_result): vale la prima
    if (resultDone.has(id)) return; resultDone.add(id);
    const sub = toolToRole.get(id); const clean = cleanReport(text || '') || 'Fatto.';
    log(role, 'handoff-back', bad ? `Lavoro non riuscito: ${clean}` : clean, { from: sub }); log(sub, bad ? 'error' : 'done', clean);
    if (bad) state.roles[sub].failed = true;
    if (!pending(sub)) setStatus(sub, 'idle');
    if (!pending() && r.status === 'delega') setStatus(role, 'pensa');
  }
  function handle(e) {
    const who = e.parent_tool_use_id ? toolToRole.get(e.parent_tool_use_id) : role;
    if (!who) return;
    switch (e.type) {
      case 'system':
        if (e.subtype === 'init' && !e.parent_tool_use_id) { if (UUID.test(e.session_id || '')) r.sessionId = e.session_id; setStatus(role, 'lavora'); }
        if (e.subtype === 'task_started' && e.tool_use_id) {
          const sub = BY_AGENT[e.subagent_type]; if (sub) startTask(e.tool_use_id, sub);
        }
        if (e.subtype === 'task_notification' && toolToRole.has(e.tool_use_id)) endTask(e.tool_use_id, e.summary, e.status === 'failed');
        break;
      case 'rate_limit_event': {
        const w = e.rate_limit_info?.unifiedWindows || {};
        if (typeof w.five_hour?.utilization === 'number') state.limits.auto.fiveHour = w.five_hour.utilization * 100;
        if (typeof w.seven_day?.utilization === 'number') state.limits.auto.sevenDay = w.seven_day.utilization * 100;
        pushGlobal(); break;
      }
      case 'stream_event': {
        const ev = e.event || {};
        if (ev.type === 'message_start') { curMsg[who] = ev.message?.id; addUsage(who, ev.message?.id, ev.message?.usage); }
        else if (ev.type === 'message_delta') { addUsage(who, curMsg[who], ev.usage); pushRole(who); }
        else if (ev.type === 'message_stop') { if (who === role && pending()) setStatus(role, 'delega'); }
        else if (ev.type === 'content_block_start') {
          const t = ev.content_block?.type;
          setStatus(who, t === 'thinking' ? 'pensa' : t === 'tool_use' ? 'usa strumenti' : 'scrive');
        } else if (ev.type === 'content_block_delta') {
          const d = ev.delta || {};
          if (d.type === 'text_delta') send('delta', { role: who, kind: 'text', text: d.text });
          else if (d.type === 'thinking_delta' && d.thinking) send('delta', { role: who, kind: 'think', text: d.thinking });
        }
        break;
      }
      case 'assistant': {
        const m = e.message || {}; const wr = state.roles[who];
        if (m.model) wr.model = m.model.replace(/^claude-/, '');
        addUsage(who, m.id, m.usage);
        for (const b of m.content || []) {
          const key = `${m.id}|${b.id || b.type + (b.text || b.thinking || '').slice(0, 80)}`;
          if (seen.has(key)) continue; seen.add(key);
          // i sotto-agenti non mandano stream_event: il loro stato si ricava dai messaggi interi
          if (who !== role && b.type !== 'tool_use') setStatus(who, b.type === 'thinking' ? 'pensa' : 'scrive');
          if (b.type === 'text') { log(who, 'say', b.text); if (who === role) lastText = b.text; }
          else if (b.type === 'thinking' && b.thinking) log(who, 'think', b.thinking);
          else if (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')) {
            const sub = BY_AGENT[b.input?.subagent_type];
            if (sub) {
              startTask(b.id, sub);
              const sr = state.roles[sub]; sr.model = b.input?.model || ROLES[sub].defModel(state.mode);
              log(who, 'handoff-out', b.input?.description || b.input?.prompt, { to: sub });
              log(sub, 'handoff-in', b.input?.prompt, { from: who }); setStatus(who, 'delega');
            } else useTool(who, b);
          } else if (b.type === 'tool_use') useTool(who, b);
        }
        pushRole(who); break;
      }
      case 'user': {
        for (const b of Array.isArray(e.message?.content) ? e.message.content : []) {
          if (b.type !== 'tool_result') continue;
          const txt = Array.isArray(b.content) ? b.content.map((c) => c.text || '').join('\n') : String(b.content || '');
          if (!e.parent_tool_use_id && toolToRole.has(b.tool_use_id)) { if (!/^Async agent launched/i.test(txt)) endTask(b.tool_use_id, txt, !!b.is_error); continue; }
          const use = toolUses.get(b.tool_use_id);
          const meta = (e.tool_result_meta || []).find((m) => m.id === b.tool_use_id);
          if (b.is_error && (meta?.permission_decision?.decision === 'reject' || /requires? approval|haven't granted/i.test(txt)))
            log(who, 'blocked', `${use?.text || 'Strumento'}\nManca il permesso. In dashboard/config.json aggiungi ad allowedTools ${use?.rule ? `"${use.rule}"` : 'una regola per questo comando'}, poi ${CFG_OUTSIDE ? 'riprova' : 'riavvia la dashboard'}.`);
          if (state.roles[who].status !== 'idle') setStatus(who, who === role && pending() ? 'delega' : 'pensa');
        }
        break;
      }
      case 'result':
        if (!e.parent_tool_use_id) { r.costUsd += e.total_cost_usd || 0; if (pending()) setStatus(role, 'delega'); }
        break;
    }
  }

  function useTool(who, b) {
    const text = toolSummary(b.name, b.input); toolUses.set(b.id, { text, rule: ruleFor(b) });
    log(who, 'tool', text); setStatus(who, 'usa strumenti', { name: b.name, text });
  }

  child.on('close', (code) => {
    delete procs[role]; r.busy = false; r.turns += 1;
    r.warn = r.turns >= CFG.warnTurns || r.tokens.lastCacheRead >= CFG.warnCacheRead;
    r.asks = !onText && code === 0 && isQuestion(lastText);
    r.failed = !r.stopped && code !== 0;
    if (r.stopped) log(role, 'sys', 'Fermato.');
    else if (r.failed && !spawnFailed) log(role, 'error', `claude è terminato con codice ${code}. ${stderr.trim().split('\n').slice(-3).join(' ')}`);
    for (const id of touched) { state.roles[id].status = 'idle'; state.roles[id].tool = null; pushRole(id); }
    if (!onText && code === 0) r.pendingHandoff = null; // l'handoff si butta solo quando un turno è andato a buon fine
    if (onText) onText(code === 0 && !r.stopped ? lastText.trim() : '');
  });
}

// ---------- azioni ----------
function sendTo(role, text, { raw = false } = {}) {
  const r = state.roles[role];
  if (r.busy) return 'Questo ruolo sta già lavorando.';
  if (role !== 'capo' && procs.capo) return 'Il team del Capo sta lavorando: aspetta che finisca.';
  if (role === 'capo' && Object.keys(procs).length) return 'Un altro ruolo sta lavorando: aspetta che finisca.';
  let prompt = raw ? text : limitsPrefix() + text;
  if (r.pendingHandoff) { prompt = `Handoff dalla sessione precedente:\n${r.pendingHandoff}\n\n${prompt}`; }
  r.skipHandoff = false;
  log(role, 'me', text);
  run(role, prompt);
  return null;
}
function newSession(role, withHandoff) {
  const r = state.roles[role];
  if (r.busy) return 'Questo ruolo sta lavorando.';
  const reset = (handoff) => {
    r.sessionId = null; r.turns = 0; r.warn = false; r.asks = false; r.failed = false; r.tokens.lastCacheRead = 0; r.pendingHandoff = handoff || null; r.skipHandoff = false;
    log(role, 'sys', handoff ? 'Nuova sessione: il prossimo messaggio partirà con l\'handoff.' : 'Nuova sessione vuota.'); pushRole(role);
  };
  if (withHandoff && !r.sessionId && r.pendingHandoff && !r.skipHandoff) {
    r.skipHandoff = true;
    log(role, 'sys', 'L\'handoff è già pronto: scrivi il prossimo messaggio, oppure premi di nuovo «Nuova» per ripartire da zero.'); return null;
  }
  if (!withHandoff || !r.sessionId || r.skipHandoff) { reset(null); return null; }
  const asked = r.asks;
  log(role, 'sys', 'Preparo l\'handoff di 5 righe…');
  run(role, 'Scrivi SOLO l\'handoff di 5 righe per continuare in una sessione nuova: obiettivo, fatto, file/branch, prossimo passo, vincoli. Niente altro.', { onText: (t) => {
    if (t) return reset(t);
    r.asks = asked; r.skipHandoff = !r.stopped; // se è caduto da solo, il secondo «Nuova» riparte da zero: altrimenti non se ne uscirebbe
    log(role, 'sys', `Handoff non riuscito: la sessione di prima resta aperta.${r.stopped ? '' : ' Premi di nuovo «Nuova» per ripartire da zero.'}`); pushRole(role);
  } });
  return null;
}

// ---------- HTTP ----------
const INDEX = path.join(DIR, 'index.html');
function body(req) {
  return new Promise((ok, ko) => { let b = '', big = false; req.setEncoding('utf8');
    req.on('data', (d) => { if (!big) b += d; if (b.length > 100_000) { big = true; b = ''; } }); // si legge fino in fondo, se no il browser non riceve la risposta
    req.on('end', () => { if (big) return ko(Object.assign(new Error('Messaggio troppo lungo (massimo 100.000 caratteri).'), { status: 413 }));
      try { const v = JSON.parse(b || '{}'); if (!v || typeof v !== 'object') throw new Error('non è un oggetto'); ok(v); } catch (e) { ko(e); } }); });
}
// Host extra (es. Tailscale serve): ALLOWED_HOSTS=nome.tailnet.ts.net,altro:8443 oppure "allowedHosts" in config.json.
// Tutti gli altri host restano rifiutati (protezione contro DNS rebinding e CSRF).
const EXTRA_HOSTS = [...(CFG.allowedHosts || []), ...String(process.env.ALLOWED_HOSTS || '').split(',')]
  .map((h) => String(h).trim().toLowerCase()).filter((h) => /^[a-z0-9.-]+(:\d{1,5})?$/.test(h));
const allowedHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`,
  ...EXTRA_HOSTS.flatMap((h) => (h.includes(':') ? [h] : [h, `${h}:443`, `${h}:80`]))]);
const allowedOrigins = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`,
  ...EXTRA_HOSTS.flatMap((h) => [`https://${h}`, `http://${h}`])]);

async function route(req, res) {
  const host = (req.headers.host || '').toLowerCase();
  if (!allowedHosts.has(host)) { res.writeHead(403).end(); return; } // contro DNS rebinding
  if (req.method === 'GET' && req.url === '/') { const html = readFileSync(INDEX); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }).end(html); return; }
  if (req.method === 'GET' && req.url === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(`retry: 2000\nevent: snapshot\ndata: ${JSON.stringify({ ...state, mode: computeMode() })}\n\nevent: ping\ndata: 1\n\n`);
    clients.add(res); req.on('close', () => clients.delete(res)); return;
  }
  if (req.method === 'POST' && req.url.startsWith('/api/')) {
    if (!allowedOrigins.has(req.headers.origin || '') || !(req.headers['content-type'] || '').startsWith('application/json')) { res.writeHead(403).end(); return; }
    let b; try { b = await body(req); } catch (e) { res.writeHead(e.status || 400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: e.status ? e.message : 'Richiesta non valida.' })); return; }
    const role = b.role; const okRole = Object.hasOwn(ROLES, role || '');
    let err = null;
    switch (req.url) {
      case '/api/send': err = !okRole || !String(b.text || '').trim() ? 'Richiesta non valida.' : sendTo(role, String(b.text)); break;
      case '/api/model': if (!okRole || !MODELS.has(b.model)) err = 'Modello non valido.'; else { state.roles[role].modelPick = b.model; pushRole(role); } break;
      case '/api/stop': if (!okRole) err = 'Ruolo non valido.'; else if (procs[role]) { state.roles[role].stopped = true; stopProc(procs[role]); } break;
      case '/api/new': err = !okRole ? 'Ruolo non valido.' : newSession(role, !!b.handoff); break;
      case '/api/limits': {
        const n = (v) => { const t = String(v ?? '').replace('%', '').replace(',', '.').trim(); return t === '' ? null : Math.min(100, Math.max(0, Number(t))); };
        const manual = { day: n(b.day), week: n(b.week) };
        if (Object.values(manual).some(Number.isNaN)) { err = 'Valori non validi: scrivi un numero da 0 a 100.'; break; }
        state.limits.manual = manual; pushGlobal(); break;
      }
      default: res.writeHead(404).end(); return;
    }
    res.writeHead(err ? 409 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(err ? { error: err } : { ok: true }));
    return;
  }
  res.writeHead(404).end();
}
http.createServer((req, res) => route(req, res).catch((err) => { // una richiesta storta non deve spegnere l'ufficio
  console.error('Richiesta non riuscita:', err.message);
  if (res.headersSent) res.destroy(); else res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Errore del server: riprova.' }));
})).on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `La porta ${PORT} è già in uso: forse la dashboard è già accesa (http://127.0.0.1:${PORT}). Per la demo usa un'altra porta: PORT=4318.` : err.message); process.exit(1);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Ufficio agenti: http://127.0.0.1:${PORT}  (progetto: ${WORKSPACE}, claude: ${DEMO ? 'DEMO, agenti simulati' : CLAUDE})`);
  if (EXTRA_HOSTS.length) console.log(`Host extra ammessi: ${EXTRA_HOSTS.join(', ')}`);
});
