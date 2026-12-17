# CodSpeed per misurare la velocità di Thock (biglietto #98)

Ricerca del 2026-12-17 sul commit `c8ea6ee`. Domanda: CodSpeed va bene per Thock? Cosa misura, come si collega ai benchmark Vitest e Rust, quanto costa, cosa chiede alla CI e se misura anche il WebView.

Fonti: documentazione su codspeed.io, repository GitHub di CodSpeedHQ (action, codspeed-node, codspeed-rust), registro npm e crates.io (versioni lette il 2026-12-17), pagine prezzi di CodSpeed e Bencher, README di github-action-benchmark. Il codice di Thock è stato letto senza eseguire niente. Le pagine sono state lette tramite riassunto automatico: le citazioni sono fedeli al riassunto, non sempre parola per parola.

---

## 1. Risposta breve

- **Sì, ma solo per la parte "CPU pura"**: il router degli eventi e lo store della chat (TypeScript in Node) e, in futuro, le funzioni Rust dei crate. Lì CodSpeed dà numeri stabili (<1% di variazione) su runner GitHub gratuiti, con commento e check sulla PR.
- **Non misura niente di quello che l'utente vede davvero**: rendering in WebKitGTK, IPC tra WebView e Rust, avvio dell'app. Per quelle cose Thock ha già strumenti suoi (`pnpm bench:chat`, `pnpm bench:chat:native`, harness in `apps/desktop/tests/browser`) che restano locali.
- **Costo**: zero per la modalità consigliata (simulazione CPU su `ubuntu-latest`). Il piano Hobby gratuito basta; il programma Open Source è per progetti non commerciali con licenza OSI (Thock è MIT).
- **Lavoro richiesto oggi**: Thock **non ha ancora benchmark nel formato che CodSpeed legge**. `chat-stream.bench.ts` è un `test()` con `performance.now()` fatto a mano, non un `bench()` di Vitest; in Rust non ci sono `criterion`/`divan`. Prima di attivare CodSpeed bisogna riscrivere almeno quel file.

