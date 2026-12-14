# La superficie della conversazione: specifica di interazione

> Data: 2026-12-14. Seguito di `docs/ricerca/ui-riferimenti.md` (qui "studio 1"): quello diceva *dove* stanno le cose, questo dice *come si comporta* la colonna centrale in ogni stato.
> Fonti primarie: documentazione ufficiale e **codice sorgente letto riga per riga** (Zed, Codex CLI, Roo Code, OpenCode). Sono numerate [C1]…[C30] in fondo, e ognuna è passata da `~/giuria-ui/verifica.py`.
> Scorciatoie scritte per Linux. "Turno" = tutto il lavoro che l'agente fa tra un tuo messaggio e la sua risposta finale.

Parole nuove (le altre sono nel glossario dello studio 1):

- **streaming**: il testo arriva a pezzi mentre il modello lo genera, invece che tutto alla fine.
- **coda**: messaggi scritti mentre l'agente lavora, che partono quando il turno finisce.
- **inserire ora** (in inglese *steer*): consegnare un messaggio all'agente *durante* il turno, al primo momento sicuro (di solito tra uno strumento e l'altro), senza fermarlo.
- **compattazione**: quando la conversazione riempie la memoria del modello (la *finestra di contesto*), la parte vecchia viene sostituita da un riassunto.
- **checkpoint**: una fotografia dei file del progetto, presa automaticamente, a cui si può tornare.
- **lista virtualizzata**: una lista che disegna solo le righe visibili sullo schermo (più un margine), così 5.000 messaggi costano come 50.

---

## 0. Cinque regole che valgono per tutti gli stati

1. **Il composer non si blocca mai.** Si può sempre scrivere, anche mentre l'agente lavora, aspetta un permesso o è in errore. Cosa succede all'Invio cambia con lo stato, ed è scritto nel composer stesso (testo del pulsante + suggerimento grigio).
2. **Esc ha un solo significato per livello**, dall'interno verso l'esterno: chiude il menu/popup aperto → altrimenti ferma il turno in corso → altrimenti non fa nulla. Esc non cancella mai testo né conversazioni. (Claude Code usa Esc sia per fermare sia, premuto due volte, per cancellare la bozza o aprire il riavvolgimento [C1][C2]: troppi significati sullo stesso tasto.)
3. **Quello che è salvato e quello che si anima sono due cose diverse.** L'effetto di scrittura progressiva non deve mai perdere, duplicare o riordinare testo, e non si aggiunge ritardo finto per "fluidità" (è già regola in `AGENTS.md`, sezione *Conversation performance*).
4. **Ogni stato ha un nome visibile in italiano**, nello stesso posto: la *riga di stato* sopra il composer ("Sta pensando…", "Esegue `npm test`…", "Aspetta te: permesso", "In pausa: limite di uso fino alle 15:40"). Il pallino nella barra laterale usa gli stessi nomi.
5. **Thock parla con motori diversi** (Claude Code, Codex, Gemini CLI, OpenCode, API, modelli locali) che non sanno fare tutti le stesse cose. Ogni regola qui sotto dice cosa succede **quando il motore non supporta** una funzione: la funzione si spegne con una spiegazione, non sparisce in silenzio. Le differenze stanno nel livello adattatore, non nella UI.

---

## 1. Conversazione vuota

**Cosa fanno i migliori.** Claude Code mostra nel composer vuoto un *esempio grigio* di richiesta preso dalla storia git del progetto, che si accetta con Tab o → e poi Invio; scrivere lo fa sparire [C1]. Nell'app desktop lo stesso vale per il "prossimo messaggio suggerito" dopo una risposta, e **Invio prima di accettare non lo invia** [C5]. Zed, se manca il modello, mostra subito "Select a model from the model picker below to get started" invece di lasciarti scrivere a vuoto [C8].

**Da evitare.** Le griglie di "idee di richieste" generiche (riassumi, spiega, scrivi test): rumore che si ignora dopo il secondo giorno. E scoprire *dopo* il primo invio che la CLI non è installata o non hai fatto l'accesso.

**Regola Thock.**
- Al centro, in alto: nome del progetto, ramo git, cartella (o worktree). Sotto, il composer con il focus già dentro.
- Prima ancora che tu scriva, Thock fa un **controllo del motore** leggero (CLI presente? versione? accesso fatto, secondo quanto dice la CLI stessa, senza leggere il portachiavi — vedi `AGENTS.md`). Se qualcosa manca, al posto del composer vuoto compare la scheda d'errore del §15, con l'azione per sistemarlo.
- Nessuna scheda di suggerimenti. Solo il **segnaposto grigio**: se il progetto ha commit recenti, un esempio tratto da lì ("Sistema il test che fallisce in `src/parser.ts`"); altrimenti "Scrivi cosa deve fare l'agente — @ per allegare file".
- Tastiera: **Tab** o **→** a fine riga accetta il segnaposto; **Invio** su composer vuoto non fa nulla.

## 2. Invio del messaggio

**Cosa fanno i migliori.** Zed dà al messaggio appena spedito stati propri: "Sending…", "Waiting…", "The agent accepted this message but hasn't shown it yet", e se cade la connessione "The agent accepted this message, then the connection was lost" [C8]. Claude Code mostra in grigio i messaggi inviati finché l'agente non comincia a rispondere [C1]; l'app desktop, se un messaggio non parte, lascia una riga "…wasn't sent. Retry to send it." con **Retry** [C5].

**Da evitare.** Il messaggio che sparisce dal composer e non compare da nessuna parte se l'invio fallisce.

