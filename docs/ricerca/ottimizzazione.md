# Ottimizzazione di Thock: tempi di compilazione, avvio, binario e frontend

Ricerca del 2026-12-14 sul ramo `rendila-nostra`. Le fonti sono primarie: documentazione di Rust e Cargo, Tauri, Vite, React, WebKitGTK, sccache, nextest, il perf-book di nnethercote, corrode.dev e la guida di Bevy. Le raccomandazioni sono tarate su questo repo, letto senza compilare niente.

Lo stato misurato sulla macchina: rustc/cargo 1.100.1 stable, nessun toolchain nightly installato, 8 core, 12 GB di RAM, Wayland, GPU AMD Barcelo, WebKitGTK 2.52.6, Vite 6.4.3, TypeScript 5.9.3, React 18.

Legenda della tabella:
- **Impatto**: A = alto, M = medio, B = basso.
- **Sforzo**: XS = una riga, S = meno di un'ora, M = mezza giornata, L = più giorni.
- **Rischio**: B = basso, M = medio, A = alto.
- **NIGHTLY**: la voce richiede Rust nightly. Le altre funzionano su stable.

Le stime di guadagno vengono da misure di altri progetti o dalle dimensioni dei file su questo disco. Prima di adottare una voce bisogna misurarla con `cargo build --timings`, sullo stesso input prima e dopo (regola di AGENTS.md: "未测量不宣称提升").

---

## 1. Tabella in ordine di priorità

