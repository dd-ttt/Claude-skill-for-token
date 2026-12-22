// Finto `claude` per la modalità --demo: stessi eventi stream-json di quello vero, zero token.
// Le forme degli eventi sono copiate da una sessione reale di Claude Code 2.1.352.
// Prova a scrivere al Capo: un'idea qualsiasi (piano + domanda), «sì, procedi» (giro completo),
// «tutti insieme» (in parallelo), «permesso» (strumento bloccato), «errore» (processo che cade).
import { randomUUID } from 'node:crypto';

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv[i + 1]; };
const SPEED = Number(process.env.DEMO_SPEED || 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms / SPEED));
const session_id = opt('--resume') || randomUUID();
const FULL = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };
const AGENT_MODEL = { scout: 'haiku', dev: 'sonnet', qa: 'haiku' };
const me = opt('--agent') || 'capo-progetto';
const myModel = FULL[opt('--model')] || FULL.haiku;
let n = 0;
const uid = (p) => `${p}_demo_${process.pid}_${++n}`;
const out = (o) => process.stdout.write(JSON.stringify({ ...o, session_id }) + '\n');
const usage = (o = 40) => ({ input_tokens: 4, output_tokens: o, cache_read_input_tokens: 9000 + n * 40, cache_creation_input_tokens: 600 });
const stream = (event) => out({ type: 'stream_event', event, parent_tool_use_id: null });

// ---- sessione principale (con streaming) ----
async function block(id, model, index, b, deltas) {
  const start = b.type === 'text' ? { type: 'text', text: '' } : b.type === 'thinking' ? { type: 'thinking', thinking: '' } : { ...b, input: {} };
  stream({ type: 'content_block_start', index, content_block: start });
  for (const d of deltas) { stream({ type: 'content_block_delta', index, delta: d }); await sleep(45); }
  out({ type: 'assistant', message: { id, model, role: 'assistant', content: [b], usage: usage(1) }, parent_tool_use_id: null });
  stream({ type: 'content_block_stop', index });
}
async function turn({ think = 900, text, tools = [] }) {
  const id = uid('msg'); let i = 0;
  stream({ type: 'message_start', message: { id, model: myModel, role: 'assistant', content: [], usage: usage(1) } });
  if (think) { stream({ type: 'content_block_start', index: i, content_block: { type: 'thinking', thinking: '' } }); await sleep(think); stream({ type: 'content_block_stop', index: i++ }); }
  if (text) await block(id, myModel, i++, { type: 'text', text }, (text.match(/[\s\S]{1,14}/g) || []).map((t) => ({ type: 'text_delta', text: t })));
  for (const t of tools) await block(id, myModel, i++, { type: 'tool_use', id: t.id, name: t.name, input: t.input }, []);
  stream({ type: 'message_delta', delta: { stop_reason: tools.length ? 'tool_use' : 'end_turn' }, usage: usage(40 + (text || '').length) });
  stream({ type: 'message_stop' });
}
async function myTools(list) {
  for (const [name, input, ms = 900] of list) {
    const id = uid('toolu'); await turn({ think: 500, tools: [{ id, name, input }] }); await sleep(ms);
    out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, parent_tool_use_id: null });
  }
}

// ---- sotto-agente (niente streaming, come nella realtà) ----
const delegate = (who, description, prompt) => ({ id: uid('toolu'), name: 'Agent', input: { subagent_type: who, description, prompt } });
async function work(task, steps, report, background = false) {
  const who = task.input.subagent_type; const parent_tool_use_id = task.id; const model = FULL[AGENT_MODEL[who]];
  const say = (content) => out({ type: 'assistant', message: { id: uid('msg'), model, role: 'assistant', content: [content], usage: usage(60) }, parent_tool_use_id });
  out({ type: 'system', subtype: 'task_started', tool_use_id: task.id, subagent_type: who, description: task.input.description, is_backgrounded: background });
  if (background) out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: task.id, content: [{ type: 'text', text: 'Async agent launched successfully.' }] }] }, parent_tool_use_id: null });
  await sleep(1300);
  for (const [name, input, ms = 1500, denied = false] of steps) {
    const id = uid('toolu'); say({ type: 'tool_use', id, name, input }); await sleep(denied ? 400 : ms);
    out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: denied, content: denied ? 'This Bash command requires approval' : 'ok' }] },
      parent_tool_use_id, ...(denied && { tool_result_meta: [{ id, permission_decision: { decision: 'reject', source: 'config' } }] }) });
    await sleep(700);
  }
  say({ type: 'text', text: report });
  out({ type: 'system', subtype: 'task_notification', tool_use_id: task.id, status: 'completed', summary: report });
  if (!background) out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: task.id, content: [{ type: 'text', text: report }] }] }, parent_tool_use_id: null });
}
async function sequence(list) {
  for (const [intro, who, desc, prompt, steps, report] of list) {
    const task = delegate(who, desc, prompt); await turn({ text: intro, tools: [task] }); await work(task, steps, report);
  }
}

const SCOUT = [['Glob', { pattern: 'src/**/*.js' }], ['Grep', { pattern: 'export function' }], ['Read', { file_path: 'src/saluta.js' }]];
const DEV = [['Read', { file_path: 'src/saluta.js' }, 1000], ['Edit', { file_path: 'src/saluta.js' }, 2200], ['Write', { file_path: 'test/saluta.test.js' }, 1800]];
const QA = [['Read', { file_path: 'src/saluta.js' }, 1100], ['Bash', { command: 'npm test' }, 2300]];