**Regola Thock.**
- Invio: il messaggio compare **subito** in fondo alla conversazione, attenuato, con la scritta piccola "Invio…". Il composer si svuota.
- Quando il motore conferma la ricezione, il messaggio prende il colore normale e la riga di stato passa a "Sta pensando…".
- Se l'invio fallisce: il messaggio resta lì con bordo rosso e "Non inviato" + due pulsanti, **Riprova** e **Modifica** (rimette il testo nel composer). Nulla va perso.
- Dopo l'invio la vista **salta sempre in fondo**, anche se stavi leggendo più in alto: hai appena chiesto qualcosa, vuoi vedere la risposta.
- Tastiera: **Invio** invia, **Shift+Invio** va a capo. **↑** su composer vuoto richiama l'ultimo messaggio inviato (come la storia della shell); **Ctrl+Z** subito dopo l'invio non annulla nulla (non si "ritira" un messaggio già partito: si ferma con Esc).

## 3. Testo in arrivo (streaming) e scorrimento

**Cosa fanno i migliori.** Il codice di Roo Code ha la logica di scorrimento più curata trovata [C14]. Tre fasi con nome:
- `HYDRATING_PINNED_TO_BOTTOM`: appena apri una conversazione, per 600 ms la vista resta incollata in fondo e ignora i falsi segnali "non sei più in fondo" mentre le righe si misurano;
- `ANCHORED_FOLLOWING`: segue il testo che arriva;
- `USER_BROWSING_HISTORY`: smette di seguire appena *tu* mostri l'intenzione di leggere sopra: rotella verso l'alto, tasti verso l'alto, trascinamento verso l'alto, **oppure apertura di una riga** (espandere un blocco non deve farti saltare via).

Roo considera "in fondo" entro 10 px e mostra un pulsante "torna in fondo" quando non segui [C15]. Zed ha "Scroll to Bottom", "Scroll to Top" e "Scroll to User Message" [C8]. Claude Code, mentre lavora, mostra accanto all'indicatore il tempo trascorso e i token prodotti nel turno: `Deciphering… (10m 27s · ↓ 5.5k tokens)` [C3].

**Da evitare.** Riportare a forza in fondo chi sta leggendo; cursori lampeggianti finti; effetto macchina da scrivere che rallenta il testo già arrivato.

**Regola Thock.**
- Stesse tre fasi di Roo, con gli stessi segnali di uscita (rotella su, PagSu/↑/Home nella lista, trascinamento, apertura di un blocco). Si rientra nella fase "segue" **solo** arrivando in fondo a mano o col pulsante.
- Mentre il testo arriva: alla fine dell'ultima riga un piccolo **blocco pieno fermo** (non lampeggiante) che sparisce a turno finito. Il testo appare appena arriva, al ritmo dei fotogrammi, senza ritardi aggiunti.
- Quando non segui e arriva roba nuova: pillola in basso al centro **"↓ Nuovi messaggi (3)"**; il numero conta gli *eventi* (testo, strumenti, richieste), non i caratteri. Se tra i nuovi c'è una richiesta che aspetta te, la pillola diventa ambra: "↓ Aspetta te: permesso".
- Riga di stato sopra il composer, sempre: verbo al presente + oggetto + tempo + token del turno: "Esegue `cargo test` · 1 min 12 s · ↓ 5,5k token".
- Tastiera: **Fine** (con il focus nella conversazione) o **Ctrl+Fine** (ovunque) = vai in fondo e riprendi a seguire. **Home/Ctrl+Home** = inizio. **PagSu/PagGiù** scorrono.

## 4. Ragionamento ("thinking")

**Cosa fanno i migliori.** Zed (codice) ha tre modalità; in quella automatica il blocco "Thinking" **si apre da solo mentre il ragionamento arriva**, scorre al suo interno, e **si richiude da solo quando finisce**, a meno che tu l'abbia aperto a mano: in quel caso resta aperto [C9][C8]. Roo intitola il blocco con il tempo impiegato (vedi nota in fondo: fonte non verificata). L'app Claude ha tre livelli di dettaglio della trascrizione — Normal, Thinking, Verbose — e il livello "Thinking" compare solo se nella sessione c'è stato ragionamento; Ctrl+O li fa ruotare [C5].

