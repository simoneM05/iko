# Thock: guscio dell'app e tastiera

> Data: 2026-12-14. Specifica per la ricostruzione dell'interfaccia: com'è fatta la finestra (il "guscio"), la barra laterale, la palette dei comandi, le scorciatoie, il focus e le impostazioni.
> Parte da [`../ui-riferimenti.md`](../ui-riferimenti.md) e non ripete quello che c'è lì (layout a tre zone, pallini di stato, palette in stile Raycast, ecc.): qui si fissano numeri e regole.
> Fonti numerate [S1]…[S26], elencate in fondo, tutte passate da `~/giuria-ui/verifica.py`.
> Le scorciatoie sono scritte per Linux. Parole: **progetto** (una cartella), **conversazione** (una sessione con un agente dentro un progetto).

Due parole che tornano:

- **focus**: l'elemento che riceve i tasti in questo momento (il campo dove scrivi, la riga evidenziata dell'elenco).
- **riquadro destro**: la zona a destra con le schede Modifiche / Terminale / File. Una sola scheda visibile alla volta, chiuso all'avvio.

---

## 1. Il guscio: zone, misure, finestra stretta

### 1.1 Disposizione

```
┌──────────────┬─────────────────────────────────────────────────────────┐
│ testata      │ testata principale: titolo · progetto › ramo   [⧉][≡][–□×]│
│ barra lat.   ├───────────────────────────────┬─────────────────────────┤
│              │                               │ Modifiche|Terminale|File│
│ progetti     │   conversazione               │                         │
│  └ conversaz.│   (colonna centrata)          │   riquadro destro       │
│              │                               │                         │
│ Archivio  ⚙  │   [ composer ]                │                         │
└──────────────┴───────────────────────────────┴─────────────────────────┘
```

- La **barra laterale è alta quanto la finestra** e ha la sua piccola testata. È lo schema GNOME: la barra laterale "taglia" la barra del titolo [S3].
- Il **riquadro destro sta sotto la testata principale**, non la taglia: GNOME chiama questo tipo di pannello "utility pane", lo vuole a destra quando è subordinato alla vista principale, e dice che non interseca la barra del titolo [S4]. Vantaggio pratico: i pulsanti della finestra e il menu restano sempre nello stesso punto, in alto a destra, qualunque cosa sia aperta.
- **Nessuna barra di stato in basso.** Quello che c'è oggi in `AppStatusBar` trova casa altrove (vedi §5.2).

### 1.2 Misure

| Zona | Predefinita | Minimo | Massimo | Note |
|---|---|---|---|---|
| Barra laterale | 260 px | 200 px | 360 px | Trascinata sotto il minimo si chiude. libadwaita di serie usa 25% della finestra tra 180 e 280 [S6]; Thock va un po' più largo perché i titoli delle conversazioni sono lunghi. |
| Centro | tutto il resto | 520 px | — | La colonna di testo e il composer restano larghi al massimo ~760 px e centrati (impostazione esistente "larghezza colonna"). GNOME chiede contenitori con larghezza massima sulle finestre grandi [S5]. |
| Riquadro destro | 440 px | 360 px | 60% della finestra | Una sola larghezza, condivisa dalle tre schede. |
| Testate | ~46 px | | | Poche icone, sempre un tratto vuoto per trascinare la finestra [S2]. |
| Finestra | 1280×800 al primo avvio | 480×400 | | GNOME chiede che tutto funzioni a 1024×600 [S5]. |

- Le misure si salvano alla fine del trascinamento, non a ogni pixel (in react-resizable-panels: `onLayoutChanged`, pensato apposta per salvare) [S13].
- **Doppio clic sul bordo** = torna alla misura predefinita.
- I bordi trascinabili sono anche raggiungibili da tastiera (Tab ci arriva, frecce ridimensionano): la libreria lo fa se si usano i suoi `Separator` [S13].
- Libreria: **react-resizable-panels**. Accetta misure in pixel (non solo percentuali), ha pannelli `collapsible` con `collapsedSize` e `minSize` [S13]. Oggi non è tra le dipendenze: va aggiunta.

### 1.3 Regole quando la finestra si stringe

Invece di soglie fisse per tutto, una regola sola più una soglia. È quello che consiglia GNOME: progettare partendo dalla misura più piccola e far sì che ogni contenitore stia bene senza che l'utente debba ridimensionare a mano [S5]; KDE dice lo stesso: barra laterale "su richiesta" e pannelli di contesto "su richiesta" quando lo spazio manca [S10].

