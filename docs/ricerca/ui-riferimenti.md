# Riferimenti UI/UX per il ridisegno di Thock

> Data: 2026-12-14. Scopo: capire cosa fanno bene (e male) le app migliori del settore prima di ridisegnare l'interfaccia di Thock, ereditata da desktop-cc-gui.
> Le fonti sono numerate [F1]…[F17] e sono elencate in fondo. Ogni fonte è passata da `~/giuria-ui/verifica.py`; sono rimaste solo quelle che reggono.
> Le scorciatoie sono scritte per Linux (Ctrl al posto di Cmd sul Mac).

Alcune parole che tornano spesso:

- **diff**: la vista "prima/dopo" di un file, con le righe aggiunte in verde e tolte in rosso.
- **hunk**: un singolo blocco di righe cambiate dentro un diff. Accettare "per hunk" vuol dire tenere un pezzo e scartarne un altro nello stesso file.
- **worktree**: una seconda copia di lavoro dello stesso repository git, su un altro ramo, in un'altra cartella. Serve a far lavorare due agenti in parallelo senza che si pestino i piedi.
- **composer**: la casella dove scrivi il messaggio, con i suoi controlli intorno (modello, modalità, allegati).
- **palette dei comandi**: la finestrella che si apre con una scorciatoia, dove scrivi il nome di un'azione e la esegui senza cercarla nei menu.

---

## 1. Claude Code desktop (scheda Code dell'app Claude)

L'app più vicina a quello che Thock vuole essere: sessioni con un agente su una cartella di progetto, con diff, terminale e anteprima.

**Da prendere**

- **Barra laterale = elenco delle sessioni**, con "+ New" in cima, raggruppamento e ordinamento scelti dall'utente, e "Archive" dal menu della sessione. Le sessioni vecchie si archiviano, non si cancellano [F1].
- **Vista divisa**: Alt+clic su una sessione la apre affiancata; il riquadro non attivo viene **attenuato** ("the other pane is dimmed"), così si capisce sempre dove si sta scrivendo [F1].
- **Riquadri a tipi fissi**: chat, diff, browser, terminale, file, piano, attività, sotto-agente. Si trascinano per la linguetta, si ridimensionano dal bordo, si **minimizzano** invece di chiuderli [F1].
- **Modalità di permesso nella riga sotto il composer**: Manual, Accept edits, Plan, Auto, Bypass. Si cambia anche a sessione in corso, con una scorciatoia dedicata [F1]. Il punto chiave: l'utente vede *sempre*, accanto a dove scrive, quanta autonomia ha l'agente.
- **Contatore `+12 -1`** che appare dopo le modifiche: un clic apre il diff file per file [F2]. Nel diff si passa il mouse su una riga, si clicca il **+** e si scrive un commento; Ctrl+Invio manda tutti i commenti all'agente in un colpo [F1].
- **Pannello dettagli della sessione** a schede: ambiente, modifiche, attività in corso, uso del contesto in percentuale [F1].
- **Notifica di sistema** quando una sessione finisce e non la stai guardando [F1].
- **Scorciatoie poche e coerenti**: Ctrl+N nuova sessione, Ctrl+Tab cambia sessione, Esc ferma la risposta, Ctrl+/ mostra tutte le scorciatoie [F1].

**Da evitare**

- Troppi tipi di riquadro aperti insieme rendono la finestra un cruscotto. Per Thock: all'inizio chat + un solo riquadro laterale alla volta.
- La modalità "Bypass" va nascosta dietro un'impostazione esplicita, come fa Claude (va abilitata nelle impostazioni prima di comparire) [F1].

## 2. Codex nell'app desktop di ChatGPT (ex app Codex)

Thread raggruppati per progetto e un **pannello di revisione** che è il migliore visto in questa ricerca.

**Da prendere**

