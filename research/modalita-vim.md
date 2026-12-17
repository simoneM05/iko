# Modalità vim nell'editor dei file e «Importa da nvim»

Ricerca per il ticket #114. Decisione di partenza (#96): niente nvim vero dentro Thock. Al suo posto una **modalità vim** solo nell'editor dei file (`packages/files/src/features/files/EditorPane.tsx`, CodeMirror 6 tramite `@uiw/react-codemirror`), attivabile con un interruttore nelle impostazioni e spenta di default. A questo si aggiunge un pulsante **«Importa da nvim»**: solo quando l'utente ci clicca, Thock avvia nvim senza finestra, legge le mappature attive, copia quelle traducibili e mostra l'elenco di quelle saltate.

Data: 2026-12-17. Versioni guardate:

- `@replit/codemirror-vim` 6.4.0 (ultima su npm, 2026-07-29), sorgente al commit [`c3131c4`](https://github.com/replit/codemirror-vim/tree/c3131c442069cbe762c7d3c78295b2d98e853bc6)
- Neovim v0.13.0 (snap); documentazione presa da `runtime/doc` dell'installazione locale
- lazy.nvim `85c7ff3`, LazyVim `0fa4a847`: le copie installate sotto `~/.local/share/nvim/lazy/`

Le prove su nvim sono state fatte con `nice -n 19` e `timeout`, una alla volta. La configurazione dell'utente è stata solo letta, mai modificata. Le prove con plugin mancanti hanno usato una configurazione finta in una cartella temporanea (`XDG_*` puntati lì).

---

## In breve

1. **codemirror-vim copre bene il vim "di base"**: modo normale, inserimento, visuale (di carattere, di riga e a blocchi), sostituzione, operator-pending, `.`, conteggi, registri, macro, segni, `/ ? * # n N`, e circa 40 comandi `:`. Mancano il modo Select, `<leader>`, `g@`/`operatorfunc`, finestre, buffer e tab. È compatibile con le versioni CodeMirror di Thock.
2. **Va messo davanti a tutto con `Prec.highest(vim())`**. `@uiw/react-codemirror` mette le sue scorciatoie (basicSetup, indentWithTab) *prima* delle extensions di Thock, quindi senza precedenza alta i tasti arrivano prima a CodeMirror che a vim.
3. **Conflitti reali con le scorciatoie di Thock su Linux e Windows**: in modo normale vim si prende `Ctrl+F`, `Ctrl+B`, `Ctrl+W`, `Ctrl+N`, `Ctrl+V` e `Ctrl+A`, e ferma la propagazione dell'evento. Così la ricerca dell'editor, la barra laterale, la chiusura della scheda e la nuova sessione non partono più da tastiera mentre il cursore è nell'editor. Su macOS (`Cmd`) non c'è conflitto.
4. **Lettura delle mappature**: `nvim --headless` più uno script Lua passato con `-c` che chiama `nvim_get_keymap` per ogni modo e scrive JSON su stdout. Sulla configurazione LazyVim dell'utente ci mette circa 0,4 s.
5. **Insidia lazy.nvim/LazyVim**: senza un'interfaccia l'evento `VeryLazy` non scatta mai, quindi **le mappature personali dell'utente (`lua/config/keymaps.lua`) non vengono caricate**. Bisogna lanciarlo a mano. Facendolo però si caricano anche plugin come nvim-treesitter.
6. **Rete e blocchi**: se mancano plugin, lazy.nvim li clona con git anche in headless. Il bootstrap standard di LazyVim, se il clone fallisce, si ferma su `getchar()` **per sempre**. Servono un timeout duro e `GIT_ALLOW_PROTOCOL=file` per tenere git fuori dalla rete. Entrambi sono stati verificati.
7. **Quante se ne traducono davvero**: sulla configurazione LazyVim dell'utente, **3 mappature su 375**. Il resto sono funzioni Lua (232), comandi o plugin (74), espressioni (26), mappature interne `<Plug>` (17), modi che codemirror-vim non ha (20) e altre. Il pulsante quindi serve soprattutto a chi ha mappature personali semplici. Per un utente LazyVim "di serie" l'esito sarà quasi sempre un lungo elenco di mappature saltate.
8. **Sicurezza**: compatibile con AGENTS.md a patto di rispettare alcune condizioni: avvio solo al clic, cartella di lavoro diversa dal workspace, timeout con kill del solo gruppo di nvim, niente rete, niente log del contenuto delle mappature. Su Windows serve `CREATE_NO_WINDOW`, che va documentato.

---

## 1. Cosa fa `@replit/codemirror-vim` su CodeMirror 6

### Struttura del pacchetto

Dalla 6.4.0 il motore vim sta in un pacchetto separato, `@replit/codemirror-vim-core` (`^0.1.0`, MIT). `@replit/codemirror-vim` contiene solo l'adattatore per CM6 (`src/index.ts`, `src/cm_adapter.ts`, `src/block-cursor.ts`). Il motore è lo stesso `vim.js` (~7.200 righe) che girava su CodeMirror 5 ([`packages/codemirror-vim-core/vim.js`](https://github.com/replit/codemirror-vim/blob/c3131c442069cbe762c7d3c78295b2d98e853bc6/packages/codemirror-vim-core/vim.js)).

### Modi

Nel motore le mappature hanno quattro contesti: `normal`, `insert`, `visual`, `operatorPending` (vedi `exCommands.nmap/vmap/imap/omap`, vim.js ~5924-5950). Ci sono anche il modo replace (`R`, `toggleOverwrite`, vim.js 3042) e la visuale a blocchi (`<C-v>`). **Non ci sono** il modo Select ([issue #239](https://github.com/replit/codemirror-vim/issues/239)), il terminale e le mappature in modo comando (`cmap`).

### Tasti e motion

L'elenco completo è in `defaultKeymap` (vim.js riga 75). Contiene: `h j k l w W e E b B ge gE { } ( ) gg G 0 ^ $ % H M L f F t T ; , | gj gk`, `<C-f> <C-b> <C-d> <C-u> <C-e> <C-y>`, `zz zt zb`, segni (`m`, `` ` ``, `'`, `]\`` …), `* # g* g# n N gn gN / ?`, `<C-o> <C-i>` (jumplist), `<C-a> <C-x>` (incrementa numeri).

Operatori: `d y c = > < g~ gu gU gc gq gw g?` più `x X D Y C ~ J gJ p P r s S . u U <C-r>`. La 6.4.0 ha aggiunto `gcc` per commentare ([CHANGELOG](https://github.com/replit/codemirror-vim/blob/c3131c442069cbe762c7d3c78295b2d98e853bc6/packages/codemirror-vim/CHANGELOG.md)).

### Text object

`textObjectManipulation` (vim.js ~2590-2660) gestisce le parentesi `( ) b { } B [ ] < >`, le virgolette `' " \``, e poi `w W p s t`. Non c'è `%` di matchit come text object.

### Registri

Nomi validi: `- " . : _ / +` più tutte le lettere (`validRegisters`, vim.js 361). Il registro `+` usa `navigator.clipboard.writeText/readText` (vim.js 1518, 3256). Il registro `*` non esiste. Lo yank non va negli appunti di sistema se l'utente non usa `"+` ([issue #142](https://github.com/replit/codemirror-vim/issues/142)). Non verificato: se il WebView di Tauri lasci leggere gli appunti con `readText` senza chiedere il permesso.

### Macro

`q<registro>` e `@<registro>` ci sono. Bug aperto: eseguire una macro mentre la si sta registrando blocca la pagina ([#177](https://github.com/replit/codemirror-vim/issues/177)).

### Comandi `:`

L'elenco è in `defaultExCommandMap` (vim.js 272):

- mappature: `map nmap vmap imap omap noremap nnoremap vnoremap inoremap onoremap unmap mapclear (n/v/i/o)mapclear`
- file e storia: `write undo redo`
- impostazioni: `set setlocal setglobal`
- modifica: `sort substitute (:s) global (:g) vglobal (:v) delete join normal yank put`
- altro: `nohlsearch delmarks marks registers startinsert colorscheme`

Mancano `:q`, `:e` e `:bd`. Non c'è niente su file, buffer o finestre.

`:w` chiama `CodeMirror.commands.save` se esiste (vim.js 6402). In Thock è meglio ridefinirlo con `Vim.defineEx('write', 'w', …)` e farlo passare dal salvataggio già esistente (`registerShortcutHandler("saveFile", …)` in `EditorPane.tsx` ~495).

### API per le mappature

Si trovano in vim.js 832-880 e nel [README](https://github.com/replit/codemirror-vim/blob/c3131c442069cbe762c7d3c78295b2d98e853bc6/packages/codemirror-vim/README.md):

- `Vim.map(lhs, rhs, ctx)`, `Vim.noremap(lhs, rhs, ctx)`, `Vim.unmap(lhs, ctx)`, `Vim.mapclear(ctx)`
- `Vim.defineEx(nome, prefisso, fn)`, `Vim.defineAction/defineMotion/defineOperator`, `Vim.mapCommand`, `Vim.defineRegister`, `Vim.setOption/getOption/defineOption`, `Vim.langmap`

Tre cose da sapere:

- **La keymap è globale al modulo**, non legata al singolo editor: `defaultKeymap` è un array condiviso. Tutte le schede vedono le stesse mappature, e lo stesso vale per registri e macro (`vimGlobalState`), come in nvim. Quando cambiano le impostazioni bisogna chiamare `Vim.mapclear()` e rimappare tutto.
- `noremap` cerca l'espansione solo nei tasti predefiniti. Il commento nel codice avverte che non crea mappature verso tasti che la keymap predefinita non ha (vim.js 840-843).
- **Non c'è `<leader>`.** Le stringhe vengono confrontate così come sono: un `<Space>e` scritto per esteso funziona.

### Opzioni `:set`

Le opzioni definite sono poche: `filetype`, `textwidth`, `langmap`, `pcre`, `insertModeEscKeysTimeout` (con `grep defineOption(` su vim.js ne escono 5). Mancano `ignorecase`, `smartcase`, `hlsearch`, `shiftwidth` e `tabstop` come opzioni vim.

### Bug aperti che contano per Thock

- [#238](https://github.com/replit/codemirror-vim/issues/238): in modo inserimento, una mappatura di più tasti (la classica `jk` → `<Esc>`) **cancella il carattere prima del cursore**. È proprio la mappatura che un utente nvim importerebbe più spesso.
- [#212](https://github.com/replit/codemirror-vim/issues/212): `Tab` in modo normale indenta lo stesso. In Thock succede perché `@uiw/react-codemirror` aggiunge `indentWithTab` di default (`getDefaultExtensions.js`). Rimedio: passare `indentWithTab={false}` quando vim è attivo, oppure mappare `<Tab>`.
- [#130](https://github.com/replit/codemirror-vim/issues/130): lo stato di vim si perde quando si sostituisce l'`EditorState`. Thock ricrea solo le extensions (cambio lingua o a capo automatico), non lo stato. Probabilmente non è un problema, ma non è verificato.
- Problemi con IME e tasti morti in modo normale ([#159](https://github.com/replit/codemirror-vim/issues/159), [#178](https://github.com/replit/codemirror-vim/issues/178), [#153](https://github.com/replit/codemirror-vim/issues/153)). Da tenere presente per CJK (vedi le regole su CJK in AGENTS.md).
- [#237](https://github.com/replit/codemirror-vim/issues/237): non c'è una lista ufficiale di cosa è supportato. Il maintainer rimanda a `vim.js`, ed è quello che ha fatto questa ricerca.

### Compatibilità di versione

Peer dependency: `@codemirror/{view,state,search,commands,language}` `6.x.x` (`packages/codemirror-vim/package.json`). Thock usa view `^6.43.10`, state `^6.7.2`, search `^6.7.2`, language `^6.12.3`, commands `^6.11.0`: tutte vanno bene.

Attenzione: `packages/files/package.json` **non elenca `@codemirror/commands`**, che oggi sta solo in `apps/desktop`. Se codemirror-vim entra in `packages/files`, va aggiunto anche lì per soddisfare la peer dependency con pnpm. Il pacchetto pesa ~205 kB non compresso (più il core). Conviene caricarlo con `import()` dinamico solo quando l'interruttore è acceso, così chi non lo usa non lo scarica e non lo monta (vedi la regola "quando una funzione è spenta non montare componenti" in AGENTS.md).

Il README chiede di includere `drawSelection`. Il basicSetup di `@uiw` lo include già.

### Precedenza dei tasti dentro CodeMirror (dedotto dal sorgente)

- In `@codemirror/view` 6.43 tutte le keymap passano da **un solo** gestore `keydown` a `Prec.default` (`handleKeyEvents`, `dist/index.js` 9064). Il `Prec.high` della keymap di ricerca di Thock decide l'ordine *tra keymap*, non rispetto ad altri gestori di eventi.
- Il plugin vim gestisce `keydown` con un proprio `eventHandlers`, anche lui a `Prec.default` (`src/index.ts` 296). A parità di precedenza vince chi compare prima nell'elenco delle extensions.
- `@uiw/react-codemirror` costruisce l'elenco come `[...basicSetup, indentWithTab, tema, ...extensions]` (`useCodeMirror.js` 88-100, `getDefaultExtensions.js`). Le keymap di basicSetup arrivano quindi **prima** delle extensions di Thock.
- **Conseguenza**: dentro `extensions` di Thock va messo `Prec.highest(vim())`. Il README dice "metti vim prima delle altre keymap", ma con `@uiw` non basta l'ordine nell'array. Va controllato su un prototipo (non fatto).

### Rapporto con le scorciatoie di Thock

Dove sono registrate:

- **Scorciatoie globali**: `packages/workbench/src/features/shortcuts/`. `dispatcher.ts` registra un unico `keydown` su `window` (fase di bubbling); `runtime.ts` confronta i tasti con le azioni di `actions.ts` e salta i gestori se `event.defaultPrevented`. Su Linux e Windows `cmd` diventa `Ctrl` (`shortcuts.ts`, intestazione).
- **Scorciatoie dell'editor**: `packages/files/src/features/files/editor-search.ts` 194-219, con `Mod-f`, `Mod-h` (macOS `Alt-Mod-f`), `F3`, `Mod-g` ed `Escape` (solo a pannello aperto). Sono dentro `Prec.high(keymap.of(...))` (righe 264-276). Il salvataggio passa dall'azione globale `saveFile` (`EditorPane.tsx` 495).

Quando vim gestisce un tasto chiama `preventDefault()` **e** `stopPropagation()` (`src/index.ts` 247-250). Il listener su `window` quindi non vede proprio l'evento. Restituisce "gestito" solo se il tasto corrisponde a qualcosa nella keymap del modo corrente. Ne escono questi conflitti (Linux e Windows, modo normale):

| Tasto | Thock | vim (codemirror-vim) |
|---|---|---|
| `Ctrl+F` | apre la ricerca dell'editor (`Mod-f`) / `chatSearch` | `<C-f>` pagina giù → **vince vim** |
| `Ctrl+B` | `toggleSidebar` | `<C-b>` pagina su → vince vim |
| `Ctrl+W` | `closeTab` | `<C-w>` è `idle` in normale (non fa niente ma si prende il tasto), cancella una parola in inserimento → vince vim |
| `Ctrl+N` | `newSession` | `<C-n>` = `j` → vince vim |
| `Ctrl+V` | incolla | visuale a blocchi in normale (in inserimento non è mappato, quindi l'incolla funziona) |
| `Ctrl+A` | seleziona tutto | incrementa il numero sotto il cursore |
| `Ctrl+C` | copia | se c'è una selezione vim lascia passare la copia (`isCopy`, index.ts 227), altrimenti `<Esc>` |
| `Ctrl+S`, `Ctrl+K`, `Ctrl+L`, `Ctrl+J`, `Ctrl+G`, `Ctrl+H`, `F3` | Thock | non mappati in vim → arrivano a Thock |

Su macOS le scorciatoie di Thock usano `Cmd`, che vim legge come `<M-…>` (`vimKeyFromEvent`, vim.js 1222-1240). Nessuna mappatura predefinita usa `<M-…>`, quindi passano.

`Escape`: in modo normale vim **non** lo consuma (`handleEsc`, vim.js 936-950), quindi la chiusura della scheda di ricerca di Thock continua a funzionare. In inserimento o visuale il primo `Esc` torna al modo normale e il secondo chiude la ricerca.

Proposte da decidere (sono scelte di prodotto, non tecniche):

- (a) accettare che in modo normale valgano i tasti di vim, come in nvim, e documentarlo nella guida scorciatoie;
- (b) togliere da vim alcuni tasti con `Vim.unmap('<C-w>')` ecc. per lasciarli a Thock;
- (c) un mix: lasciare a Thock solo `Ctrl+W` (chiudi scheda) e `Ctrl+F` (cerca), che in un editor dentro un'app sono le scorciatoie più attese.

### Rapporto con la ricerca dell'editor

Thock nasconde il pannello nativo di CodeMirror e mostra la propria scheda React (`editor-search.ts` 225-279, `EditorSearchPanel.tsx`). vim invece:

- per `/`, `?` e `:` apre un **proprio pannello in basso** (`vimPanelState` → `showPanel`, index.ts 405-426) con un campo di testo;
- per evidenziare usa `setSearchQuery` di `@codemirror/search`, con un marcatore `forVim` (cm_adapter.ts 460-470, index.ts 124-136). È lo **stesso stato di ricerca** che usa la scheda di Thock: una ricerca `/foo` cambia la query che la scheda vede, e viceversa.

Da decidere: se lasciare le due ricerche indipendenti (più semplice: `/` per chi usa vim, `Ctrl/Cmd+F` per la scheda), oppure collegare `/` alla scheda di Thock con `Vim.defineEx`/`defineMotion`. La seconda strada costa di più. Il commento in `editor-search.ts` 230-235 sui pannelli in basso nascosti (margine di scorrimento sbagliato) riguarda solo un pannello *nascosto*. Il pannello di vim è visibile solo mentre si scrive, ma va comunque controllato a mano.

Altre interazioni probabili, da provare:

- «Cita selezione» legge la selezione di CodeMirror, e la visuale di vim crea una selezione vera, quindi dovrebbe funzionare;
- nei file in sola lettura vim rifiuta l'inserimento (`enterInsertMode` controlla `readOnly`, vim.js 3054; changelog 6.2.0).

---

## 2. Leggere le mappature attive di nvim senza finestra

### Il comando

`nvim_get_keymap({mode})` restituisce le mappature **globali** del modo indicato, come dizionari in stile `maparg()` (`doc/api.txt` 1051-1062, [online](https://neovim.io/doc/user/api.html#nvim_get_keymap())). Le mappature legate a un buffer non ci sono: quelle che gli LSP aggiungono su `LspAttach`, gli ftplugin e simili. `--headless` avvia nvim senza interfaccia e lascia stdio libero per i dati (`doc/starting.txt` 419-433).

`-l script.lua` **non va bene**: salta la configurazione dell'utente se non c'è `-u` (`starting.txt` 256). Serve invece `-c "lua …"`, che gira dopo il caricamento della configurazione.

Comando proposto. Lo script si passa in linea, così non serve un file temporaneo:

```
nvim --headless -n -i NONE -c "lua <SCRIPT>"
```

- `-n`: niente file di swap. `-i NONE`: niente shada, così non si scrive la storia dell'utente.
- stdin chiuso (`/dev/null`), stdout e stderr in pipe, cartella di lavoro = home (vedi §4).

```lua
pcall(vim.api.nvim_exec_autocmds, "User", { pattern = "VeryLazy", modeline = false })
local out = {}
for _, m in ipairs({ "n", "x", "s", "o", "i", "c", "t" }) do
  for _, k in ipairs(vim.api.nvim_get_keymap(m)) do
    out[#out + 1] = { mode = k.mode, lhs = k.lhs, rhs = k.rhs, noremap = k.noremap == 1,
      expr = k.expr == 1, lua = k.callback ~= nil, desc = k.desc }
  end
end
io.stdout:write("\nTHOCK-KEYMAPS:" .. vim.json.encode({ leader = vim.g.mapleader, maps = out }) .. "\n")
vim.cmd("qa!")
```

Cosa è emerso dalle prove (script equivalente in `luafile`):

- **Configurazione LazyVim dell'utente**: uscita 0, ~0,4 s di tempo reale compreso l'avvio dello snap, 375 mappature diverse. Se la configurazione dà errori, nvim li scrive su stderr e **va avanti comunque**: lo script gira e il JSON arriva lo stesso. Thock deve quindi mostrare "importazione parziale: la configurazione di nvim ha dato errori" e non fallire in silenzio.
- **stdout non è pulito**: in headless lazy.nvim scrive l'avanzamento dei suoi task (`[flash.nvim] clone | …`, con codici colore ANSI) **su stdout** (`lua/lazy/manage/task/init.lua` 98-200, opzione `headless`). Per questo il JSON va dietro un prefisso (`THOCK-KEYMAPS:`) e si legge l'ultima riga che lo contiene, non tutto stdout.
- `k.mode` vale `"v"` per le mappature create con modo `v` (visuale + select), e compaiono sia in `x` che in `s`: vanno deduplicate per (modo, lhs).
- Il leader è già sostituito nella `lhs`: con `mapleader = " "` la `lhs` è `" e"`, con lo spazio vero. Le stub di lazy.nvim per i `keys` dei plugin non ancora caricati compaiono come mappature con `callback` ed `expr` (verificato: `s` → flash, `lua=true, expr=true`).
- Campi `callback` e `desc`: ci sono da nvim 0.7 (dedotto, non provato su versioni vecchie).

### Cosa fa lazy.nvim all'avvio headless

Fatti dal sorgente di lazy.nvim, verificati con le prove:

- **Controllo aggiornamenti (rete): no.** `checker` e `change_detection` partono solo dentro il ramo *non* headless, sull'evento `VeryLazy` (`lua/lazy/core/config.lua` 332-366; `headless()` = nessuna UI collegata, righe 272-274). Con la configurazione dell'utente (che ha `checker.enabled = true`) stdout conteneva solo il JSON: nessun task git.
- **Installazione dei plugin mancanti (rete): sì, anche headless.** `install.missing = true` di default (config.lua 79-80) e `install_missing()` gira dentro il setup a prescindere dalla UI (`lua/lazy/core/loader.lua` 40-52). Prova con configurazione finta e un plugin mancante, con `GIT_ALLOW_PROTOCOL=file`: 6 tentativi `git clone` bloccati ("transport 'https' not allowed"), poi "Too many rounds of missing plugins", poi il dump arriva lo stesso (0,49 s). **Senza quella variabile avrebbe scaricato da GitHub.**
- **Bootstrap che si blocca: sì.** Il `lua/config/lazy.lua` standard di LazyVim (lo stesso dell'utente) clona `lazy.nvim` se manca e, se il clone fallisce, chiama `vim.fn.getchar()` e poi `os.exit(1)`. In headless con stdin `/dev/null`, **`getchar()` non ritorna mai**. Prova: ucciso dal `timeout` dopo 10 s (codice 124). Il timeout duro è quindi obbligatorio.
- **`VeryLazy` non scatta senza UI.** `Util.very_lazy()` (`lua/lazy/core/util.lua` 167-196) aspetta `UIEnter` se al momento di `LazyDone` vim non è ancora entrato, e in headless `UIEnter` non arriva mai (`doc/autocmd.txt` 1452-1454). LazyVim carica `config/keymaps.lua` proprio su `VeryLazy` (`lua/lazyvim/config/init.lua` 184-192). Lo dice anche il commento nel file dell'utente: "Keymaps are automatically loaded on the VeryLazy event". Prova:
  - senza lanciarlo: 212 mappature, `keymaps.lua` di LazyVim e dell'utente **non** caricati;
  - con `nvim_exec_autocmds("User", {pattern="VeryLazy"})`: 377 mappature.

  Lanciare `VeryLazy` però **carica anche i plugin legati a quell'evento**. Sulla configurazione dell'utente si passa da 4 a 15 plugin caricati, tra cui `nvim-treesitter` (`event = { "LazyFile", "VeryLazy" }` in LazyVim), noice, which-key e flash. nvim-treesitter all'avvio può scaricare i parser mancanti (curl/git, poi compilazione). Con i parser già presenti non è successo nulla. Il `qa!` subito dopo chiude nvim, e alla chiusura nvim ferma i propri job. Non è stato verificato cosa succede con parser mancanti.
  - Scelta proposta: lanciare `VeryLazy` (senza, mancano proprio le mappature personali). Per tenere fuori la rete aggiungere al processo `GIT_ALLOW_PROTOCOL=file`, `GIT_TERMINAL_PROMPT=0` e, per curl, un proxy inesistente (`HTTPS_PROXY=HTTP_PROXY=ALL_PROXY=http://127.0.0.1:9`). L'effetto del proxy su curl e treesitter **non è verificato**. `GIT_ALLOW_PROTOCOL` sì: `man git` ("behave as if protocol.allow is set to never…") e prova con `git ls-remote` → "transport 'https' not allowed".
- lazy.nvim può usare anche luarocks/hererocks per plugin con dipendenze rock. Non verificato, e la configurazione dell'utente non ne ha.

### Timeout, nvim mancante, snap

- **Timeout**: 10 s, poi kill del **gruppo di processi di nvim** (`process_group(0)` + `thock_core::process::kill_process_group`, `crates/thock-core/src/process/mod.rs`; Job Object su Windows). In più, un tetto sulla dimensione di stdout (la configurazione dell'utente produce ~27 kB; un tetto di qualche MB basta).
- **nvim mancante**: Thock trova i binari con `thock_core::process::resolve::find_cli_binary` (resolve.rs 620-650), che cerca nel PATH della shell di login (`adopt_login_shell_path`) e in alcune cartelle note. Se non lo trova va mostrato "nvim non trovato" con la possibilità di indicare il percorso (come per gli altri CLI, `custom_bin`). Nessuna installazione automatica (AGENTS.md: "Report optional engines that are not installed instead of installing them").
- **Snap**: qui `/snap/bin/nvim` è un collegamento a `/usr/bin/snap` (confinamento `classic`). Usa quindi le normali `~/.config/nvim` e `~/.local/share/nvim`, e l'avvio dello snap è compreso negli ~0,4 s misurati. `/snap/bin` **non è** tra le cartelle di riserva Unix di Thock (`build_unix_extra_search_paths`, resolve.rs 312-337), quindi lo si trova solo se il PATH della shell di login lo contiene, cosa normale su Ubuntu. Proposta: aggiungere `/snap/bin` alle cartelle di riserva. Non bisogna risolvere il collegamento con `canonicalize`: lanciare `/usr/bin/snap` direttamente non avvierebbe nvim. Oggi su Unix `upgrade_executable_variant` lascia il percorso com'è, quindi va bene.
- **Windows**: se nvim è un wrapper `.cmd` (scoop), `windows_wrapper` lo lancerebbe con `cmd /c`. Meglio pretendere `nvim.exe`. Non verificato.

---

## 3. Quali mappature si possono tradurre

### Classificazione reale (configurazione LazyVim dell'utente, 375 mappature diverse)

| Categoria | Numero | Esempi |
|---|---|---|
| funzione Lua (`callback`) | 232 | quasi tutte quelle di LazyVim e dei plugin, comprese le stub di lazy |
| comando / plugin / finestre (`<Cmd>`, `:`, `<C-W>`, `<C-G>`, `v:lua`) | 74 | `<leader>qq` → `<Cmd>qa<CR>`, `H` → `<Cmd>BufferLineCyclePrev<CR>`, `<C-h>` → `<C-W>h` |
| espressione (`expr`) | 26 | `j` → `v:count == 0 ? 'gj' : 'j'`, le coppie di MiniPairs |
| modo che codemirror-vim non ha (`s`, `c`, `t`) | 20 | MiniPairs in modo comando |
| `<Plug>` interne | 17 | matchit |
| ricorsive verso altre mappature Lua | 2 | `<leader>e` → `<leader>fe` |
| vuote (gruppi which-key) | 1 | `<leader>sn` |
| **traducibili** | **3** | `n Y → y$` (predefinita di nvim), `x < → <gv`, `x > → >gv` |

Anche il classico `i , → ,<C-G>u` (punto di annullamento) non si traduce: senza `<C-G>u` resterebbe `,` → `,`, che è inutile.

### Regola di traduzione proposta

1. **Modo**: `n` → `normal`; `x` e `v` → `visual`; `o` → `operatorPending`; `i` → `insert`; `" "` (cioè `:map`) → normal + visual + operatorPending; `!` → solo `insert`. `s`, `c`, `t` e `l` si saltano con il motivo "modo non disponibile in Thock".
2. **Si salta** (con motivo e `desc`, se c'è):
   - `callback` presente → "funzione Lua (plugin o configurazione)";
   - `expr` → "espressione";
   - `lhs` che inizia con `<Plug>`/`<SNR>`;
   - `rhs` vuota → "gruppo";
   - `rhs` che contiene `<Cmd>`, `<Plug>`, `<SID>`/`<SNR>`, `v:lua`, `<C-W>` (finestre), `<C-G>`, o che inizia con `:` → "comando di nvim o di un plugin".

   *Fase 2, facoltativa*: `<Cmd>X<CR>` e `:X<CR>`, dove `X` è un comando `:` che codemirror-vim conosce (`nohlsearch`, `w`, `s/…`, `sort` …), si possono riscrivere come `:X<CR>`, che codemirror-vim esegue (`doKeyToKey` passa i tasti al prompt, vim.js 1160-1170). `:w` va poi collegato al salvataggio di Thock.
3. **Ricorsive** (`noremap = false`): si traducono con `Vim.map` solo se ogni tasto della `rhs` è un tasto predefinito o una `lhs` già tradotta. Altrimenti si saltano con "dipende da un'altra mappatura non tradotta".
4. **Tasti della `rhs`**: ogni elemento (un carattere oppure `<…>`) deve essere un carattere stampabile, `<Esc>`, `<CR>`, `<BS>`, `<Tab>`, `<Space>`, `<lt>`, `<Del>`, le frecce, oppure un `<C-x>` presente in `defaultKeymap`. Tutto il resto → si salta.
5. **Normalizzazione della notazione** (nvim → codemirror-vim, che confronta stringhe uguali a quelle prodotte da `vimKeyFromEvent`):
   - lo spazio letterale (il leader) diventa `<Space>`;
   - `<C-S>` diventa `<C-s>` (nvim non distingue maiuscole e minuscole con Ctrl; l'evento del browser dà `s`);
   - `<M-x>`/`<A-x>` di nvim (Alt) diventano `<A-x>`, perché in codemirror-vim `M-` è Meta/Cmd;
   - `<D-x>` di nvim (Cmd su macOS) diventa `<M-x>`;
   - `<lt>` resta `<lt>` nella `rhs` (gestito in `doKeyToKey`), ma nella `lhs` diventa `<`;
   - ordine dei modificatori: `C-`, `A-`, `M-`, `S-`.
6. **Mappature predefinite di nvim** (`desc` che inizia con `:help` e `sid` negativo, per esempio `Y`, `&`, `i_CTRL-W`): si importano solo se traducibili, segnate come "predefinita di nvim". Così `Y` fa `y$` come in nvim, mentre in codemirror-vim di base `Y` copia la riga intera.
7. **Avvisi**:
   - `lhs` che coincide con una scorciatoia globale di Thock (tabella §1);
   - mappature in inserimento di più tasti (`jk`, `jj` → `<Esc>`), per il bug #238. O si avvisa, o si sceglie di saltarle finché il bug è aperto.
8. **Le mappature legate a un buffer** (LSP, ftplugin) non escono da `nvim_get_keymap`. Va detto in chiaro nell'interfaccia ("le mappature che nvim aggiunge solo dentro un file, come quelle degli LSP, non si possono leggere").
9. **Cosa salvare**: nelle impostazioni di Thock si salva solo l'elenco tradotto (modo, lhs, rhs, noremap), più la data dell'importazione. L'elenco delle saltate si mostra e basta, senza salvarlo né scriverlo nei log.

---

## 4. Sicurezza (AGENTS.md, «Security-sensitive behavior»)

| Regola | Come si rispetta / cosa stride |
|---|---|
| Niente operazioni sensibili al mount, al focus o a timer | nvim parte **solo** al clic su «Importa da nvim». Nessun controllo automatico tipo "nvim è installato?" all'apertura delle impostazioni. Se serve saperlo, lo si scopre al clic. |
| Funzione spenta → niente effetti | Con l'interruttore spento l'extension vim non si monta e il modulo non si carica (`import()` dinamico). Le mappature salvate restano solo dati. |
| Processi esterni solo se servono, documentati, mai con credenziali, upload o output codificato | Il processo serve davvero: non esiste un'API nativa per leggere la configurazione Lua di nvim. Va scritto il perché nel codice e nella PR. L'output è JSON in chiaro e non si carica niente in rete. |
| Finestre nascoste | **Attrito**: su Windows `nvim.exe` è un programma da console, e senza `CREATE_NO_WINDOW` (`thock_core::process::hide_console`) farebbe lampeggiare una console. Comparirà nella ricerca `CREATE_NO_WINDOW` del self-check di SECURITY.md. È accettabile perché si avvia al clic, è un programma dell'utente e non uno strumento di sistema, e non c'è PowerShell o cmd di mezzo. Va però spiegato nella PR e con un commento. Niente `cmd /c` (vedi wrapper `.cmd` in §2). |
| Niente letture di credenziali | Non si leggono file di credenziali, né portachiavi, né `~/.config/nvim` direttamente: si chiede a nvim. **Attenzione**: una `rhs` può contenere testo arbitrario (per esempio una mappatura in inserimento che scrive un token). Quindi le `rhs` non vanno scritte nei log, né quelle saltate né quelle tradotte. |
| Il workspace non è fidato | La cartella di lavoro di nvim deve essere la home (o una cartella vuota), **mai il workspace**. Con `exrc` attivo nvim leggerebbe `.nvim.lua`/`.exrc` della cartella corrente, cioè codice del repository. Nessun file passato come argomento, così non partono ftplugin o autocmd su file del progetto. |
| Rete | Di default lazy.nvim e nvim-treesitter possono scaricare (§2). Proposta: `GIT_ALLOW_PROTOCOL=file`, `GIT_TERMINAL_PROMPT=0` e proxy inesistente nell'ambiente del processo. Va detto all'utente che l'import non installa niente. |
| Gestire solo i propri processi | Timeout + kill del **solo** gruppo di nvim avviato da Thock (process group / Job Object). Nessuna ricerca di altri nvim nel sistema. |
| Codice eseguito | nvim esegue la configurazione Lua dell'utente: è codice dell'utente, lo stesso che gira ogni volta che apre nvim. Nell'interfaccia va scritto "Thock avvierà nvim in background con la tua configurazione per leggere le mappature". La conferma nativa non è necessaria perché non si leggono credenziali, ma la frase serve per essere trasparenti. |
| Niente hook globali o iniezione di input | codemirror-vim lavora solo sugli eventi del DOM dell'editor; non ci sono scorciatoie globali. |

Niente in contrasto netto. Gli unici punti da documentare sono `CREATE_NO_WINDOW` su Windows e la scelta di lanciare `VeryLazy` (che carica plugin dell'utente).

---

## Non verificato

- codemirror-vim **dentro Thock**: nessun prototipo è stato avviato. La precedenza (`Prec.highest`), i conflitti con `Ctrl+…` e il rapporto con la scheda di ricerca vengono dalla lettura del sorgente.
- L'accesso agli appunti (`navigator.clipboard.readText`) nel WebView di Tauri su Linux, macOS e Windows.
- Il blocco della rete via proxy per curl e nvim-treesitter. Che cosa fa treesitter con parser mancanti quando nvim esce subito.
- nvim su Windows e macOS, versioni di nvim < 0.10, configurazioni non LazyVim (vim-plug, packer, `init.vim`).
- I tempi a freddo (prima esecuzione dopo l'avvio del sistema): misurati solo a caldo (~0,4 s).
- Il comportamento con `exrc` attivo e la cartella di lavoro nel workspace: proposto di evitarlo, non provato.

## Fonti

- codemirror-vim: [repo](https://github.com/replit/codemirror-vim) @ `c3131c4`. `packages/codemirror-vim/src/index.ts`, `src/cm_adapter.ts`, `packages/codemirror-vim-core/vim.js`, `README.md`, `CHANGELOG.md`, `package.json`. Issue #130, #142, #177, #212, #237, #238, #239. npm `@replit/codemirror-vim` 6.4.0.
- Neovim v0.13.0, `runtime/doc`: `api.txt` (`nvim_get_keymap`), `starting.txt` (`-l`, `--headless`), `autocmd.txt` (`UIEnter`). Online: <https://neovim.io/doc/user/api.html>, <https://neovim.io/doc/user/starting.html>.
- lazy.nvim @ `85c7ff3`: `lua/lazy/core/config.lua`, `lua/lazy/core/util.lua`, `lua/lazy/core/loader.lua`, `lua/lazy/manage/task/init.lua`. LazyVim @ `0fa4a847`: `lua/lazyvim/config/init.lua`, `lua/lazyvim/plugins/treesitter.lua`.
- git: `man git`, `GIT_ALLOW_PROTOCOL`.
- Thock: `packages/files/src/features/files/{EditorPane.tsx,editor-search.ts}`, `packages/workbench/src/features/shortcuts/{dispatcher,runtime,actions,shortcuts}.ts`, `crates/thock-core/src/process/{mod.rs,resolve.rs}`, `@uiw/react-codemirror` 4.25.11 (`useCodeMirror.js`, `getDefaultExtensions.js`), `@codemirror/view` 6.43.11 (`dist/index.js`).