1. **Riquadro destro affiancato solo se il centro resta ≥ 520 px.** Altrimenti si apre **sovrapposto** al centro, da destra, con un'ombra; F9 o Esc (vedi §4.4) lo chiudono. È esattamente il comportamento che GNOME chiede per gli utility pane [S4] e che libadwaita fa con lo split view "collapsed" [S6].
   Esempio a 1024 px: barra laterale 260 + centro 520 + riquadro 360 = 1140, non ci sta → sovrapposto. Chiudendo la barra laterale (Ctrl+B) il riquadro torna affiancato da solo.
2. **Sotto i 720 px la barra laterale diventa un cassetto** sovrapposto, chiuso di base; nella testata principale compare il pulsante per aprirlo. Scegliere una conversazione chiude il cassetto. (libadwaita usa lo stesso schema con un breakpoint a 400 sp [S7]; Thock lo alza perché il centro ha bisogno di 520.)
3. **Sotto i 520 px il riquadro destro prende tutta la larghezza**, con un pulsante "indietro".
4. I passaggi sono animati e brevi (150–200 ms), niente salti [S5].
5. La scelta dell'utente vince: se ha chiuso la barra laterale, allargando la finestra non si riapre da sola.

### 1.4 Barra del titolo su Linux: decisione

**Decisione: barra del titolo integrata, disegnata da Thock (`"decorations": false` in Tauri), con un'opzione "Usa la barra del titolo di sistema".**

Perché:

- Su GNOME con Wayland il compositore (Mutter) **non disegna le decorazioni delle finestre**: nella tabella del protocollo `xdg-decoration` Mutter risulta senza supporto, KWin sì [S12]. Quindi su GNOME qualcuno dentro l'app le deve disegnare comunque. Lasciandolo fare a Tauri/GTK si ottiene una barra grigia in più, sopra le nostre testate, con un aspetto che non c'entra: 46 px sprecati.
- Le testate di Thock fanno già da barra del titolo, come le header bar di GNOME [S2].

Come farla bene:

- **Trascinamento**: attributo `data-tauri-drag-region` sulle zone vuote delle testate. Vale solo sull'elemento su cui è messo, non sui figli: va messo su ogni pezzo vuoto, mai sui pulsanti [S11].
- **Doppio clic = ingrandisci/ripristina**: va scritto a mano (`toggleMaximize`), la guida Tauri mostra come, con `startDragging` per il trascinamento [S11].
- **Pulsanti finestra**: in alto a destra, nell'ordine scelto dal sistema. Sul computer di Simone `org.gnome.desktop.wm.preferences button-layout` vale `':minimize,maximize,close'` (tre pulsanti, a destra). Il backend legge questa chiave e la passa all'interfaccia; se non c'è, solo "chiudi" a destra.
- **Clic destro sulla testata**: un piccolo menu proprio (Riduci, Ingrandisci, Chiudi), perché Alt+Spazio, il menu finestra del sistema, è riservato [S1].
- **Opzione di sistema** in Generale › Finestra: per KDE (KWin decora da sé [S12]) e per i gestori a tasselli. Cambiarla richiede il riavvio, come oggi l'impostazione `titlebar`.
- **Da provare sul desktop prima di chiudere la decisione**: bordi di ridimensionamento, ombra e angoli arrotondati con le decorazioni spente su GNOME Wayland. Se mancano, ripiego: decorazioni di sistema su KDE, integrate solo su GNOME.

---

## 2. Barra laterale

### 2.1 Struttura

Dall'alto in basso:

1. **Testata**: pulsante "Nuova conversazione" (Ctrl+N), pulsante filtro, pulsante "nascondi barra" (Ctrl+B).
2. **Gruppo "Aspettano te"**, solo quando non è vuoto: tutte le conversazioni, di qualunque progetto, ferme su un permesso o una domanda. È la cosa che si cerca più spesso, quindi sta in cima.
3. **Albero progetti → conversazioni.**
   - Progetto: freccina, nome, `+` al passaggio del mouse (nuova conversazione lì dentro). Chiuso, mostra il pallino più urgente fra le sue conversazioni.
   - Conversazione: pallino, titolo su una riga con i puntini se è lungo, a destra il tempo relativo ("3 min"); al passaggio del mouse il tempo lascia il posto al pulsante `…`. Icona del ramo se vive in una worktree.
   - Ordine delle conversazioni: **ultima attività in cima** (è il consiglio GNOME per elenchi che cambiano spesso [S3]); quelle **fissate** stanno sopra, in ordine di fissaggio.
   - Per progetto se ne vedono N (impostazione esistente `sidebarThreadLimit`, di base 5), poi una riga "Mostra altre (12)".
   - Ordine dei progetti: **a mano**, trascinando.
