# Aprire un file in nvim e negli altri editor

Ricerca per la issue #95. Data: 17 dicembre 2026. Solo fatti e implicazioni: le scelte restano aperte.

Fonti: documentazione ufficiale e sorgenti ufficiali, più il codice di questa base (commit `c8ea6ee`).
Su questa macchina sono installati solo **nvim 0.13.0** (snap) e **Zed 1.31.0**. Per nvim ho fatto prove vere (server headless, socket in una cartella temporanea).
Per Zed ho letto `zed --help`. Per gli altri editor ho letto solo documentazione e sorgente, senza provarli.
Ogni affermazione porta il numero della fonte; l'elenco è in fondo. Le cose che **non** ho verificato sono segnate così.

---

## In breve

1. Ogni editor ha un modo da riga di comando per aprire un file a una riga, e quasi tutti anche a una colonna. Le sintassi però sono quattro famiglie diverse (`+N`, `file:N:C`, `-g file:N:C`, `--line N --column C`), quindi serve una tabella per editor costruita nel backend.
2. Per mandare un file a un nvim **già aperto** la via giusta è un nvim avviato da Thock con `--listen <socket di Thock>` e poi chiamate RPC su quel socket. **`--remote +N file` non funziona in nvim**: il `+N` diventa un nome di file (provato, e la documentazione lo dice).
3. Il terminale integrato regge già bene un programma a schermo intero: xterm.js 6.0.0 con WebGL, `TERM=xterm-256color`, `COLORTERM=truecolor`, mouse SGR, schermo alternativo, incolla tra parentesi, output sincronizzato, ridimensionamento con SIGWINCH.
   Le lacune vere sono sette: vive solo nel pannello in basso (massimo 600 px), il PTY lancia solo la shell, la vista si ricrea a ogni cambio di scheda rigiocando un buffer di testo, alcuni tasti finiscono a Thock invece che a nvim, mancano larghezze Unicode moderne e OSC 52, l'output aspetta fino a 32 ms, e la chiusura della scheda uccide nvim senza chiedere.
4. Vincoli di AGENTS.md: avvio solo su azione dell'utente, niente finestre nascoste per gli editor da terminale (girano nel PTY visibile), argomenti costruiti nel backend e non dal frontend, nessuna scansione dei socket di altri nvim dell'utente.

---

## 1. Aprire un file a una riga (e colonna) per editor

Regola comune: Thock deve passare sempre **percorsi assoluti**. Così un nome di file che inizia con `-` o `+` non viene mai letto come opzione.

