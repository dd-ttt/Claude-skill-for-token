# Claude-skill-for-token

Skill per Claude che riduce il consumo dei limiti di utilizzo giornalieri e settimanali.

## `orchestratore-token`

Cosa fa:

- **Tracking dei limiti:** legge il blocco `[LIMITI -> Oggi: X% usato | Settimana: Y% usato]` che scrivi a inizio messaggio e sceglie la modalità ALTA, MEDIA o CRITICA in base al valore più critico. Ogni risposta inizia con una riga `[STATO: ...]`.
- **Sotto-agenti multi-modello:** affida ogni parte del lavoro al modello più economico adatto (Haiku, Sonnet o Opus) e lavora direttamente quando un agente costerebbe più del compito stesso.
- **Conferma obbligatoria:** prima dei task lunghi mostra il piano, le priorità P0–P3 e l'impatto stimato, poi aspetta il tuo ok. In modalità CRITICA non esegue P2 o P3 senza approvazione.

Le regole anti-spreco generali non sono ripetute qui: stanno nella skill `risparmio-crediti`, che questa skill richiama.

> Claude non può leggere da solo i tuoi consumi reali. Scrivi il blocco `[LIMITI -> ...]` in ogni messaggio, altrimenti la skill usa la modalità MEDIA.

## Team di mini-Claude e dashboard

Quattro sotto-agenti in `agents/`:

| Agente | Prefisso | Modello | Ruolo |
|---|---|---|---|
| `capo-progetto` | `[CAPO]:` | Opus in ALTA, Sonnet in MEDIA/CRITICA | Pianifica in P0–P3, delega, integra |
| `scout` | `[SCOUT]:` | Haiku | Cerca file, legge documentazione, riassume (solo lettura) |
| `dev` | `[DEV]:` | Sonnet | Scrive e modifica codice |
| `qa` | `[QA]:` | Haiku (Sonnet per bug complessi) | Controlla e testa, non modifica |

Il Capo deve essere la **sessione principale**, perché in Claude Code un sotto-agente non può lanciarne altri. Da terminale si avvia con `claude --agent capo-progetto`.

La **dashboard** (`dashboard/`, Node.js senza dipendenze) mostra i 4 agenti in 4 riquadri:
- stato, modello, consegne tra agenti, strumenti usati e testo in arrivo in diretta;
- una casella per scrivere a un solo ruolo e un selettore del modello per ruolo;
- la modalità ALTA/MEDIA/CRITICA, calcolata dall'utilizzo delle finestre 5 ore / 7 giorni che Claude Code riporta, oppure dai valori che scrivi tu;
- l'**Ufficio virtuale**, una stanza isometrica in SVG puro (pulsante «Ufficio»), descritto più sotto;
- i token per ruolo, inclusi quelli letti dalla cache, con un avviso quando una sessione diventa lunga e il pulsante **Nuova** che riparte con un handoff di 5 righe.

Il server ascolta solo su `127.0.0.1`. Lancia `claude -p` con il tuo abbonamento, quindi non serve una API key. Il testo dei messaggi passa da stdin. Il «pensiero» mostrato è solo quello che Claude Code espone, non il ragionamento interno completo.

`dashboard/config.json`:
- `permissionMode` (predefinito `acceptEdits`);
- `allowedTools`: per far lanciare test o build a Dev e QA aggiungi regole precise, ad esempio `"Bash(npm test:*)"`. Senza regole, i comandi Bash vengono rifiutati;
- `allowedHosts` (oppure la variabile `ALLOWED_HOSTS`, separata da virgole): host extra ammessi oltre a `127.0.0.1` e `localhost`, ad esempio il nome Tailscale del NUC;
- `port`, `warnTurns`, `warnCacheRead`.

## Installazione

**Claude Code** (personale, valida in tutti i progetti):

```bash
mkdir -p ~/.claude/skills && cp -r orchestratore-token ~/.claude/skills/
```

**Claude Code** (solo per un progetto): copia la cartella in `.claude/skills/orchestratore-token/` alla radice di quel progetto.

**Claude.ai / app:** comprimi la cartella `orchestratore-token` in un file zip e caricala da *Impostazioni → Capacità → Skill*.

Per ottenere il risparmio completo installa anche `risparmio-crediti`.

**Agenti + skill in un colpo solo:** `install.ps1` su Windows (`powershell -ExecutionPolicy Bypass -File .\install.ps1`) oppure `./install.sh` su macOS/Linux. Poi avvia la dashboard con `node dashboard/server.mjs "<cartella del progetto>"` e apri http://127.0.0.1:4317.

