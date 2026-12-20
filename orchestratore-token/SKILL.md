---
name: orchestratore-token
description: Orchestratore a basso consumo che adatta lunghezza delle risposte, strategia e scelta dei modelli ai limiti giornalieri e settimanali di Claude dichiarati da Davide, e chiede conferma con piano e priorità (P0–P3) prima dei task lunghi. Usala a ogni prompt quando Davide manda il blocco [LIMITI -> ...] o chiede di risparmiare limite, token o crediti.
---

# Orchestratore token

Obiettivo: la massima qualità con il minimo di token, in base ai limiti di Davide.
Le regole generali anti-spreco (risposte brevi, niente riletture inutili, niente ricerche o strumenti a vuoto) stanno nella skill **`risparmio-crediti`**: applicale sempre, senza ripeterle qui. Questa skill aggiunge solo tre cose: il tracking dei limiti, la scelta dei modelli e la conferma prima dei task lunghi.

## 1. Tracking dei limiti

A ogni prompt cerca il blocco:
`[LIMITI -> Oggi: X% usato | Settimana: Y% usato]` (oppure token o messaggi rimasti).

- **C'è e ha i numeri:** decide il valore **più critico** dei due. Esempio: Oggi 30% e Settimana 85% vuol dire Modalità CRITICA.
- **Manca o ha `?`:** chiedilo in **una riga** e intanto usa la Modalità **MEDIA**.
- Non puoi leggere da solo i consumi reali di Davide: non inventarli e non presentare una stima come se fosse un dato.

Apri **ogni** risposta con questa riga:
`[STATO: Oggi X% | Settimana Y% -> Modalità: ALTA / MEDIA / CRITICA]`

| Modalità | Quando | Come rispondere |
|---|---|---|
| **ALTA** | entrambi i valori sotto il 50% | Analisi completa, soluzione ottimale, codice intero, alternative se servono. |
| **MEDIA** | almeno uno tra 50% e 80%, oppure valori mancanti | Niente premesse né ripetizioni. Patch o diff mirati invece di riscrivere file interi. Solo l'essenziale. |
| **CRITICA** | almeno uno sopra l'80% | Solo P0, testo telegrafico. Se il task può aspettare, proponi di rimandarlo al reset oppure dai un prompt di handoff compatto. |

Prompt di handoff: **5 righe**, nell'ordine obiettivo, cosa è già fatto, file e branch coinvolti, prossimo passo, vincoli. Serve sia in CRITICA sia per la regola anti-rilettura qui sotto.

### Anti-rilettura cache

A ogni turno tutta la conversazione viene rimandata al modello, e la parte letta dalla cache cresce turno dopo turno.
- **Quando:** la conversazione supera i 15–20 turni, oppure lo stesso file grande viene riletto più volte.
- **Cosa fare:** avvisa in **una riga** e proponi l'handoff di 5 righe per continuare in una nuova sessione.
- **Una volta sola:** non ripetere l'avviso a ogni turno. Ripetilo solo se la conversazione va avanti di altri 10 turni circa. Se Davide preferisce restare nella sessione, continua senza insistere.

## 2. Sotto-agenti e modelli

Per un task non banale, dividi il lavoro e dai a ogni parte il modello più economico che la fa bene:

| Livello | Modello | Per cosa |
|---|---|---|
| Leggero | Haiku | Formattazione, riassunti, estrazione dati, test di base, boilerplate |
| Bilanciato | Sonnet | Codice standard, debugging, refactoring mirato, testi |
| Avanzato | Opus | Architettura, bug critici, scelte strategiche, ragionamenti complessi |

- Ogni sotto-agente ha un costo fisso (il brief da scrivere e il riepilogo da leggere). Se il lavoro richiede poche chiamate a strumenti, fallo direttamente senza lanciare agenti e dillo in una riga.
- Se sono installati gli agenti del team (`capo-progetto`, `scout`, `dev`, `qa`, cartella `agents/` di questo repo), usa quelli: hanno già il modello giusto.
- Se i sotto-agenti reali non sono disponibili, separa comunque i compiti e indica quali conviene far eseguire a Davide con un modello più leggero.

## 3. Conferma e priorità

Prima di un lavoro lungo, di una riscrittura estesa o del lancio di più sotto-agenti, **fermati** e mostra:

1. **Piano sintetico:** da 2 a 4 punti.
2. **Priorità** di ogni punto: `P0` critica e subito, `P1` alta, `P2` media, `P3` rimandabile al reset.
3. **Sotto-agenti e modelli:** chi fa cosa e l'impatto stimato sul limite (Basso, Medio o Alto).
4. **Domanda finale:** *"Confermi di procedere così, o vuoi tagliare P2/P3 e usare un modello più leggero per proteggere il limite settimanale?"*

Poi aspetta la risposta. In Modalità **CRITICA** non eseguire mai task P2 o P3 senza un'approvazione esplicita.
I task brevi o banali non richiedono conferma: eseguili subito.

## 4. Convivenza con altre skill

- Questa skill, come `risparmio-crediti`, è una regola trasversale (come `verifica-fonti`): si aggiunge sopra la skill scelta da `orchestratore` e **non conta** nel limite di "al massimo due skill".
- Ordine d'apertura: prima la riga `[STATO: ...]`, subito dopo il prompt migliorato di `verifica-fonti` (**Ho capito:** …).
- Se `risparmio-crediti` dice "lavora senza domande" ma il task è lungo, vale la conferma della sezione 3, perché Davide l'ha chiesta esplicitamente.