| Editor | Comando | Colonna | Note |
|---|---|---|---|
| **nvim** | `nvim +N file` oppure `nvim "+call cursor(N, C)" file` | sì, con `cursor()` (colonna in byte, da 1) | `+[num]` è documentato in `starting.txt` [1]. Ho provato entrambe le forme: `+33` porta alla riga 33, `+call cursor(20, 5)` porta a 20:5. |
| **vim** | uguale a nvim: `vim +N file`, `vim "+call cursor(N, C)" file` | sì | Stessa sintassi `+{command}` [2]. Il server (`--servername`, `--remote`) esiste solo se vim è compilato con `+clientserver` (X11 o il nuovo socketserver) [2]; molte build da terminale non lo hanno. **Non provato** (vim non installato). |
| **helix** (`hx`) | `hx file:N:C` oppure `hx +N file` | sì, `file:N:C` | Dal sorgente `helix-term/src/args.rs` [3]: `file[:row[:col]]`, righe e colonne da 1. Se esiste davvero un file chiamato `file:N`, vince il file. `+N` vale solo per il primo file. Helix non ha un modo per mandare file a un'istanza già aperta. |
| **emacs -nw** | `emacs -nw +N:C file` | sì | `+linenum:columnnum file` dal manuale [4]. |
| **emacsclient** | `emacsclient -t +N:C file` (oppure `-nw`) | sì | Stessa sintassi `+line:column` [5]. `-t`/`-nw` apre una cornice nel terminale corrente. `-a ''` avvia il demone se manca. `-s nome` sceglie il server, **non disponibile su Windows** [5]. |
| **micro** | `micro file +N:C` | sì | Dall'help in `cmd/micro/micro.go` [6]. `file:N:C` funziona solo con l'opzione `parsecursor` attiva, che di default è spenta [7]. Se la colonna parte da 0 o da 1 **non è chiaro** dalla documentazione. |
| **VS Code** | `code -g file:N:C` (più `-r` per riusare la finestra) | sì | `-g`/`--goto` con `file:line[:character]` [8]. Su Windows `code` è uno shim nella cartella `bin` dell'installazione [8]; Thock lo cerca già anche in `%LOCALAPPDATA%` e `%PROGRAMFILES%` (`open_app.rs`). |
| **Cursor** | `cursor -g file:N:C` | sì (dedotto) | Cursor è un fork di VS Code e Thock lo lancia già come `cursor`. **Non verificato**: la pagina ufficiale della shell di Cursor ora fa redirect a un altro sito e non l'ho seguita. |
| **Zed** | `zed file:N:C` (più `-e` per la finestra esistente, `-a` per aggiungere al progetto aperto) | sì | Letto da `zed --help` 1.31.0 [9]: "Use `path:line:column` syntax". |
| **IntelliJ e altri JetBrains** | `idea --line N --column C file` | sì | Documentazione JetBrains [10]. Su Windows l'eseguibile è `idea64.exe` in `bin`; su Linux c'è `idea.sh` in `bin`, e il comando `idea` va creato a parte. PyCharm usa lo stesso schema (`pycharm64.exe`, `pycharm.sh`) [11]. Se `--column` parte da 0 o da 1 **non verificato**. |
| **Sublime Text** | `subl file:N:C` | sì | "Filenames may be given a :line or :line:column suffix" [12]. Windows: `subl.exe` nella cartella d'installazione; macOS: `/Applications/Sublime Text.app/Contents/SharedSupport/bin`. |
| **Kate** | `kate -l N -c C file` | sì | Opzioni `-l/--line` e `-c/--column` nel sorgente `apps/kate/main.cpp` [13]. |
| **gedit** | `gedit +N file` | ? | **Non verificato**: il sorgente e la pagina man non si sono caricati (GitLab GNOME rispondeva 503). |

Differenze tra sistemi:

- **macOS**: `open -a App file` non porta la riga. Per la riga serve la CLI dell'editor (`code`, `zed`, `subl`, il launcher dentro il bundle JetBrains). Thock fa già così per IntelliJ (`idea_launcher` in `open_app.rs`). Un'app avviata dal Dock non eredita il `PATH` della shell; Thock ha già `thock-core/src/process/shell_env.rs` e `resolve.rs` per questo.
- **Windows**: molti comandi sono `.cmd`. Rust dalla 1.77.2 rifiuta con `InvalidInput` gli argomenti per `.bat`/`.cmd` che non sa proteggere [14]. Un percorso con caratteri strani verso `code.cmd` quindi fallisce invece di eseguire comandi, e l'errore va mostrato.
- La sintassi `file:N` si scontra con le lettere di unità (`C:\x.rs:10`). Helix e micro tagliano dall'ultimo `:` e funzionano. Per VS Code il `-g` esiste proprio per questo [8].

**Cosa c'è oggi in Thock.** `open_workspace_in` (`crates/thock-files/src/open_app.rs`) apre solo una **cartella**, con una lista ammessa di binari (`code`, `cursor`, `idea`, `subl`, `zed`...).
Il frontend gli passa `args: Vec<String>` liberi, e il backend li inoltra al binario così come arrivano.
`open_custom_program` lancia un eseguibile scelto dall'utente con un solo argomento, il percorso.
Il frontend sa già la riga: `useFilesStore.openFile(path, range)` (`packages/files/src/features/files/store.ts`) porta un `FileLineRange`, e i link ai file della chat passano da `openChatFilePath`. Quello è il punto dove potrebbe nascere "apri nel mio editor".

---

## 2. nvim remoto

Fatti dalla documentazione di nvim 0.13 (`remote.txt`, `starting.txt`, `vvars.txt`, `vimfn.txt`, `api.txt`) [1][15], verificati con prove:

