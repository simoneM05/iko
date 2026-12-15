# Thock: la schermata delle impostazioni

> Data: 2026-12-14. Proposta per rifare le impostazioni: com'è fatta la pagina, come si raggruppano le voci, com'è fatta una riga, quali misure e colori usare.
> Parte da [`shell-e-tastiera.md`](shell-e-tastiera.md) §5 (le sei sezioni) e da [`fondamenta-visive.md`](fondamenta-visive.md) (scala Sand/Indigo, tipografia, raggi). Qui non si ripete quello che c'è lì: si fissano numeri e mappatura sul codice.
> Fonti numerate [I1]…[I29], in fondo, tutte passate da `~/giuria-ui/verifica.py`.
> Le misure prese da screenshot (Mobbin) sono **stime**: lo screenshot è ridotto, quindi ho riportato le proporzioni a una finestra di circa 1440 px. Le misure prese dal codice di libadwaita sono **esatte**.

---

## 1. Cosa fanno i migliori

### 1.1 Finestra intera, pagina o finestra modale

| App | Dove si aprono | Navigazione | Fonte |
|---|---|---|---|
| Linear | pagina intera al posto dell'app; in alto a sinistra "← Back to app" | colonna a sinistra con icone, raggruppata in Account / Features / Administration / Your teams | [I19][I23] |
| Claude (desktop e web) | pagina dentro l'app: la barra laterale dell'app resta, a destra un titolo "Settings" e un secondo elenco solo testo (General, Account, Privacy, Billing, Usage, Capabilities, Connectors, Claude Code, Claude in Chrome con etichetta "Beta") | elenco senza icone | [I27][I17] |
| ChatGPT | finestra modale piccola (~680×600) sopra la chat | elenco con icone dentro la modale: General, Notifications, Personalization, Apps, Data controls, Security, Parental controls, Account | [I26][I22] |
| Zed | **finestra separata**, aperta con Ctrl+, | categorie a sinistra, controlli a destra | [I13] |
| VS Code | scheda dell'editor | sommario ad albero a sinistra, ricerca in alto, schede Utente / Area di lavoro | [I11] |
| Raycast | finestra a schede; nella v2 "layout più pulito" | schede in alto, estensioni raggruppate in una colonna a sinistra | [I14] |
| Warp | pagina con categorie | 19 gruppi (General, Appearance, Terminal, Session, Agents, Code, Keys, …) | [I15] |
| Arc | finestra separata, Cmd/Ctrl+, ; ridisegnata nel 2024 per essere "più facile da trovare, scorrere e capire" | schede General, Profiles, Shortcuts, Advanced… | [I21] |
| GNOME (libadwaita) | `AdwPreferencesDialog`: finestra con pagine e gruppi, ricerca attivabile (`search-enabled`), sotto-pagine con `push_subpage` | pagine come schede/viste | [I3] |

Conclusione per Thock: la scelta di `shell-e-tastiera.md` §5.1 (impostazioni **al posto della zona centrale**, non sovrapposte) è quella di Linear e Claude e regge. Zed sceglie la finestra separata per non mescolare il "focus" del progetto con quello delle impostazioni [I13]; per Thock costa troppo (Tauri, seconda finestra, stato condiviso) e non serve: Thock ha un solo progetto attivo per finestra. **Niente modale stile ChatGPT**: con 13 motori e i loro accessi non ci sta.

### 1.2 Raggruppamento

- Linear divide in **personale** (Account: profilo, notifiche, preferenze) e **di lavoro** (Features, Administration) [I19]. La pagina "Preferences" ha gruppi con un titolo fuori dalla scheda: General, Interface and theme, Desktop application, Coding tools, Automations and workflows [I23].
- Warp mette tutto ciò che è agente sotto **Agents**: Knowledge, MCP servers, Profiles (permessi), Warp Agent, **Third-party (CLI agents)**, Voice [I15]. È la stessa idea di "Agenti e strumenti" di Thock.
- Raycast mette i modelli sotto **AI → Models & Providers**, diviso in: modelli predefiniti, **abbonamenti già pagati** (Claude o ChatGPT), **chiavi API**, **fornitori personalizzati** compatibili OpenAI, **modelli locali** [I14]. È esattamente lo schema che serve a "Motori e modelli".
- Cursor mette le chiavi in **Cursor Settings → Models**, una per fornitore, con un campo e "Save"; i modelli del fornitore compaiono poi nel selettore [I16].
- GNOME: le liste a riquadro ("boxed list") sono adatte a "liste piccole e statiche", per esempio **le preferenze**; più liste nella stessa vista fanno da sezioni, ognuna con un titolo se serve [I2].
- Linear sostiene che le impostazioni non sono un fallimento del design: vanno trattate "come un percorso di benvenuto", cioè leggendole si scopre cosa sa fare il prodotto [I20].

### 1.3 Anatomia della riga

Tutti usano la stessa riga: **titolo + descrizione sotto a sinistra, un controllo a destra**.

| | libadwaita (esatto) [I5] | Linear (stima) [I23][I25] | Cursor (stima) [I28] | Claude / ChatGPT (stima) [I26][I27] |
|---|---|---|---|---|
| altezza minima | **50 px** | ~60 px con descrizione | ~52 px | ~44 px, righe senza scheda |
| margini orizzontali | **12 px** | ~16 px | ~16 px | 0 (niente scheda) |
| spazio titolo–descrizione | **3 px**, descrizione più piccola e attenuata | ~2 px, descrizione grigia più piccola | idem | idem |
| separatore tra righe | 1 px colore `--card-shade-color` | 1 px grigio chiarissimo | 1 px | 1 px tra le righe |
| controlli per riga | GNOME: **uno, al massimo due** [I2] | uno | uno | uno |
| clic sulla riga | GNOME: **cliccare lo sfondo della riga aziona il controllo** [I2] | — | — | — |
| riga che porta altrove | `AdwActionRow` attivabile con freccia | freccia `>` a destra ("Configure coding tools") | — | — |

