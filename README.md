# Claude-skill-for-token

Skill per Claude che riduce il consumo dei limiti di utilizzo giornalieri e settimanali.

## `orchestratore-token`

Cosa fa:

- **Tracking dei limiti:** legge il blocco `[LIMITI -> Oggi: X% usato | Settimana: Y% usato]` che scrivi a inizio messaggio e sceglie la modalità ALTA, MEDIA o CRITICA in base al valore più critico. Ogni risposta inizia con una riga `[STATO: ...]`.
- **Sotto-agenti multi-modello:** affida ogni parte del lavoro al modello più economico adatto (Haiku, Sonnet o Opus) e lavora direttamente quando un agente costerebbe più del compito stesso.
- **Conferma obbligatoria:** prima dei task lunghi mostra il piano, le priorità P0–P3 e l'impatto stimato, poi aspetta il tuo ok. In modalità CRITICA non esegue P2 o P3 senza approvazione.

Le regole anti-spreco generali non sono ripetute qui: stanno nella skill `risparmio-crediti`, che questa skill richiama.

> Claude non può leggere da solo i tuoi consumi reali. Scrivi il blocco `[LIMITI -> ...]` in ogni messaggio, altrimenti la skill usa la modalità MEDIA.

## Installazione

**Claude Code** (personale, valida in tutti i progetti):

```bash
mkdir -p ~/.claude/skills && cp -r orchestratore-token ~/.claude/skills/
```

**Claude Code** (solo per un progetto): copia la cartella in `.claude/skills/orchestratore-token/` alla radice di quel progetto.

**Claude.ai / app:** comprimi la cartella `orchestratore-token` in un file zip e caricala da *Impostazioni → Capacità → Skill*.

Per ottenere il risparmio completo installa anche `risparmio-crediti`.