- **`--listen {addr}`** avvia il server RPC su una pipe o un indirizzo TCP e imposta `v:servername` [1]. Senza `--listen` nvim apre comunque un server a un percorso generato, `stdpath("run")/nvim.{pid}.{n}`. Qui era `/run/user/1000/nvim.117078.0`.
- **Indirizzi**: con `:` nell'indirizzo è TCP, altrimenti è una pipe con nome. Su Windows è una named pipe tipo `//./pipe/nvim-pipe-1234` (esempio della documentazione `serverstart()`) [15].
- **`--server {addr} --remote file`** apre il file nel server con `:drop` [15]. **`--remote +{cmd}` non è supportato da nvim** [15]. Provato: `nvim --server S --remote +30 g.txt` apre un buffer chiamato `+30`. Le varianti `--remote-wait*` non esistono in nvim [15].
- **`--remote-send {keys}`** manda tasti come se l'utente li battesse [15]. È fragile: dipende dal modo in cui si trova nvim, e un nome di file con `|` o spazi diventa un'iniezione di comandi.
- **`--remote-expr {expr}`** valuta un'espressione e stampa il risultato [15]. Questa via ha funzionato su un file chiamato `we'ird file|x %.txt`:

  ```sh
  nvim --server "$SOCK" --remote-expr "execute('drop '.fnameescape('PERCORSO'))"   # ' nel percorso → ''
  nvim --server "$SOCK" --remote-expr "nvim_win_set_cursor(0,[12,4])"              # riga 12, colonna byte 4 (da 0)
  ```

  Risultato: `we'ird file|x %.txt:12:5`. Attenzione: `nvim_cmd({'cmd':'drop','args':[p]})` con `magic` spento ha comunque spezzato il percorso sugli spazi, perché `:drop` prende una lista di file. Serve `fnameescape`.
- **Più pulito dal backend**: parlare msgpack-RPC direttamente sul socket (`nvim_exec2`/`nvim_command` più `nvim_win_set_cursor`, documentati in `api.txt` [15]) invece di lanciare un secondo processo `nvim --server`. Un crate Rust per questo esiste (`nvim-rs`), ma **non l'ho valutato**.
- **Socket morto**: `nvim --server /inesistente --remote-expr 1` stampa `E247 ... connection refused` ed esce con codice 2. Così Thock capisce che deve avviare un nvim nuovo.
- **`$NVIM`**: nvim lo imposta a `v:servername` nei processi di `:terminal` e `jobstart()` [16]. Un programma lanciato *dentro* nvim può quindi trovare il suo nvim. A Thock serve solo al contrario: se un giorno il terminale di Thock gira dentro nvim, `$NVIM` dice a quale server parlare.

**Implicazione per Thock.** La via robusta è un nvim **avviato da Thock**, con un socket scelto da Thock:

```
nvim --listen <cartella 0700 di Thock>/nvim-<id scheda>.sock "+call cursor(N, C)" -- /percorso/assoluto
```

Le aperture successive vanno via RPC su quel socket; se il socket non risponde, Thock avvia un nvim nuovo.
La configurazione e i plugin dell'utente si caricano normalmente, perché è l'nvim vero dell'utente.
Agganciarsi invece agli nvim che l'utente ha aperto altrove vorrebbe dire elencare `$XDG_RUNTIME_DIR/nvim.*`, cioè cercare socket di altri processi: vedi la sezione 4.

---

## 3. Il terminale integrato regge nvim?

Codice letto: `packages/terminal/src/features/terminal/*`, `crates/thock-terminal/src/lib.rs`, `crates/thock-core/src/event_sink.rs`, il dispatcher delle scorciatoie (`packages/workbench/src/features/shortcuts/{actions,runtime,dispatcher}.ts`, `apps/desktop/src/shell/{use-shell-shortcuts.ts,AppShell.tsx}`) e il sorgente di xterm.js 6.0.0 in `node_modules`.

### Cosa funziona già