4. **Piede**: "Archivio", indicatore di scansione/sincronizzazione (oggi nella barra di stato), ingranaggio delle impostazioni (Ctrl+,).

### 2.2 Pallini di stato

| Stato | Segno | Priorità |
|---|---|---|
| Aspetta te (permesso o domanda) | pallino ambra pieno con anello | 1 |
| Errore | pallino rosso | 2 |
| Sta lavorando | pallino animato lento (si ferma se il sistema chiede movimento ridotto) | 3 |
| Finita, da leggere | pallino pieno del colore d'accento | 4 |
| A riposo, già letta | niente | — |

Il colore non basta mai da solo: forma diversa per "aspetta te", e lo stato scritto nel nome accessibile della riga ("Refactor login, aspetta te").

### 2.3 Cercare e filtrare

- **Ctrl+F è "cerca qui"**: con il focus nella barra laterale apre il campo filtro; nella conversazione cerca nel testo; nella scheda File filtra i file. GNOME definisce Ctrl+F proprio come "mostra la ricerca della vista corrente", con Ctrl+G / Shift+Ctrl+G per risultato successivo/precedente [S1].
- Il filtro cerca in titoli e nomi di progetto, con corrispondenza approssimata; i progetti con risultati si aprono, gli altri spariscono. Esc svuota il filtro e riporta il focus all'albero.
- Un menu nel campo filtro: **Tutte / Aspettano te / In corso / Archiviate**.
- Senza aprire il filtro, **scrivere lettere con il focus sull'albero salta alla riga che inizia così** (type-ahead). Le linee guida W3C lo raccomandano per tutti gli alberi, soprattutto sopra 7 voci di primo livello [S15].
- Per cercare dentro i messaggi si usa la palette (§3), non la barra laterale.

### 2.4 Riordinare

- Si trascinano **solo i progetti**: tutta la riga è la maniglia, il trascinamento parte dopo 4 px, una linea mostra dove cadrà.
- Le conversazioni **non** si trascinano: il loro ordine è il tempo. Per tenerne una in alto: "Fissa in alto".
- Da tastiera: **Alt+Shift+↑ / ↓** sposta il progetto col focus; un annuncio per i lettori di schermo dice "Progetto spostato, posizione 2 di 5".
- Trascinare una cartella dal file manager sulla barra laterale = aggiungi progetto.

### 2.5 Menu contestuale

Si apre con clic destro, con il pulsante `…`, o con il tasto Menu / Shift+F10 (il tasto Menu esiste apposta per aprire il menu contestuale da tastiera [S8]). Ogni voce mostra la sua scorciatoia a destra.

**Conversazione**: Apri · Apri affiancata (Ctrl+Invio) · Rinomina (F2) · Fissa in alto / Togli · Copia ID · Apri cartella della worktree · — · Archivia (Canc).
**Progetto**: Nuova conversazione qui · Apri nel file manager · Apri nel terminale · Impostazioni del progetto · Rinomina (F2) · Comprimi tutto · — · Rimuovi da Thock (non tocca i file sul disco; lo dice nella conferma).

### 2.6 Archiviare

- "Archivia" non chiede conferma: compare un avviso "Archiviata · Annulla" per 6 secondi, e Ctrl+Z annulla finché è visibile.
- Se la conversazione sta lavorando, prima chiede: "L'agente è ancora al lavoro. Fermarlo e archiviare?".
- **Archivio** (in fondo alla barra) apre al centro l'elenco delle archiviate, con ricerca, "Ripristina" ed "Elimina per sempre" (questa sì con conferma). Sostituisce l'attuale sezione `archivedSessions` delle impostazioni.
- Le archiviate compaiono anche nella palette, in fondo, sotto "Archiviate".

### 2.7 Accessibilità e tastiera dell'albero

- L'albero è un `role="tree"`. Non un `listbox`: il W3C avverte che un listbox non può contenere elementi interattivi [S16], e qui ci sono gerarchia e azioni.
- **Una sola fermata di Tab** per tutto l'albero, poi le frecce: tecnica del "roving tabindex", cioè `tabindex="0"` solo sulla riga attiva e `-1` su tutte le altre [S18].
- Frecce come da W3C: ↓/↑ riga successiva/precedente; → apre un progetto chiuso, oppure scende alla prima conversazione; ← chiude il progetto, oppure risale al progetto; Home/Fine prima/ultima riga [S15].
- Invio apre la conversazione e porta il focus al composer. Il pulsante `…` non è nella sequenza di Tab: da tastiera si usa il tasto Menu.

---

## 3. Palette dei comandi

### 3.1 Principi