- **Il pannello di revisione mostra lo stato reale di git**, non solo quello che ha toccato l'agente. Ha cinque viste: Unstaged (predefinita), Staged, Commit, Branch (differenze rispetto al ramo base), **Last turn** (solo l'ultimo turno dell'agente) [F3].
- **Tre livelli di azione**: tutto il diff ("Stage all", "Revert all"), un file, un singolo hunk [F3].
- **Commenti in linea**: passi sulla riga, clicchi **+**, scrivi; poi chiedi all'agente di occuparsene [F3].
- **Clic sul nome del file** = apre il file nell'editor scelto; clic sullo sfondo della riga del file = espande/chiude il diff [F3]. Due bersagli diversi, ognuno con un solo significato.
- **`/review` nel composer** per far rivedere il codice contro il ramo base o le modifiche non salvate in commit; i commenti compaiono nel pannello di revisione [F3].

**Da evitare**

- Il pannello richiede un repository git e altrimenti sparisce [F3]. Thock deve mostrare uno **stato vuoto che spiega perché** ("questa cartella non è un repository git — inizializza") invece di nascondere il pannello.

## 3. Zed (pannello agente)

Editor veloce, molto da tastiera. Il pannello agente è la sua parte più curata.

**Da prendere**

- **Barra a fisarmonica sopra il composer** con il riepilogo dei file toccati; il pulsante "Review Changes" (Ctrl+Shift+R) apre una scheda con tutte le modifiche, accettabili o rifiutabili **hunk per hunk** o in blocco [F6].
- **Messaggi in coda**: se scrivi mentre l'agente lavora, il messaggio va in coda; lo puoi modificare, togliere, o mandare subito ("Send Now") [F6]. Thock oggi non ha un comportamento chiaro qui.
- **@-menzioni ricche**: file, cartelle, simboli, thread precedenti, diagnostica, diff di ramo, URL. Incollare più righe le trasforma da sole in una menzione [F6].
- **Uso dei token visibile** vicino al selettore del profilo, e un avviso quando ci si avvicina al limite [F6].
- **Profili dell'agente**: insiemi di strumenti (anche MCP) attivabili per thread [F6]. Per Thock: un selettore "che cosa può fare l'agente" vicino al composer.
- **Tutto è un'azione con un nome** (`agent::OpenAgentDiff`, `agent::AuthorizeToolCall`…) richiamabile da tastiera [F7]. È la base di una palette dei comandi seria.

**Da evitare**

- Per un periodo Zed chiedeva di **approvare una modifica senza vederne il diff**, e il diff si vedeva solo dopo [F8]. Lezione: la richiesta di permesso per una modifica deve mostrare il diff *dentro* la richiesta.

## 4. Cursor (finestra Agents, dalla versione 3)

**Da prendere**

- Una **finestra dedicata agli agenti**, separata dall'editor, per farne girare molti in parallelo: in locale, in worktree, nel cloud, via SSH. Si può tornare all'editor o tenerle aperte entrambe [F9].
- **Layout a tessere** (dalla 3.1): dividi la vista in riquadri, ognuno con un agente; trascini gli agenti nelle tessere, espandi un riquadro per concentrarti, con scorciatoie per spostarti [F10].

**Da evitare**

- Due interfacce (editor e finestra agenti) con funzioni che si sovrappongono: Cursor stesso ha tolto i cloud agent dall'editor per chiarire [F9]. Thock deve avere **un solo posto** per ogni cosa.

## 5. VS Code + Copilot Chat

Il riferimento più dettagliato su **come rivedere modifiche già scritte su disco**.

**Da prendere**

- **Keep / Undo** su ogni modifica, su ogni file, o su tutto. "Keep" toglie solo lo stato "da rivedere"; non fa stage né commit. "Undo" annulla la modifica senza riavvolgere la conversazione [F11].
- Dopo Keep/Undo l'editor **salta da solo alla prossima modifica in attesa** (disattivabile) [F11]. Rivedere diventa un ritmo: guarda, decidi, avanti.
- **Pillola sopra il composer** con numero di file e statistiche del diff [F11].
- **Checkpoint**: prima di ogni richiesta si fotografano i file toccati; passando sopra una richiesta precedente compare "Restore Checkpoint". Avvisa onestamente che **non annulla comandi già eseguiti, richieste di rete o deploy** [F11].

**Da evitare**