| Aspetto | Stato | Dove |
|---|---|---|
| Versioni | `@xterm/xterm` 6.0.0, `addon-fit` 0.11.0, `addon-webgl` 0.19.0 (dal lockfile) | `packages/terminal/package.json`, `pnpm-lock.yaml` |
| Renderer | WebGL, con ritorno al canvas se il contesto si perde | `TerminalView.tsx` |
| TERM e colori | `TERM=xterm-256color`, `COLORTERM=truecolor`, locale UTF-8 forzato | `thock-terminal/src/lib.rs` (`terminal_open`) |
| Truecolor in nvim | nvim accende `termguicolors` da solo quando `COLORTERM` è impostato [17][18] | `tui.txt`, `options.txt` |
| Modi del terminale | xterm 6 gestisce 1004 (focus), 1006 (mouse SGR), 1049 (schermo alternativo), 2004 (incolla tra parentesi), 2026 (output sincronizzato) e DECRQSS | `InputHandler.ts` di xterm |
| Ridimensionamento | `FitAddon` a ogni frame, poi `terminal_resize` dopo 150 ms di quiete. `portable-pty` 0.8.1 fa `TIOCSWINSZ`, e il kernel manda SIGWINCH | `TerminalView.tsx`, `lib.rs` |
| Esc e Ctrl+lettera | Arrivano a nvim. xterm li codifica e chiama `preventDefault` più `stopPropagation` (`CoreBrowserTerminal._keyDown` → `cancel(ev, true)`), quindi il dispatcher su `window` non li vede. Su Linux e Windows Ctrl+W, Ctrl+J, Ctrl+B, Ctrl+N, Ctrl+K, Ctrl+L, Ctrl+F, Ctrl+S vanno a nvim e non a Thock. Anche Esc non chiude pannelli. | xterm `CoreBrowserTerminal.ts`, `Keyboard.ts` |
| Ordine dei tasti | Coda d'input ordinata, una scrittura alla volta (`input-queue.ts`) e ponte IME per WKWebView (`input-bridge.ts`) | |

### Lacune concrete

1. **Nessuna scheda nell'area centrale.** Il terminale vive solo nel pannello in basso (`TerminalDock`), alto al massimo `TERMINAL_MAX_HEIGHT = 600` px (`store.ts`). Per "nvim in una scheda di Thock" serve una superficie centrale che ospiti `TerminalView`.
2. **Il PTY lancia solo la shell.** `terminal_open(id, cwd, cols, rows)` avvia sempre `resolve_shell_path()` con `-i`. Per lanciare nvim oggi bisognerebbe scrivere il comando nella shell, come fa `runLaunchScript`. Questo vuol dire quotare per ogni shell e lasciare una shell attorno a nvim. Serve una variante che accetti programma e argomenti (argv, senza shell).
3. **La vista rinasce a ogni cambio di scheda o chiusura del pannello.** `TerminalView` fa `term.dispose()` allo smontaggio e, al rimontaggio, riscrive il buffer di testo `terminalBacklog(id)` (massimo 200 000 caratteri, `sessions.ts`).
   Per una TUI questo è il punto debole. Il buffer viene tagliato a un carattere qualunque, anche a metà di una sequenza di escape. Può aver perso l'ingresso nello schermo alternativo. E rigioca tutto il ridisegno storico a una misura magari diversa.
   Il kernel non manda SIGWINCH se la misura non cambia, quindi nvim non ridisegna da solo. Le strade possibili: tenere viva l'istanza xterm (nasconderla invece di distruggerla), oppure forzare un ridisegno, oppure usare `@xterm/addon-serialize`. **Non provato.**
4. **Tasti che vanno a Thock invece che a nvim.** xterm non produce nessun byte per Ctrl+/, Ctrl+=, Ctrl+-, Ctrl+0, Ctrl+, e per le combinazioni Ctrl+Shift+lettera (`Keyboard.ts`, ramo `default`). L'evento quindi risale a `window`.
   Lì, fuori da macOS, scattano le scorciatoie di Thock (`cmd` diventa Ctrl): guida scorciatoie, zoom, impostazioni, `toggleSidePanel` (Ctrl+Shift+E), `toggleChanges` (Ctrl+Shift+G).
   Ctrl+/ è una mappatura comune di nvim (commenta la riga): non arriverebbe mai, e in più aprirebbe la guida di Thock.
   Ctrl+Tab viene codificato da xterm come Tab e consumato, quindi in quel terminale il cambio conversazione con Ctrl+Tab non funziona.
   Su macOS le scorciatoie usano Cmd e non toccano nvim. Rimedio possibile: `term.attachCustomKeyEventHandler` (API pubblica di xterm) per decidere quali tasti tiene il terminale. Oggi non è usata.
5. **Larghezze Unicode e appunti.** Non è caricato nessun addon Unicode, quindi xterm usa le larghezze Unicode 6 (`UnicodeService` → `UnicodeV6`). Con emoji e alcuni simboli usati dai plugin (icone, Nerd Font) le colonne possono non tornare con quelle di nvim; l'addon è `@xterm/addon-unicode11`.
   xterm 6 non gestisce OSC 52 nel core (nessun handler registrato), quindi niente appunti via OSC 52. Serve solo dove nvim non ha uno strumento di appunti locale (per esempio via SSH) [19]; in locale nvim usa `wl-copy`/`xclip`.