Tipi di riga di libadwaita, utili come vocabolario: `AdwActionRow` (titolo, sottotitolo, icona, prefissi/suffissi), `AdwSwitchRow` (con interruttore), `AdwEntryRow` (campo di testo con pulsante "applica"), `AdwExpanderRow` (si apre e mostra altre righe), riga "property" (titolo attenuato e valore evidenziato, per i dati in sola lettura) [I1].

### 1.4 Gruppi: bordi o salti di tono

| | Stile | Raggio |
|---|---|---|
| libadwaita | scheda con sfondo `--card-bg-color` e **ombra leggerissima** (anello 1 px al 3%, poi 1–3 px al 7%), niente bordo; spazio tra gruppi **24 px**, margini pagina **24 px sopra/sotto, 12 px ai lati**; titolo del gruppo con 6 px sotto [I7][I8] | **12 px** [I8] |
| Linear | scheda bianca con bordo sottilissimo su una pagina appena grigia (salto di tono + bordo); titolo del gruppo fuori, ~15 px seminero | ~8 px (stima) [I23] |
| Cursor | uguale a Linear: titolo grigio piccolo sopra, scheda con bordo chiaro; dentro una scheda possono stare tabelle (chiavi API, segreti) | ~8 px (stima) [I28] |
| Claude, ChatGPT | **niente schede**: solo righe separate da linee sottili, titoli di gruppo in grassetto | — [I26][I27] |

### 1.5 Interruttori

- GNOME: l'interruttore è per cose chiaramente sì/no; **meglio delle caselle di spunta** perché il bersaglio è più grande; etichetta con un nome ("Notifiche"); se l'opzione non è disponibile, interruttore disattivato [I4].
- libadwaita (esatto): binario con raggio 14 px e 3 px di imbottitura, pallino **20 px**, ombra del pallino `0 2px 4px` al 20%; acceso = colore d'accento pieno; anello di fuoco esterno a 1 px [I6]. Risultato: circa 46×26 px.
- Linear: interruttore piccolo (~28×16, stima), acceso **viola-indaco** (il loro accento), spento grigio chiaro [I23][I24].
- Cursor: acceso **verde** [I28]. Claude: spento grigio chiaro, piccolo [I27].
- In comune: **niente sfumature, niente decorazioni sul pallino**. Un colore pieno acceso, un grigio spento.

### 1.6 Accessi a motori e fornitori

- **Linear, canali di notifica** [I24]: ogni riga ha un'icona in un riquadrino, il nome, e sotto **un pallino colorato + una frase di stato** ("● Disabled", "● Enabled for all notifications"); a destra una freccia che apre la sotto-pagina. È il modello giusto per l'elenco dei motori.
- **Raycast** separa "abbonamento che già paghi" da "chiave API" da "endpoint personalizzato" da "modelli locali" [I14].
- **Cursor**: una riga per fornitore con il campo della chiave; le chiavi stanno nel portachiavi sicuro, non nei file [I16]. Warp fa lo stesso: le credenziali degli endpoint personalizzati restano in un archivio sicuro locale, non nel file delle impostazioni [I15].
- **Twenty, pagina AI** [I29]: modello predefinito in alto con un menu, poi un interruttore "usa solo i modelli migliori", poi **una tabella dei modelli con ricerca**, colonne Nome / Fornitore e una casella per riga per dire quali compaiono nel selettore.
- **Claude, pagina Usage** [I27]: stato del piano scritto a destra del titolo ("Pro"), barre d'uso con "21% used" e "Resets Tue 5:00 AM".

### 1.7 Ricerca

- VS Code: la ricerca **filtra** l'elenco mentre scrivi; filtri `@modified` (solo ciò che è diverso dal predefinito), `@id:`, `@ext:` [I11].
- libadwaita: ricerca integrata nella finestra delle preferenze, attivabile con una proprietà [I3].
- Zed: la finestra è "ricercabile" e tutta navigabile da tastiera [I13].
- Thock **ha già** un indice delle righe (`settings-search.ts` + `builtin-search.ts`) che salta alla riga e la fa lampeggiare: va tenuto (§4).

### 1.8 Salvataggio

- VS Code: "applica le modifiche **direttamente**, mentre le cambi" [I11]. Zed: le modifiche si salvano da sole nel file; il file `settings.json` resta come via d'uscita [I13].
- GNOME: le notifiche a comparsa (toast) servono per **eventi singoli** e soprattutto per offrire **"Annulla" dopo un'azione distruttiva**; titolo breve [I9].
- Linear: dopo una modifica al profilo compare in basso a destra un avviso "✓ Profile updated" [I25].
- Eccezioni con un pulsante "Salva": i moduli con più campi che devono essere validi insieme (Cursor per le chiavi API [I16], ChatGPT per "Edit profile" [I26]).

### 1.9 Zona distruttiva

- GNOME: un pulsante distruttivo è un avvertimento; **in una vista al massimo un pulsante** "suggerito" o "distruttivo" [I10].
- Linear: in fondo al profilo un gruppo "Workspace access" con una riga e un'azione **solo testo rossa** "Leave workspace" [I25]. Nessuna pagina "zona pericolosa" a parte.
- Le pagine "Danger zone" con banner rosso esistono (Plausible) ma sono roba da pannello web di amministrazione; nelle app desktop curate non si vedono.