- **Una sola palette**, raggiungibile ovunque con la stessa scorciatoia; ripremerla la chiude [S23, regole 1 e 2]. Ctrl+P non è una seconda palette: apre la stessa, già filtrata su "Vai a…".
- **Ogni azione dell'app è un comando con un nome** e passa di qui; le azioni impossibili in quel momento non si mostrano [S23, regole 3 e 5].
- Nomi chiari, raggruppati per categoria, e mai rubare scorciatoie esistenti: sono le tre regole di VS Code per la sua palette [S20].
- Libreria: **cmdk**. Ha `keywords` per i sinonimi, le "pagine" annidate, `loop`, e `shouldFilter={false}` quando si vuole ordinare da sé (serve per i file, che sono tanti) [S14].

### 3.2 Cosa cerca

| Sezione | Contenuto | Note |
|---|---|---|
| Conversazioni | titolo + nome progetto | anche archiviate, in fondo |
| Progetti | nome + percorso | Invio = apri l'ultima conversazione del progetto |
| Azioni | tutti i comandi registrati | con categoria: "Riquadro: Mostra terminale" |
| File | file del progetto attivo | Invio = apri nella scheda File |
| Impostazioni | ogni riga delle impostazioni | esiste già una ricerca interna (`settings-search.ts`, `builtin-search.ts`) da riusare |
| Modelli e temi | tramite pagine annidate | "Cambia modello…", "Cambia tema…" |

**Prefissi**, per chi li vuole: `>` solo azioni (come VS Code), `@` solo file. Senza prefisso si cerca dappertutto.

### 3.3 Ordine dei risultati

- **Campo vuoto**: tre sezioni fisse. *Suggerite* (dal contesto: "Rispondi alla richiesta in attesa" se c'è, "Rivedi le modifiche" se ce ne sono), *Recenti* (5 conversazioni), *Azioni* frequenti.
- **Mentre si scrive**: un unico elenco, senza sezioni rigide; ogni riga porta a sinistra un'etichetta grigia del tipo ("Conversazione", "Azione").
- Punteggio = **bontà della corrispondenza** × **uso recente e frequente**.
  - Corrispondenza: inizio del nome > inizio di una parola > sottostringa > lettere in ordine sparse. Tollerare errori di battitura: "opn" e "oepn" devono trovare "Open" [S23, regola 4].
  - Uso: quante volte e quanto di recente l'utente ha scelto quella voce.
  - A parità: Conversazioni, Azioni, File, Impostazioni.
- **Sinonimi in italiano e in inglese** su ogni azione ("terminal", "console", "shell" trovano "Mostra terminale").
- Al massimo 50 righe; per i file la ricerca si fa a parte, con un piccolo ritardo, senza bloccare la digitazione.

### 3.4 Come si mostrano le scorciatoie

- A destra di ogni azione, i tasti in piccoli riquadri grigi: `Ctrl` `Shift` `E`. Si impara usando (Raycast [S24], Superhuman [S23]).
- Nomi dei tasti in stile Linux: Ctrl, Alt, Shift, Invio, Esc, frecce. Mai i simboli Mac (oggi `shortcuts.ts` li usa solo su Mac: bene così).
- Se l'utente ha cambiato una scorciatoia, la palette mostra quella nuova.
- Piede della palette, sempre visibile: `Invio Apri · Ctrl+Invio Apri affiancata · Alt+Invio Altre azioni · Esc Chiudi`.

### 3.5 Pagine annidate

- Alcuni comandi aprono una seconda pagina: "Cambia modello…", "Cambia modalità permessi…", "Nuova conversazione in…" (scegli il progetto), "Cerca nei messaggi…", "Cambia tema…", "Altre azioni" su una voce (Alt+Invio).
- Il nome della pagina appare come etichetta a sinistra del campo ("Modello ›").
- **Esc torna indietro di un livello; sulla pagina principale chiude** [S25]. **Backspace a campo vuoto** torna indietro (lo schema delle pagine di cmdk fa proprio questo [S14]).
- Al massimo due livelli.

### 3.6 Focus nella palette

- È una finestra modale: il resto è inerte, Tab non esce [S17].
- Il focus resta **sempre nel campo di testo**; la riga evidenziata si segnala ai lettori di schermo con `aria-activedescendant`, come nel pattern combobox del W3C [S19]. Le frecce scorrono, e dall'ultima si torna alla prima (`loop`).
- Alla chiusura il focus torna dov'era [S17]. Se il comando ha cambiato contesto (aperta un'altra conversazione), va al composer di quella conversazione.

---

## 4. Tastiera

### 4.1 Regole di partenza