**Da evitare.** Ragionamento sempre aperto (sommerge la risposta) o sempre nascosto (non capisci perché l'agente si è perso).

**Regola Thock.**
- Blocco con intestazione "Ha pensato per 12 s" (durante: "Sta pensando… 4 s"). Mentre arriva è **aperto ma basso** (massimo 6 righe, scorre da solo all'interno); a fine ragionamento si chiude in una riga, salvo che tu l'abbia aperto: allora resta come l'hai lasciato.
- Impostazione: *Automatico* (predefinito) / *Sempre chiuso* / *Sempre aperto*.
- Se il motore non espone il ragionamento (alcune API e CLI non lo fanno), nessun blocco vuoto: niente.
- Tastiera: **Ctrl+O** ruota il livello di dettaglio della conversazione (Normale → Con ragionamento → Tutto, come Claude [C5]); **Spazio** o **Invio** su un blocco con il focus lo apre/chiude.

## 5. Chiamate agli strumenti

**Cosa fanno i migliori.**
- OpenCode raggruppa ragionamento e strumenti consecutivi in un **gruppo di attività** con un riassunto contato solo sul lavoro finito, tipo "3 commands, 1 edit, 2 thoughts, 4 reads"; finché qualcosa gira, l'etichetta è lo stato del primo in corso: "Running command…", "Preparing command…" (mentre il modello sta ancora scrivendo gli argomenti); **gli strumenti bloccati da un permesso sono esclusi dal riassunto**, perché vanno mostrati a parte [C22].
- Claude Code comprime le chiamate MCP ripetute in una riga "Called slack 3 times", espandibile con Ctrl+O [C1].
- Zed per ogni comando ha "Copy Command", "Stop Tool Call" ("Asks the agent to stop this process. Its output stays here.") e "View Raw Input" [C8].
- Warp: ogni comando con il suo output è un blocco unico (studio 1, [C30]).

**Da evitare.** Un riquadro alto per ogni `read`; strumenti in corso indistinguibili da quelli finiti; errori chiusi come i successi.

**Regola Thock.**
- **Una riga per strumento**: icona · verbo al passato · oggetto · esito. "Ha letto `src/app.tsx`", "Ha eseguito `cargo test` — 3 falliti", "Ha cercato `useStore` — 14 risultati".
- **Gruppo di attività per turno**: tutto quello che sta tra due pezzi di testo dell'agente è un gruppo chiuso con il riassunto "4 letture, 2 comandi, 1 modifica · 38 s". Aperto mostra le righe singole. Le letture e ricerche consecutive dentro il gruppo si fondono ancora ("Ha letto 7 file").
- **Stati della riga**: *in preparazione* (grigio, "Prepara comando…"), *in corso* (spinner + tempo), *riuscito* (nessun colore), *fallito* (rosso, codice d'uscita), *rifiutato da te* (barrato, "Rifiutato"), *fermato* ("Fermato da te").
- Gli **errori restano aperti** e il gruppo che li contiene mostra "1 errore" in rosso nel riassunto. I permessi in attesa **non** finiscono dentro il gruppo chiuso: sono schede a sé (§7).
- Azioni sulla riga (menu con il tasto destro o **Ctrl+K** con la riga selezionata): Copia comando, Copia output, Apri output nel Terminale, Ferma (solo se in corso), Mostra input grezzo.
- Sotto-agenti: una riga "Sotto-agente: *descrizione*" con stato e conteggio; aprendola si vede il suo gruppo di attività, rientrato. Mai il suo testo intero nella conversazione principale.

## 6. Output lungo e troncamento

**Cosa fanno i migliori.** Zed distingue due casi e li dice in un tooltip [C8]: "Output exceeded terminal max lines and was truncated, the model received the first …" oppure "Output is X long, and to avoid unexpected token usage, only Y was sent back to the agent." Cioè: separa **quanto vedi tu** da **quanto ha ricevuto il modello**.

**Da evitare.** Rendere 50.000 righe nel DOM; tagliare senza dirlo; tagliare la fine (dove di solito c'è l'errore).

**Regola Thock.**
- Mentre il comando gira: si vedono le **ultime 5 righe** che scorrono, in carattere monospaziato, dentro la riga dello strumento.
- A comando finito: riga chiusa se è andato bene, aperta se è fallito. Aperta mostra **prime 20 + ultime 40 righe**, con al centro la barra "… 12.340 righe nascoste · Mostra tutto · Apri nel Terminale".
- "Mostra tutto" apre l'output intero **nel riquadro destro** (con ricerca), non nella conversazione.
- Se il motore ha mandato al modello solo una parte, etichetta fissa sulla riga: "L'agente ha visto solo 30 kB su 2,1 MB". Se lo ha visto tutto, nessuna etichetta.

## 7. Richieste di permesso

**Cosa fanno i migliori.**
- **Codex** (codice) [C10][C11]: una richiesta alla volta, le altre **in coda dietro**; quando ne approvi una "per la sessione", quelle uguali già in coda si risolvono da sole. Le scelte sono frasi intere che dicono la conseguenza: "Yes, just this once", "Yes, and don't ask again for commands that start with `…`", "Yes, and don't ask again for this command in this session", "No, continue without running it", "No, and tell Codex what to do differently". Tasti: **y** una volta, **a** per la sessione, **p** per il prefisso, **d** rifiuta e continua, **n/Esc** rifiuta e spiega.
- **Zed** (codice) [C8]: le scelte "Always for terminal" / "Only this time", più "Select options…" che permette di spuntare *quali* parti di un comando composto consentire per sempre (solo quella cliccata è spuntata all'inizio).
- **VS Code** [C25]: tre portate scritte chiaramente: "Allow Once" (non salva nulla), "In this Session" (vale finché continui *quella* sessione), "Always Allow" (salvata, sopravvive al riavvio); "Skip" rifiuta. Il menu della portata propone l'oggetto giusto: il comando esatto o un prefisso, il dominio per le richieste web, il file o la cartella. Le approvazioni salvate si rivedono e tolgono da "Manage Tool Approval".
- **OpenCode** (codice) [C23]: scegliendo "sempre" la scheda mostra **l'elenco esatto delle regole che verranno salvate** prima di confermare; "rifiuta" apre un campo "Rejection reason" da mandare all'agente.
- **App Claude** [C5]: per i siti "Deny", "Allow once", "Allow for this session" (al massimo 24 ore), "Always allow".

**Da evitare.** "Consenti sempre" senza dire *cosa* e *dove* (questo comando? tutti i comandi `npm`? per sempre o fino a stasera?). Approvare una modifica senza vederne il diff (lezione Zed, studio 1). Permessi in finestre modali che coprono la conversazione.

**Regola Thock.**
- La richiesta è una **scheda in fondo alla conversazione**, bordo ambra, sopra il composer. Dentro: cosa vuole fare (frase), **l'oggetto completo** (comando intero con a capo, oppure diff del file, oppure dominio), cartella di lavoro, e il motivo se l'agente lo ha dato.
- **Quattro scelte, sempre nello stesso ordine**, con la conseguenza scritta:
  1. **Sì, solo questa volta** — tasto **1** (o **Y**)
  2. **Sì, per questa conversazione** + oggetto modificabile ("comandi che iniziano con `npm run`") — tasto **2** (o **A**)
  3. **Sì, sempre in questo progetto** + oggetto; prima di confermare mostra la regola esatta che verrà salvata e dove (file e riga) — tasto **3**
  4. **No, e spiega** — tasto **4** (o **N**, o **Esc**): il rifiuto parte, il focus va nel composer con il segnaposto "Cosa deve fare invece?"; se invii vuoto, parte solo il rifiuto.
- Niente "sempre, ovunque" dalla scheda: le regole globali si fanno nelle impostazioni.
- **Più richieste insieme**: una sola scheda visibile, con "1 di 3" e le frecce ←/→ per guardare le altre. Dopo una scelta 2 o 3, le richieste in attesa che ora rientrano nella regola si approvano da sole e la scheda lo dice ("Approvate anche altre 2 richieste uguali").
- **Il focus**: la scheda prende il focus da sola **solo se il composer è vuoto**. Se stavi scrivendo, il tuo testo resta dov'è e la riga di stato dice "Aspetta te: permesso — Tab per rispondere". Così non approvi per sbaglio battendo un tasto a metà frase.
- Se la finestra non è in primo piano: notifica di sistema "Thock: *progetto* aspetta un permesso" (come Zed, solo quando lo stato non è già visibile [C7]).
- Le regole salvate si vedono e si tolgono da *Impostazioni → Permessi* e dalla palette ("Gestisci permessi").

## 8. Domande dell'agente

**Cosa fanno i migliori.** Claude Code fa domande a scelta multipla con una riga "Other" per scrivere la propria risposta; **le domande restano aperte finché non rispondi**, e il tempo limite che le chiude da sole è un'impostazione facoltativa (60 s, 5 min, 10 min) con conto alla rovescia negli ultimi 20 secondi [C6]. Codex ha tasti per scorrere più domande in attesa e per saltarne una [C11]. Roo invece può **scegliere da solo una risposta dopo un conto alla rovescia** [C17].

**Da evitare.** La scelta automatica a tempo come comportamento predefinito: torni al computer e l'agente ha deciso per te.

**Regola Thock.**
- Scheda come il permesso, ma bordo blu: domanda in grassetto, opzioni numerate, ultima riga sempre **"Altro…"** con campo di testo. Scelta multipla: caselle.
- Più domande nello stesso turno: una scheda con le domande una sotto l'altra e un solo **Invia risposte**.
- Nessun tempo limite. Mai.
- Tastiera: **1–9** sceglie (in scelta multipla: spunta), **Spazio** spunta, **Invio** conferma, **0** o **A** va su "Altro", **Esc** = "Salta, decidi tu" (l'agente riceve esplicitamente che hai lasciato a lui la scelta).

## 9. Revisione del piano

**Cosa fanno i migliori.** In Claude Code, quando il piano è pronto, le scelte sono "Yes, and use auto mode" (o "Yes, auto-accept edits"), "Yes, manually approve edits", "No, keep planning"; **Ctrl+G** apre il piano nell'editor per correggerlo prima di procedere [C4]. Approvare cambia la modalità di permesso a quella scelta.

**Da evitare.** Il piano reso come un messaggio qualsiasi, che scorre via; l'approvazione che non dice con quale autonomia si prosegue.

**Regola Thock.**
- Il piano è una **scheda grande** (Markdown con caselle dei passi), bordo viola, con titolo "Piano proposto". Resta poi nella conversazione come riferimento, e un pulsante "Piano" sopra il composer lo riapre mentre l'agente lo esegue, con i passi che si spuntano.
- Scelte: **1** "Approva, le modifiche vanno da sole" · **2** "Approva, chiedi per ogni modifica" · **3** "Continua a pianificare" (focus nel composer per dire cosa cambiare) · **E** "Modifica il piano" (editor dentro la scheda; **Ctrl+Invio** salva e approva con la scelta 2).
- Dopo l'approvazione la riga del composer mostra la nuova modalità, evidenziata per 2 secondi.
- Motore senza modalità piano: l'interruttore "Piano" nel composer è spento con tooltip "Codex non ha una modalità piano: chiedilo a parole".

## 10. Messaggi mentre l'agente lavora (coda e "inserisci ora")

**Cosa fanno i migliori.**
- **Claude Code** [C1]: Invio mette in coda; i messaggi in coda passano all'agente **appena finiscono gli strumenti in corso, nello stesso turno**; **Ctrl+Invio** manda subito (se c'è solo testo in scrittura interrompe, se c'è un comando lungo lo sposta in background); **↑** dalla prima riga riprende i messaggi in coda nel composer per modificarli.
- **Codex CLI** (codice) [C11]: **Invio inserisce ora**, **Tab mette in coda**, **Shift+←** o **Alt+↑** modifica l'ultimo messaggio in coda. Nell'app desktop ogni messaggio in coda è un chip con il pulsante "Steer" [C12].
- **Zed** [C7][C8]: in coda per impostazione predefinita, con "Edit Queued Message", "Remove Message from Queue", "Send Now", "Clear All" e l'interruttore "Steer" per singolo messaggio; **"Steering is not available for external agents"**.
- **Cursor**: coda dalla 1.2 (riordinabile) [C28]; dalla 1.4 i messaggi partono "at the next ideal time, usually after a tool call", con un tasto per la coda e uno per interrompere e mandare subito [C27].

**Da evitare.** Tasti che cambiano significato da versione a versione (Cursor li ha cambiati tre volte); messaggi in coda che spariscono a fine turno (bug corretto più volte da Cursor [C27]).

**Regola Thock.**
- Mentre l'agente lavora, il pulsante d'invio diventa **"In coda"** e il segnaposto dice "Invio: in coda · Ctrl+Invio: inserisci ora".
- **Invio** = in coda. I messaggi in coda sono chip sopra il composer, numerati, con: **Inserisci ora**, Modifica, Elimina, trascinamento per riordinare. A fine turno partono **uno alla volta**, nell'ordine.
- **Ctrl+Invio** = inserisci ora: consegnato all'agente al prossimo confine tra strumenti, nello stesso turno. Se il motore non sa farlo (molti agenti esterni), il pulsante si chiama **"Ferma e invia"** e fa proprio questo: Esc + invio.
- **↑** su composer vuoto con coda non vuota = riprende l'ultimo messaggio in coda nel composer (Invio lo rimette in coda).
- I messaggi in coda non hanno checkpoint proprio (come Claude Code [C2]): nel menu "Torna qui" lo dicono.

## 11. Fermare il turno

**Cosa fanno i migliori.** Claude Code: Esc ferma la risposta o lo strumento "so you can redirect" e **tiene il lavoro fatto**; se c'erano messaggi in coda, li manda subito [C1]. Zed ha "Stop Generation" per tutto e "Stop Tool Call" per un solo comando, e segna le modifiche ai file rimaste a metà come "Interrupted Edit" con "Discard Interrupted Edit" [C8].

**Da evitare.** Fermare e poi partire da soli con la coda (hai fermato *perché* qualcosa non andava). Fermare e perdere il testo parziale.

**Regola Thock.**
- **Esc** o il pulsante **■ Ferma** (il pulsante d'invio diventa quadrato mentre l'agente lavora) fermano il turno intero. Il testo parziale resta, con in fondo la riga "Fermato da te · 14:02".
- La **coda va in pausa**, non parte: banner sopra i chip "Coda in pausa — Ctrl+Invio per mandare". 
- Un comando lungo si ferma da solo dalla sua riga (**Ferma comando**), senza fermare il turno: l'agente riceve l'output fin lì.
- Modifica a un file rimasta a metà: la riga dice "Modifica interrotta" con **Scarta** (riporta il file al checkpoint) e **Tieni**.
- Se il motore non risponde all'arresto entro 3 s: il pulsante diventa **"Forza arresto"** (termina il processo figlio di Thock, mai altri processi).

## 12. Modifiche ai file: dentro la conversazione o nel riquadro

**Cosa fanno i migliori.** Studio 1 copre il riquadro Modifiche (Codex, VS Code, Zed). Qui conta solo cosa si vede *nel flusso*: Zed mostra la modifica nella riga dello strumento con "Go to File"/"Open File" e un riepilogo "Review Changes", "Keep All", "Reject All" sopra il composer [C8].

**Regola Thock.**
- Nella conversazione: riga "Ha modificato `src/app.tsx` +12 −3"; aperta mostra un **diff compatto** (massimo 15 righe, poi "Apri in Modifiche"). Clic sul nome file = apre il file nel riquadro File; clic sulla riga = apre/chiude il diff.
- La revisione vera (accetta/scarta per hunk, commenti) si fa **solo** nel riquadro Modifiche. La conversazione non ha pulsanti Accetta/Scarta per hunk: un solo posto per decidere.
- Sopra il composer, la pillola dello studio 1 (`4 file · +120 −18`), **Ctrl+Shift+R** apre il riquadro Modifiche sull'ultimo turno.

## 13. Riprovare, modificare, diramare un messaggio

**Cosa fanno i migliori.**
- Claude Code (estensione VS Code) dà al passaggio del mouse su un messaggio: "Rewind code to here", "Fork session from here", "Fork session and rewind code", "Rewind session to here" [C2].
- VS Code: modificare una richiesta precedente **ripristina i file** di quella richiesta e delle successive e rimanda il testo; si spegne con `chat.editRequests` [C26].
- Zed: ogni messaggio inviato è modificabile; avvisa "Editing will restart the thread from this point." [C7][C8].
- OpenCode: menu del messaggio con Revert, Copy, Fork; `/undo` rimette il messaggio nel composer, `/redo` lo annulla, e **mandare un nuovo messaggio accetta l'annullamento** [C20][C21].

**Da evitare.** Modificare un messaggio e **cancellare** per sempre quello che veniva dopo; legare per forza "riscrivere la conversazione" e "ripristinare i file" in un'unica azione.

**Regola Thock.** Azioni al passaggio del mouse (o con il messaggio selezionato da tastiera):
- Messaggio tuo: **Modifica** (E), **Copia** (C), **Torna qui** (Z, vedi §14), **Dirama** (F).
- Risposta dell'agente: **Riprova** (R), **Copia** (C), **Dirama da qui** (F).
- **Modifica** e **Riprova** non cancellano mai: la parte vecchia diventa una *versione* della conversazione. Sul messaggio compare "‹ 2/2 ›" per passare tra le versioni (le frecce mostrano la versione vecchia in sola lettura). Prima di inviare la modifica, una riga avverte: "I file **non** vengono ripristinati. [ ] Ripristina anche i file a prima di questo messaggio".
- **Dirama** crea una **conversazione nuova** nella barra laterale, figlia di questa, con lo storico fino a quel punto (il motore riceve il riassunto o la sessione biforcata, se la sa biforcare). I file non si toccano; se vuoi un ramo isolato, la dialog offre "in una worktree nuova".
- Motore che non sa riprendere una sessione da metà: Modifica/Riprova/Dirama aprono una **conversazione nuova** con lo storico ricostruito, e la dialog lo dice.
- Tastiera: **Alt+↑ / Alt+↓** spostano la selezione tra i messaggi (la conversazione prende il focus), poi le lettere sopra; **Esc** torna al composer.

## 14. Checkpoint e "torna indietro"

**Cosa fanno i migliori.**
- Claude Code: un checkpoint per ogni tuo messaggio; ultimi 100 per sessione; menu con "Restore code and conversation", "Restore conversation", "Restore code", "Summarize from here", "Summarize up to here", "Never mind". Limiti dichiarati: i file cambiati **solo** da comandi shell non sono tracciati; le modifiche dei sotto-agenti spesso no; il ripristino può cancellare tue modifiche successive sullo stesso file [C2].
- Cline: checkpoint **dopo ogni strumento**, in un repository git ombra separato, con "Compare" e tre ripristini: "Restore Files", "Restore Task Only", "Restore Files & Task" [C19].
- Roo: "Restore Files Only" senza conferma, "Restore Files & Task" con conferma perché irreversibile; "View Differences" [C18].
- Conductor: prima di ogni risposta salva **tutto lo stato del ramo**, comprese le modifiche fatte da te, come **ref git privato** fuori dalla storia del ramo [C29].

**Da evitare.** Tracciare solo le modifiche fatte dagli strumenti di scrittura dell'agente (un `sed` o un `npm install` sfuggono); ripristini che distruggono senza conferma.

**Regola Thock.**
- **Un checkpoint prima di ogni tuo messaggio**, preso da Thock (non dal motore), come ref git privato tipo Conductor: fotografa **tutta** la cartella di lavoro, compresi i file non tracciati (rispettando `.gitignore`), quindi copre anche i comandi shell e i sotto-agenti. Funziona uguale con ogni motore.
- Cartella non git: niente checkpoint, e il menu lo dice ("Questa cartella non è un repository git: niente ripristino dei file").
- **Torna qui** (Z sul messaggio) apre un pannello con: elenco dei file che cambierebbero (`+/−`, con "Vedi differenze"), e tre scelte: **Ripristina file e conversazione** · **Solo i file** · **Solo la conversazione**. Sotto, frase fissa: *"Non annulla comandi già eseguiti fuori dai file, richieste di rete o servizi esterni."*
- Prima di ripristinare i file, Thock **prende un checkpoint dello stato attuale**: così anche il ripristino si annulla ("Annulla ripristino" per 30 s nel toast, poi dalla cronologia).
- Se un file è cambiato fuori da Thock dopo il checkpoint, è evidenziato in ambra: "Modificato da te dopo questo punto: verrà sovrascritto".

## 15. Errori

**Cosa fanno i migliori.** Zed (codice) ha un riquadro d'errore per tipo, ognuno con titolo, frase e azione [C8]: "Rate Limit Reached" e "Provider Unavailable" ("Zed will retry automatically"), "Connection Interrupted", "Credentials Missing", "Authentication Failed", "Output Limit Reached" ("You can ask it to continue where it left off"), "Context Too Large", "No Model Selected"; pulsanti "Retry Generation", "Copy Error Message", "Authenticate", "Configure Provider". Claude Code, se finisce il limite d'uso dell'abbonamento, **aspetta e riprende da solo dopo il reset**, mostrando quando [C1]; `/usage` con limite non raggiungibile mostra gli ultimi dati noti e "r" per riprovare [C3].

**Da evitare.** Un errore unico "Qualcosa è andato storto"; stack trace come messaggio; perdere il messaggio che ha causato l'errore.

**Regola Thock.** L'errore è una scheda nella conversazione, nel punto in cui è successo, bordo rosso. Il messaggio che lo ha causato non si perde mai. Tabella dei casi:

| Caso | Cosa dice | Azioni | Automatismo |
|---|---|---|---|
| CLI non installata | "Codex non è installato su questo computer." + comando d'installazione per la distro | **Copia comando** · **Ricontrolla** · Usa un altro motore | Nessuno: Thock non installa nulla da solo |
| Accesso non fatto / scaduto | "Codex dice che non hai fatto l'accesso." (lo stato lo dà la CLI, non il portachiavi) | **Accedi** (apre il login della CLI nel riquadro Terminale) · Ricontrolla | Dopo un accesso riuscito, il messaggio parte da solo |
| Limite di uso | "Limite raggiunto fino alle 15:40 (tra 38 min)." | **Riprendi alle 15:40** (attiva/disattiva) · Cambia modello · Riprova ora | Se attivo, riprende all'ora del reset; riga di stato "In pausa fino alle 15:40" |
| Limite di frequenza / server pieno | "Il servizio è occupato." | **Riprova ora** | 3 tentativi con attese crescenti (2 s, 8 s, 30 s), contatore visibile "Nuovo tentativo tra 8 s" |
| Rete | "Connessione persa." | **Riprova ora** | Come sopra; se l'agente aveva già accettato il messaggio, lo dice (come Zed [C8]) |
| Processo chiuso (crash) | "Il processo di Claude Code si è chiuso (codice 137)." + ultime 10 righe di stderr, chiuse | **Riavvia e riprendi** · **Apri log** · Copia errore | Nessuno: un crash si guarda |
| Uscita troncata dal modello | "La risposta si è fermata al limite di lunghezza." | **Continua** | — |
| Contesto pieno | "La conversazione non entra più nel modello." | **Compatta e riprova** · Dirama in conversazione nuova | — |
| Rifiuto del modello | "Il modello ha rifiutato di rispondere." | Modifica messaggio · Riprova | — |

- **Tastiera**: con una scheda d'errore visibile, **Ctrl+R** = l'azione principale (la prima della riga).

## 16. Contesto: misuratore e compattazione

**Cosa fanno i migliori.** Roo disegna il contesto in **tre parti**: usato, riservato alla risposta, libero, con un tooltip che le spiega [C16]. Codex scrive "100% context left" nella riga di stato [C13]. Zed mostra i token vicino al selettore del profilo, avvisa "Thread reaching the token limit soon" / "Thread reached the token limit", e mentre compatta "Compacting Context…" → "Context Compacted" (o "Compaction Failed"/"Compaction Canceled") [C7][C8]. Claude Code: dopo un riassunto resta un segno **"Summarized conversation"** dove stavano i messaggi compressi, e i messaggi originali restano nella trascrizione [C2].

**Regola Thock.**
- Nella riga del composer, un **anello** con la percentuale usata. Clic o tooltip: barra in tre parti (usato / riservato alla risposta / libero) con i numeri, e sotto "Compatta ora".
- Colori: normale fino al 70 %, ambra dal 70 %, rosso dall'85 %. All'85 % una riga sopra il composer: "Contesto quasi pieno: verrà compattato a breve. Compatta ora · Dirama in una nuova".
- Durante la compattazione: riga di stato "Compatta il contesto…", il composer accetta messaggi in coda.
- Dopo: **separatore** nella conversazione "Contesto compattato · 142 messaggi riassunti · Mostra riassunto". I messaggi sopra restano visibili ma attenuati, con l'etichetta "Il modello non li vede più per intero".
- Motore che non dice quanto contesto usa: anello grigio con "n/d" e tooltip che spiega perché.

## 17. Costo e uso

**Cosa fanno i migliori.** Claude Code separa due mondi: con le API mostra un **costo stimato** ("Estimated cost: $0.55", per modello, calcolato in locale a prezzo di listino); con l'abbonamento il costo "isn't relevant for billing" e mostra invece **barre di uso del piano** [C3]. Nel desktop l'anello sotto il composer mostra l'uso del piano, condiviso con tutte le superfici [C5].

**Da evitare.** Euro o dollari quando paghi un abbonamento fisso (spaventa senza motivo); costi senza la parola "stimato".

**Regola Thock.**
- In fondo a ogni turno, piccolo e grigio: "38 s · ↓ 5,5k token" e, **solo per API a consumo**, "≈ 0,04 €".
- In cima alla conversazione (menu ⋯ → Dettagli): totale della conversazione, per modello, con la parola **stimato**.
- Abbonamenti (Claude, ChatGPT): niente euro; nella riga del composer accanto all'anello del contesto, un secondo indicatore "Piano 62 %" se la CLI lo fornisce, altrimenti nulla.
- Modelli locali: solo token e tempo.

## 18. Conversazioni lunghe: prestazioni

**Cosa fanno i migliori.** Roo usa una lista virtualizzata (`react-virtuoso`) con un margine di **3.000 px sopra e 1.000 px sotto** già disegnati, per non vedere buchi scorrendo [C15]. OpenCode conta il "budget" di righe da disegnare **per elementi visibili**: un gruppo chiuso pesa 1, qualunque cosa contenga [C24]. Zed ha la ricerca nella conversazione (barra apposita) [C8], Codex una "find in transcript" [C11].

**Regola Thock.**
- Lista virtualizzata con `@tanstack/react-virtual` (già tra le dipendenze di `packages/chat`), altezze misurate davvero, margine 3.000 px sopra / 1.000 px sotto.
- **Chiave stabile per ogni elemento**; i messaggi finiti non si ridisegnano a ogni pezzo di testo in arrivo (vale già da `AGENTS.md`). Solo l'ultimo messaggio è "vivo".
- Un gruppo di attività chiuso = una riga per la virtualizzazione; si misura di nuovo solo quando lo apri.
- Apertura di una conversazione lunga: si disegnano gli ultimi ~30 elementi e si va in fondo (fase "aggancio" del §3); il resto si carica salendo.
- **Ctrl+F** = cerca nella conversazione: barra in alto, contatore "3 di 17", **Invio/Shift+Invio** avanti/indietro; i risultati dentro gruppi chiusi li aprono.
- Obiettivo misurabile da fissare con un test ripetibile: 5.000 elementi, scorrimento senza scatti, < 16 ms per pezzo di testo in arrivo (misura da fare, non promessa).

## 19. Copiare ed esportare

**Cosa fanno i migliori.** Zed: tasto destro su una risposta → "Copy", "Copy as Markdown", "Copy This Agent Response", "Open Thread as Markdown"; più "Copy Code" sui blocchi e "Copy Command" sui comandi [C7][C8]. OpenCode ha tasti per copiare il messaggio ed esportare la sessione [C21].

**Regola Thock.**
- Su ogni blocco di codice: pulsante **Copia** in alto a destra (visibile al passaggio). Sui comandi: Copia comando / Copia output.
- Su ogni messaggio: **Copia** (Markdown). La selezione col mouse attraverso più messaggi copia **testo pulito**, senza pulsanti o etichette dentro.
- **Ctrl+Shift+C** (focus fuori dal composer) = copia l'ultima risposta dell'agente.
- Menu ⋯ della conversazione: **Esporta in Markdown** (file `.md` con data, motore, modello; strumenti come righe riassunte e output come blocchi chiusi `<details>`), **Copia tutta la conversazione**. Il ragionamento si include solo se spunti "con ragionamento".

---

## 20. Mappa dei tasti della conversazione

| Tasto | Dove | Azione |
|---|---|---|
| Invio | composer, agente fermo | Invia |
| Invio | composer, agente al lavoro | Metti in coda |
| Ctrl+Invio | composer, agente al lavoro | Inserisci ora (o "Ferma e invia") |
| Shift+Invio | composer | A capo |
| ↑ | composer vuoto | Riprende l'ultimo in coda, altrimenti l'ultimo inviato |
| Tab / → | composer vuoto con segnaposto | Accetta il suggerimento |
| Tab | composer, richiesta in attesa | Va alla scheda della richiesta |
| Esc | ovunque | Chiude popup → altrimenti ferma il turno |
| 1–4 / Y A N | scheda permesso con focus | Una volta / conversazione / progetto / rifiuta |
| ← → | scheda permesso | Richiesta precedente/successiva in attesa |
| 1–9, Spazio, Invio, Esc | scheda domanda | Scegli, spunta, conferma, "decidi tu" |
| 1–3, E | scheda piano | Approva auto / approva con conferma / continua / modifica |
| Alt+↑ / Alt+↓ | ovunque | Seleziona messaggio precedente/successivo |
| E C R Z F | messaggio selezionato | Modifica, Copia, Riprova, Torna qui, Dirama |
| Fine / Ctrl+Fine | conversazione / ovunque | In fondo e segui |
| Ctrl+O | ovunque | Ruota il livello di dettaglio |
| Ctrl+F | conversazione | Cerca |
| Ctrl+R | con un errore visibile | Azione principale dell'errore |
| Ctrl+Shift+R | ovunque | Riquadro Modifiche, ultimo turno |
| Ctrl+Shift+C | fuori dal composer | Copia ultima risposta |

Tutte ridefinibili (studio 1, Linux) e tutte con un nome nella palette Ctrl+K.

## 21. Cosa resta da decidere con Simone

1. Invio durante il lavoro = **coda** (scelta qui, come Zed e Claude Code) oppure **inserisci ora** (come Codex CLI e il nuovo Cursor)?
2. Le versioni dei messaggi (‹ 2/2 ›) valgono la complessità, o basta "Dirama"?
3. Checkpoint di tutta la cartella a ogni messaggio: su repository grandi costa spazio (Cline lo ammette [C19]). Limite di dimensione o pulizia dopo N giorni?

---

## Fonti

Verifica con `python3 ~/giuria-ui/verifica.py stdin` il 2026-12-14. **31 indirizzi controllati, 30 reggono** ("confermata"); il 31º (`ReasoningBlock.tsx` di Roo) non regge ed è escluso. Al primo passaggio 23 erano confermati e 7 risultavano "pagina vera, dato assente" perché il testo di controllo usava nomi di variabili scritti diversamente; ricontrollati con una frase copiata dalla pagina, sono confermati tutti e 7. "Confermata" vuol dire che la pagina esiste e contiene il testo citato, non che la mia lettura sia giusta. Le pagine di codice sono il ramo principale al 2026-12-14 e possono cambiare.

Documentazione e note di rilascio:
- [C1] Claude Code — Interactive mode: https://code.claude.com/docs/en/interactive-mode
- [C2] Claude Code — Checkpointing: https://code.claude.com/docs/en/checkpointing
- [C3] Claude Code — Manage costs: https://code.claude.com/docs/en/costs
- [C4] Claude Code — Permission modes: https://code.claude.com/docs/en/permission-modes
- [C5] Claude Code — Desktop application: https://code.claude.com/docs/en/desktop
- [C6] Claude Code — Tools reference (AskUserQuestion): https://code.claude.com/docs/en/tools-reference
- [C7] Zed — Agent Panel: https://zed.dev/docs/ai/agent-panel
- [C12] Codex, issue #32709 (coda e Steer nell'app): https://github.com/openai/codex/issues/32709
- [C13] Codex CLI: https://learn.chatgpt.com/docs/codex/cli
- [C18] Roo Code — Checkpoints: https://roocodeinc.github.io/Roo-Code/features/checkpoints
- [C19] Cline — Checkpoints: https://docs.cline.bot/core-workflows/checkpoints
- [C20] OpenCode — TUI: https://opencode.ai/docs/tui/
- [C21] OpenCode — Keybinds: https://opencode.ai/docs/keybinds/
- [C25] VS Code — Approvals: https://code.visualstudio.com/docs/agents/run/approvals
- [C26] VS Code — Review and revert agent changes: https://code.visualstudio.com/docs/agents/run/review-code-edits
- [C27] Cursor changelog 1.4: https://cursor.com/changelog/1-4
- [C28] Cursor changelog 1.2: https://cursor.com/changelog/1-2
- [C29] Conductor — Checkpoints: https://www.conductor.build/docs/reference/checkpoints
- [C30] Warp — The Block Model: https://www.warp.dev/blog/block-model-behind-warps-agentic-development-environment

Codice sorgente (letto direttamente):
- [C8] Zed `thread_view.rs` (permessi, errori, coda, troncamento): https://raw.githubusercontent.com/zed-industries/zed/main/crates/agent_ui/src/conversation_view/thread_view.rs
- [C9] Zed `entry_view_state.rs` (apertura/chiusura automatica del ragionamento): https://raw.githubusercontent.com/zed-industries/zed/main/crates/agent_ui/src/entry_view_state.rs
- [C10] Codex `approval_overlay.rs` (scelte dei permessi, coda delle richieste): https://raw.githubusercontent.com/openai/codex/main/codex-rs/tui/src/bottom_pane/approval_overlay.rs
- [C11] Codex `keymap.rs` (tasti predefiniti): https://raw.githubusercontent.com/openai/codex/main/codex-rs/tui/src/keymap.rs
- [C14] Roo Code `useScrollLifecycle.ts`: https://raw.githubusercontent.com/RooCodeInc/Roo-Code/main/webview-ui/src/hooks/useScrollLifecycle.ts
- [C15] Roo Code `ChatView.tsx`: https://raw.githubusercontent.com/RooCodeInc/Roo-Code/main/webview-ui/src/components/chat/ChatView.tsx
- [C16] Roo Code `ContextWindowProgress.tsx`: https://raw.githubusercontent.com/RooCodeInc/Roo-Code/main/webview-ui/src/components/chat/ContextWindowProgress.tsx
- [C17] Roo Code `FollowUpSuggest.tsx`: https://raw.githubusercontent.com/RooCodeInc/Roo-Code/main/webview-ui/src/components/chat/FollowUpSuggest.tsx
- [C22] OpenCode `activity-summary.ts`: https://raw.githubusercontent.com/anomalyco/opencode/dev/packages/tui/src/routes/session/activity-summary.ts
- [C23] OpenCode `permission.tsx`: https://raw.githubusercontent.com/anomalyco/opencode/dev/packages/tui/src/routes/session/permission.tsx
- [C24] OpenCode `mount-budget.ts`: https://raw.githubusercontent.com/anomalyco/opencode/dev/packages/tui/src/routes/session/mount-budget.ts

Non coperti da fonti primarie che reggono: Cursor (la documentazione `cursor.com/docs/...` reindirizza a pagine "Grok Build", marchio ambiguo: usate solo le note di rilascio) e GitHub Copilot fuori da VS Code. Il titolo con i secondi del ragionamento in Roo viene da `ReasoningBlock.tsx`: letto, ma la verifica (31º indirizzo, due tentativi) dà "pagina vera, dato assente", quindi non è citato come fonte.