### 1.10 Cosa le fa sembrare curate

1. **Una colonna di lettura stretta e centrata** (Linear ~640 px, Claude ~600 px): il titolo e il controllo restano vicini.
2. **Una sola ricetta di riga** in tutte le pagine. Nessuna pagina col suo stile.
3. **Descrizioni brevi**, mai troncate. VS Code lo mette tra i "Don't": "descrizioni lunghe" [I12]; e chiede un predefinito e una descrizione per ogni impostazione, con link alla documentazione per quelle complicate [I12].
4. **Stato scritto in parole + pallino**, non solo colore [I24].
5. **Sotto-pagine invece di schede che si aprono dentro schede** (libadwaita `push_subpage` [I3], Linear freccia [I23]).
6. **Effetto immediato** e conferma discreta [I11][I25].
7. **Icone solo nella navigazione**, non nelle righe (Linear, ChatGPT). Eccezione: righe che rappresentano un oggetto (un motore, un canale) [I24].
8. Linear: dare impostazioni solo per gusto personale e attriti ripetuti, non per decisioni di prodotto rimandate [I20].

---

## 2. Com'è oggi in Thock

Fonte: `packages/settings/src/features/settings/sections.tsx`, `SettingsPage.tsx`, `packages/settings/src/components/application/settings/settings-shell.tsx`, `packages/ui/src/components/application/settings/settings-rows.tsx`.

- **27 voci nella colonna** registrate in `settingsRegistry` (`packages/ipc/src/registry.ts:100`): 14 sezioni fisse + 13 motori `cli:${engine}` (da `ENGINE_IDS` in `packages/workbench/src/features/settings/providers.ts`: claude, kimi, grok, codex, pi, omp, dsh, agy, opencode, qoder, qoder-cn, minimax, codebuddy).
- Gruppi in `GROUP_META`: `system` (general, webAccess, shortcuts, agents, prompts, proxy), `cli` (13 motori, trascinabili, con i sotto-gruppi ripiegati "Non installati" e "Disattivati"), `capabilities` (skills, mcp, mcpServer), `workspace` (workspaces, archivedSessions), `misc` (about, diagnostics, pet).
- Guscio: `fixed inset-0`, colonna **300 px** con sfondo `background/secondary`, righe 32 px; contenuto con colonna di lettura **720 px**, titolo con 64 px sopra.
- Scheda (`SettingsCard`): sfondo bianco, bordo 1 px, **raggio 16 px**, 12 px di margine sinistro. Riga (`SettingsRow`): **min 52 px**, `py-2.5 pr-2.5`, titolo 14 px, descrizione 13 px **troncata su una riga**.
- Interruttore (`packages/ui/src/components/base/switch/switch.tsx`, misura `md`): 42×24, pallino 18 px, **sfumatura** `accent-500 → accent-600`, ombra interna, e un "chip" decorativo dentro il pallino.
- Salvataggio: `GeneralSection` salva a ogni cambio (`save({...})`); `ProxySection` ha un salvataggio esplicito con avviso `settings.proxySaved`.
- Ricerca: due corsie nella colonna (titoli di pagina e righe interne), con salto e lampeggio della riga (`SettingsAnchorFlashProvider`). L'indice è dichiarato in `builtin-search.ts`; oggi copre general (29 righe), agents, diagnostics, pet, proxy, shortcuts, workspaces. Il test `builtin-search.test.tsx` controlla che ogni ancora esista davvero.

Problemi principali: troppe voci di primo livello (27); i motori occupano metà colonna; due stili di colonna (con e senza icone colorate dei marchi); righe troncate; interruttore decorato che stona con un'interfaccia sobria; raggio 16 più grande di qualsiasi altra cosa nell'app (fondamenta: 12 al massimo, per le finestre di dialogo).

---

## 3. Proposta: sei sezioni

La colonna ha **sei voci fisse, senza titoli di gruppo** (con sei voci i titoli non servono). Le estensioni (pagine registrate da plugin, `data-settings-plugin-items`) vanno sotto un divisore, in fondo.

### 3.1 Mappa: da dove arriva ogni cosa