async function capo(text) {
  if (/insieme|parallel|tutti/i.test(text)) {
    const tasks = [delegate('scout', 'Cerca i file da toccare', 'Trova i moduli coinvolti.'), delegate('dev', 'Prepara la struttura', 'Crea lo scheletro del modulo.'), delegate('qa', 'Scrivi la lista dei controlli', 'Elenca cosa verificare.')];
    await turn({ text: '[CAPO]: Tre lavori indipendenti: li faccio partire insieme.', tools: tasks });
    const jobs = [[SCOUT, '[SCOUT]: Trovati 3 moduli. Quello giusto è src/saluta.js.'], [DEV, '[DEV]: Struttura pronta: 2 file nuovi.'], [QA, '[QA]: 5 controlli pronti, tutti eseguibili.']];
    await Promise.all(tasks.map(async (t, i) => { await sleep(i * 350); await work(t, ...jobs[i], true); }));
    await turn({ text: '[CAPO]: Tutti e tre hanno finito. Il modulo è pronto e controllato.' });
  } else if (/permess|blocc/i.test(text)) {
    await sequence([['[CAPO]: Chiedo al QA di lanciare i test.', 'qa', 'Lancia i test', 'Esegui npm test.', [['Read', { file_path: 'package.json' }], ['Bash', { command: 'npm test' }, 400, true]], '[QA]: Non ho potuto lanciare i test: manca il permesso per Bash.']]);
    await turn({ text: '[CAPO]: I test non sono partiti perché manca il permesso. Vuoi aggiungere la regola in config.json?' });
  } else if (/^\W*(s[iì]|ok|vai|procedi|confermo|va bene)(?![\p{L}])/iu.test(text)) {
    await sequence([
      ['[CAPO]: Parto dallo Scout.', 'scout', 'Trova dove va la funzione', 'Cerca dove sta il codice dei saluti.', SCOUT, '[SCOUT]: La funzione va in src/saluta.js, riga 12.'],
      ['[CAPO]: Bene. Ora tocca al Dev.', 'dev', 'Scrivi saluta(nome)', 'Aggiungi saluta(nome) in src/saluta.js con un test.', DEV, '[DEV]: Fatto: src/saluta.js e test/saluta.test.js.'],
      ['[CAPO]: Passo il lavoro al QA.', 'qa', 'Controlla saluta(nome)', 'Rileggi le modifiche e lancia i test.', QA, '[QA]: Un problema: con nome vuoto risponde "Ciao, !".'],
      ['[CAPO]: Rimando al Dev per la correzione.', 'dev', 'Correggi il nome vuoto', 'Con nome vuoto lancia un TypeError.', [['Edit', { file_path: 'src/saluta.js' }, 2000]], '[DEV]: Corretto, con un test in più.'],
      ['[CAPO]: Ultimo controllo.', 'qa', 'Ricontrolla', 'Rilancia i test.', [['Bash', { command: 'npm test' }, 2000]], '[QA]: 6 test su 6 passati.'],
    ]);
    await turn({ text: '[CAPO]: Finito. saluta(nome) è in src/saluta.js, con 6 test passati.' });
  } else {
    await myTools([['Glob', { pattern: '**/*' }]]);
    await turn({ think: 1600, text: '[CAPO]: Ecco il piano.\n\n1. Scout: trova dove mettere il codice (P0)\n2. Dev: scrive la funzione e un test (P0)\n3. QA: rilegge e lancia i test (P1)\n\nImpatto stimato sul limite: basso.\n\nConfermi di procedere così?' });
  }
  return 0;
}
async function solo(text) {
  const kit = { scout: SCOUT, dev: DEV, qa: QA }[me] || SCOUT; const tag = `[${me.toUpperCase()}]:`;
  await myTools(kit);
  await turn({ text: /domanda|\?$/.test(text) ? `${tag} Ho due strade possibili. Quale preferisci?` : `${tag} Fatto. Ho lavorato su src/saluta.js e non ci sono punti aperti.` });
  return 0;
}

let input = ''; for await (const c of process.stdin) input += c;
const text = input.replace(/^\[LIMITI[^\n]*\n/m, '').trim();
out({ type: 'system', subtype: 'init', model: myModel, tools: [] });
await sleep(500);
out({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.22 }, seven_day: { utilization: 0.41 } } } });
let code = 0;
if (/^Scrivi SOLO l'handoff/.test(text)) await turn({ text: 'Obiettivo: funzione saluta(nome).\nFatto: codice e test.\nFile: src/saluta.js.\nProssimo passo: documentazione.\nVincoli: nessuna dipendenza.' });
else if (/errore/i.test(text)) { await turn({ text: `[${me === 'capo-progetto' ? 'CAPO' : me.toUpperCase()}]: Ci provo…` }); process.stderr.write('Error: connessione a Claude interrotta (demo)\n'); code = 1; }
else code = await (me === 'capo-progetto' ? capo(text) : solo(text));
out({ type: 'result', subtype: code ? 'error' : 'success', total_cost_usd: 0 });
process.exitCode = code;