Raccomandazione: vale la pena **solo se** si vuole un controllo automatico di regressione sul codice dello store/router (dove c'è già stata una regressione da ~70 ms a ~6 ms, vedi `docs/invariants.md`). È un passo piccolo (un plugin, un workflow, un file riscritto). Non risolve la misura del WebView.

## 2. Cosa misura CodSpeed

Tre "strumenti" ([Instruments](https://codspeed.io/docs/instruments)):

| Strumento | Come misura | Dove gira | Rumore dichiarato | Costo |
|---|---|---|---|---|
| **CPU Simulation** (consigliato) | Il benchmark gira **una volta sola**, la CPU viene simulata: ogni istruzione ha un costo preso da CPU reali, più il costo dei cache miss L1 e dell'ultimo livello (RAM); i cicli si convertono in tempo con una frequenza fissa ([cpu](https://codspeed.io/docs/instruments/cpu.md)) | runner normali `ubuntu-latest` | "deterministico, <1%" | gratis, non consuma crediti |
| **Walltime** | tempo reale su macchine bare metal gestite da CodSpeed ("Macro Runners": Ryzen 9 9950X o Arm) | `runs-on: codspeed-macro-x64-ryzen-9950x-ubuntu-24-04` ecc. ([macro-runners](https://codspeed.io/docs/features/macro-runners.md)) | <0,5% Ryzen, <1% Arm | 0,064 $/min Ryzen, 0,032 $/min Arm, dai crediti |
| **Memory** | allocazioni heap e picco RSS via eBPF | `ubuntu-latest` | esatto per codice single-thread | gratis |

Limiti importanti della simulazione:
- **Le chiamate di sistema non sono contate** ("CPU Simulation mode does not include system calls in the measurement"): file, rete, dispositivi. Il loro tempo reale è solo registrato nella traccia. Per codice con I/O o multithread la documentazione rimanda a Walltime.
- La pagina non spiega il comportamento con il JIT di V8; da verificare con un primo run reale.

**Come appare su una PR** ([Performance checks](https://codspeed.io/docs/features/performance-checks/index), [Customization](https://codspeed.io/docs/features/customization)):
- un commento "performance report" con la variazione percentuale per benchmark (configurabile: sempre / solo se cambia qualcosa / mai);
- un check GitHub "CodSpeed Performance Analysis" che fallisce se un benchmark peggiora oltre la soglia (default **10%**, regolabile 0–50%, anche per singolo benchmark). Una regressione si "accetta" dal sito (solo admin);
- serve far girare il workflow anche sui push al ramo base, altrimenti la PR non ha nulla con cui confrontarsi.

## 3. Cosa c'è oggi in Thock

- `apps/desktop/src/features/chat/store/chat-stream.bench.ts`: un `test()` Vitest che replica 10 sessioni da 100.000 messaggi, misura con `performance.now()` quattro fasi (buffer dei delta, flush, avvio tool, risultato tool) e stampa P50/P95. Si lancia con `pnpm bench:chat-stream` (`vitest run --config .../chat-stream.bench.config.ts`). Non usa l'API `bench()`, quindi **CodSpeed non lo vedrebbe**.
- `apps/desktop/scripts/bench-stream-reveal.ts` (`pnpm bench:reveal`): microbenchmark Node di `StreamReveal.update`, script libero, non Vitest.
- `pnpm bench:chat`: build di produzione di `tests/browser/chat-stress.html` e replay in un browser (misura store → commit React → DOM).
- `pnpm bench:chat:native`: stesso replay dentro il WebView vero della piattaforma (WebKitGTK su Linux) tramite l'esempio Rust `apps/desktop/src-tauri/examples/chat_replay.rs`, senza IPC né motori.
- Rust: nessun benchmark (`criterion`, `divan`, `[[bench]]` assenti nei `Cargo.toml`).
- Vitest è alla 3.2.4, Vite ^6, Node 24 in CI. `docs/invariants.md` dice esplicitamente: "Do not turn timings from one machine into a hard CI gate" — CodSpeed in modalità simulazione non è "una macchina", quindi è compatibile con lo spirito di quella regola.

## 4. Come si collegherebbe

### Vitest

- Pacchetto `@codspeed/vitest-plugin` (ultima 6.1.1; peer `vitest ^3.2 || ^4 || ^5`, `vite ^4–^8`: va bene con la 3.2.4 di Thock). Fonte: [docs Vitest](https://codspeed.io/docs/benchmarks/nodejs/vitest), [README del plugin](https://github.com/CodSpeedHQ/codspeed-node/tree/main/packages/vitest-plugin), `npm view`.
- Configurazione: `plugins: [codspeedPlugin()]` in un config Vitest (il plugin è solo ESM).
- Con Vitest 3/4 i benchmark si scrivono come `import { bench, describe } from "vitest"` + `bench("nome", () => { ... })` in un file `*.bench.ts`, lanciati con `vitest bench --run`. (Con Vitest 5 cambia: fixture `bench` dentro `test`.)
- In locale il plugin non fa niente: si ottiene l'output normale di `vitest bench`. La misura vera c'è solo dentro l'action.
- Per Thock: riscrivere `chat-stream.bench.ts` come 4 `bench()` (uno per fase), spostando la costruzione dei 10 × 100.000 messaggi in un setup fuori dalla parte misurata. Attenzione: con la simulazione ogni benchmark gira una volta in un ambiente molto più lento del reale; un setup da un milione di righe può pesare sul tempo del job (da verificare, eventualmente ridurre `historySize` nel benchmark CI). `bench-stream-reveal.ts` si porterebbe allo stesso modo.

### Rust

- Crate di compatibilità ([codspeed-rust](https://github.com/CodSpeedHQ/codspeed-rust)): `codspeed-divan-compat` (consigliato), `codspeed-criterion-compat`, `codspeed-bencher-compat`, tutti 6.1.0. Si sostituiscono rinominando il pacchetto in `Cargo.toml`, es. `criterion = { package = "codspeed-criterion-compat", version = "..." }` (sintassi Cargo standard; lo snippet non è nella pagina letta).
- Comandi: `cargo install cargo-codspeed --locked`, poi `cargo codspeed build [-p crate]` e `cargo codspeed run` ([docs Rust](https://codspeed.io/docs/benchmarks/rust)). `build.rustflags` in `.cargo/config.toml` non è supportato; Thock non ha `.cargo/config.toml` e in CI usa la variabile `RUSTFLAGS`, quindi nessun conflitto noto.
- Candidati sensati, se un giorno servissero: parsing dello stream delle CLI nei crate `thock-engine-*`, lettura della cronologia in `thock-history`. Oggi non esistono, quindi questa parte è lavoro nuovo, non integrazione.

### CI

Un workflow separato (es. `.github/workflows/codspeed.yml`), dal modello della documentazione:
- trigger: `push` su `main`/`dev` (serve la base di confronto), `pull_request`, `workflow_dispatch`;
- permessi: `contents: read`, `id-token: write` (OIDC, metodo consigliato; per un repo pubblico il token si può anche omettere del tutto, dice il README dell'[action](https://github.com/CodSpeedHQ/action));
- passi: checkout, pnpm, Node, `pnpm install`, poi `CodSpeedHQ/action@v5` con `mode: simulation` e `run: pnpm --filter @thock/desktop exec vitest bench --run`;
- runner: `ubuntu-latest`, nessun minuto a pagamento;
- in più: installare l'**app GitHub di CodSpeed** sul repo. Chiede permessi ampi ([GitHub integration](https://codspeed.io/docs/integrations/providers/github.md)): lettura/scrittura su Actions, Checks, Contents (per spingere commit di "miglioramenti suggeriti" su un ramo dedicato), Pull requests, Issues, Workflows, e a livello organizzazione i self-hosted runner. Da valutare: è più di quanto serva per il solo report.
- Per coerenza con la CI attuale, l'action andrebbe fissata per SHA come le altre.

## 5. Costi, limiti, dati inviati

- **Hobby, 0 $** ([pricing](https://codspeed.io/pricing)): 50 $ di crediti al mese (solo per i Macro Runner), fino a 5 contributori attivi, storico di 3 mesi, 1 job Macro alla volta. Sui repo pubblici contano solo le persone con permesso di scrittura.
- **Open Source program**: per progetti non commerciali con licenza OSI; crediti mensili gratuiti (importo non indicato), contributori illimitati, storico illimitato. Bisogna fare domanda. Thock è pubblico e MIT.
- **Repo pubblico obbligatorio?** No: Hobby copre anche i privati fino a 5 contributori. Il pubblico serve per il programma Open Source e per omettere il token.
- **Dati inviati** ([security](https://codspeed.io/docs/security)): metriche, profili di esecuzione (con nomi dei simboli) e metadati git. "CodSpeed never stores your source code". Con i Macro Runner il codice viene clonato e eseguito sulle loro macchine. Tra i sub-processori dichiarati ci sono AWS e fornitori LLM (Anthropic, OpenAI) per il loro "Optimization/Performance Agent". Per i benchmark di Thock i dati sono sintetici (nessuna conversazione reale), quindi il rischio è basso; resta che i profili rivelano i nomi delle funzioni (comunque pubblici nel repo).
- Non verificato: se le dashboard dei repo pubblici siano pubbliche (gli esempi come codspeed.io/rolldown lo fanno pensare, la documentazione non lo dice).

## 6. Cosa CodSpeed non può misurare per Thock

| Buco | Perché | Cosa c'è già in Thock per coprirlo |
|---|---|---|
| Rendering nel WebView (layout, paint, frame) | gira in Node/jsdom o in binari Rust; nessun browser | `pnpm bench:chat:native` (WebKitGTK vero via `chat_replay.rs`) e `pnpm bench:chat` (browser, metriche in `apps/desktop/tests/browser/README.md`) |
| IPC WebView ↔ Rust (`invoke`, eventi Tauri) | la simulazione non conta le syscall; serve un'app Tauri in esecuzione | nessuna misura oggi. `chat_replay.rs` esclude volutamente l'IPC. Si potrebbe aggiungere un esempio Rust simile che registra un comando finto e misura andata/ritorno, sempre in locale |
| Avvio dell'app (cold start, primo frame) | processo intero, I/O, WebView | nessun timer oggi. Proposta minima: registrare `Instant::now()` all'inizio di `run()` in `apps/desktop/src-tauri/src/lib.rs` e loggare il tempo al primo evento "pronto" del frontend; resta una misura locale su una macchina |
| Motori CLI reali, disco, rete | I/O e processi esterni | fuori portata di qualunque benchmark CI; si misura a mano |

Walltime su Macro Runner in teoria potrebbe far girare un replay nativo, ma la documentazione non dice nulla su display, GTK o WebKitGTK su quelle macchine: **non verificato**, e costa crediti.

Playwright ha un motore WebKit, ma non è WebKitGTK di sistema e Thock non usa Playwright oggi: non lo aggiungerei per questo.

## 7. Alternative

- **Bencher.dev**: servizio di benchmark continuo, gratis per sempre per progetti pubblici, anche self-hosted; legge l'output di vari harness e misura tempo reale, quindi rumoroso su runner GitHub condivisi a meno di usare i loro bare metal (Pro, 1 $/ora) ([pricing](https://bencher.dev/pricing/)).
- **github-action-benchmark**: action gratuita che salva i risultati su `gh-pages` e commenta/fallisce oltre una soglia (default 200%); supporta `cargo bench` e JSON personalizzato; il README stesso stima ±10–20% di rumore sui runner GitHub ([repo](https://github.com/benchmark-action/github-action-benchmark)).
- **Baseline locali** (quello che Thock fa già): `pnpm bench:*` più le tabelle in `docs/invariants.md`; zero costi e misura anche il WebView, ma niente controllo automatico sulle PR.

## 8. Non verificato

- Comportamento della simulazione CPU con il JIT di V8 e durata reale del job con 10 × 100.000 messaggi.
- Se i Macro Runner richiedano un'organizzazione GitHub (il permesso "self-hosted runners" è a livello organizzazione; `simoneM05/thock` è un repo personale).
- Importo dei crediti del programma Open Source; visibilità pubblica delle dashboard.
- Se l'app GitHub possa essere installata con permessi ridotti.