| Nuova sezione (`id`) | Icona Lucide | Gruppi interni (titoli sopra le schede) | Arriva da (id di oggi e file) |
|---|---|---|---|
| **Generale** (`general`) | `settings` | Aspetto (tema, tema chiaro, tema scuro) · Caratteri (interfaccia, codice, risposte, peso, zoom) · Layout (colonna larga, larghezza colonna, conversazioni per progetto nella barra laterale) · Lingua · Composer (Invio/Ctrl+Invio, ragionamento compresso, cronologia dei prompt sì/no) · Notifiche (suono, completata, domanda, interrotta, errore, solo se non in primo piano) · Finestra (barra del titolo integrata o di sistema) · Mascotte | `general` (`GeneralSection.tsx`, `ThemePicker.tsx`), `PromptHistoryToggleRow` da `PromptHistorySettings.tsx`, `pet` (`PetSection.tsx`) diventa il gruppo "Mascotte" |
| **Motori e modelli** (`engines`) | `cpu` (o `boxes`) | Motori (elenco dei 13, una riga per motore → sotto-pagina) · Fornitori e chiavi API · Modelli locali | i 13 `cli:*` (`CliConfigSection.tsx`, `CliConfigBody.tsx`, `CliEngineCard.tsx`, `CliEngineSettingsCard.tsx`, `CliChannelRow.tsx`, `CliHeaderActions.tsx`, `CliUpdateDialog.tsx`, `CliOfficialEditDialog.tsx`, `CliConfigDialogs.tsx`, `useCliConfig.ts`, `useCliVersionStatus.ts`, `useCliUpdateFlow.ts`, `cliInstallTerminal.ts`, `cliInstallMarker.ts`, `terminalLogin.ts`), fornitori (`ProviderDialog.tsx`, `ProviderFormSections.tsx`, `useProviderForm.ts`, `providerPresets.ts`), famiglia PI (`PiFamilyAuthSection.tsx`, `PiFamilyOauthSection.tsx`, `PiFamilyApiKeySection.tsx`, `PiFamilyCustomSection.tsx`, `PiFamilyAuthShared.tsx`, `piFamily*.ts`), CodeBuddy (`CodeBuddyAuthSection.tsx`, `codebuddyLogin.ts`), host DSH (`DshHostSection.tsx`, `DshConnectionCard.tsx`, `DshHostStatusCard.tsx`, `useDshHost.ts`) |
| **Progetti** (`projects`) | `folder` | Progetti e gruppi · Cartelle autorizzate · Worktree (dove stanno, quando si puliscono) · Albero dei file (nascondi file ignorati) | `workspaces` (`WorkspacesSection.tsx`, `WorkspaceGroupRow.tsx`, `WorkspaceProjectsCard.tsx`, `GrantedRootsCard.tsx`, `FileTreeHideIgnoredRow.tsx`) |
| **Agenti e strumenti** (`agents`) | `bot` | Permessi (modalità predefinita, interruttore che rende disponibile "Bypass") · Agenti · Prompt · Skill · Server MCP | `agents` (`agents-prompts/BotsPane.tsx`, `built-in-bots-pane.tsx`, `bot-editor*.tsx`, `BuiltInAgentSections.tsx`, `memory-section.tsx`…), `prompts` (`agents-prompts/PromptsPane.tsx`, `PromptEditorDialog.tsx`), `skills` (pigro, `@thock/agents/features/skills/SkillsSection`), `mcp` (pigro, `@thock/mcp/features/mcp/McpSection`) |
| **Scorciatoie** (`shortcuts`) | `keyboard` | Schema di partenza (Thock, VS Code, Zed) · Editor con ricerca e conflitti | `shortcuts` (`../shortcuts/ShortcutsSection`) |
| **Avanzate** (`advanced`) | `sliders-horizontal` | Rete (proxy) · Accesso dal web nella rete locale · Thock come server MCP · Dati e privacy (gestione cronologia dei prompt, svuota cache) · Diagnostica (prestazioni, cartella dei log, copia informazioni) · File di configurazione · Sperimentali · Ripristino | `proxy` (`ProxySection.tsx`), `webAccess` (`WebAccessSection.tsx`, `web-access-keys.ts`), `mcpServer` (`McpServerSection.tsx`), `PromptHistoryManager` da `PromptHistorySettings.tsx`, `diagnostics` (`PerformanceDiagnostics.tsx`) |
| *fuori* | | | `about` (`AboutSection.tsx`) → menu principale F10; `archivedSessions` (`ArchivedSessionsSection.tsx`) → "Archivio" in fondo alla barra laterale (`shell-e-tastiera.md` §2.6) |

Note sulla mappa:

- **Generale resta lunga** (circa 30 righe in 8 gruppi). Va bene: è una pagina sola che si scorre, come "Preferences" di Linear [I23]. Se dopo la prova sembra troppo, la prima cosa da staccare è "Aspetto" come settima voce; non prima.
- **Agenti e strumenti** ha cinque gruppi grossi: Agenti, Prompt, Skill e MCP sono elenchi, non interruttori. Ognuno mostra nella pagina le prime righe (nome, stato, interruttore) e un "Gestisci…" che apre la **sotto-pagina** con l'editor. Il modello di Warp (tutto sotto Agents) dice che il raggruppamento regge [I15].
- I vecchi indirizzi restano validi, come già succede per `cliConfig`, `dsh` e `agentsPrompts` in `SettingsPage.tsx`: `?page=proxy` → `advanced` con ancora `proxyEnabled`; `?page=cli:claude` → `engines/claude`; `?page=pet` → `general` ancora `petEnabled`; `?page=skills` → `agents` ancora `skills`.
- In `settingsRegistry` le voci diventano 6; `GROUP_META` sparisce (o resta con un solo gruppo). Le pagine interne dei motori non sono più voci della colonna ma sotto-pagine di `engines`: il registro può tenere una seconda mappa "sotto-pagine" con chiave `engines/<id>`.
- L'**ordine dei motori** trascinabile oggi sta nella colonna (`onReorderItems`, `writeCliNavOrder` in `@thock/ipc/cli-nav-order`): si sposta nell'elenco "Motori" della pagina, con la maniglia a sinistra. Resta condiviso con il selettore del composer.
- Ogni `page:` in `builtin-search.ts` va riscritta con le nuove chiavi; il test `builtin-search.test.tsx` lo farà notare da solo.

### 3.2 La pagina "Motori e modelli"

Schema Linear (righe con pallino di stato e freccia [I24]) + divisione di Raycast (abbonamento / chiave / endpoint / locale [I14]).