| # | Area | Modifica (esatta) | Guadagno atteso | Imp. | Sforzo | Rischio | Fonte |
|---|------|-------------------|-----------------|------|--------|---------|-------|
| 1 | Compilazione dev e release | `apps/desktop/src-tauri/Cargo.toml`, `[lib]`: `crate-type = ["staticlib", "cdylib", "rlib"]` → `crate-type = ["rlib"]` | Oggi **ogni** ricompilazione del crate app riscrive `target/debug/libthock_lib.a` (**696 MB**, misurato) e linka `libthock_lib.so` (**43 MB**). Il binario desktop usa solo la rlib. Atteso: diversi secondi in meno per ogni build incrementale dell'app (altri progetti Tauri: da 6,2 a 3,8 s), circa 740 MB di scritture in meno per build, e in release due LTO in meno | A | XS | B (non esiste `src-tauri/gen/android` né `gen/apple`) | [Cargo: crate-type](https://doc.rust-lang.org/cargo/reference/cargo-targets.html#the-crate-type-field), [Tauri mobile entry point](https://v2.tauri.app/start/migrate/from-tauri-1/ (sezione "Preparing for Mobile")) |
| 2 | Compilazione da zero (worktree degli agenti) | `image` senza feature di default, in **tutti e tre** i manifest (app, `thock-files`, `thock-history`), meglio come dipendenza di workspace: `image = { version = "0.25", default-features = false, features = ["png", "jpeg", "gif", "webp", "bmp", "ico"] }` | Toglie dall'albero **rav1e** (encoder AV1, uno dei crate più lenti da compilare), ravif, exr, tiff, qoi, hdr, dds e rayon. La feature `avif` di default è solo l'encoder, quindi oggi non decodifica nemmeno gli AVIF. Stima: decine di secondi di CPU in meno per ogni target dir nuova | A | S | B | [image: feature](https://docs.rs/crate/image/latest/features), `cargo tree -p image` |
| 3 | Test (`test:rust:changed`) | `scripts/test-changed.py` passa `-p a -p b`: cambiando l'insieme di pacchetti cambiano le feature unificate (`tauri/test`, `tokio/test-util`, `thock-core/test-env`), e tauri si ricompila insieme a tutto quello che ne dipende. Su stable: lanciare sempre `cargo nextest run --workspace -E 'rdeps(=crate1) + rdeps(=crate2)'`, che compila con lo stesso insieme di feature ed esegue solo i test scelti | Niente più ricompilazioni a valanga tra un "test changed" e l'altro. Hakari riporta comandi da 1,1x a 100x più veloci per lo stesso problema | A | S | B | [nextest filtersets](https://nexte.st/docs/filtersets/reference/), [Cargo features (resolver 2)](https://doc.rust-lang.org/cargo/reference/features.html#feature-resolver-version-2), [hakari](https://docs.rs/cargo-hakari/latest/cargo_hakari/about/index.html) |
| 4 | Compilazione dev (incrementale) | **NIGHTLY**: `.cargo/config.toml` → `[unstable] codegen-backend = true`, `[profile.dev] codegen-backend = "cranelift"`, `[profile.dev.package."*"] codegen-backend = "llvm"` | Codegen più veloce per i 23 crate thock-* e per l'app (Cranelift è pensato per i build di sviluppo). Il guadagno va misurato. Richiede `rustup toolchain install nightly` e `rustup component add rustc-codegen-cranelift-preview --toolchain nightly` | A | S | M (preview, sccache ha chiavi separate, std::arch parziale) | [Cargo unstable: codegen-backend](https://doc.rust-lang.org/cargo/reference/unstable.html#codegen-backend), [Bevy setup](https://bevy.org/learn/quick-start/getting-started/setup/), [README cg_clif](https://github.com/rust-lang/rustc_codegen_cranelift) |
| 5 | Avvio | Togliere lavoro sincrono dal thread principale prima della finestra. In `run()`: `adopt_login_shell_path()` (zsh `-l -i`: **0,14–0,37 s misurati qui**, tetto 3 s), `sweep_pasted_images()`, `sweep_mcp_injections()`. In `setup`: `engine::sweep_staging_dirs()`, `bots::migrate_agents_once`. Le pulizie vanno su `std::thread::spawn` o `spawn_blocking`. La sonda della shell va avviata per prima e aspettata il più tardi possibile (dettagli al §3.2) | Da 150 a 400 ms prima che la finestra appaia, su questa macchina. Molto di più con uno `.zshrc` pesante | A | M | M (set_var e thread: va letto il §3.2) | [Tauri: comandi sincroni sul main thread](https://v2.tauri.app/develop/calling-rust/#async-commands) |
| 6 | Frontend (`pnpm build`) | `typescript` da `^5.6.2` a `^7` (port nativo). Il tsconfig non usa `baseUrl` né `node10`, quindi è compatibile con i nuovi default | `tsc --noEmit` dai 13 pacchetti da 8 a 12 volte più veloce (dati Microsoft) | A | S | B/M (verificare dependency-cruiser, che usa l'API TS) | [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) |
| 7 | Frontend (`vite build`) | Vite 6 → **8** (Rolldown è l'unico bundler) e `@vitejs/plugin-react` 4 → 6 (Oxc, senza Babel). `vitest` 3.2.4 va portato a una versione compatibile con Vite 8 | Build di produzione da 3 a 10 volte più veloci (Linear: da 46 a 6 s). Questo build ha 656 asset | A | M | M | [Vite 8](https://vite.dev/blog/announcing-vite8), [migrazione](https://vite.dev/guide/migration) |
| 8 | Avvio | Mostrare la finestra su `PageLoadEvent::Finished` invece che subito dopo `build()`, con un timeout di riserva (per esempio 3 s): `.on_page_load(\|w, p\| if p.event() == PageLoadEvent::Finished { w.show() })` | Su X11 WebKit blocca il main thread fino a 500 ms, se la finestra viene disegnata prima che la pagina abbia finito di caricare. Un altro progetto è passato da 743 a 251 ms. Su Wayland l'effetto va misurato | M | S | M (senza timeout la finestra potrebbe non comparire mai) | [docs.rs on_page_load](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindowBuilder.html#method.on_page_load), analisi con gdb in [nauvi #369](https://github.com/nexburst/nauvi/issues/369) (fonte secondaria) |
| 9 | Reattività | 52 comandi `#[tauri::command]` sono **sincroni** e quindi girano sul main thread. Quelli che fanno I/O vanno resi `#[tauri::command(async)]`: `pet_list`, `read_font_file`, `git_init`, `official_config_read/write`, `provider_file_paths`, `pi_family_auth_list`, `pi_family_models_config_read/write`, `list_granted_roots`, `mcp_server_status` | La UI non si blocca più durante l'I/O, né all'avvio quando il frontend legge le impostazioni | M | S | B (lasciare sincroni solo i comandi che toccano finestre o clipboard su macOS) | [Tauri: Calling Rust](https://v2.tauri.app/develop/calling-rust/#async-commands) |
| 10 | Test | Unire i 5 binari di `apps/desktop/src-tauri/tests/*.rs` in uno solo (`tests/it/main.rs` con `mod send_path; mod terminal; …`) | 4 link in meno, ognuno di un binario da circa 250 MB. Su Cargo stesso la compilazione dei test è diventata 3 volte più veloce e gli artefatti 5 volte più piccoli | M | S | B | [matklad: Delete Cargo Integration Tests](https://matklad.github.io/2021/02/27/delete-cargo-integration-tests.html) |
| 11 | Compilazione da zero | `openssl-sys` con feature `vendored` **solo su macOS**: spostarlo in `[target.'cfg(target_os = "macos")'.dependencies]`. Su Linux si usa la libssl di sistema (qui c'è OpenSSL 3.5.5) | Ogni target dir nuova (ogni worktree di agente) non ricompila più OpenSSL da sorgente con Configure e make, che sccache non mette in cache. Stima: 1–2 minuti di CPU per worktree | M | S | M (il .deb e l'.rpm dipenderanno da libssl3; la CI Linux ha bisogno di `libssl-dev`) | [openssl crate: vendored](https://docs.rs/openssl/latest/openssl/#vendored), [Cargo: dipendenze per target](https://doc.rust-lang.org/cargo/reference/specifying-dependencies.html#platform-specific-dependencies) |
| 12 | Cache tra worktree | Aggiornare sccache e impostare `SCCACHE_BASEDIRS=/home/simone/personale/crocevia-fork/.claude/worktrees:/home/simone/personale/crocevia-fork` (separatore `:`; vince il prefisso più lungo). Verificare che la 0.21.0 installata supporti già la variabile | Hit di cache tra worktree con percorsi assoluti diversi. Oggi i crate che dipendono dal percorso fanno miss | M | S | B | [sccache Configuration](https://github.com/mozilla/sccache/blob/main/docs/Configuration.md), [sccache Rust](https://github.com/mozilla/sccache/blob/main/docs/Rust.md) |
| 13 | Compilazione dev | **NIGHTLY**: frontend parallelo, `rustflags = ["-Zunstable-options", "--jobs-frontend=4"]`, che sostituisce `-Zthreads` (attivo di default su nightly dal 2026-11-14, con 2 thread) | Meno tempo nel frontend di rustc per i crate grandi (l'app, `thock-agents`, `thock-mcp`). Con 12 GB di RAM e `jobs = 6` meglio restare a 2–4 thread | M | XS | M (usa più RAM, l'ordine della diagnostica non è deterministico) | [Rust blog, 2026-11-16](https://blog.rust-lang.org/2026/11/16/enabling-parallel-frontend-on-nightly/), [perf-book](https://nnethercote.github.io/perf-book/build-configuration.html) |
| 14 | Memoria | Su Linux: `WebKitWebContext::set_cache_model(CacheModel::DocumentViewer)` tramite `main_window.with_webview(\|w\| …w.inner()…)`. Serve `webkit2gtk = "2"` in `[target.'cfg(target_os = "linux")'.dependencies]`, che è già nel lockfile tramite wry | Secondo la doc WebKitGTK riduce "sostanzialmente" la memoria nelle app senza navigazione | M | S | B | [WebKitGTK set_cache_model](https://webkitgtk.org/reference/webkit2gtk/stable/method.WebContext.set_cache_model.html), [PlatformWebview::inner](https://docs.rs/tauri/latest/tauri/webview/struct.PlatformWebview.html) |
| 15 | Avvio (JS) | Il chunk `bootstrap-*.js` pesa **2,67 MB** e contiene katex, remark e micromark, motion, react-aria e lucide. Le parti non necessarie al primo frame vanno caricate con `React.lazy`/`import()`, a partire da katex e dalla pipeline math in `packages/chat/.../Markdown.tsx`, che si può caricare solo quando il testo contiene `$`. Va misurato prima con `npx vite-bundle-visualizer` (o Vite Devtools in Vite 8) | Meno parse e compilazione JS in JavaScriptCore prima del primo frame. Stima: decine di ms | M | M | M | [react.dev lazy](https://react.dev/reference/react/lazy), [Vite: Performance](https://vite.dev/guide/performance) |
| 16 | Runtime release | `opt-level = "z"` → `"s"`, oppure `3` solo per i crate caldi: `[profile.release.package.serde_json] opt-level = 3`, e lo stesso per `regex-automata`, `memchr`, `zstd-sys`, `libsqlite3-sys` | `z` rinuncia a inlining e vettorizzazione. Il parsing dello stream JSON delle CLI e le regex ne risentono. Il binario cresce poco, perché il grosso è il frontend embeddato | M | XS | B | [perf-book](https://nnethercote.github.io/perf-book/build-configuration.html), [Tauri: App size](https://v2.tauri.app/concept/size/) |
| 17 | Runtime dev e test | `[profile.dev.package.libsqlite3-sys] opt-level = 3`, e lo stesso per `zstd-sys`, `sha2`, `regex-automata`, `zune-jpeg`, `png` | Test e `pnpm dev` più veloci sulle parti CPU-bound (SQLite in C compilato `-O0` è lento). Costo: una sola ricompilazione di questi crate | M | XS | B | [Cargo profiles: overrides](https://doc.rust-lang.org/cargo/reference/profiles.html#overrides) |
| 18 | Frontend build | `vite.config.ts`: `build: { reportCompressedSize: false }` | Vite smette di comprimere con gzip 656 file solo per stampare le dimensioni. Da qualche centinaio di ms a qualche secondo | B | XS | B | [Vite build options](https://vite.dev/config/build-options#build-reportcompressedsize) |
| 19 | Dimensione binario | `dist` pesa **23 MB** e finisce compresso con brotli dentro l'eseguibile: grammatiche shiki (emacs-lisp 780 KB, cpp 626 KB, wasm 622 KB, wolfram 262 KB…), mermaid 1,2 MB, cytoscape 444 KB, PNG. Conviene limitare le lingue di `@streamdown/code` a quelle usate davvero e convertire i PNG grandi in WebP | Diversi MB in meno nel binario e nei pacchetti | M | M | B | [Tauri: App size](https://v2.tauri.app/concept/size/) |
| 20 | Release (tempo) | `[profile.release.build-override] opt-level = 3`: i proc-macro (incluso `generate_context!`, che comprime `dist` con brotli) girano ottimizzati | Da misurare. Nella discussione Tauri #3571 la compressione passava da 0,8 a 0,03 s. Con 23 MB di asset potrebbe valere | B/M | XS | B (alcuni crate usati sia normali sia di build vengono compilati due volte) | [Cargo profiles](https://doc.rust-lang.org/cargo/reference/profiles.html#overrides), [tauri #3571](https://github.com/tauri-apps/tauri/issues/3571) |
| 21 | Dipendenze doppie | Allineare le dipendenze dirette: `tokio-tungstenite` 0.26 → **0.29** (axum usa già la 0.29), `dirs` 6 → **7** (tauri-build usa la 7), `toml_edit` 0.22 → 0.25. `toml` 0.8 resta comunque, perché lo usa `system-deps` | 2–4 crate in meno da compilare | B | S | B/M (piccoli cambi di API) | [Cargo features: duplicati](https://doc.rust-lang.org/cargo/reference/features.html#feature-resolver-version-2), `cargo tree -d` |
| 22 | Pulizia | Lanciare `cargo machete` (o `cargo shear`) e `cargo +nightly udeps` per trovare le dipendenze inutilizzate nei 23 crate. Togliere `@tailwindcss/postcss`, che non è usato perché non esiste un `postcss.config` | Meno crate. Il guadagno dipende da cosa si trova | B/M | S | B | [corrode.dev](https://corrode.dev/blog/tips-for-faster-rust-compile-times/) |
| 23 | Dimensione | `tauri.conf.json` → `"build": { "removeUnusedCommands": true }` | Toglie i comandi dei plugin che le capability non concedono (fs, dialog, notification). Pochi KB | B | XS | B/M (da provare dialog e notifiche) | [Tauri: App size](https://v2.tauri.app/concept/size/#remove-unused-commands) |
| 24 | Dev frontend | `server.warmup.clientFiles: ["./src/bootstrap.tsx", "./src/App.tsx"]`; minify spento e sourcemap acceso nei build di debug (`TAURI_ENV_DEBUG`) | Primo caricamento di `pnpm dev` un po' più veloce | B | XS | B | [Vite: Performance](https://vite.dev/guide/performance), [Tauri + Vite](https://v2.tauri.app/start/frontend/vite/) |
| 25 | React | React Compiler: con plugin-react 6.1, `react({ compiler: true })` (sperimentale, Oxc). Con React 18 servono `react-compiler-runtime` e `target: '18'` | Meno re-render senza `useMemo` manuali. Va verificato con `bench:chat` | B/M | M | M | [React Compiler](https://react.dev/learn/react-compiler/introduction), [target](https://react.dev/reference/react-compiler/target) |
| 26 | Release | PGO con `cargo-pgo`: istrumentare, eseguire `bench:chat:native` e uno scan della history, ricompilare | Anche oltre il 10% sul codice CPU-bound. Thock però è quasi tutto I/O e WebKit, quindi probabilmente poco | B | L | M | [rustc PGO](https://doc.rust-lang.org/rustc/profile-guided-optimization.html), [perf-book](https://nnethercote.github.io/perf-book/build-configuration.html) |

### Da non fare (o già fatto)

- **`panic = "abort"` in release**: no. Il commento in `Cargo.toml` spiega che serve l'unwind perché i distruttori raccolgano i processi figli. Il perf-book lo raccomanda solo quando "non serve fare unwind", e la guida dimensioni di Tauri lo mette nel profilo consigliato senza conoscere questo vincolo.
- **`-Zshare-generics`** (consigliato da Bevy): con `opt-level` 0 rustc condivide già i generici di default, quindi in dev il guadagno atteso è nullo. Il flag servirebbe solo con dipendenze a `opt-level` 2 o 3.
- **`WEBKIT_DISABLE_DMABUF_RENDERER=1`**: no su questa macchina (AMD con Wayland). La doc Tauri lo indica come rimedio a errori specifici, soprattutto con NVIDIA, e avverte che fa perdere il percorso di rendering veloce. Al massimo si può aggiungere un override opzionale tramite variabile d'ambiente.
- **`lto = "fat"`**: con `codegen-units = 1` la differenza rispetto a `thin` è piccola, mentre tempo e RAM del link crescono molto, e qui ci sono 12 GB. Va valutato solo con misure.
- **mold, sccache, `line-tables-only`, nextest**: già presenti. Il linker `wild` è ancora meno maturo secondo il perf-book, e dopo mold il guadagno sarebbe marginale.
- **Linking dinamico come in Bevy**: non applicabile, perché Tauri non offre una feature `dynamic_linking`.

---

## 2. Compilazione in sviluppo: dettagli

### 2.1 Misurare prima di toccare

- `cargo build --timings -p thock` (genera `target/cargo-timings/cargo-timing.html`). Non c'è ancora nessun report sul disco.
- `cargo tree -d --target x86_64-unknown-linux-gnu -e normal,build` per i duplicati (80 righe al 2026-12-14).
- Per il crate app: `cargo +nightly rustc -p thock --lib -- -Zself-profile` e poi `cargo llvm-lines -p thock --lib | head -30`, per vedere quanto pesano `generate_handler!` (circa 180 comandi) e le monomorfizzazioni serde (fonte: [corrode.dev](https://corrode.dev/blog/tips-for-faster-rust-compile-times/)).

### 2.2 `crate-type` (voce 1)

```toml
[lib]
name = "thock_lib"
# Solo rlib: staticlib (iOS) e cdylib (Android) servono solo ai build mobile,
# che Thock non ha. Il binario desktop linka la rlib.
crate-type = ["rlib"]
```

In `target/debug/` oggi ci sono `libthock_lib.a` da 695.844.850 byte e `libthock_lib.so` da 43.248.456 byte, rigenerati a ogni modifica di `apps/desktop/src-tauri/src`. In release la `cdylib` e la `staticlib` fanno ciascuna un proprio passaggio LTO sull'intero grafo delle dipendenze. `#[cfg_attr(mobile, tauri::mobile_entry_point)]` può restare, perché è inerte su desktop.

### 2.3 Feature unification e test selettivi (voce 3)

Con il resolver 2 le feature delle dev-dependency si attivano solo quando si compilano target che ne hanno bisogno, cioè i test ([Cargo features](https://doc.rust-lang.org/cargo/reference/features.html#feature-resolver-version-2)). Nel repo ci sono tre casi:

- `tauri` con feature `test` in `thock-agents`, `thock-mcp`, `thock-settings` e nell'app;
- `tokio` con `test-util`;
- `thock-core/test-env` in quasi tutti i crate.

Quindi `cargo build`, `nextest --workspace` e `nextest -p thock-db -p thock-acp` producono **tre insiemi diversi di feature**. Ogni insieme ha il suo hash, e passando da uno all'altro si ricompilano tauri, wry e tutti i crate thock-* che dipendono da tauri. `scripts/test-changed.py` usa proprio `-p …`.

Le opzioni, dalla più semplice:

1. **Stable, consigliata**: compilare sempre con `--workspace` e scegliere i test con un filterset:
   ```python
   expr = " + ".join(f"rdeps(={n})" for n in sorted(changed))
   cmd = nextest + ["--workspace", "-E", expr]
   ```
   `rdeps()` include i crate che dipendono da quelli cambiati, quindi il calcolo dei dipendenti nello script diventa superfluo. Il primo giro compila tutti i binari di test, i successivi solo quelli toccati ([nextest filtersets](https://nexte.st/docs/filtersets/reference/)).
2. **NIGHTLY**: `[resolver] feature-unification = "workspace"` in `.cargo/config.toml`, con `cargo +nightly -Zfeature-unification` ([Cargo unstable](https://doc.rust-lang.org/cargo/reference/unstable.html#feature-unification)). È instabile, e unifica anche i build dell'app con le feature dei test.
3. **cargo-hakari** (crate `workspace-hack`): stable, fino a 1,7x cumulativo. Va però mantenuto e aggiunge un crate a tutti i manifest ([hakari](https://docs.rs/cargo-hakari/latest/cargo_hakari/about/index.html)). Per un repo con 23 crate e senza pubblicazione su crates.io è fattibile, ma l'opzione 1 risolve il caso principale a costo quasi zero.

Nota a parte: `tauri[test]` fa compilare tauri due volte anche con l'opzione 1, una per l'app e una per i test. Dopo il primo giro restano entrambe le varianti in cache, quindi non c'è un "ping-pong" di ricompilazioni. Il costo resta solo quando cambia un crate thock-* da cui dipendono entrambe.

### 2.4 Dipendenze C costose (voci 2, 11, 12)

| Crate | Chi lo tira | Cache sccache? | Azione |
|-------|-------------|----------------|--------|
| `rav1e`, `ravif`, `exr`, `tiff`, `rayon` | feature di default di `image` | Rust sì, ma ogni worktree compila da capo se non c'è hit | Voce 2 |
| `openssl-src` (vendored) | `openssl-sys[vendored]` nell'app, per macOS | **No** (Configure + make, fuori da cc-rs) | Voce 11 |
| `libgit2-sys`, `libssh2-sys` (vendored) | `git2[vendored-libgit2]` | Sì: cc-rs riconosce `RUSTC_WRAPPER=sccache` e lo usa ([cc docs](https://docs.rs/cc/latest/cc/)) | Lasciare. Push e fetch remoti sono usati (`git.rs`), quindi servono https e ssh |
| `libsqlite3-sys` (bundled) | `rusqlite[bundled]` | Sì (cc-rs) | Lasciare. Eventualmente opt-level 3 in dev (voce 17) |
| `zstd-sys` | `zstd` | Sì (cc-rs) | Lasciare |

Limiti di sccache rilevanti ([sccache Rust.md](https://github.com/mozilla/sccache/blob/main/docs/Rust.md)):
- i crate `bin`, `cdylib` e **`proc-macro`** non vanno mai in cache, quindi i 63 proc-macro dell'albero si ricompilano in ogni target dir nuova;
- i crate incrementali (i membri del workspace) non vanno in cache.

Per questo la voce 1 conta anche per sccache: la `cdylib` è un altro artefatto che sccache non può mettere in cache.

### 2.5 Backend e frontend di rustc (voci 4 e 13, NIGHTLY)

Configurazione completa da provare in un `.cargo/config.toml` locale, senza toccare quello condiviso: per esempio con `cargo +nightly --config nightly.toml`.

```toml
# Solo con: cargo +nightly ...
[unstable]
codegen-backend = true

[profile.dev]
codegen-backend = "cranelift"

[profile.dev.package."*"]
codegen-backend = "llvm"     # le dipendenze restano su LLVM (e in cache sccache)

[target.x86_64-unknown-linux-gnu]
linker = "clang"
rustflags = ["-C", "link-arg=-fuse-ld=mold", "-Zunstable-options", "--jobs-frontend=4"]
```

- Cranelift è distribuito su nightly per Linux x86_64 come `rustc-codegen-cranelift-preview`. `std::arch` è supportato solo in parte. L'unwind su Linux funziona, quindi i test con `#[should_panic]` vanno ([README cg_clif](https://github.com/rust-lang/rustc_codegen_cranelift)).
- Il frontend parallelo è attivo di default su nightly dal 2026-11-14. `-Zthreads` è stato sostituito da `--jobs-frontend` ([Rust blog](https://blog.rust-lang.org/2026/11/16/enabling-parallel-frontend-on-nightly/)). Con `jobs = 6` e 12 GB conviene restare a 2–4 thread, perché il consumo di RAM cresce.
- Il nightly cambia le chiavi di sccache: le dipendenze vanno ricompilate una volta.
- La [guida Tauri sulle dimensioni](https://v2.tauri.app/concept/size/) suggerisce `-Zthreads=8` nel profilo dev, ma con la sintassi vecchia.

### 2.6 Altri profili

```toml
[profile.dev]
debug = "line-tables-only"
split-debuginfo = "unpacked"   # opzionale: il linker gestisce meno DWARF. Con mold il guadagno è piccolo, va misurato

[profile.dev.package."*"]
debug = false

# Voce 17: dipendenze calde ottimizzate anche in dev (una sola ricompilazione)
[profile.dev.package.libsqlite3-sys]
opt-level = 3
[profile.dev.package.zstd-sys]
opt-level = 3
[profile.dev.package.regex-automata]
opt-level = 3
[profile.dev.package.sha2]
opt-level = 3
```

Un `build-override` con `opt-level = 3` in dev **non** è consigliato qui. I crate usati sia come dipendenze normali sia di build (serde, syn tramite tauri-build) verrebbero compilati due volte ([Cargo profiles](https://doc.rust-lang.org/cargo/reference/profiles.html#build-dependencies)), e i proc-macro di questo albero non sono un collo di bottiglia noto. Prima va guardato `--timings`.

### 2.7 rust-analyzer

Se rust-analyzer usa la stessa target dir, i suoi `cargo check` invalidano gli artefatti di `cargo build`. In VS Code basta `"rust-analyzer.cargo.targetDir": true` ([corrode.dev](https://corrode.dev/blog/tips-for-faster-rust-compile-times/)).

---

## 3. Avvio e memoria (Tauri 2, WebKitGTK)

### 3.1 Cosa succede oggi prima che la finestra appaia (`apps/desktop/src-tauri/src/lib.rs`)

Prima di `tauri::Builder`, in modo sincrono:
1. `paths::ensure_dirs()`;
2. `turn_observer::install()`, `mcp_host::install()` e `agents_host::install()`;
3. `engine::images::sweep_pasted_images()` (I/O su disco);
4. `mcp_inject::sweep_mcp_injections()` (I/O);
5. `adopt_login_shell_path()`: avvia `$SHELL -l -i -c` e aspetta fino a 3 s. **Su questa macchina 0,14–0,37 s**;
6. `settings::read_settings()` e il proxy.

Poi `setup`, sul main thread: `Db::open()` (apre SQLite, migrazioni, checkpoint WAL), `sweep_staging_dirs()`, `migrate_agents_once`, la creazione della finestra e infine `apply_and_track`, che chiama `show()`. Lo scan della history, l'autostart di DSH e quello del web sono già in background: va bene.

### 3.2 Interventi (voce 5)

- **Pulizie in background**: `sweep_pasted_images`, `sweep_mcp_injections` e `sweep_staging_dirs` non servono alla prima schermata. Si possono spostare in `std::thread::spawn` all'inizio di `setup`. Va verificato che nessun invio possa partire prima che finiscano: un invio richiede l'interazione dell'utente, quindi la finestra è temporale, ma serve un test.
- **Sonda del PATH**: oggi blocca tutto fino a 3 s. Ci sono due opzioni.
  1. *Sovrapporla*: avviare il processo figlio come prima istruzione di `run()` e fare `recv_timeout` solo prima di `preview_protocol::register(...)`. Il main è ancora single-thread, perché il thread di lettura non tocca l'ambiente, quindi `set_var` resta sicuro. Il guadagno è pari al tempo delle altre operazioni sovrapposte.
  2. *Renderla pigra*: salvare il PATH in un `OnceLock<String>` riempito da un thread, e farlo leggere esplicitamente (`Command::env("PATH", …)`) a `which::which_in` e ai punti di spawn, invece di `set_var`. Rende di più (si risparmiano tutti i 140–370 ms), ma richiede di toccare la risoluzione delle CLI in più crate. La doc Tauri ricorda che dalla Rust 2024 `set_var` è `unsafe` e va fatto prima di avviare qualsiasi thread ([Tauri: Linux graphics](https://v2.tauri.app/develop/debug/linux-graphics/)).
- **DB**: `Db::open()` deve restare prima di `manage`, perché la finestra invoca comandi appena carica. Va misurato con `Instant::now()` attorno: se le migrazioni costano più di 20 ms si possono rendere idempotenti e veloci, controllando prima `PRAGMA user_version` invece di molti `PRAGMA table_info`.

### 3.3 Mostrare la finestra (voce 8)

Oggi la finestra è creata con `.visible(false)` (bene), ma `apply_and_track` chiama `show()` subito, prima che la pagina sia caricata. Altrove, con gdb, è stato documentato che su X11 il primo disegno blocca il main thread di WebKit fino a 500 ms se la pagina sta ancora caricando. Su Wayland l'effetto va misurato: Simone è su Wayland. Proposta:

```rust
let shown = Arc::new(AtomicBool::new(false));
let shown_cb = shown.clone();
let window_builder = window_builder.on_page_load(move |w, p| {
    if p.event() == tauri::webview::PageLoadEvent::Finished
        && !shown_cb.swap(true, Ordering::SeqCst) {
        let _ = w.show();
    }
});
// Riserva: dopo 3 s la mostra comunque (crash del frontend → boot-watchdog visibile)
```

La geometria va applicata prima, come fa già `apply_and_track`. Va tenuto conto dello splash `#boot-splash` in `index.html`: mostrare la finestra presto dà un riscontro visivo all'utente. È un compromesso da decidere con una misura (tempo fino al primo contenuto utile).

### 3.4 WebKitGTK

- **DMABUF**: lasciare il default. Le variabili `WEBKIT_DISABLE_DMABUF_RENDERER` e `WEBKIT_DISABLE_COMPOSITING_MODE` sono rimedi per bug specifici, soprattutto con NVIDIA, e costano prestazioni ([Tauri Linux graphics](https://v2.tauri.app/develop/debug/linux-graphics/)). Per chi distribuisce si può aggiungere in `main()` un override che rispetta un valore già impostato dall'utente, senza forzarlo.
- **Cache model** (voce 14):
  ```rust
  #[cfg(target_os = "linux")]
  main_window.with_webview(|wv| {
      use webkit2gtk::{WebViewExt, WebContextExt, CacheModel};
      if let Some(ctx) = wv.inner().context() {
          ctx.set_cache_model(CacheModel::DocumentViewer);
      }
  })?;
  ```
  WebKitGTK dice che `DOCUMENT_VIEWER` riduce sostanzialmente la memoria nelle app senza interfaccia di navigazione ([doc](https://webkitgtk.org/reference/webkit2gtk/stable/method.WebContext.set_cache_model.html)). Thock carica tutto da `tauri://` e da `asset:`, quindi la cache HTTP da browser serve a poco. Va controllato che le anteprime (`thock-preview:`) e le immagini `asset:` non diventino più lente.
- **Desktop portal**: se `xdg-desktop-portal` manca, GTK può bloccarsi per circa 25 s sul timeout D-Bus ([tauri #12742](https://github.com/tauri-apps/tauri/issues/12742)). Non riguarda questa macchina, ma va messo nelle FAQ dei pacchetti Linux.

### 3.5 Comandi sincroni (voce 9)

Secondo la doc Tauri, i comandi senza `async` girano sul main thread, a meno di `#[tauri::command(async)]`. Gli async invece vanno su `async_runtime::spawn`, e la doc li preferisce per il lavoro pesante ([Calling Rust](https://v2.tauri.app/develop/calling-rust/#async-commands)). Nel repo ci sono 132 comandi async e 52 sincroni. Basta cambiare l'attributo, senza toccare la firma:

```rust
#[tauri::command(async)]
pub fn pet_list() -> Vec<PetSummary> { … }
```

Restano sincroni i comandi che devono stare sul main thread: finestre, menu e la clipboard su macOS (`clipboard_*` in `thock-files`).

### 3.6 JavaScript del primo frame (voce 15)

`main.tsx` carica già `bootstrap.tsx` con `import()` (per react-scan). Il chunk `bootstrap-B0MQCgGk.js` però è di 2,67 MB minificato. `EditorPane`, `SettingsPage`, `mermaid` e `xterm` sono già separati. Il primo candidato da separare è **katex** con `rehype-katex` e `remark-math`, importato staticamente da `packages/chat/src/features/chat/components/Markdown.tsx`. Poi le schermate secondarie di react-aria (dialog e menu complessi). I 14 `@import` di `@fontsource` in `index.css` gonfiano il CSS (203 KB), ma il browser scarica i file dei font solo quando li usa: è un effetto minore.

---

## 4. Binario di release

Profilo attuale: `codegen-units = 1`, `lto = "thin"`, `opt-level = "z"`, `strip = true`, panic con unwind (voluto).

Proposta da misurare in due varianti:

```toml
[profile.release]
codegen-units = 1
lto = "thin"
opt-level = "s"        # variante A: un po' più grande di z, più veloce
strip = true

# Variante B: z globale, ma i crate caldi a 3
[profile.release.package.serde_json]
opt-level = 3
[profile.release.package.regex-automata]
opt-level = 3
[profile.release.package.memchr]
opt-level = 3
[profile.release.package.libsqlite3-sys]
opt-level = 3

# Voce 20: proc-macro e build script ottimizzati (generate_context! + brotli su dist)
[profile.release.build-override]
opt-level = 3
```

- Il perf-book spiega che `z` può costare velocità e che `s` consente più inlining e vettorizzazione. La guida Tauri usa `"s"` e dice di passare a `3` se conta la velocità ([perf-book](https://nnethercote.github.io/perf-book/build-configuration.html), [Tauri size](https://v2.tauri.app/concept/size/)).
- **Come misurare**: dimensione di `target/release/thock`, `pnpm bench:chat:native`, tempo dello scan della history su una home reale e tempo di avvio a freddo.
- **NIGHTLY**: `trim-paths = "all"` toglie i percorsi assoluti dal binario. Serve alla privacy più che alle prestazioni.
- **PGO** (voce 26): fattibile con `cargo pgo build` → eseguire uno scenario tipico → `cargo pgo optimize`. Thock passa gran parte del tempo in I/O, nei processi figli e in WebKit, quindi il beneficio sarebbe limitato a serde e allo scan. Priorità bassa.
- Il contenuto più grande del binario è `dist` (23 MB prima di brotli), quindi la voce 19 conta più della scelta tra `z` e `s`.

---

## 5. Frontend

### 5.1 Build

- **TypeScript 7** (voce 6): `"typescript": "^7"` in root e in `apps/desktop`. Il tsconfig (`moduleResolution: "bundler"`, `paths` relativi, nessun `baseUrl`) rispetta già i nuovi default. Prima di passare va controllato che `dependency-cruiser` funzioni con TS 7. Microsoft documenta come tenere TS 6 accanto alla 7 con alias npm, se serve ([TS 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)).
- **Vite 8 e Rolldown** (voce 7): richiede Node 20.19+ o 22.12+. Le opzioni Rollup ed esbuild vengono convertite in automatico. `@tailwindcss/vite` 4 è un plugin standard. Il percorso consigliato: aggiornare plugin-react a v6 insieme a Vite 8 e portare vitest a una versione che supporta Vite 8. In caso di problemi, passare prima da `rolldown-vite` su Vite 7 per isolarli ([Vite 8](https://vite.dev/blog/announcing-vite8)).
- **Configurazione** (voci 18 e 24):
  ```ts
  export default defineConfig(() => ({
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
    clearScreen: false,
    envPrefix: ["VITE_", "TAURI_ENV_"],
    server: {
      port: 1420,
      strictPort: true,
      watch: { ignored: ["**/src-tauri/**"] },
      warmup: { clientFiles: ["./src/bootstrap.tsx", "./src/App.tsx"] },
    },
    build: {
      reportCompressedSize: false,
      minify: !process.env.TAURI_ENV_DEBUG,
      sourcemap: !!process.env.TAURI_ENV_DEBUG,
    },
  }));
  ```
  `build.target` non va toccato: i polyfill in `engine-compat` indicano che serve anche per WebView più vecchie (macOS).
- **Tailwind v4**: già sulla strada veloce (`@tailwindcss/vite`, `@source` espliciti). Si può togliere `@tailwindcss/postcss` dalle devDependencies, perché non esiste un `postcss.config`. `@source "../../../../packages"` scansiona tutti i pacchetti: Tailwind ignora già `node_modules` e i file in `.gitignore`.

### 5.2 Rendering React

Il repo ha già `react-scan`, `bench:chat`, `bench:chat-stream`, la virtualizzazione (`@tanstack/react-virtual`) e zustand. Le leve che restano:
- **React Compiler** (voce 25): con plugin-react 6.1, `react({ compiler: true })` (Oxc, sperimentale). Con React 18 servono `react-compiler-runtime` e `target: '18'` ([React Compiler: target](https://react.dev/reference/react-compiler/target)). React consiglia di adottarlo per gradi e di lasciare intatte le memoizzazioni esistenti. Va verificato con `bench:chat` e con le invarianti di AGENTS.md sullo streaming.
- **Code splitting**: §3.6.

---

## 6. Ordine di lavoro suggerito

1. Misure di base: `cargo build --timings` (pulito e incrementale sul crate app), tempo di `pnpm build` e tempo di avvio (con `Instant` nei log).
2. Voci 1, 2, 18, 22 e 23, che sono quasi gratis.
3. Voce 3 (script dei test) e voce 10 (un solo binario di test).
4. Voci 5, 8 e 9 (avvio e reattività), misurando ciascuna.
5. Voci 6 e 7 (TS 7, Vite 8) in un ramo dedicato.
6. Voci nightly (4 e 13) come esperimento locale con un `--config` separato, senza cambiare il toolchain condiviso.
7. Voci 16, 19 e 20 (release), con misure di dimensione e velocità.