- Due sistemi di annullamento (Undo per modifica e checkpoint per richiesta) con regole diverse confondono. In Thock: uno solo, spiegato con una frase sotto il pulsante.

## 6. Warp

Terminale moderno con agente integrato. L'idea forte sono i **blocchi**.

**Da prendere**

- **Ogni comando e il suo output sono un blocco unico** [F14]: si seleziona tutto l'output con un gesto, ci si sposta tra comandi con un tasto, si agisce sul blocco intero [F14].
- **I comandi lanciati dall'agente compaiono come riassunti compatti dentro la conversazione, espandibili a richiesta** [F14]. È esattamente come Thock dovrebbe mostrare le chiamate agli strumenti: una riga chiusa ("ha eseguito `npm test` — 2 errori"), aperta solo se serve.
- **Blocchi come contesto**: selezioni blocchi del terminale e li alleghi al messaggio per l'agente [F13]. Per Thock: "manda questo output all'agente" dal terminale integrato.
- **Due modalità esplicite**, terminale e agente, con `/agent` o Ctrl+Shift+Invio per passare all'agente [F12].

**Da evitare**

- Mescolare nello stesso elenco blocchi del terminale e blocchi della conversazione rende difficile ritrovare le cose; Warp stesso li separa (i comandi dentro una conversazione restano solo lì) [F12].

## 7. Conductor

App Mac per far girare più agenti (Claude Code, Codex, Cursor, OpenCode) in parallelo, ognuno nel suo worktree [F16].

**Da prendere**

- **Un workspace = un ramo + una worktree**: si avvia, si rivede, si unisce o si archivia separatamente dagli altri. Ctrl+N crea un workspace [F15].
- **Regola chiara su quando dividere**: workspace diversi se i lavori devono arrivare separati; più agenti nello stesso workspace se condividono ramo e contesto [F15]. Thock può mostrarla come suggerimento quando si crea un thread.
- **Impostazioni del repository in un file versionato** (`.conductor/settings.toml`) da condividere col team [F16].

**Da evitare**

- Moltiplicare le cartelle senza dire dove sono e quando vengono cancellate. Thock deve mostrare il percorso della worktree e la politica di pulizia.

## 8. Raycast

Lanciatore per Mac; il modello di riferimento per l'uso da tastiera.

**Da prendere**

- **Invio = azione principale, Ctrl+K = tutte le azioni** sull'elemento selezionato [F20][F21]. La prima voce del pannello è sempre l'azione principale [F20].
- **Ogni azione mostra la sua scorciatoia a destra**, così si impara usando [F20].
- **Si filtra scrivendo**, con ricerca approssimata; durante la ricerca le sezioni si appiattiscono in un unico elenco [F20].
- **Esc torna indietro di un livello**; se il campo è vuoto, chiude [F21].

**Da evitare**

- Raycast vive di scorciatoie con Cmd; su Linux molte combinazioni sono prese dal desktop (GNOME/KDE). Thock deve permettere di **ridefinire** le scorciatoie.

## 9. Ghostty

Terminale veloce; utile per capire come sembrare "a casa" su Linux.

**Da prendere**

- Su Linux usa **GTK4** e componenti nativi per schede, divisioni e messaggi d'errore; il nucleo è condiviso (`libghostty`) e l'interfaccia segue le convenzioni di ogni sistema, con scorciatoie diverse fra Mac e Linux [F22].
- Ammette che su Linux "nativo" dipende dal desktop [F22]: per Thock vuol dire rispettare tema chiaro/scuro del sistema, decorazioni della finestra e scorciatoie Linux, senza imitare macOS.

**Da evitare**

- Configurazione solo da file di testo: bella per chi smanetta, ma Thock deve avere impostazioni visibili e il file come opzione avanzata.

## 10. Linear (senza fonte confermata)

Nessuna pagina di Linear sul suo ridisegno ha retto alla verifica automatica (le pagine sono generate dal browser e lo strumento non trova il testo). Le indicazioni qui sotto sono **da controllare guardando l'app dal vivo**, non da prendere per buone:

- barra laterale un po' più scura/attenuata, perché l'area di lavoro abbia la precedenza;
- meno icone, più piccole, senza sfondi colorati; meno linee di separazione;
- grigi caldi poco saturi invece di blu freddi;
- densità alta ma ordinata: tante informazioni senza rumore.

---

## Pattern comuni

Quello su cui quasi tutte concordano:

1. **Tre zone fisse**: a sinistra l'elenco (sessioni/thread raggruppati per progetto), al centro la conversazione, a destra un riquadro contestuale (diff, terminale, file) che si apre e si chiude [F1][F3][F6][F10].
2. **Il composer è il centro di controllo**: modello, modalità di permesso, profilo strumenti e uso del contesto stanno sulla riga del composer, non nelle impostazioni [F1][F6].
3. **Le modifiche si riassumono sopra il composer** (pillola o fisarmonica con file e `+/-`) e si aprono in una vista diff dedicata [F2][F6][F11].
4. **Revisione a tre livelli**: tutto, file, hunk; con Keep/Undo o Stage/Revert [F3][F6][F11].
5. **Commenti sulle righe del diff mandati all'agente** come istruzioni [F1][F3].
6. **Chiamate agli strumenti compresse**: una riga di riepilogo, dettagli a richiesta [F14][F6].
7. **Lavoro in parallelo con worktree**, un ramo per lavoro, con archiviazione invece di cancellazione [F1][F9][F15].
8. **Tutto raggiungibile da tastiera**, con l'elenco delle scorciatoie richiamabile e le scorciatoie scritte accanto alle azioni [F1][F7][F20].
9. **Annullare è possibile ma con limiti dichiarati** (checkpoint che non annullano comandi esterni) [F11].
10. **Avvisi quando serve l'utente**: notifica quando un agente finisce o aspetta un permesso [F1].

## Proposte per Thock