```
Motori e modelli
Scegli quali motori usare e come accedono.

MOTORI                                                         (titolo gruppo)
┌──────────────────────────────────────────────────────────────────────┐
│ ⠿ [logo] Claude Code                                     [●──]   ›  │
│          ● Connesso · abbonamento Max · 2.1.3                       │
├──────────────────────────────────────────────────────────────────────┤
│ ⠿ [logo] Codex                                           [●──]   ›  │
│          ● Connesso · chiave API · aggiornamento 0.48 disponibile   │
├──────────────────────────────────────────────────────────────────────┤
│ ⠿ [logo] OpenCode                                        [──○]   ›  │
│          ○ Disattivato                                              │
└──────────────────────────────────────────────────────────────────────┘
  ▸ Non installati (6)                   (riga che si apre, chiusa di base)

FORNITORI E CHIAVI API
┌──────────────────────────────────────────────────────────────────────┐
│ Anthropic          ● Chiave salvata nel portachiavi          Modifica│
│ OpenAI compatibile ○ Nessuna chiave                         Aggiungi │
└──────────────────────────────────────────────────────────────────────┘

MODELLI LOCALI
┌──────────────────────────────────────────────────────────────────────┐
│ Host DSH           ● In esecuzione · 127.0.0.1:8080              ›  │
└──────────────────────────────────────────────────────────────────────┘
```

- Riga motore: maniglia (visibile al passaggio), logo 20 px (il marchio, a colori dove è un'immagine), **nome** 13/20 peso 500, sotto la **riga di stato** 12/16 con pallino 6 px: verde 9 "Connesso", grigio 9 "Disattivato", ambra 9 "Accesso scaduto" (con pulsante "Accedi" al posto dell'interruttore), rosso 9 "Errore". Lo stato è sempre scritto, mai solo il colore (`fondamenta-visive.md` §4.4).
- A destra: interruttore "attivo" + freccia `chevron-right`. Clic sulla riga = sotto-pagina; clic sull'interruttore = solo attiva/disattiva.
- I motori **non installati** vanno in un'unica riga richiudibile in fondo (oggi sono un intero gruppo nella colonna). Aperta, ogni riga ha "Installa" a destra (`cliInstallTerminal.ts`).
- **Sotto-pagina del motore** (titolo "Motori e modelli › Claude Code", Esc o Backspace tornano su; schema `push_subpage` di libadwaita [I3]):
  1. Testata: logo 32 px, nome, versione, "Documentazione ↗" e "Aggiorna" (oggi `CliHeaderActions`).
  2. **Accesso**: una scheda con il metodo in uso (abbonamento / chiave API / endpoint personalizzato), l'account se il motore lo dice, e "Esci" o "Cambia" come pulsante a testo. Oggi: `CliEngineSettingsCard` (`cliOfficial`), `PiFamily*`, `CodeBuddyAuthSection`.
  3. **Canali** (oggi `cliChannels`): elenco con interruttori.
  4. **Modelli**: modello predefinito (menu) e tabella con ricerca, Nome / Fornitore / casella "nel selettore", come Twenty [I29]. Oggi `cliCustomModels`.
  5. **Percorsi** (`cliBinPath`, `cliHomePath`): in una riga richiudibile "Opzioni avanzate", chiusa di base.

### 3.3 Il guscio

```
┌ testata finestra ──────────────────────────────────────────────────────────┐
│ ← Torna all'app (Esc)     │                                                │
│ [ Cerca impostazioni   ]  │        Generale                                │
│                           │        Lingua, aspetto, notifiche.             │
│ ⚙ Generale                │                                                │
│ ▣ Motori e modelli        │        ASPETTO                                 │
│ ▢ Progetti                │        ┌───────────────────────────────────┐   │
│ ☺ Agenti e strumenti      │        │ Tema            [Come il sistema ⌄]│   │
│ ⌨ Scorciatoie             │        ├───────────────────────────────────┤   │
│ ≡ Avanzate                │        │ ...                                │   │
│ ───────────               │        └───────────────────────────────────┘   │
│ (estensioni)              │                                                │
└───────────────────────────┴────────────────────────────────────────────────┘
   260 px, neutro 2                colonna max 680 px, centrata, neutro 1
```

- Le impostazioni prendono **il posto della barra laterale e del centro**, come Linear [I23]; il riquadro destro si nasconde. La colonna di navigazione ha **la stessa larghezza della barra laterale** (260 px), così aprendo le impostazioni niente salta.
- In alto: "← Torna all'app" (Esc) e il campo di ricerca. Poi le sei voci.
- Contenuto: titolo pagina + una riga di descrizione, poi i gruppi.

---

## 4. Ricerca, salvataggio, zona distruttiva

### 4.1 Ricerca

- Campo in cima alla colonna, 32 px. **Ctrl+F** dentro le impostazioni ci porta il focus (è "cerca qui", `shell-e-tastiera.md` §2.3); scrivere quando il focus è sulla colonna inizia la ricerca.
- I risultati **sostituiscono le sei voci** nella colonna: una riga per risultato, titolo della riga sopra e percorso sotto in piccolo ("Generale › Notifiche"). Invio apre la pagina, scorre alla riga e la fa lampeggiare: è quello che fa già `SettingsAnchorFlashProvider`, si tiene.
- Si cercano: titoli delle righe, **descrizioni**, sinonimi italiani e inglesi (`keywords` in `SettingsSearchEntry`, già previsto), nomi dei motori e dei fornitori.
- Filtro `@modificate` come `@modified` di VS Code [I11]: mostra solo ciò che è diverso dal predefinito. Utile per capire "cosa ho toccato", costa poco se ogni riga conosce il suo predefinito.
- Ogni riga è trovabile anche dalla palette (Ctrl+K), sezione "Impostazioni" (`shell-e-tastiera.md` §3.2).

### 4.2 Salvataggio