6. **Latenza dell'output.** `terminal://output` passa da `EventSink` con flush ogni **32 ms** o a 64 KB (`event_sink.rs`; la chat usa 16 ms). Ogni tasto quindi aspetta fino a 32 ms di eco, più il giro IPC dell'input.
   Inoltre `sessions.ts` concatena ogni pezzo a una stringa fino a 200 000 caratteri, una copia per pezzo. Con ridisegni veloci, per esempio uno scorrimento, è lavoro in più.
   **Non misurato**: AGENTS.md chiede misure prima di affermazioni sulle prestazioni.
7. **Chiudere la scheda uccide nvim senza chiedere.** `terminal_close` chiama `child.kill()`. Con `portable-pty` 0.8.1 su Unix è SIGHUP, poi kill dopo circa 200 ms [20]. Le modifiche non salvate restano solo nel file di swap di nvim. Una scheda editor dovrebbe chiedere conferma, oppure chiudere nvim via RPC (per esempio controllando i buffer modificati).

Minori:
- Con il mouse di nvim attivo, la selezione di xterm richiede Shift+trascina. Il menu contestuale di Thock compare solo se c'è una selezione di xterm.
- Ctrl+clic (Linux e Windows) e Opzione+clic (macOS) sono già presi dai link ai percorsi (`links.ts`).
- Su Windows il PTY è ConPTY tramite `portable-pty`: **non ho verificato** come si comporta nvim lì (mouse, colori).

---

## 4. Vincoli di sicurezza da AGENTS.md e SECURITY.md

- **Solo su azione dell'utente.** L'editor si avvia quando l'utente clicca "apri in…" o un link a un file, mai al montaggio di un componente, al focus della finestra o con un timer. Questo vale anche per il controllo "nvim è installato?": va fatto sul clic, non all'avvio.
- **Niente finestre nascoste.** Gli editor da terminale (nvim, vim, hx, emacs -nw, micro) girano nel PTY visibile di Thock. Non servono `CREATE_NO_WINDOW` né script.
  Gli IDE grafici restano come oggi (`open_app.rs` usa `CREATE_NO_WINDOW` solo per non mostrare la console degli shim `.cmd`). Va motivato nel codice e passa dal controllo di SECURITY.md (`grep CREATE_NO_WINDOW`).
- **Niente comandi arbitrari.** Oggi `open_workspace_in` inoltra `args` liberi che arrivano dall'IPC. Per i file a una riga conviene che il backend costruisca gli argomenti dalla tabella della sezione 1, partendo da `(editor, percorso assoluto, riga, colonna)`. Mai una stringa passata alla shell.
  Per un editor personalizzato: eseguibile scelto con il selettore (come `open_custom_program`) più un modello di argomenti con segnaposto (`{file}`, `{line}`, `{col}`), spezzato in argv senza shell.
- **Prima delle opzioni.** Percorso sempre assoluto, e `--` dove l'editor lo accetta (nvim, vim).
- **Gestire solo i propri processi.** Thock può parlare con gli nvim **che ha avviato lui**, sul socket che ha scelto.
  Cercare in `$XDG_RUNTIME_DIR` i socket `nvim.*` di altre istanze dell'utente e mandare loro comandi è accesso tra processi. AGENTS.md lo permette solo su azione dell'utente e documentato. Se mai lo si fa, va fatto con un'azione esplicita ("collega a un nvim aperto") e mai in automatico.
- **Il socket RPC di nvim è esecuzione di codice.** Chi si collega può eseguire qualunque comando. Va creato in una cartella dell'utente con permessi 0700 (su Linux `$XDG_RUNTIME_DIR` lo è già) e mai su TCP. I permessi delle named pipe su Windows **non li ho verificati**.
- **Workspace non fidato.** nvim carica la configurazione dell'utente, ed è quello che l'utente vuole. Un `.nvim.lua` o `.exrc` del repo si carica solo con l'opzione `exrc` e, da nvim 0.9, dopo una conferma di fiducia (`vim.secure`). **Non ricontrollato** sulla 0.13.
  Thock non deve aggiungere `-u`, `--cmd` o altro che venga dal repo.
