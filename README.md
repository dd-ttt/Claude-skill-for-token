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

La **dashboard** (`dashboard/`, Node.js senza dipendenze) si apre sull'**Ufficio virtuale**, una stanza isometrica dove i 4 agenti lavorano davanti a te (descritta più sotto). Con il pulsante «Riquadri» passi alle 4 chat affiancate. In entrambe le viste trovi:
- stato, modello, consegne tra agenti, strumenti usati, permessi negati e testo in arrivo in diretta;
- una casella per scrivere a un solo ruolo e un selettore del modello per ruolo;
- la modalità ALTA/MEDIA/CRITICA, calcolata dall'utilizzo delle finestre 5 ore / 7 giorni che Claude Code riporta, oppure dai valori che scrivi tu;
- i token per ruolo, inclusi quelli letti dalla cache, con un avviso quando una sessione diventa lunga e il pulsante **Nuova** che riparte con un handoff di 5 righe.

Il server ascolta solo su `127.0.0.1`. Lancia `claude -p` con il tuo abbonamento, quindi non serve una API key. Il testo dei messaggi passa da stdin. Il «pensiero» mostrato è solo quello che Claude Code espone, non il ragionamento interno completo.

`dashboard/config.json`:
- `permissionMode` (predefinito `acceptEdits`);
- `allowedTools`: i comandi Bash sono rifiutati finché non aggiungi una regola, ad esempio `"allowedTools": ["Bash(npm test:*)"]` per far lanciare i test a Dev e QA. Quando un comando semplice viene bloccato, la chat ti mostra la regola da aggiungere; per quelli composti (con `&&`, virgolette…) scrivila tu. Tieni le regole strette: `Bash(node:*)`, per esempio, lascia eseguire qualsiasi codice. Una regola nuova vale dal messaggio successivo. Se però la dashboard lavora proprio sulla cartella di questo repo serve un riavvio: lì gli agenti possono scrivere, e non devono potersi dare permessi da soli;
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

Una stanza isometrica in HTML/CSS/SVG, senza librerie né immagini esterne, tutta dentro `dashboard/index.html`. Ogni mini-Claude ha la sua postazione e un aspetto diverso: il Capo ha il berretto da capitano, lo Scout il cappello da esploratore e lo zaino, il Dev le cuffie e gli occhiali, il QA il camice e gli occhialoni.

Quello che vedi segue gli eventi reali del server:

| Cosa succede | Cosa vedi |
|---|---|
| In attesa | Seduto alla scrivania |
| Pensa, scrive, usa uno strumento | Nuvoletta `···`, con il disegno dello strumento, e schermi accesi |
| Ha una domanda per te | Bolla gialla **`?`**, mano alzata, avviso «Il Capo ha una domanda per te» e `(?)` nel titolo della scheda |
| Passa un lavoro o riporta un risultato | Si alza, cammina intorno ai mobili fino al collega, gli porge il foglio e gli dice di cosa si tratta |
| Gli manca un permesso | Fumetto rosso «permesso»; la chat mostra il comando bloccato e, se è semplice, la regola da aggiungere |
| È caduto per un errore | Bolla rossa **`!`** |
| Server spento | Luci basse, tutti addormentati; si ricollega da solo |

- Clicca su un personaggio, sulla sua nuvoletta, sulla targa o sulla scrivania per aprire la chat di quel ruolo. Quando c'è una domanda trovi le risposte rapide «Sì, procedi» e «No, aspetta».
- Il riquadro «Adesso» riassume la situazione in una riga, e «Ultimi passaggi» conserva chi ha detto cosa a chi.
- Lo schermo sul muro mostra la modalità e i due limiti, i foglietti sulla lavagna si spostano fra «Da fare», «In corso» e «Fatto», l'orologio è vero e il cielo segue l'ora. Con il tema scuro del dispositivo l'ufficio è di sera.
- Sul telefono la stanza è vista più dall'alto e la chat sale dal basso.
- Se nel sistema è attivo «riduci movimento», nessuno cammina: una freccia unisce chi parla a chi ascolta.

**Provarlo senza consumare token:** `--demo` usa agenti simulati.

```bash
node dashboard/server.mjs --demo
```

Se la porta 4317 è già occupata dalla dashboard vera, usane un'altra: `PORT=4318 node dashboard/server.mjs --demo` (PowerShell: `$env:PORT=4318; node dashboard/server.mjs --demo`) e apri http://127.0.0.1:4318.

Scrivi al Capo un'idea qualsiasi e poi «Sì, procedi» per vedere il giro completo; «tutti insieme», «permesso» ed «errore» mostrano gli altri casi.

**Test del server** (agenti simulati, nessun token):

```bash
node --test dashboard/server.test.mjs
```

## Ufficio agenti sempre acceso su un NUC

Gli script in `deploy/` installano Node.js LTS, Git, Claude Code e il server SSH, clonano il repo, installano agenti e skill e fanno partire la dashboard all'avvio, riavviandola se cade. Per aggiornare rilanciali con la stessa cartella dei progetti: scaricano l'ultima versione e riavviano la dashboard.
- `nuc-ubuntu.sh` usa un servizio systemd `ufficio-agenti`;
- `nuc-windows.ps1` usa un'attività pianificata `UfficioAgenti`.

**Primo aggiornamento di un NUC installato con la prima versione dello script:** indica anche il branch e riavvia a mano, perché quella versione non lo fa. Se la cartella dei progetti non è `~/progetti`, scrivi la tua:

```bash
bash ~/Claude-skill-for-token/deploy/nuc-ubuntu.sh ~/progetti main && sudo systemctl restart ufficio-agenti
```

Su Windows (PowerShell come amministratore; non ancora provato su un PC vero):

```powershell
git -C $env:USERPROFILE\Claude-skill-for-token fetch origin main; git -C $env:USERPROFILE\Claude-skill-for-token checkout -B main origin/main; powershell -ExecutionPolicy Bypass -File $env:USERPROFILE\Claude-skill-for-token\deploy\nuc-windows.ps1 -Progetti "$env:USERPROFILE\progetti"
```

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

## Roadmap

| Priorità | Cosa |
|---|---|
| **P2** | Registro unico dei passaggi di consegne tra agenti; rotazione automatica delle sessioni anti-cache; hook per vedere anche le sessioni aperte dal terminale. |
| **P3** | Cronologia salvata, grafico dei consumi. |