1. **Prima le convenzioni GNOME** [S1], poi quelle di VS Code/Zed quando GNOME non dice niente (chi usa Thock viene da lì) [S22].
2. **Mai toccare i tasti del sistema**: tutto ciò che usa Super; Alt+Tab, Alt+F2…F8, Alt+Spazio, Ctrl+Alt+Tab, Ctrl+Alt+Canc [S1][S8]; Stamp. Evitare anche Ctrl+Alt+T, che molte distribuzioni usano per aprire il terminale.
3. **Nel terminale integrato i tasti Ctrl+lettera vanno alla shell** (Ctrl+C, Ctrl+D, Ctrl+R, Ctrl+K, Ctrl+J, Ctrl+B…): Zed fa lo stesso, rimandando Ctrl+B al terminale [S22]. Lì dentro l'app risponde solo a Ctrl+Shift+…, ai tasti F e a Ctrl+Tab. Ctrl+Shift+C / V nel terminale sono copia/incolla, come in tutto GNOME [S8].
4. **Mai solo un tasto F**: KDE chiede di non affidare un'azione solo a un tasto funzione, scomodo sui portatili [S10]. Ogni tasto F ha un'alternativa.
5. **Tastiera italiana**: per le lettere conta la lettera; per i simboli conta il carattere prodotto (`event.key`), così Ctrl+? funziona anche dove ? si fa con Shift+'. Zed documenta problemi simili con le tastiere non QWERTY [S21]. Niente scorciatoie con l'apice inverso `: sulla tastiera italiana non c'è.
6. **Tutto ridefinibile**, con avviso di conflitto nell'editor delle scorciatoie.

### 4.2 Tabella

**Generale**

| Azione | Tasti | Da dove viene |
|---|---|---|
| Palette dei comandi | Ctrl+K, anche Ctrl+Shift+P | Ctrl+K è già il predefinito di Thock (Raycast, Superhuman [S23]); Ctrl+Shift+P è quello di Zed [S22] e funziona anche dal terminale |
| Vai a conversazione o progetto | Ctrl+P | Zed/VS Code (file finder [S22]). GNOME lo usa per Stampa [S1], ma Thock non stampa |
| Scorciatoie da tastiera | Ctrl+? (anche Ctrl+/) | GNOME [S1]; Ctrl+/ come Claude desktop [S26] |
| Impostazioni | Ctrl+, | GNOME [S1] |
| Menu principale | F10 | GNOME [S1] |
| Aiuto | F1 | GNOME [S1] |
| Esci | Ctrl+Q (chiede conferma se qualche agente lavora) | GNOME [S1] |
| Ingrandisci / riduci / normale | Ctrl++ / Ctrl+- / Ctrl+0 | GNOME [S1] |

**Zone e riquadri**

| Azione | Tasti | Da dove viene |
|---|---|---|
| Mostra/nascondi barra laterale | Ctrl+B | Zed [S22]. In GNOME Ctrl+B è "grassetto" [S1], ma il composer non ha formattazione |
| Mostra/nascondi riquadro destro | F9, anche Ctrl+Alt+B | F9 per gli utility pane è GNOME [S1][S4]; Ctrl+Alt+B è Zed [S22] |
| Riquadro: Modifiche | Ctrl+Shift+G | Zed (pannello git) [S22] |
| Riquadro: Terminale | Ctrl+J | Zed/VS Code (pannello in basso) [S22] |
| Riquadro: File | Ctrl+Shift+E | Zed [S22], già predefinito in Thock |
| Zona successiva / precedente | F6 / Shift+F6 | come nei browser; giro: barra laterale → conversazione → composer → riquadro destro. Senza tasti F si usano i tasti diretti (Ctrl+L composer, Ctrl+J / Ctrl+Shift+E / Ctrl+Shift+G riquadro) |
| Chiudi ciò che è in primo piano | Ctrl+W | GNOME: chiude scheda o finestra [S1]. In Thock chiude la vista affiancata o il riquadro destro; **mai la finestra** |
| Cerca qui | Ctrl+F; risultato succ./prec. Ctrl+G / Shift+Ctrl+G | GNOME [S1] |

**Conversazioni**

| Azione | Tasti | Da dove viene |
|---|---|---|
| Nuova conversazione nel progetto attivo | Ctrl+N | GNOME [S1], Claude desktop [S26], Zed [S22] |
| Nuova conversazione in un altro progetto | Ctrl+Shift+N | apre la pagina "Nuova conversazione in…" della palette |
| Apri progetto (cartella) | Ctrl+O | GNOME [S1] |
| Conversazione recente successiva / precedente | Ctrl+Tab / Ctrl+Shift+Tab | Claude desktop [S26], Zed (selettore delle conversazioni) [S22]. Tenendo premuto Ctrl si vede l'elenco |
| Conversazione sopra / sotto nella barra | Ctrl+PagSu / Ctrl+PagGiù | come le schede dei terminali |
| Conversazione fissata 1…9 | Alt+1 … Alt+9 | come le schede di GNOME Terminal [S9] |
| Indietro / avanti nella cronologia | Alt+← / Alt+→ | GNOME [S1] |
| Vai a ciò che aspetta te | Ctrl+. | la prossima conversazione con un permesso o una domanda |
| Rinomina | F2 (dal menu anche per chi non ha tasti F) | |
| Archivia | Canc nella barra laterale; dalla palette ovunque | |
| Annulla l'ultima archiviazione | Ctrl+Z (mentre l'avviso è visibile) | GNOME [S1] |

**Composer e agente**

| Azione | Tasti | Note |
|---|---|---|
| Vai al composer | Ctrl+L, oppure inizia a scrivere | se il focus è sulla conversazione (non su un campo), il primo carattere scritto va al composer |
| Invia / a capo | Invio / Shift+Invio | resta l'impostazione esistente per invertirli (Ctrl+Invio per inviare) |
| Ferma l'agente | Esc | solo se non c'è niente da chiudere prima (§4.4). **Il predefinito attuale Ctrl+Shift+C va tolto**: su Linux è "copia" nel terminale [S8] |
| Messaggio precedente | ↑ a composer vuoto | cronologia dei prompt, già esistente |
| Cambia modalità permessi | Ctrl+Shift+M | proposta di `ui-riferimenti.md` |
| Scorri la conversazione dal composer | Shift+PagSu / Shift+PagGiù | come nei terminali |
| Richiesta di permesso | Invio consenti una volta · Ctrl+Invio consenti sempre · Esc rifiuta | |

Il riquadro Modifiche avrà tasti propri (file e hunk successivi, tieni/scarta): li fissa la specifica della revisione; qui si riserva solo che siano tasti singoli **attivi solo quando il focus è nell'elenco delle modifiche**, mai in un campo di testo.

### 4.3 Da cambiare rispetto a oggi

Confronto con `packages/workbench/src/features/shortcuts/actions.ts`:

- `interrupt`: da Ctrl+Shift+C a **Esc** (conflitto con la copia nel terminale).
- `sidebarSearch`: da Ctrl+L a **Ctrl+F contestuale**; Ctrl+L diventa "vai al composer".
- `closeTab` (Ctrl+W): resta il tasto, ma il centro non ha più schede: chiude vista affiancata o riquadro destro.
- `toggleSidePanel` (Ctrl+Shift+E) diventa "Riquadro: File"; si aggiungono F9 / Ctrl+Alt+B per il riquadro intero e Ctrl+Shift+G per Modifiche.
- Restano: Ctrl+N, Ctrl+K, Ctrl+F, Ctrl+,, Ctrl+B, Ctrl+J, Ctrl+S (salva nella scheda File), zoom.
- Da aggiungere: Ctrl+Shift+P, Ctrl+P, Ctrl+?, F10, Ctrl+Tab, Alt+1…9, Ctrl+., F6.

### 4.4 Regole del focus

1. **Il focus si vede sempre** quando si usa la tastiera (anello solo con `:focus-visible`, non al clic).
2. **Una fermata di Tab per ogni elenco** (albero, file, modifiche); dentro, le frecce [S18].
3. **Esc chiude lo strato più interno e basta**, in quest'ordine: menu o suggerimento aperto → finestra di dialogo o palette → riquadro sovrapposto (in finestra stretta) → filtro della barra laterale → e solo se non c'è più niente: con il focus nel composer o nella conversazione **ferma l'agente**; con il focus nel riquadro destro **riporta il focus al composer** (senza chiudere il riquadro). Nel terminale Esc va sempre alla shell.
4. **Finestre di dialogo**: all'apertura il focus va al primo elemento utile (nelle conferme distruttive, su "Annulla"); Tab resta dentro; alla chiusura il focus torna a chi l'ha aperta, o al passo logico successivo se quell'elemento non esiste più [S17].
5. **Aprire una conversazione** (clic o Invio) porta il focus al composer: si può scrivere subito.
6. **Aprire un riquadro da tastiera** porta il focus dentro il riquadro; chiuderlo lo riporta dov'era prima.
7. **Archiviare o eliminare la riga col focus** sposta il focus alla riga successiva, o alla precedente, o alla testata se l'elenco è vuoto. Mai sul `<body>`.
8. **Niente ruba il focus**: risposte in arrivo, notifiche, richieste di permesso di altre conversazioni. Mostrano un segno (pallino, avviso) e si raggiungono con Ctrl+. .
9. **All'avvio**: ultima conversazione aperta, focus nel composer.

---

## 5. Impostazioni

### 5.1 Sei sezioni

Le impostazioni si aprono con Ctrl+, **al posto della zona centrale** (non come finestra sovrapposta): a sinistra le sei voci, in alto un campo di ricerca, Esc o "indietro" tornano alla conversazione. Ogni riga è trovabile anche dalla palette.

| Sezione | Cosa contiene | Da dove arriva oggi (`packages/settings`) |
|---|---|---|
| **Generale** | Lingua; aspetto (tema chiaro/scuro/sistema, temi, caratteri di interfaccia/codice/risposte, larghezza colonna, zoom); notifiche (completata, errore, interrotta, domanda, solo se non in primo piano, suono); composer (Invio o Ctrl+Invio, ragionamento compresso); barra laterale (conversazioni per progetto); finestra (barra del titolo integrata o di sistema); mascotte | `general`, `pet`, `titlebar.ts`, `font.ts`, zoom della barra di stato |
| **Motori e modelli** | Un elenco dei motori (Claude Code, Codex, Grok, Kimi, PI, OMP, DeepSeek Harness, Antigravity, OpenCode, Qoder, MiniMax, CodeBuddy…), ognuno con stato, versione, aggiornamento, accesso; fornitori API e chiavi; modelli locali | `cli:*` (`CliConfigSection`, `CliEngineCard`, `DshHostSection`), `ProviderDialog`, `PiFamily*`, `CodeBuddyAuthSection` |
| **Progetti** | Progetti e gruppi; cartelle autorizzate; regole delle worktree (dove stanno, quando si puliscono); file ignorati nell'albero File | `workspaces`, `GrantedRootsCard`, `WorkspaceProjectsCard`, `FileTreeHideIgnoredRow` |
| **Agenti e strumenti** | Agenti/bot e prompt; skill; server MCP usati dagli agenti; modalità permessi predefinita e l'interruttore che rende disponibile "Bypass" | `agents`, `prompts` (`agents-prompts/`), `skills`, `mcp` |
| **Scorciatoie** | Editor delle scorciatoie con ricerca e conflitti; schema di partenza (Thock, VS Code, Zed) | `shortcuts` |
| **Avanzate** | vedi sotto | |

### 5.2 Cosa va in Avanzate

Tutto ciò che serve raramente o che può rompere qualcosa:

- **Rete**: proxy (`proxy`).
- **Accesso dal web nella rete locale** e avvio automatico (`webAccess`).
- **Server MCP di Thock** (Thock esposto ad altri programmi; `mcpServer`).
- **Dati e privacy**: cronologia dei prompt con "cancella tutto" (`PromptHistorySettings`), svuota cache.
- **Diagnostica**: prestazioni (`PerformanceDiagnostics`, oggi anche dalla barra di stato), apri cartella dei log, copia informazioni per una segnalazione.
- **File di configurazione**: apri il file delle impostazioni e quello delle scorciatoie.
- **Sperimentali** e **Ripristina impostazioni predefinite**.

Fuori dalle impostazioni:

- **Informazioni su Thock** e **Novità di questa versione** (oggi `about` e le note di rilascio dalla barra di stato) vanno nel **menu principale (F10)**, come fanno le app GNOME.
- **Conversazioni archiviate** (oggi `archivedSessions`) vanno nella barra laterale (§2.6).

### 5.3 Cose del frontend attuale che devono avere una casa

Da `apps/desktop/src/App.tsx` e dintorni:

| Oggi | Domani |
|---|---|
| `CommandPalette` (Ctrl+K) | la palette del §3 |
| `ShortcutsGuideModal` | finestra Ctrl+? con le sezioni dell'editor; GNOME chiede sezioni come i menu, con "Generale" per le cose generali [S1] |
| `AppStatusBar`: zoom, prestazioni, versione e note di rilascio, sincronizzazione | zoom → tasti + Generale; prestazioni → Avanzate; versione/novità → menu F10; sincronizzazione → piede della barra laterale |
| Note di rilascio come scheda al centro | pagina al centro aperta dal menu F10 o dall'avviso dopo l'aggiornamento |
| `CloseConfirmDialogHost`, `installCloseConfirm` | conferma su Ctrl+Q / chiusura con agenti al lavoro |
| `GrantAccessDialogHost`, `CredentialConsentDialogHost`, `McpProbeConfirmHost` | finestre di dialogo con le regole di focus del §4.4 |
| `PetOverlayApp` / `PetRuntime` | finestra separata, interruttore in Generale |
| Avvio automatico dell'accesso web, `startMcpServerRequests` | Avanzate |
| `bindSystemThemeSync` | Generale › Aspetto ("come il sistema") |
| `SettingsPage` come rotta sovrapposta | zona centrale (§5.1) |
| `saveFile` (Ctrl+S) | scheda File del riquadro destro |

---

## Fonti

Verifica con `python3 ~/giuria-ui/verifica.py stdin` (e `url` per un ricontrollo) il 2026-12-14.
**32 indirizzi controllati, 26 reggono** ("confermata"). Scartati: 5 pagine del W3C (`w3.org`) che bloccano i programmi (403), sostituite dalle stesse pagine nel repository ufficiale `w3c/aria-practices` su GitHub, che reggono; 1 pagina di Linear sulle scorciatoie inesistente (404), quindi Linear non è citato. Una pagina W3C ha retto solo al secondo controllo, con il titolo esatto della sezione.

- [S1] GNOME HIG — Standard Keyboard Shortcuts: https://developer.gnome.org/hig/reference/keyboard.html
- [S2] GNOME HIG — Header Bars: https://developer.gnome.org/hig/patterns/containers/header-bars.html
- [S3] GNOME HIG — Sidebars: https://developer.gnome.org/hig/patterns/nav/sidebars.html
- [S4] GNOME HIG — Utility Panes: https://developer.gnome.org/hig/patterns/containers/utility-panes.html
- [S5] GNOME HIG — Scaling & Adaptiveness: https://developer.gnome.org/hig/guidelines/adaptive.html
- [S6] libadwaita — AdwOverlaySplitView: https://gnome.pages.gitlab.gnome.org/libadwaita/doc/main/class.OverlaySplitView.html
- [S7] libadwaita — Adaptive Layouts: https://gnome.pages.gitlab.gnome.org/libadwaita/doc/main/adaptive-layouts.html
- [S8] GNOME Help — Useful keyboard shortcuts: https://help.gnome.org/users/gnome-help/stable/shell-keyboard-shortcuts.html.en
- [S9] GNOME Terminal — Keyboard shortcuts: https://help.gnome.org/users/gnome-terminal/stable/adv-keyboard-shortcuts.html.en
- [S10] KDE HIG — Layout and navigation: https://develop.kde.org/hig/layout_and_nav/
- [S11] Tauri 2 — Window Customization: https://v2.tauri.app/learn/window-customization/
- [S12] Wayland Explorer — xdg-decoration (supporto dei compositori): https://wayland.app/protocols/xdg-decoration-unstable-v1
- [S13] react-resizable-panels (README): https://github.com/bvaughn/react-resizable-panels
- [S14] cmdk (README): https://github.com/pacocoursey/cmdk
- [S15] W3C APG — Tree View Pattern: https://raw.githubusercontent.com/w3c/aria-practices/main/content/patterns/treeview/treeview-pattern.html
- [S16] W3C APG — Listbox Pattern: https://raw.githubusercontent.com/w3c/aria-practices/main/content/patterns/listbox/listbox-pattern.html
- [S17] W3C APG — Dialog (Modal) Pattern: https://raw.githubusercontent.com/w3c/aria-practices/main/content/patterns/dialog-modal/dialog-modal-pattern.html
- [S18] W3C APG — Developing a Keyboard Interface (roving tabindex): https://raw.githubusercontent.com/w3c/aria-practices/main/content/practices/keyboard-interface/keyboard-interface-practice.html
- [S19] W3C APG — Combobox Pattern: https://raw.githubusercontent.com/w3c/aria-practices/main/content/patterns/combobox/combobox-pattern.html
- [S20] VS Code — UX Guidelines, Command Palette: https://code.visualstudio.com/api/ux-guidelines/command-palette
- [S21] Zed Docs — Key bindings: https://zed.dev/docs/key-bindings
- [S22] Zed — tasti predefiniti per Linux: https://raw.githubusercontent.com/zed-industries/zed/main/assets/keymaps/default-linux.json
- [S23] Superhuman blog — How to build a remarkable command palette: https://blog.superhuman.com/how-to-build-a-remarkable-command-palette/
- [S24] Raycast Manual — Action Panel: https://manual.raycast.com/action-panel
- [S25] Raycast Manual — Keyboard Shortcuts: https://manual.raycast.com/keyboard-shortcuts
- [S26] Claude Code Docs — Desktop application: https://code.claude.com/docs/en/desktop