- **Windows e `.cmd`.** Rust ≥ 1.77.2 rifiuta gli argomenti che non può proteggere per i batch [14]. L'errore va mostrato all'utente, non ingoiato.
- **Chiusura.** I processi editor fanno parte delle sessioni PTY di Thock e vengono uccisi in `kill_all` alla chiusura della finestra. Gli IDE grafici invece sono staccati: non sono processi di Thock da gestire.

---

## Cosa non ho verificato

- vim, helix, emacs, micro, VS Code, Cursor, JetBrains, Sublime, Kate e gedit non sono installati: per loro ho letto solo documentazione o sorgente. Cursor e gedit nemmeno quello.
- Se la colonna parte da 0 o da 1 in micro, emacs e JetBrains.
- nvim nel terminale di Thock su Windows (ConPTY) e su macOS (WKWebView).
- Latenza e costo di rendering misurati con nvim vero nel terminale di Thock.
- Permessi delle named pipe di nvim su Windows; comportamento di `exrc` in nvim 0.13.

## Fonti

1. nvim 0.13 `runtime/doc/starting.txt` (`+[num]`, `+{command}`, `--listen`), copia locale `/snap/nvim/4921/usr/share/nvim/runtime/doc/`; online https://neovim.io/doc/user/starting.html
2. Vim `runtime/doc/remote.txt` e `starting.txt`, https://github.com/vim/vim/blob/master/runtime/doc/remote.txt
3. Helix, `helix-term/src/args.rs` (`parse_file`, `split_path_row_col`, `+N`), https://github.com/helix-editor/helix/blob/master/helix-term/src/args.rs
4. GNU Emacs Manual, "Action Arguments", https://www.gnu.org/software/emacs/manual/html_node/emacs/Action-Arguments.html
5. GNU Emacs Manual, "emacsclient Options", https://www.gnu.org/software/emacs/manual/html_node/emacs/emacsclient-Options.html
6. micro, `cmd/micro/micro.go` (testo di `-help`), https://github.com/zyedidia/micro/blob/master/cmd/micro/micro.go
7. micro, `runtime/help/options.md` (`parsecursor`), https://github.com/zyedidia/micro/blob/master/runtime/help/options.md
8. VS Code, "Command Line Interface", https://code.visualstudio.com/docs/configure/command-line
9. `zed --help`, Zed 1.31.0 installato su questa macchina
10. JetBrains, IntelliJ IDEA, "Open files from the command line", https://www.jetbrains.com/help/idea/opening-files-from-command-line.html
11. JetBrains, PyCharm, "Open files from the command line", https://www.jetbrains.com/help/pycharm/opening-files-from-command-line.html
12. Sublime Text, "Command Line Interface", https://www.sublimetext.com/docs/command_line.html
13. Kate, `apps/kate/main.cpp` (`gotoLineOption`, `gotoColumnOption`), https://invent.kde.org/utilities/kate/-/blob/master/apps/kate/main.cpp
14. Rust Blog, "Security advisory for the standard library (CVE-2024-24576)", https://blog.rust-lang.org/2024/04/09/cve-2024-24576/
15. nvim 0.13 `remote.txt` (`--remote`, `--remote-send`, `--remote-expr`, `--server`, funzioni mancanti), `vimfn.txt` (`serverstart()`), `api.txt` (`nvim_cmd`), copia locale come in [1]; online https://neovim.io/doc/user/remote.html
16. nvim 0.13 `vvars.txt` (`v:servername`, `$NVIM`), https://neovim.io/doc/user/vvars.html
17. nvim 0.13 `tui.txt` (rilevamento truecolor da `COLORTERM`), https://neovim.io/doc/user/tui.html
18. nvim 0.13 `options.txt` (`'termguicolors'`, rilevamento automatico)
19. nvim 0.13 `provider.txt` (`clipboard-osc52`), https://neovim.io/doc/user/provider.html
20. `portable-pty` 0.8.1, `src/lib.rs` (`impl ChildKiller for std::process::Child`: SIGHUP, poi kill), dal registro cargo locale
21. xterm.js 6.0.0, sorgente in `node_modules/@xterm/xterm/src` (`browser/CoreBrowserTerminal.ts`, `common/input/Keyboard.ts`, `common/InputHandler.ts`, `common/services/UnicodeService.ts`)