- **Tutto si salva da solo, subito** (VS Code [I11], Zed [I13]). Interruttori, menu, cursori: al cambio. Campi di testo: all'uscita dal campo o con Invio.
- Conferma: **niente avviso a comparsa per ogni modifica**. Accanto al controllo compare per 1,5 s un piccolo `✓ Salvato` (12/16, neutro 11), poi sparisce in 110 ms. Se il salvataggio fallisce: testo rosso 11 sotto la riga, con "Riprova", e il controllo torna al valore vecchio.
- **Eccezione, con pulsante "Salva"**: i moduli con più campi che valgono solo insieme: fornitore e chiave API (`ProviderDialog.tsx`), proxy (`ProxySection.tsx`, perché cambia l'ambiente dei motori già avviati), endpoint personalizzati. Il pulsante sta in fondo alla scheda, a destra, disattivato finché non c'è una modifica; accanto "Annulla". È il comportamento di Cursor per le chiavi [I16].
- Le modifiche che richiedono un riavvio (barra del titolo integrata, proxy) lo dicono nella descrizione e, dopo il cambio, mostrano nella riga "Riavvia per applicare" come pulsante a testo.
- "Ripristina predefinito" per riga: al passaggio del mouse, un'iconcina `rotate-ccw` a sinistra del controllo, solo se il valore è diverso dal predefinito (idea del menu a ingranaggio di VS Code [I11]).

### 4.3 Zona distruttiva

- **Niente pagina "zona pericolosa"**. Le azioni distruttive stanno **nell'ultimo gruppo della pagina a cui appartengono**, come "Leave workspace" di Linear [I25]:
  - Avanzate › Dati e privacy: "Cancella cronologia dei prompt", "Svuota cache".
  - Avanzate › Ripristino: "Ripristina tutte le impostazioni".
  - Progetti: "Rimuovi da Thock" sulla riga del progetto (menu `…`).
  - Sotto-pagina motore: "Esci dall'account".
- Nella riga il pulsante è **a solo testo, rosso 11**, 28 px. Il rosso pieno (rosso 9, testo bianco) compare **solo nella finestra di conferma**, e lì è l'unico pulsante colorato (GNOME: uno solo per vista [I10]).
- La conferma usa il verbo dell'azione ("Cancella cronologia", non "OK") e dice cosa si perde ("412 prompt salvati").
- Dove si può annullare (svuota cache no, rimuovi progetto sì), **niente conferma**: si fa e compare un avviso "Progetto rimosso · Annulla" per 6 s (GNOME [I9]; stesso schema dell'archivio in `shell-e-tastiera.md` §2.6).

---

## 5. Misure e colori (valori concreti)

Tutti i colori sono passi della scala Sand (neutro) e Indigo (accento) di `fondamenta-visive.md` §4. "N3" = neutro passo 3, "I9" = indigo passo 9, ecc.

### 5.1 Guscio

| Cosa | Valore |
|---|---|
| colonna di navigazione | 260 px, sfondo N2, bordo destro 1 px N6, imbottitura 8 px |
| riga di navigazione | **28 px**, imbottitura 0 8 px, raggio 6 (`rounded-md`), icona 16 px tratto 1,5 N11, testo `ui` 13/20 N12 |
| riga selezionata | sfondo N4, testo peso 500, icona N12. Niente barra colorata a lato |
| riga al passaggio | sfondo N3, 70 ms |
| "← Torna all'app" | 28 px, testo N11, 8 px sotto |
| campo di ricerca | 32 px, sfondo N3, bordo 1 px N7, raggio 6, icona `search` 16 px N9; 12 px sotto |
| area contenuto | sfondo N1 |
| colonna di lettura | **max 680 px**, centrata, imbottitura laterale 32 px (16 sotto i 720 px di finestra) |
| sopra il titolo pagina | 40 px |
| titolo pagina | `display` 20/28, peso 600, N12 |
| descrizione pagina | `ui` 13/20, N11, 4 px sotto il titolo, 24 px prima del primo gruppo |
| spazio tra gruppi | **32 px** |
| titolo del gruppo | `title-sm` 14/20 peso 600 N12, fuori dalla scheda, rientrato di 4 px; 8 px sotto. Descrizione del gruppo facoltativa: `small` 12/16 N11 |

### 5.2 Scheda (gruppo)

| Cosa | Chiaro | Scuro |
|---|---|---|
| sfondo pagina | N1 `#fdfdfc` | N1 `#111110` |
| sfondo scheda | **N2 `#f9f9f8`** | **N2 `#191918`** |
| bordo | 1 px N6 `#dad9d6` | 1 px N6 `#3b3a37` |
| raggio | **12 px** (`rounded-xl`, come libadwaita [I8]) | idem |
| ombra | nessuna (dentro la finestra niente ombre, `fondamenta-visive.md` §6) | nessuna |
| separatore tra righe | 1 px N6, rientrato di 16 px a sinistra (non tocca il bordo) | idem |

Perché tono + bordo e non solo bordo: è la combinazione di Linear [I23] e Cursor [I28], ed è quella che con la scala Sand si legge sia in chiaro sia in scuro (in scuro "più chiaro = più in alto", `fondamenta-visive.md` §6). Raggio 12 invece del 16 di oggi: nessun contenitore dell'app deve essere più tondo delle finestre di dialogo.

### 5.3 Riga

```
┌─ 16 ─┬───────────────────────────────────────┬─ 16 ─┬──────────────┬─ 16 ─┐
│      │ Titolo della riga         (13/20 N12) │      │  [controllo] │      │
│      │ Descrizione breve, al massimo due     │      │              │      │
│      │ righe, mai troncata       (12/16 N11) │      │              │      │
└──────┴───────────────────────────────────────┴──────┴──────────────┴──────┘
          altezza min 48 (solo titolo) · 56 (titolo + descrizione)
          imbottitura verticale 10 px · 2 px tra titolo e descrizione
```

| Cosa | Valore |
|---|---|
| altezza minima | **48 px** solo titolo, **56 px** con descrizione (libadwaita 50 [I5]; un po' più alta per la descrizione su due righe) |
| imbottitura | 10 px sopra/sotto, 16 px ai lati |
| titolo | `ui` 13/20, peso 400, N12 |
| descrizione | `small` 12/16, N11, **al massimo due righe**, va a capo, mai `truncate`. Se non ci sta in due righe è troppo lunga [I12] |
| spazio testo–controllo | 16 px minimo; il testo prende tutto lo spazio, il controllo resta allineato a destra |
| controlli | uno per riga, due al massimo [I2] |
| clic sullo sfondo | aziona l'interruttore della riga [I2]; per le righe-link apre la sotto-pagina |
| passaggio del mouse | solo sulle righe cliccabili: sfondo N3, 70 ms |
| riga-link | testo valore a destra in N11 + `chevron-right` 16 px N9 |
| riga in sola lettura | valore a destra in N11, selezionabile; in mono 12/18 se è un percorso o un identificativo |
| riga lampeggiante (risultato di ricerca) | anello 2 px I9 interno, 1,2 s (già esistente) |
| anello di fuoco | 2 px I9 interno alla riga, solo `:focus-visible` |

### 5.4 Controlli

| Controllo | Valore |
|---|---|
| **interruttore** | binario **36×20**, raggio pieno, imbottitura 2 px, pallino **16 px** bianco `#fff`, ombra pallino `0 1px 2px rgb(0 0 0 / 0.2)`. Spento: binario **N6** (chiaro `#dad9d6`, scuro `#3b3a37`); al passaggio N7. Acceso: binario **I9 `#3e63dd`**, al passaggio I10. Corsa 16 px in **110 ms** `--ease-standard`. Disattivato: opacità 0,5. Anello di fuoco esterno 2 px I9, stacco 2 px. **Niente sfumature, niente ombre interne, niente "chip"** nel pallino |
| menu a tendina | 28 px, imbottitura 0 8 px, raggio 6, sfondo N3, bordo 1 px N7 (o senza bordo come Linear [I23]: valore + `chevron-down` 14 px), testo 13/20 N12; larghezza al contenuto, minimo 140 px |
| campo di testo | 28 px nelle righe (32 nei moduli a tutta larghezza), sfondo N1, bordo 1 px N7, al passaggio N8, al focus anello I9 |
| pulsante normale | 28 px, imbottitura 0 10 px, raggio 6, sfondo N3, bordo 1 px N7, testo 13/20 peso 500 |
| pulsante a testo | 28 px, senza sfondo, testo I11 (azioni normali) o **rosso 11** (azioni distruttive) |
| pulsante principale | solo nei moduli con "Salva": sfondo I9, testo bianco |
| pallino di stato | 6 px, verde 9 / ambra 9 / rosso 9 / N9, 6 px prima del testo |
| etichetta "Beta" / "Sperimentale" | `caption` 11/16 peso 500, raggio 4, sfondo I3, testo I11 (come "Beta" di Claude [I27]) |
| "✓ Salvato" | `small` 12/16 N11, icona `check` 12 px verde 11, entra in 110 ms, resta 1,5 s |

### 5.5 Blocco CSS (variabili)

```css
:root {
  --settings-nav-w: 260px;
  --settings-nav-row-h: 28px;
  --settings-col-max: 680px;
  --settings-page-pt: 40px;
  --settings-page-px: 32px;
  --settings-group-gap: 32px;
  --settings-heading-gap: 8px;
  --settings-card-radius: 12px;    /* rounded-xl */
  --settings-card-bg: var(--sand-2);
  --settings-card-border: var(--sand-6);
  --settings-row-minh: 48px;
  --settings-row-minh-desc: 56px;
  --settings-row-px: 16px;
  --settings-row-py: 10px;
  --settings-row-gap: 16px;
  --settings-control-h: 28px;
  --switch-w: 36px;
  --switch-h: 20px;
  --switch-thumb: 16px;
  --switch-off: var(--sand-6);
  --switch-off-hover: var(--sand-7);
  --switch-on: var(--indigo-9);
  --switch-on-hover: var(--indigo-10);
}
```

In Tailwind v4 questi valori stanno nel blocco `@theme` già previsto in `fondamenta-visive.md` §9; le classi corrispondenti sono `w-[260px]`, `h-7`, `max-w-[680px]`, `rounded-xl`, `min-h-12` / `min-h-14`, `px-4 py-2.5`, `gap-4`.

---

## 6. Cosa cambia nel codice (solo indicazioni, nessuna modifica fatta)

1. `settings-rows.tsx`: `SettingsCard` → raggio 12, sfondo N2, niente `pl-3` (il rientro del separatore va sulla riga); `SettingsRow` → min 48/56, `px-4`, descrizione senza `truncate` e con `line-clamp-2` solo come rete di sicurezza; nuova prop `href`/`onOpen` per le righe-link; nuovo `SettingsStatusLine` (pallino + testo).
2. `switch.tsx` / `switch-sizes.ts`: nuova misura (36×20, pallino 16), colori pieni, via sfumature e chip.
3. `settings-shell.tsx`: colonna 260 px, righe 28 px, sei voci senza titoli di gruppo, risultati di ricerca al posto delle voci, supporto alle sotto-pagine (pila con titolo a briciole, Esc/Backspace indietro).
4. `sections.tsx` / `SettingsPage.tsx`: sei registrazioni; i 13 `cli:*` diventano sotto-pagine di `engines`; via `GROUP_META` e la logica dei secchi "Non installati"/"Disattivati" dalla colonna (si sposta nell'elenco Motori); redirect dei vecchi `?page=`.
5. `builtin-search.ts`: nuove chiavi `page`, aggiunte le righe di proxy, webAccess, mcpServer, motori, che oggi non sono tutte indicizzate.
6. `AboutSection.tsx` e `ArchivedSessionsSection.tsx`: escono dalle impostazioni (menu F10, Archivio della barra laterale).

---

## Fonti

Verifica con `python3 ~/giuria-ui/verifica.py stdin` e `url` il 2026-12-14.
**29 indirizzi citati, 29 reggono ("confermata").** Al primo giro ne reggevano 18: 4 file di libadwaita su `gitlab.gnome.org` rispondevano 406 (blocca i programmi), sostituiti con gli stessi file nel mirror ufficiale `GNOME/libadwaita` su GitHub, che reggono; 7 pagine vere ma senza la frase cercata (pagine generate in JavaScript, o frase non letterale) hanno retto al secondo controllo con il titolo o una frase esatta. Attenzione: per [I10] e [I11] lo strumento ha confermato solo il titolo della pagina; il contenuto citato l'ho letto con WebFetch. Per le schermate Mobbin [I23]–[I29] lo strumento conferma solo che la pagina esiste e nomina l'app: le misure sono mie stime sulle immagini.

- [I1] libadwaita — Boxed Lists: https://gnome.pages.gitlab.gnome.org/libadwaita/doc/main/boxed-lists.html
- [I2] GNOME HIG — Boxed Lists: https://developer.gnome.org/hig/patterns/containers/boxed-lists.html
- [I3] libadwaita — AdwPreferencesDialog: https://gnome.pages.gitlab.gnome.org/libadwaita/doc/main/class.PreferencesDialog.html
- [I4] GNOME HIG — Switches: https://developer.gnome.org/hig/patterns/controls/switches.html
- [I5] libadwaita, foglio di stile delle liste (`_lists.scss`): https://raw.githubusercontent.com/GNOME/libadwaita/main/src/stylesheet/widgets/_lists.scss
- [I6] libadwaita, foglio di stile dell'interruttore (`_switch.scss`): https://raw.githubusercontent.com/GNOME/libadwaita/main/src/stylesheet/widgets/_switch.scss
- [I7] libadwaita, foglio di stile delle preferenze (`_preferences.scss`): https://raw.githubusercontent.com/GNOME/libadwaita/main/src/stylesheet/widgets/_preferences.scss
- [I8] libadwaita, valori comuni (`_common.scss`, `$card_radius: 12px`): https://raw.githubusercontent.com/GNOME/libadwaita/main/src/stylesheet/_common.scss
- [I9] GNOME HIG — Toasts: https://developer.gnome.org/hig/patterns/feedback/toasts.html
- [I10] GNOME HIG — Buttons: https://developer.gnome.org/hig/patterns/controls/buttons.html
- [I11] VS Code — User and workspace settings: https://code.visualstudio.com/docs/configure/settings
- [I12] VS Code — UX Guidelines, Settings: https://code.visualstudio.com/api/ux-guidelines/settings
- [I13] Zed blog — How We Rebuilt Settings in Zed: https://zed.dev/blog/settings-ui
- [I14] Raycast Manual — Settings: https://manual.raycast.com/settings
- [I15] Warp Docs — All settings reference: https://docs.warp.dev/terminal/settings/all-settings/
- [I16] Cursor Docs — API keys: https://cursor.com/docs/settings/api-keys
- [I17] Claude Code Docs — Desktop application: https://code.claude.com/docs/en/desktop
- [I18] Linear Docs — Preferences: https://linear.app/docs/account-preferences
- [I19] Linear changelog — Personalized sidebar and new settings pages (2024-12-18): https://linear.app/changelog/2024-12-18-personalized-sidebar
- [I20] Linear — Settings are not a design failure: https://linear.app/now/settings-are-not-a-design-failure
- [I21] Arc for macOS — Release Notes 2024–2026: https://resources.arc.net/hc/en-us/articles/20498293324823-2024-Release-Notes
- [I22] OpenAI Help — Data controls in ChatGPT: https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt
- [I23] Mobbin — Linear, Preferences: https://mobbin.com/screens/d4e47b31-9152-40c7-a400-c6725e8de647
- [I24] Mobbin — Linear, Notifications (canali con stato): https://mobbin.com/screens/915c51c8-1e36-47d7-a8e9-a2c33bcc98f2
- [I25] Mobbin — Linear, Profile ("Leave workspace", avviso "Profile updated"): https://mobbin.com/screens/bfe0e59e-4274-4d4b-a2df-c6835fa43c0e
- [I26] Mobbin — ChatGPT, Settings › General (modale): https://mobbin.com/screens/ee1aa5d2-be03-48d6-9ac0-bb9af18f25a6
- [I27] Mobbin — Claude, Settings › Usage: https://mobbin.com/screens/ea02c392-d84c-4ce0-81bb-66d7bda183b3
- [I28] Mobbin — Cursor, impostazioni agenti (schede, chiavi API): https://mobbin.com/screens/ff8823c9-78f5-44ec-a4e4-3f2708a8137e
- [I29] Mobbin — Twenty, Settings › AI (tabella modelli): https://mobbin.com/screens/e5487bf5-41e5-4b52-971b-1dde01a5228a
