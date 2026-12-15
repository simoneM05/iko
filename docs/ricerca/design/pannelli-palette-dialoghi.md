# Pannello destro, palette, dialoghi, stati vuoti e primo avvio

> Data: 2026-12-14. Ramo: `refactor/ui-rewrite`.
> Scopo: rendere più belle ma pulite le schermate "secondarie" della nuova shell: il pannello destro (Modifiche, Terminale, File), la palette dei comandi, le finestre di dialogo, lo stato vuoto e il primo avvio.
> Segue `fondamenta-visive.md` (colori, caratteri, token `--k-*`) e `shell-e-tastiera.md`: qui uso i token che esistono già in `packages/ui/src/kit/tokens.css` e non ne invento di nuovi, salvo dove lo dico.
> Fonti numerate [F1]…[F24], in fondo. Tutte passate da `~/giuria-ui/verifica.py` (esito in fondo).

Parole che tornano:

- **riga file**: una riga dell'elenco dei file cambiati (stato, nome, cartella, `+12 −3`).
- **stage** (in italiano "mettere da parte per il commit"): scegliere quali modifiche entrano nel prossimo commit. In git si chiama *index*.
- **hunk**: un blocco di righe cambiate dentro un file (quello che comincia con `@@`).
- **ambito** (scope): quale insieme di modifiche si guarda (non ancora in stage, in stage, ultimo turno dell'agente, tutto il ramo).
- **tasto suggerito** (keycap): il riquadretto con la scorciatoia, es. `Ctrl K`. In Thock è il componente `Kbd` in `packages/ui/src/kit/primitives.tsx`.

---

## 1. Cosa fanno i migliori

### 1.1 Pannello delle modifiche (git)

**Codex app** [F3]. Il "review pane" ha in cima un selettore di **ambito**: *Unstaged* (predefinito), *Staged*, *Commit* (un commit scelto), *Branch* (differenza col ramo base), *Last turn* (solo quello che ha fatto l'agente nell'ultimo turno). Nell'intestazione ci sono le azioni sull'intera differenza ("Stage all", "Revert all"); stage/unstage/revert si possono fare anche **per file** e **per hunk**. Clic sul nome apre il file nell'editor, clic sullo sfondo della riga apre/chiude la differenza. Si può commentare una riga (pulsante `+` al passaggio del mouse) e rimandare i commenti all'agente. Stesso file in Staged e Unstaged è "comportamento normale di git".

**Zed** [F1][F2]. Valori predefiniti del pannello git (file `default.json`): `dock: "right"`, `default_width: 360`, `status_style: "icon"` (alternativa `label_color`: colora il nome invece di mostrare un'icona), `file_icons: false` (niente icone del tipo di file), `group_by: "status"`, `sort_by: "path"`, `tree_view: false` (elenco piatto), `diff_stats: true` (conteggio `+/−` per file), azione al clic `project_diff`. Ogni riga ha una **casella**; le intestazioni di sezione hanno la loro casella; un pulsante in cima mette tutto in stage. Raggruppamento predefinito *Tracked / Untracked*, oppure *Staged & Unstaged*. La **casella del messaggio di commit sta in fondo** al pannello; `Ctrl Invio` fa il commit (se nulla è in stage, mette in stage i file tracciati); `Maiusc Esc` apre un editor del messaggio più grande; dopo il commit compare una barra con l'ultimo commit e un pulsante **Uncommit** (`git reset HEAD~ --soft`). Lunghezza di riga preferita del messaggio: 72. Per confronto, il pannello dei file di Zed è largo 240 per default, con icone e stato git [F2].

**VS Code** [F4]. Due gruppi: **Staged Changes** sopra, **Changes** sotto; un file può stare in entrambi. Lettere di stato `U` (non tracciato), `M` (modificato), `D` (cancellato). Al passaggio del mouse: `+` per mettere in stage, `−` per toglierlo; `+` anche sull'intestazione "Changes" per tutto. Il pulsante **Commit** ha un menu a tendina con *Commit (Amend)*; nel menu "…" c'è *Undo Last Commit*. Nella casella del messaggio c'è l'icona "scintilla" che **genera il messaggio**; frecce su/giù richiamano i messaggi precedenti; un pulsante "Code Review" fa revisionare le modifiche a un'IA.

**GitHub Desktop** [F5]. In fondo all'elenco delle modifiche c'è un riquadro con **Summary** (obbligatorio) e **Description** (facoltativa) e un pulsante dinamico **"Commit to <ramo>"**: il nome del ramo dentro il pulsante evita il classico commit sul ramo sbagliato. Caselle per escludere file dal commit.

**Cursor** (fonti solo di forum, quindi meno solide): pannello "Review" con accetta/rifiuta per file; le icone ✓/✗ compaiono solo al passaggio del mouse e gli utenti si lamentano che "non si trovano". Lezione: le azioni principali di una riga non vanno nascoste del tutto.

**Colori delle differenze** [F6][F7] (GitHub Primer, versione 11.10.1):

| | riga aggiunta | riga tolta | parola/numero aggiunto | parola/numero tolto | intestazione hunk |
|---|---|---|---|---|---|
| chiaro | `#dafbe1` | `#ffebe9` | `#aceebb` | `#ffcecb` | `#ddf4ff` |
| scuro | `#2ea04326` (verde al 15%) | `#f851491a` (rosso al 10%) | `#2ea04366` | `#f8514966` | `#388bfd1a` |

Dettaglio importante: in Primer il **testo** delle righe aggiunte/tolte resta del colore normale (`fgColor-default`); il colore sta solo nello sfondo. Thock ha già token equivalenti presi da Radix: `--k-diff-add` (green-3: `#e6f6eb` chiaro, `#132d21` scuro), `--k-diff-add-word` (green-5), `--k-diff-add-mark` (green-9 `#30a46c`), e gli stessi in rosso.

### 1.2 Palette dei comandi

**Superhuman** [F8]. Cinque regole: (1) disponibile ovunque con un solo tasto, che premuto di nuovo la chiude e **restituisce il fuoco** a dove era; (2) unico posto per tutti i comandi; (3) "onnipotente": molti comandi visibili, **l'ultima riga tagliata a metà** per far capire che sotto ce n'è altri, un'icona per comando; (4) corrispondenza flessibile: maiuscole ignorate, **tolleranza agli errori** (fuzzy), **sinonimi** mostrati come "Titolo (sinonimo)", **punteggio di partenza** per i comandi importanti a casella vuota, **recenti**; (5) contesto: nascondere solo i comandi del tutto inutili qui, alzare il punteggio di quelli pertinenti.

**Linear** (fonti secondarie, coerenti fra loro): `Cmd K` e anche il tasto `.`; ricerca fuzzy su elementi e comandi; prefissi a una lettera + spazio per filtrare (`p ` progetti, `u ` utenti…); ogni voce mostra la sua scorciatoia; **sotto-pagine** (es. "Cambia stato") con briciola di pane nell'input e `Backspace` per tornare indietro; ordine dei gruppi in base a cosa stai guardando.

**Raycast** [F10][F11][F12]. Finestra **750 × 475**, intestazione 66, piè di pagina 42 (misure ricavate da un clone Linux e da una issue ufficiale). Prima azione = `Invio`, seconda = `Ctrl Invio`; `Ctrl K` apre il pannello delle azioni dell'elemento selezionato; ogni azione mostra la scorciatoia **a destra**; azioni raggruppate in sezioni, ma **quando si cerca diventano un elenco piatto**. Il piè di pagina mostra l'azione primaria con il suo tasto e "Actions ⌘K".

**VS Code** [F13]. Larghezza: il minimo fra 62% della finestra e **600 px**, centrata, attaccata in alto sotto la barra del titolo (dalla 1.97 posizionabile).

**shadcn/cmdk** [F15]. Il modello di riferimento per React: input alto **48 px** (`h-12`) nella versione dialogo, elenco `max-h-[300px]`, intestazioni di gruppo `text-xs font-medium` in grigio, righe `px-2 py-1.5 rounded-sm`, scorciatoia `ml-auto text-xs tracking-widest` in grigio, separatore `h-px`.

**Raccolta di misure** [F9] (articolo di sintesi, buono come ordine di grandezza): larghezza 560–680; parte dal **15–20%** dall'alto; massimo ~60% dell'altezza; **6–8 righe** visibili; piè di pagina ~**36 px** con testo 12–13; tasti suggeriti con bordo di 1 px a basso contrasto, attenuati finché la riga non è attiva; sfondo scurito al 30–50%; entrata 150–200 ms salendo di 4–8 px, uscita 100–140 ms solo dissolvenza. Otto stati da disegnare: vuoto (recenti + suggerimenti), risultati, nessun risultato (con via d'uscita), caricamento (righe scheletro), errore, sotto-pagina, selezione multipla, comando disattivato (grigio con il motivo).

**Esempi visti su Mobbin** [F21][F22]: Vapi e Causal hanno una **barra in fondo** con `↑↓ Muovi · ↵ Apri · Esc Chiudi` e, in Vapi, il **numero di risultati** a destra; gruppi "Recenti / Azioni / Navigazione"; secondo testo grigio dopo il titolo ("Metrics — Observe").

### 1.3 Finestre di dialogo

**shadcn** [F14]: contenuto `max-w-lg` (**512 px**), `p-6` (24), `gap-4`, `rounded-lg`, `shadow-lg`, bordo; titolo `text-lg font-semibold`, descrizione `text-sm` grigia; piè di pagina `flex-row justify-end gap-2`; X di chiusura in alto a destra (16 px dal bordo); entrata con dissolvenza + zoom dal 95%. La variante "alert" ha anche una taglia piccola `max-w-xs` con i due pulsanti in griglia a metà.

**GNOME HIG** [F16] (Thock è Linux-first, conta): pulsante **Annulla prima** del pulsante di conferma (a sinistra, in italiano); il pulsante di conferma è un **verbo preciso** ("Elimina", "Crea"), non "OK"; `Invio` attiva la conferma **tranne** se l'azione è distruttiva o irreversibile (allora nessun pulsante predefinito); `Esc` = Annulla. Per le azioni distruttive meglio **un annullamento dopo** (toast con "Annulla") che una conferma prima, perché le conferme si cliccano senza leggerle; se l'annullamento non è possibile, conferma che dice esattamente cosa si perde.

**Linear** (Mobbin [F23], misura a occhio sullo screenshot, quindi approssimata): finestra "Invite" larga circa 540 px a 1440, titolo piccolo con icona a sinistra e X a destra, campi con etichetta sopra, **un solo pulsante primario in basso a destra**, niente "Annulla" (si chiude con X o Esc).

### 1.4 Stati vuoti e primo avvio

**GNOME, segnaposto** [F17] (`AdwStatusPage`): immagine (illustrazione colorata **solo** per la vista principale al primo uso; icona monocroma per spazi che di solito hanno contenuto), **titolo che dice lo stato e dà la direzione**, descrizione facoltativa con il passo successivo, eventuale pulsante "suggerito". Tono neutro per i segnaposto piccoli.

**Claude (desktop)** [F20]: accesso con l'account → scheda *Code* → *Local* → **Select folder** → conferma di fiducia nella cartella; si capisce di essere pronti quando nome della cartella e ramo compaiono sopra la casella di testo.

**Codex app** [F24]: schermata di benvenuto con "Continua con ChatGPT" o chiave API, accesso nel browser e ritorno all'app, poi **Choose project** con due vie: "Start from scratch" o "Use an existing folder".

**Zed** [F18]: dall'agosto 2025 il vecchio "welcome" è sostituito da un onboarding con una pagina **Basics** (tema con anteprime a riquadri, mappa dei tasti presa da altri editor, importazione impostazioni), raggiungibile anche dopo da *Help → Show Welcome*.

**Warp** [F19]: il primo avvio mostra un **blocco di benvenuto** (che è esso stesso un esempio della funzione da imparare) e una lista "Getting Started" da spuntare; l'accesso all'account è diventato facoltativo.

---

## 2. Come è fatto oggi in Thock (solo quello che serve)

- **`apps/desktop/src/shell/pane/RightPane.tsx`**: intestazione `h-10` con icona + titolo ("Modifiche"/"Terminale"/"File") + X (`Esc`). Modifiche e File sono i vecchi pannelli registrati montati così come sono; il terminale ha una barra schede `h-8` con schede "Terminale 1, 2…" e un `+`. Larghezza fissa 480.
- **`packages/git/src/features/git/ChangesPanelHeader.tsx`**: **seconda intestazione** sotto quella del pannello, che ripete "Modifiche" (`t("git.changes")`), più nome del repo, `↑n ↓n`, selettore del ramo, azioni, interruttore piatto/albero. Usa i vecchi token (`text-body-medium`, `border-separator-border`…).
- **`ChangesPanel.tsx`**: sezioni con freccina + casella + titolo + numero; righe alte **32 px** (`itemCount * 32`).
- **`GitTreeRow.tsx`**: riga `h-8` = casella + **icona del tipo di file** + cartella (grigia, tagliata da sinistra) + nome **colorato secondo lo stato** + `+n −n` in `font-mono text-xs`; al passaggio del mouse compaiono "scarta" e "stage/unstage".
- **`git-tree-colors.ts`**: colori di stato **scritti a mano** "come IntelliJ" (`#0088D2`, `#208A3C`, `#B00020`…), fuori dai token del kit; il nome dei file non tracciati è **rosso cremisi**, cioè sembra un errore.
- **`CommitFooter.tsx`**: in fondo, `textarea` di 2 righe + pulsante a tutta larghezza "Commit (n)"; vecchi token.
- **`DiffView.tsx`**: righe aggiunte `bg-green-500/10`, tolte `bg-red-500/10`, e **anche il testo** tutto verde/rosso; non usa `--k-diff-*`.
- **`packages/chat/src/features/commands/CommandPalette.tsx`**: `<dialog>` nativo, pannello `w-[560px]`, `pt-[15vh]`, `rounded-2xl`, input `h-11`, elenco `max-h-[320px]`, righe `py-1.5`, gruppi "Azioni" e "Conversazioni" (5 conversazioni a casella vuota), suggerimento (`hint`) a destra come testo semplice, ricerca per **sottostringa** senza evidenziazione, **nessun piè di pagina**, vecchi token (`bg-background-primary-default`, `shadow-dropdown`).
- **`packages/ui/src/components/dialogs.tsx` (`ModalShell`)**: `w-80` (320) di default, `rounded-2lg`, `p-4`, `shadow-xl`, vecchi token. `WorktreeCreateDialog` `w-[28rem]` (448), `DeleteWorktreeDialog` `w-[26rem]` (416). Pulsanti piccoli in fondo a destra, Annulla prima (già come GNOME).
- **`packages/chat/src/features/chat/WorkspaceEngineDialog.tsx`**: scelta del motore con un `Select`; il titolo compare tre volte (etichetta del dialogo, testo, segnaposto del select).
- **Stato vuoto**: `packages/ui/src/components/base/empty-state.tsx` è solo un contenitore centrato in grigio. `NotRepoState.tsx` = frase + pulsante "git init". Non ho trovato una schermata dedicata per "nessun progetto aperto".
- **Primo avvio**: non c'è un percorso dedicato. L'accesso al motore avviene dentro la conversazione con `packages/chat/src/features/chat/components/AuthRequiredCard.tsx` (riquadro `bg-raised`, icona "login" in colore "in attesa", pulsante "Accedi" che lancia `apps/desktop/src/shell/engine-login.ts`).

---

## 3. Proposte, schermata per schermata

Regola generale: **migrare tutto ai token del kit** (`bg-app`, `bg-raised`, `bg-popover`, `bg-dialog`, `line-subtle`, `fg-1/2/3`, `text-ui/small/caption/heading`, `shadow-popover/dialog`, `--k-dur-*`). Metà della "bruttezza" di oggi è la convivenza di due sistemi (grigi diversi, raggi diversi, caratteri diversi) dentro la stessa finestra.

### 3.1 Modifiche (pannello destro)

Struttura dall'alto in basso (480 px di larghezza):

1. **Un'intestazione sola** (`RightPane.tsx`, `h-10`): titolo "Modifiche" + **chip del ramo** (`font-code text-small`, apre il selettore che oggi sta in `ChangesPanelHeader`) + `↑2 ↓0` in `fg-3 k-tnum` + menu "…" (vista ad albero, aggiorna, stash). Togliere il titolo ripetuto da `ChangesPanelHeader.tsx`, che diventa una barra strumenti.
2. **Selettore di ambito** stile Codex, controllo segmentato `h-7` sotto l'intestazione: **Da salvare** · **Ultimo turno** · **Ramo**. "Ultimo turno" è la funzione che distingue un'app per agenti da un client git: mostra solo quello che l'agente ha toccato. Se l'ambito "Ultimo turno" è troppo costoso ora, partire con le prime due voci nascoste e solo "Da salvare".
3. **Riga di sintesi** (`h-8`, `text-small`): `12 file · +340 −87` a sinistra (numeri `k-tnum`, verdi/rossi con `text-done`/`text-error`), a destra due pulsanti icona con etichetta nel tooltip e scorciatoia: "Metti tutto in stage" (`Ctrl Spazio`, come Zed su Linux) e "Scarta tutto".
4. **Sezioni "In stage" sopra, "Non in stage" sotto** (come VS Code e come il gruppo *Staged & Unstaged* di Zed). Intestazione `h-7`, `text-small font-semibold text-fg-2`, numero in una pillola `bg-control`, **niente maiuscolo** (regola HIG già adottata in `fondamenta-visive.md`), casella a tre stati a sinistra, freccina per chiudere. Intestazioni appiccicose (`sticky`). I file non tracciati restano nella sezione "Non in stage" con la lettera `U`, non in una terza sezione.
5. **Riga file a 28 px** (da 32): più densa ma ancora comoda a 13 px. Anatomia, da sinistra:
   - casella 14 px (visibile sempre: Cursor insegna che azioni solo-al-passaggio non si trovano);
   - **lettera di stato** in una colonna fissa di 16 px, `font-code text-caption font-semibold`, colorata con i token: `M` → `text-warning` (ambra), `A` e `U` → `text-done` (verde), `D` → `text-error` (rosso), `R` → `text-accent-text`, conflitto → icona di avviso `text-error`. Lettera e non pallino: è leggibile anche senza colori (daltonici) ed è la convenzione di VS Code;
   - **nome del file** in `text-ui text-fg-1` (non più colorato: il colore sta solo nella lettera; i cancellati restano barrati in `fg-3`);
   - **cartella** dopo il nome, `text-small text-fg-3`, tagliata da sinistra (`…/src/features`), come oggi;
   - a destra `+12 −3` in `text-small k-tnum` (verde/rosso dei token); al passaggio del mouse o con la tastiera i numeri lasciano il posto a: "Apri file", "Scarta", "Stage/Unstage" (icone 16 px in pulsanti 24 px);
   - **togliere l'icona del tipo di file** in questo pannello (è il default di Zed, `file_icons: false`): con lettera + nome + cartella + numeri la riga è già piena, e le icone colorate fanno "albero di Natale". Le icone restano nel pannello File.
6. **Clic sulla riga** = apre la differenza al centro (già così con `DiffView` in `ChatCenterPane.tsx`); **riga selezionata** evidenziata con `bg-selected` e una barretta di 2 px `bg-accent-solid` a sinistra, così si vede quale differenza è aperta.
7. **Riquadro del commit in fondo** (`CommitFooter.tsx`), come Zed, GitHub Desktop e Codex:
   - contenitore `bg-raised border-t border-line-subtle p-3`;
   - `textarea` che cresce da 1 a 6 righe, `text-ui`, segnaposto "Messaggio di commit"; la prima riga è il titolo: dopo **72 caratteri** (valore di Zed) il contatore in `fg-3` diventa `text-warning`;
   - a destra dentro la casella un pulsante icona **"Scrivi il messaggio"** che chiede il messaggio al motore attivo (come la scintilla di VS Code): per un'app di agenti è naturale;
   - pulsante primario **"Commit su `main`"** (nome del ramo dentro il pulsante, come GitHub Desktop) con `Kbd` `Ctrl Invio`, e una freccina a lato (pulsante diviso) con "Modifica l'ultimo commit (amend)" e "Commit e push";
   - dopo il commit, per 10–15 s o fino al prossimo cambiamento, una riga sotto: "Commit `a1b2c3d` · Annulla commit" (l'"Uncommit" di Zed, `git reset --soft HEAD~`). È l'annullamento-dopo raccomandato da GNOME al posto delle conferme.
8. **Differenze** (`DiffView.tsx`): sostituire `bg-green-500/10` / `bg-red-500/10` con `bg-diff-add` / `bg-diff-del`; **testo nel colore normale** (`fg-1`), come Primer: il testo tutto verde/rosso di oggi si legge peggio; parole cambiate con `bg-diff-add-word` / `bg-diff-del-word`; nella colonna dei numeri di riga una barretta di 2 px `bg-diff-add-mark` / `bg-diff-del-mark`; intestazione `@@` in `bg-accent-soft text-fg-2`. Sopra ogni hunk, al passaggio del mouse, "Stage hunk" e "Scarta hunk" (Codex e Zed lo fanno per hunk).
9. **`git-tree-colors.ts`** si riduce a una mappa lettera → classe di token (vedi punto 5); spariscono tutti gli esadecimali.
10. **Stati vuoti del pannello** (vedi 3.6): "Nessuna modifica" con l'ultimo commit; "Non è un repository Git" con "Inizializza Git".

Schema della riga (larghezza 480, padding 12):

```
┌───────────────────────────────────────────────────────────────┐
│ ☑  M  CommandPalette.tsx  …/features/commands       +24 −9  │  28 px
│ ☐  U  pannelli-palette-dialoghi.md  docs/ricerca      +312   │
│ ☐  D  ̶o̶l̶d̶-̶p̶a̶n̶e̶l̶.̶t̶s̶x̶  packages/ui                    −140   │
└───────────────────────────────────────────────────────────────┘
  14   16  text-ui fg-1     text-small fg-3         text-small k-tnum
```

### 3.2 Terminale (pannello destro)

- Barra schede (`TerminalPane` in `RightPane.tsx`): il nome della scheda dal **processo in corso o dalla cartella** (`zsh · crocevia-fork`, `npm run dev`) al posto di "Terminale 1"; un **pallino** `bg-working` sulla scheda quando un processo sta girando e non è la scheda attiva (stesso linguaggio di `StatusMark` nella barra laterale).
- Pulsante `+` con tooltip "Nuovo terminale · `Ctrl Maiusc T`"; X della scheda già nascosta sulle schede non attive (va bene).
- Sfondo del terminale = `bg-app` dello stesso grigio del pannello, con **8 px di margine** attorno a xterm: oggi il testo tocca il bordo.
- Se si chiudono tutte le schede, non riaprirne una in silenzio: segnaposto piccolo "Nessun terminale aperto" + pulsante "Nuovo terminale" (oggi `useEffect` ne crea uno da solo, che è comodo all'apertura ma sorprende dopo una chiusura voluta).
- Più avanti, idea alla Warp: quando l'agente lancia un comando, mostrarne l'intestazione (comando, durata, esito) come un blocco nel terminale. Non per questo giro.

### 3.3 File (pannello destro)

- Righe a **26 px**, rientro di 12 px per livello con **linee guida verticali** `border-line-subtle`, icone del tipo di file (qui sì: default di Zed per il pannello progetto, `file_icons: true` [F2]).
- **Stato git sul file**: nome in `fg-1` + lettera piccola o pallino a destra con gli stessi colori di 3.1 (Zed tiene `git_status: true` nel pannello progetto). Coerenza: stessa lettera, stesso colore in tutti e due i pannelli.
- Una **casella di filtro** in cima (`h-8`, `Ctrl F` quando il pannello ha il fuoco) e la ricerca file globale nella palette (prefisso, vedi 3.4).
- Il file aperto va al centro (come oggi): nella riga del file aperto `bg-selected`.

### 3.4 Palette dei comandi (`CommandPalette.tsx`)

| | oggi | proposta | perché |
|---|---|---|---|
| larghezza | 560 | **600** (`w-[600px] max-w-[calc(100%-2rem)]`) | massimo di VS Code [F13], dentro la forbice 560–680 [F9] |
| posizione | `pt-[15vh]` | uguale | 15–20% dall'alto [F9] |
| raggio, ombra | `rounded-2xl`, `shadow-dropdown` | `rounded-xl` (12), `shadow-dialog`, `border-line-subtle`, `bg-popover` | token del kit; 12 è il raggio "grande" di `fondamenta-visive.md` |
| input | `h-11`, lente | **`h-12`**, `text-read` (14) | input del dialogo cmdk [F15]; il testo digitato va un po' più grande delle righe |
| righe | `py-1.5` (~32) | **36 px**, icona 16, `rounded-md`, margine 4 ai lati | desktop denso; 40–48 è per il web [F9] |
| visibili | `max-h-[320px]` | **8,5 righe** (~ 8 × 36 + mezza riga) | l'ultima riga tagliata a metà dice "c'è altro" [F8] |
| scorciatoie | testo grigio | **`Kbd`** del kit, a destra, attenuato (`opacity-60`) finché la riga non è attiva | Raycast, Linear, Superhuman: la palette insegna le scorciatoie [F10][F8] |
| gruppi | "Azioni", "Conversazioni" | **Recenti**, Azioni, Conversazioni, (File); `text-caption text-fg-3`, maiuscola solo iniziale | recenti a casella vuota [F8][F9] |
| ricerca | sottostringa | **fuzzy** con punteggio + **lettere trovate in grassetto** + sinonimi | regola 4 di Superhuman [F8] |
| piè di pagina | nessuno | barra **32 px** `border-t bg-raised text-small fg-3`: `↑↓ Muovi · ↵ Apri · Ctrl ↵ Apri a lato · Esc Chiudi`, a destra "14 risultati" | Mobbin Vapi/Causal [F21][F22], ~36 px [F9] |
| animazione | nessuna | entrata 150 ms (`--k-dur-base`) salendo di 4 px, uscita 110 ms solo dissolvenza | [F9], tempi del kit |

**Anatomia di una riga "conversazione"**: `StatusMark` (lavora/attende/finito) al posto dell'icona · titolo in `text-ui fg-1` · dopo, in `text-small fg-3`, "progetto · 2 h fa" · a destra il motore (`Claude`, `Codex`) come piccola etichetta. **Riga "azione"**: icona 16 `fg-2` · titolo · `Kbd` a destra.

**Comportamenti** (in ordine di valore):

1. A casella vuota: 3 **recenti** (comandi o conversazioni aperti di recente) + le azioni con punteggio di partenza (Nuova conversazione, Apri progetto, Modifiche, Terminale…), poi le 5 conversazioni come oggi.
2. **Prefissi** come Linear/VS Code: `>` solo azioni, `@` conversazioni, `/` file del progetto. Scritti nel segnaposto: "Cerca azioni, conversazioni… (> azioni · @ chat · / file)".
3. **Sotto-pagine**: "Cambia motore…", "Passa al ramo…", "Apri progetto recente…" entrano in una sotto-pagina; la briciola compare come chip dentro l'input (`Motore ›`) e `Backspace` a casella vuota torna su (Linear).
4. **Riga disattivata** con il motivo a destra in `fg-3` ("serve un repository Git") invece di nasconderla: lo stato 8 di [F9].
5. Nessun risultato: "Nessun risultato per «xyz»" + una riga "Cerca «xyz» nelle conversazioni" o "Nuova conversazione con «xyz»". Non un vicolo cieco.
6. Contesto: con il pannello Modifiche aperto, le azioni git salgono in cima (Linear, Superhuman regola 5).

Schema:

```
┌──────────────────────────────── 600 ─────────────────────────────┐
│ 🔍  Cerca azioni, conversazioni…                          48 px │
├──────────────────────────────────────────────────────────────────┤
│ Recenti                                                    20 px │
│ ● Rifare il pannello modifiche   crocevia · 2 h fa  Claude 36 px │
│ Azioni                                                           │
│ ＋ Nuova conversazione                                 Ctrl N    │
│ ⎇  Modifiche                                    Ctrl Maiusc G    │
│ ▭  Terminale                                           Ctrl J    │
│ ……(ultima riga tagliata a metà)                                 │
├──────────────────────────────────────────────────────────────────┤
│ ↑↓ Muovi  ↵ Apri  Ctrl ↵ A lato  Esc Chiudi        14 risultati │ 32 px
└──────────────────────────────────────────────────────────────────┘
```

### 3.5 Finestre di dialogo (`dialogs.tsx` → `ModalShell`, worktree, motore)

**Un solo guscio, tre taglie** (al posto di `w-80`, `w-[26rem]`, `w-[28rem]` sparsi):

| taglia | larghezza | per cosa |
|---|---|---|
| `sm` | **400** | conferme (elimina worktree, scarta modifiche, chiudi file non salvato) |
| `md` | **480** | moduli brevi (nuovo worktree, rinomina, alias progetto) |
| `lg` | **560** | scelte ricche (scelta del motore con riquadri) |

Riferimento: shadcn usa 512 per tutto e 320 per gli avvisi piccoli [F14]; 400/480/560 sta in mezzo e combacia con la palette (600) e il pannello (480).

**Anatomia** (`bg-dialog rounded-xl shadow-dialog border border-line-subtle`):

- testata `px-5 pt-5`: titolo `text-headline` (16/600) + descrizione `text-ui text-fg-2` sotto; X in alto a destra **solo per i moduli** (`md`, `lg`), non per le conferme;
- corpo `px-5 py-4`, campi con etichetta sopra (`text-small font-medium fg-2`), `gap-3`;
- piè di pagina `px-5 pb-5`, a destra: **Annulla** (secondario) poi **verbo preciso** (primario), come già fatto in Thock e come chiede GNOME [F16]; ogni pulsante con il suo `Kbd` (`Esc`, `Ctrl ↵`);
- sfondo `--k-overlay` (30% chiaro, 60% scuro: già nei token); entrata 150 ms, zoom dal 98% (più sobrio del 95% di shadcn).

**Distruttivi** (`DeleteWorktreeDialog.tsx`, "Scarta modifiche"):

- titolo con l'oggetto: "Eliminare il worktree `feat-x`?";
- un riquadro `bg-raised rounded-lg p-3` con **cosa si perde**, in elenco: ramo `feat-x` (non unito a `main`), **3 file non salvati**, cartella `…/worktrees/feat-x`. Questo è il dato che manca alle conferme che nessuno legge;
- pulsante rosso pieno "Elimina worktree", **niente `Invio` predefinito** (GNOME);
- dove si può, togliere la conferma e mettere un **toast "Annulla"** (es. "Scarta modifiche" su un file: salvare una copia in uno stash temporaneo e offrire l'annullamento per 10 s).

**Nuovo worktree** (`WorktreeCreateDialog.tsx`): taglia `md`; il nome del ramo e la cartella si calcolano da soli mentre si scrive il nome, mostrati in `font-code text-small fg-3` sotto il campo ("ramo `feat/pannello` · `../crocevia-fork-pannello`"); la riga di avanzamento (`WorktreeProgressRow.tsx`) dentro il piè di pagina al posto dei pulsanti mentre lavora.

**Scelta del motore** (`WorkspaceEngineDialog.tsx`): al posto del `Select`, **riquadri a scelta singola** (radio card), uno per motore, alti ~64: logo/icona 24 · nome (`text-ui font-semibold`) · riga di stato in `text-small` (`● Accesso fatto` in `text-done`, `● Da accedere` in `text-waiting`, `Non installato` in `fg-3` con link "Come installarlo") · a destra il pallino di scelta. Sotto, la casella "Usa come predefinito per tutti i progetti". Togliere il titolo ripetuto tre volte. Lo stesso componente serve al primo avvio (3.7).

### 3.6 Stato vuoto (nessun progetto) e stati vuoti piccoli

**Nessun progetto aperto** (al centro, al posto della conversazione), struttura `AdwStatusPage` [F17] con il contenuto di Claude/Codex [F20][F24]:

```
                     [marchio Thock 48 px, fg-3]

               Apri un progetto per cominciare          text-hero 20/600
     Thock lavora dentro una cartella: gli agenti leggono    text-read fg-2
         e modificano i file lì, e vedi tutto in Modifiche.

     [ Apri cartella…  Ctrl O ]   [ Clona repository ]   primario + secondario

     Recenti                                                text-small fg-3
     crocevia-fork      ~/personale/crocevia-fork   main     righe 32 px
     tv-kit             ~/tv-kit                    —
     …

     Motori:  ● Claude Code · pronto   ○ Codex · da accedere   text-small
```

- larghezza della colonna 440, centrata in verticale un po' sopra la metà (40% dall'alto);
- la lista **recenti** (proposta anche nella discussione Zed) è la cosa più utile per chi torna; al primo avvio non c'è e il blocco si accorcia;
- la riga **motori** in fondo dice subito se manca qualcosa, con clic che apre la scelta del motore;
- niente illustrazioni grandi: solo il marchio in grigio. GNOME riserva l'illustrazione colorata al **primo** uso: quella va nel primo avvio, non qui.

**Stati vuoti piccoli** (icona monocroma 24 `fg-3` + titolo `text-ui fg-2` + una riga `text-small fg-3` + al massimo un pulsante):

- *Modifiche, tutto pulito*: "Nessuna modifica" · "Ultimo commit: `a1b2c3d` Rifare la palette · 2 h fa". Utile, non un vuoto.
- *Non è un repository* (`NotRepoState.tsx`): "Questa cartella non usa Git" · "Serve per vedere e salvare le modifiche degli agenti." · [Inizializza Git]. Codex fa lo stesso: chiede di crearne uno [F3].
- *Errore di stato* (`StatusErrorState.tsx`): icona avviso `text-error`, messaggio, [Riprova].
- *Palette senza risultati*: vedi 3.4 punto 5.

### 3.7 Primo avvio (nuovo)

Oggi non c'è: l'utente scopre che manca l'accesso quando la prima conversazione mostra `AuthRequiredCard`. Proposta: **tre passi in una sola finestra centrata** (`lg`, 560), saltabile, con indicatore `1 · 2 · 3` in alto e `Indietro` / `Avanti ↵` in basso. Rifatto nell'app vera, non come mockup.

1. **Benvenuto e motori.** Titolo "Benvenuto in Thock", una riga su cosa fa. Sotto, i **riquadri dei motori** di 3.5 compilati da soli: Thock cerca `claude`, `codex`… nel `PATH` e mostra "trovato / non installato". L'utente spunta quelli da usare. Sotto, in piccolo, la scelta **tema chiaro / scuro / di sistema** con tre anteprime a riquadro (come la pagina Basics di Zed [F18]): una scelta che si fa una volta e fa sentire l'app "propria".
2. **Accesso.** Una riga per motore spuntato: nome · stato · pulsante **Accedi** che usa `engine-login.ts` (oggi già usato da `AuthRequiredCard`); mentre aspetta, "Completa l'accesso nel browser…" con un pallino `k-pulse`; se il motore stampa un codice dispositivo, mostrarlo in `font-code` grande con "Copia". Esito `● Pronto` in verde. "Salta per ora" sempre disponibile (Warp ha reso l'accesso facoltativo [F19]).
3. **Apri un progetto.** È lo stato vuoto di 3.6 dentro la finestra: "Apri cartella…" / "Clona repository". Come Claude, dopo la scelta una riga di **fiducia**: "Gli agenti potranno leggere e modificare i file in `~/progetto`" con [Mi fido di questa cartella] [F20]. Alla fine si atterra direttamente nella conversazione nuova con nome della cartella e ramo visibili nell'intestazione: il segnale "sei pronto" di Claude.

Dopo il primo avvio, la stessa schermata si riapre dalla palette ("Mostra benvenuto"), come *Help → Show Welcome* di Zed. `AuthRequiredCard` resta come rete di sicurezza quando un accesso scade.

---

## 4. Ordine consigliato

1. Migrazione ai token del kit di `CommitFooter`, `GitTreeRow`, `git-tree-colors.ts`, `DiffView`, `CommandPalette`, `ModalShell` (nessuna funzione nuova, il guadagno visivo è il più grande).
2. Riga file a 28 px con lettera di stato, intestazione unica, riquadro del commit con "Commit su `ramo`" e "Annulla commit".
3. Palette: `Kbd`, piè di pagina, recenti, fuzzy con evidenziazione.
4. Guscio dei dialoghi a tre taglie + riquadri dei motori.
5. Stato vuoto "nessun progetto" + primo avvio a tre passi.
6. Ambito "Ultimo turno", stage per hunk, prefissi e sotto-pagine della palette.

---

## 5. Fonti

| n | fonte | esito verifica |
|---|---|---|
| F1 | Zed, documentazione Git — https://zed.dev/docs/git | confermata |
| F2 | Zed, impostazioni predefinite — https://raw.githubusercontent.com/zed-industries/zed/main/assets/settings/default.json | confermata |
| F3 | Codex app, review pane — https://learn.chatgpt.com/docs/code-review?surface=app (era developers.openai.com/codex/app/review) | confermata |
| F4 | VS Code, staging e commit — https://code.visualstudio.com/docs/sourcecontrol/staging-commits | confermata |
| F5 | GitHub Desktop, primo repository — https://docs.github.com/en/desktop/overview/creating-your-first-repository-using-github-desktop | confermata |
| F6 | Primer primitives 11.10.1, tema chiaro — https://unpkg.com/@primer/primitives@11.10.1/dist/css/functional/themes/light.css | pagina vera, dato assente per lo strumento (file CSS); valori controllati a mano con `curl` |
| F7 | Primer primitives 11.10.1, tema scuro — https://unpkg.com/@primer/primitives@11.10.1/dist/css/functional/themes/dark.css | confermata |
| F8 | Superhuman, "How to build a remarkable command palette" — https://blog.superhuman.com/how-to-build-a-remarkable-command-palette/ | confermata |
| F9 | Setproduct, guida alla palette (sintesi di terzi) — https://www.setproduct.com/blog/command-palette-ui-design-guide | confermata |
| F10 | Raycast manual, Action Panel — https://manual.raycast.com/action-panel | confermata |
| F11 | Raycast API, ActionPanel — https://developers.raycast.com/api-reference/user-interface/action-panel | confermata |
| F12 | oma-cast SPEC (clone Linux di Raycast, misure) — https://github.com/typecraft-dev/oma-cast/blob/main/SPEC.md | confermata |
| F13 | VS Code PR #117862 (larghezza quick input) — https://github.com/microsoft/vscode/pull/117862 | confermata |
| F14 | shadcn/ui `dialog.tsx` — https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/registry/new-york-v4/ui/dialog.tsx | confermata |
| F15 | shadcn/ui `command.tsx` — https://raw.githubusercontent.com/shadcn-ui/ui/main/apps/v4/registry/new-york-v4/ui/command.tsx | confermata |
| F16 | GNOME HIG, Dialogs — https://developer.gnome.org/hig/patterns/feedback/dialogs.html | confermata |
| F17 | GNOME HIG, Placeholder pages — https://developer.gnome.org/hig/patterns/feedback/placeholders.html | confermata |
| F18 | Zed PR #36110, nuovo onboarding — https://github.com/zed-industries/zed/pull/36110 | confermata |
| F19 | Warp, "Driving user activation" — https://www.warp.dev/blog/driving-user-activation | confermata |
| F20 | Claude Code, desktop quickstart — https://code.claude.com/docs/en/desktop-quickstart | confermata |
| F21 | Mobbin, palette di Vapi — https://mobbin.com/screens/593d7acd-2e16-4365-bcd6-02ce52f48f3b | confermata |
| F22 | Mobbin, palette di Causal — https://mobbin.com/screens/f8956875-eefe-4d10-9499-1325950e40c2 | confermata |
| F23 | Mobbin, dialogo "Invite" di Linear — https://mobbin.com/screens/ecc68a89-accd-4663-b0f8-0fc451cd4897 | confermata |
| F24 | Codex app, installazione e primo progetto (guida di terzi) — https://codexpets.org/guides/install-and-first-project | confermata |

Verifica: **24 fonti controllate, 23 confermate dallo strumento**, 1 (F6) "pagina vera, dato assente" perché il file è CSS e lo strumento non trova i valori esadecimali; i valori sono stati letti a mano. Un primo indirizzo della guida Claude (`claude-code.mintlify.app`) era **inesistente (404)** ed è stato sostituito con F20.

Note di affidabilità: le notizie su Cursor e Linear vengono da forum e articoli di terzi (non citate come fonti numerate); la larghezza del dialogo di Linear è misurata a occhio su uno screenshot Mobbin; le misure di Raycast vengono da un clone e da una issue, non da documentazione ufficiale.