In ordine di priorità (prima quelle che cambiano di più l'uso quotidiano con meno lavoro).

1. **Layout a tre zone fisse.** Sinistra: progetti → thread. Centro: conversazione. Destra: un solo riquadro alla volta (Modifiche / Terminale / File / Git), scelto da schede in alto e chiudibile con Ctrl+\\. Niente pannelli galleggianti.
2. **Riga di stato del composer.** Sotto la casella: motore (Claude Code, Codex, Gemini, API, locale) + modello, modalità di permesso, profilo strumenti/MCP, uso del contesto in %. Ogni elemento cliccabile e con scorciatoia (es. Ctrl+Shift+M per la modalità, come Claude [F1]).
3. **Chiamate agli strumenti come righe compresse.** Icona + verbo + oggetto + esito ("Ha letto `src/app.tsx`", "Ha eseguito `cargo test` — 3 falliti"). Clic per espandere l'output. Le letture consecutive si raggruppano ("Ha letto 7 file"). Ispirazione: Warp [F14].
4. **Richiesta di permesso dentro il flusso, con il diff incluso.** Una scheda nella conversazione con: cosa vuole fare, il diff o il comando completo, e tre pulsanti — Consenti una volta (Invio), Consenti sempre per questo strumento, Rifiuta (Esc). Mai approvare alla cieca (lezione Zed [F8]). "Consenti sempre" si applica anche alle altre richieste uguali già in attesa.
5. **Pillola delle modifiche sopra il composer** (`4 file · +120 −18`), che apre il riquadro Modifiche [F2][F11].
6. **Riquadro Modifiche sul modello Codex**: viste Ultimo turno / Non in stage / In stage / Ramo; azioni su tutto, file, hunk; salto automatico alla prossima modifica dopo ogni decisione [F3][F11].
7. **Commenti sulle righe del diff** con il + al passaggio del mouse, raccolti e inviati all'agente con Ctrl+Invio [F1][F3].
8. **Palette dei comandi unica (Ctrl+K)** in stile Raycast: cerca azioni, thread, file, impostazioni; Invio = azione principale; scorciatoia scritta a destra di ogni voce; Esc torna indietro [F20][F21]. Ogni azione dell'app ha un nome e passa di qui, come in Zed [F7].
9. **Messaggi in coda visibili** mentre l'agente lavora: modificabili, eliminabili, "manda subito" [F6].
10. **Stati della sessione nella barra laterale**: un pallino per "sta lavorando", "aspetta te" (permesso o domanda), "finito", "errore", più notifica di sistema quando aspetta te e non la stai guardando [F1].
11. **Thread in worktree su richiesta**: al momento di creare un thread, scelta "nella cartella" o "in una copia separata (worktree)", con percorso mostrato e regola di pulizia dichiarata [F15][F3].
12. **Stati vuoti, di caricamento e d'errore che spiegano.** Vuoto: cosa si può fare e un pulsante (es. "non è un repository git — inizializza"). Caricamento: scheletro della forma finale, non spinner a schermo intero. Errore: cosa è successo, in parole semplici, e il pulsante per riprovare o aprire il log.
13. **Un solo meccanismo per tornare indietro**: checkpoint per messaggio ("Ripristina a qui"), con la frase fissa "non annulla comandi già eseguiti né servizi esterni" [F11].
14. **Aspetto calmo e Linux-nativo**: barra laterale attenuata, poche icone, separatori leggeri, un carattere per l'interfaccia e uno monospaziato per codice e output; tema chiaro/scuro dal sistema; scorciatoie Linux ridefinibili [F22]. Da validare guardando Linear dal vivo (sezione 10).
15. **Vista affiancata di due thread** (Alt+clic), con il riquadro non attivo attenuato [F1]; tessere multiple solo più avanti [F10].

---

## Fonti

Verifica con `python3 ~/giuria-ui/verifica.py stdin` il 2026-12-14.
**29 indirizzi controllati, 19 reggono** ("confermata"); 9 sono pagine vere dove lo strumento non trova il testo (pagine generate dal browser: Linear, parte della documentazione Codex e Ghostty) e 1 inesistente. Alcune fonti sono state ricontrollate con il nome esatto della pagina dopo un primo esito negativo. Nel testo ne uso 17; le altre due che reggono (una pagina di documentazione "Grok Build" che replica quella di Cursor, di marchio ambiguo, e il "Linear Method", che non parla di interfaccia) sono state lasciate fuori.

- [F1] Claude Code Docs — Desktop application: https://code.claude.com/docs/en/desktop
- [F2] Claude Code Docs — Get started with the desktop app: https://code.claude.com/docs/en/desktop-quickstart
- [F3] ChatGPT/Codex — Code review (app): https://learn.chatgpt.com/docs/code-review?surface=app
- [F6] Zed Docs — Agent Panel: https://zed.dev/docs/ai/agent-panel
- [F7] Zed Docs — All Actions: https://zed.dev/docs/all-actions
- [F8] Zed, discussione #47695 (diff prima di approvare): https://github.com/zed-industries/zed/discussions/47695
- [F9] Cursor changelog 3.0 — New Cursor Interface: https://cursor.com/changelog/3-0
- [F10] Cursor changelog 3.1 — Tiled Layout: https://cursor.com/changelog/3-1
- [F11] VS Code Docs — Review and revert agent changes: https://code.visualstudio.com/docs/agents/run/review-code-edits
- [F12] Warp Docs — Terminal and Agent modes: https://docs.warp.dev/agents/local-agents/interacting-with-agents/terminal-and-agent-modes/
- [F13] Warp Docs — Blocks as Context: https://docs.warp.dev/agents/local-agents/agent-context/blocks-as-context/
- [F14] Warp blog — The Block Model Behind Warp's ADE: https://www.warp.dev/blog/block-model-behind-warps-agentic-development-environment
- [F15] Conductor Docs — Parallel agents: https://www.conductor.build/docs/concepts/parallel-agents
- [F16] Conductor — indice della documentazione: https://www.conductor.build/llms.txt
- [F20] Raycast Manual — Action Panel: https://manual.raycast.com/action-panel
- [F21] Raycast Manual — Keyboard Shortcuts: https://manual.raycast.com/keyboard-shortcuts
- [F22] Ghostty Docs — About: https://ghostty.org/docs/about

Numeri mancanti (F4, F5, F17–F19, F23, F24): fonti scartate perché non reggevano o non usate.