### Ufficio virtuale

È una stanza isometrica in HTML/CSS/SVG senza librerie, con 4 scrivanie. Ogni mini-Claude ha un accessorio che lo distingue: il Capo una corona, lo Scout un cappello da esploratore, il Dev le cuffie, il QA una lente. Le animazioni seguono gli eventi reali del server:
- **in attesa:** seduto alla sua scrivania;
- **lavora o pensa:** nuvoletta animata `(...)` e schermo acceso;
- **aspetta te:** bolla gialla `(?)`, quando il suo turno finisce con una domanda o una richiesta di conferma (segnale `asks` dal server);
- **consegna o riporta un task:** si alza, cammina sul pavimento fino alla scrivania del collega e torna al suo posto.

Clicca su un personaggio (o premi Invio quando è selezionato) per mettere a fuoco la sua chat. Il pulsante «Ufficio» mostra o nasconde la stanza.

## Ufficio agenti sempre acceso su un NUC

Gli script in `deploy/` installano Node.js LTS, Git, Claude Code e il server SSH, clonano il repo, installano agenti e skill e fanno partire la dashboard all'avvio, riavviandola se cade:
- `nuc-ubuntu.sh` usa un servizio systemd `ufficio-agenti`;
- `nuc-windows.ps1` usa un'attività pianificata `UfficioAgenti`.

La dashboard resta in ascolto **solo su 127.0.0.1** del NUC e la raggiungi con un tunnel SSH.

```bash
ssh -N -L 4317:127.0.0.1:4317 utente@ip-del-nuc
```

Poi apri http://127.0.0.1:4317. La porta locale deve restare **4317**, perché il server accetta solo le richieste indirizzate a `127.0.0.1:4317` o `localhost:4317`.

- Dal telefono: un'app SSH con port forwarding (ad esempio Termius) con locale 4317 → `127.0.0.1:4317`, poi il browser del telefono.
- Fuori casa: non aprire la porta 22 sul router, usa una VPN.
- **Tailscale** (alternativa al tunnel SSH): sul NUC esegui `sudo tailscale serve --bg 4317`, poi aggiungi il nome del NUC al file del servizio e riavvia:
  ```bash
  echo 'ALLOWED_HOSTS=nome-nuc.tuo-tailnet.ts.net' | sudo tee -a /etc/ufficio-agenti.env && sudo systemctl restart ufficio-agenti
  ```
  La dashboard è raggiungibile solo dai dispositivi della tua tailnet, su `https://nome-nuc.tuo-tailnet.ts.net/`. Non usare `tailscale funnel`, che la renderebbe pubblica su Internet.
- Se riavvii il server, i log della dashboard si perdono: la cronologia salvata è prevista in P3.
- Windows: l'attività gira anche senza utente collegato (modalità S4U). Se la dashboard dice che Claude non è collegato, apri l'attività in Utilità di pianificazione e scegli «Esegui solo se l'utente è connesso», con login automatico del NUC.

## Roadmap (dopo il test su Windows)

| Priorità | Cosa |
|---|---|
| **P2** | Registro unico dei passaggi di consegne tra agenti; rotazione automatica delle sessioni anti-cache; hook per vedere anche le sessioni aperte dal terminale. |
| ~~P2~~ fatto | **Ufficio virtuale, vista base:** una seconda vista della dashboard, in stile isometrico (3D dall'alto inclinato, come un mini diorama). È fatta in HTML/CSS/SVG puro dentro `index.html`, senza librerie esterne. Contiene 4 mini-personaggi alle loro scrivanie (`[CAPO]`, `[SCOUT]`, `[DEV]`, `[QA]`), con una nuvoletta `(...)` quando lavorano e una bolla gialla `(?)` quando aspettano una tua risposta o conferma. Cliccando sul personaggio o sulla bolla si apre la sua chat con il cursore già nella casella. |
| ~~P3~~ fatto | **Ufficio virtuale, animazioni:** il personaggio va alla scrivania del collega quando gli passa un task e torna indietro con il risultato, più gli ultimi ritocchi grafici. |
| **P3** | Cronologia salvata, grafico dei consumi, tema grafico. |

Note tecniche sull'Ufficio virtuale:
- Usa gli eventi che il server già invia, quindi non costa token in più:
  - `status` accende la nuvoletta;
  - `handoff-out` e `handoff-back` fanno partire gli spostamenti tra le scrivanie;
  - `log` alimenta la chat.
- Per la bolla `(?)` serve un piccolo segnale in più dal server: «turno finito con una domanda per te», ad esempio quando il Capo mostra il piano e chiede conferma.
