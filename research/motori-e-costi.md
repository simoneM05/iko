# Come si parla con ogni AI e cosa dichiara su uso e costi

Ricerca per la issue #2. Data: 13 dicembre 2026. Solo fatti e implicazioni, nessuna decisione.

Fonti: documentazione ufficiale e codice sorgente ufficiale, più il codice di questa base (fork di desktop-cc-gui).
Codex, Ollama e Rust non sono installati su questa macchina: per loro ho letto solo la documentazione e il sorgente, senza provarli.
Claude Code 2.1.346 è installato. Ho letto il suo `claude --help` e non ho rifatto la prova già fatta su `stream-json`.

**Verifica delle fonti** (`~/giuria-ui/verifica.py`): ho citato 29 fonti esterne. 28 sono **confermate**. 1 non lo è: [22] risulta "pagina vera, dato assente".
Il verificatore cerca numeri e parole con l'iniziale maiuscola, e quel file contiene solo costanti come `SESSIONS_SUBDIR`.
Ho controllato il file a mano con `gh api`: le costanti ci sono. L'elenco delle fonti è in fondo.

---

## Cosa c'è già nella base

Tutti i percorsi sono relativi a `src-tauri/src/`. La base non usa SDK ufficiali: avvia le CLI come processi figli con `tokio::process`.
Legge e scrive JSON riga per riga e non ha un crate per l'ACP: le parti ACP sono scritte a mano.
Tra le dipendenze ci sono già `reqwest` (con la feature `stream`), `rusqlite`, `tokio`, `zstd` e `axum`.

| Cosa | Dove | Come lo fa |
|---|---|---|
| Elenco dei motori | `engine/mod.rs` (righe ~329-340) | Un'implementazione per motore: claude, codex, kimi, minimax, codebuddy, grok, pi, omp, dsh, agy, opencode, qoder. Nessun motore parla direttamente con le API HTTP di Anthropic, OpenAI o Ollama. |
| Claude Code | `engine/claude.rs` | Lancia `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompt-tool stdio`. Per continuare usa `--resume <session_id>`. Ogni invio avvia un processo nuovo. |
| Claude senza strumenti | `engine/claude.rs`, `supports_no_tools` | Esiste già una modalità "zero strumenti": `--tools "" --strict-mcp-config --permission-mode default --no-session-persistence`. Oggi serve solo per le traduzioni dei plugin e non salva la sessione. |
| Claude in sola lettura | `engine/claude.rs` | `--permission-mode plan` più `--allowedTools` e `--disallowedTools Bash Edit Write NotebookEdit Task`. |
| Uso e costo di Claude | `engine/claude.rs` (`attach_reported_context_window`, ~riga 707) | Legge `usage` e da `modelUsage` prende la dimensione della finestra di contesto. **Non legge `total_cost_usd`. Non legge `rate_limit_event`** (nessun file della base contiene queste stringhe). |
| Codex, modo exec | `engine/codex.rs` | `codex exec --json`, poi `codex exec resume <id> --json`. Mentre il turno è in corso il flusso exec non porta dati d'uso, quindi `engine/codex_usage.rs` li legge in diretta dal file di log `$CODEX_HOME/sessions/<a>/<m>/<g>/rollout-<ts>-<thread_id>.jsonl`. |
| Codex, modo app-server | `engine/codex_app.rs` | `codex app-server` (JSON-RPC su stdio). Riceve l'uso da `thread/tokenUsage/updated`. È l'unica via per le domande all'utente a metà turno. |
| Codex in sola lettura | `engine/codex_read_only.rs` | `sandbox_mode="read-only"` e `approval_policy="never"`, più circa 30 funzioni disattivate (`apps`, `plugins`, `hooks`, `memories`, `computer_use`...). `shell_tool` **non** è tra queste: Codex può ancora lanciare comandi, ma dentro la sandbox in sola lettura. `supports_no_tools` vale `false` per Codex. |
| ACP già usato | `engine/grok_acp.rs`, `engine/kimi_acp.rs`, `engine/minimax_acp.rs`, `engine/omp_acp.rs` | Ciclo di vita ACP scritto a mano, usato per grok, kimi, minimax e omp. |
| Limiti dell'abbonamento | `usage_limits.rs`, `usage_limits/claude.rs`, `usage_limits/codex.rs`, `usage_limits/credentials.rs`, `usage_limits/consent.rs` | Legge il login delle CLI: `~/.claude/.credentials.json` (su macOS il Portachiavi) e `~/.codex/auth.json`. Poi interroga `https://api.anthropic.com/api/oauth/usage` (finestre `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`) e `https://chatgpt.com/backend-api/wham/usage`. Prima di leggere le credenziali chiede il consenso, tiene una cache di 60 s e rallenta i tentativi se riceve 429 o 503. **Non ho trovato questi due endpoint nella documentazione ufficiale che ho letto.** |
| Statistiche e costi | `usage_stats/` (`mod.rs`, `pricing.rs`, `sources.rs`, `parsers/claude.rs`, `parsers/codex.rs`, `parsers/pi.rs`) | Rilegge i log delle CLI, li indicizza in `<app home>/usage-stats.db` e li prezza con la tabella pubblica di LiteLLM: una copia inclusa nell'app più un aggiornamento opzionale scaricato. Un modello sconosciuto resta senza prezzo. |
| Cronologia | `history/` (`discovery.rs`, `scanner.rs`, `reader.rs`, `claude_sessions.rs`), `db.rs` (tabella `sessions`) | La cronologia **resta nei file delle CLI**. La base tiene in SQLite solo un indice (`engine`, `session_id`, `file_path`, titolo, anteprima, pin) e alcuni segni propri, come gli archivi. |
| Chiamata HTTP diretta | `memory/review.rs` (~righe 389-430) | Una sola chiamata HTTP verso un canale compatibile con OpenAI (`/v1/chat/completions`) o Anthropic (`/v1/messages`), usata per rivedere la memoria. Non è un motore di chat. |

**Cosa manca nella base:** un motore di chat via API diretta (Anthropic, OpenAI), un motore Ollama, e l'uso di `total_cost_usd` e `rate_limit_event` che `claude -p` emette già.

---

## 1. API Anthropic (Messages API)

- **Mandare e ricevere a pezzi:** `POST /v1/messages` con `"stream": true`. La risposta arriva come server-sent events: `message_start`, `content_block_start`, `content_block_delta` (testo), `content_block_stop`, uno o più `message_delta`, `message_stop`. Arrivano anche eventi `ping` ed `error` [8].
- **Continuare una conversazione:** l'API è "stateless": ogni richiesta rimanda tutta la storia nell'array `messages` [9]. La stessa pagina cita i "message threads", in beta, che tengono la conversazione sul server per poco tempo. Bisogna aspettarsi che un thread scada 5 minuti dopo l'ultima risposta salvata, e comunque entro 1 ora. Anche con i thread, la documentazione dice che l'applicazione deve tenere tutta la conversazione [9].
- **Strumenti:** l'API usa strumenti solo se la richiesta li dichiara. Senza `tools` è solo conversazione.
- **Token, costo, limiti:** `usage` contiene `input_tokens` e `output_tokens`, e se c'è la cache anche `cache_creation_input_tokens` e `cache_read_input_tokens`. In streaming i conteggi di `message_delta` sono cumulativi [8]. **La risposta non contiene costi in dollari**: il costo va calcolato con una tabella dei prezzi. Le intestazioni `anthropic-ratelimit-*` (`requests`, `tokens`, `input-tokens`, `output-tokens`, con `-limit`, `-remaining` e `-reset` in RFC 3339) riportano i limiti di velocità. Esistono anche tetti di spesa mensili per tier: Start 500 USD, Build 1.000 USD, Scale 200.000 USD. Quando si raggiunge il tetto, l'API risponde 429 con `enforced_spend_limit_reached` [10].
- **Dove salva:** l'API non salva conversazioni. Le salva l'applicazione.
- **Rust/Tauri:** non c'è un SDK ufficiale in Rust: i linguaggi ufficiali sono Python, TypeScript, C#, Go, Java, PHP e Ruby [11]. Si può usare `reqwest` con lo streaming, già presente nella base, e leggere gli SSE a mano. Su crates.io esistono client non ufficiali, per esempio `misanthropic` (1.0.0-alpha.27, autore privato).

## 2. API OpenAI

- **Mandare e ricevere a pezzi:** Responses API, `POST /v1/responses` con `stream: true`. Gli eventi principali sono `response.created`, `response.output_text.delta`, `response.completed` ed `error` [12].
- **Continuare una conversazione:** ci sono tre modi [13]. (a) Rimandare a mano tutta la storia. (b) Passare `previous_response_id`, che non si può usare insieme a `conversation` [15]. (c) Usare la Conversations API, un oggetto persistente con un suo id. Le risposte vengono salvate sul server per impostazione predefinita, per 30 giorni; `store: false` lo disattiva. Gli elementi di una conversation non hanno il limite dei 30 giorni [13].
- **Strumenti:** solo quelli dichiarati in `tools`. Senza, è solo conversazione.
- **Token, costo, limiti:** `usage` contiene `input_tokens`, `input_tokens_details.cached_tokens`, `output_tokens`, `output_tokens_details.reasoning_tokens` e `total_tokens` [15]. **Nessun costo in dollari.** Le intestazioni `x-ratelimit-limit|remaining|reset-requests|tokens` (e `-project-tokens`) riportano i limiti [14].
- **Dove salva:** sui server OpenAI, se `store` è attivo o se si usano le conversations. Altrimenti lo fa l'applicazione.
- **Rust/Tauri:** non ho trovato un crate ufficiale. `async-openai` (0.43.0) esiste ma non è di OpenAI. In alternativa basta `reqwest` con SSE.

## 3. Ollama (modelli locali)

- **Mandare e ricevere a pezzi:** `POST http://localhost:11434/api/chat`. `stream` è attivo per impostazione predefinita e la risposta arriva come NDJSON (`application/x-ndjson`), un oggetto JSON per riga. L'ultimo ha `done: true` [16][17].
- **Continuare una conversazione:** si rimanda la storia nel campo `messages` [16].
- **Strumenti:** solo se la richiesta li passa.
- **Token, costo, limiti:** l'ultimo pezzo contiene `prompt_eval_count` (token in ingresso), `eval_count` (token generati), `total_duration` ed `eval_duration` in nanosecondi [16]. Il costo è zero in denaro perché il modello gira sulla macchina dell'utente. Ollama ha anche modelli "cloud", che girano sui server di Ollama, ma la pagina che ho letto non dice come ne vengano riportati i limiti.
- **Compatibilità:** espone anche `/v1/chat/completions` e `/v1/responses` (solo senza stato) in formato OpenAI. `stream_options.include_usage` è disponibile per chat/completions [18].
- **Dove salva:** l'API non salva conversazioni.
- **Rust/Tauri:** `reqwest` basta. `ollama-rs` (0.3.7) è un crate non ufficiale.

## 4. Claude Code da riga di comando (abbonamento o chiave API)

- **Mandare e ricevere a pezzi:** `claude -p --output-format stream-json --verbose --include-partial-messages` (già verificato). Il testo arriva come `stream_event` con `delta.type == "text_delta"` e il turno si chiude con un evento `result` [1].
  Con `--input-format stream-json` si possono mandare più messaggi sullo stesso processo, e la base lo fa già.
- **Continuare una conversazione:** `--resume <session-id>` funziona da qualunque cartella, perché la CLI cerca la sessione in tutti i progetti della macchina. Accetta anche il percorso del file `.jsonl` [1][2]. Ci sono anche `--continue`, `--fork-session` e `--session-id <uuid>`, quest'ultimo per scegliere l'id in anticipo (`claude --help`). Alla ripresa vanno ripassati i flag `--tools`, `--allowedTools` e `--disallowedTools`, perché non vengono salvati [2].
- **Togliere gli strumenti:** `--tools ""` toglie tutti gli strumenti predefiniti (`claude --help`). `--strict-mcp-config` senza `--mcp-config` esclude i server MCP, ed è quello che fa la base. `--bare` salta hook, skill, MCP e CLAUDE.md, ma accetta solo una chiave API, non il login dell'abbonamento [1].
- **Token, costo, limiti:** `result` contiene `total_cost_usd`, `usage` e `modelUsage` (per modello: token, `costUSD`, `contextWindow`). Questi costi sono **stime calcolate dal client** con una tabella dei prezzi inclusa nella CLI, e possono differire dalla fattura [5].
  Riprendendo una sessione, il totale comprende la spesa precedente (da v2.1.277), quindi va letto l'ultimo valore senza sommare [5]. In ogni turno, `usage` esclude i subagenti; `total_cost_usd` e `modelUsage` li includono [5].
  `rate_limit_event` porta `status` (`allowed`, `allowed_warning`, `rejected`), `resetsAt`, `utilization` e `rateLimitType` (`five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `overage`) [6]. I dati delle finestre dell'abbonamento esistono solo per chi ha Pro, Max o Ultra [7].
- **Dove salva:** `~/.claude/projects/<cartella-codificata>/<session-id>.jsonl`, una riga JSON per evento. Il formato è "interno" e può cambiare a ogni versione. I file vengono cancellati dopo 30 giorni, modificabili con `cleanupPeriodDays`. `--no-session-persistence` non salva niente; `CLAUDE_CONFIG_DIR` sposta la cartella [2]. Le sessioni create con `-p` non compaiono nel selettore interattivo, ma si riprendono per id [2].
- **Agent SDK:** esiste solo per Python e TypeScript. Dietro le quinte avvia la stessa CLI come processo figlio. Per gli altri linguaggi la documentazione dice di usare la CLI con `-p` [3].
  La stessa pagina dice: *"Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK"* [3]. Riguarda direttamente l'uso dell'abbonamento dentro un'app di terzi.
  L'SDK offre `persistSession: false` (solo TypeScript), `listSessions()` e `getSessionMessages()` per leggere le sessioni [4].
- **Rust/Tauri:** non esiste un SDK ufficiale in Rust. Il crate `claude-agent-sdk` su crates.io indica come repository `anthropics/claude-agent-sdk-rust`, che risponde 404: non è ufficiale. La via è un processo figlio (`tokio::process`, come fa la base, oppure il plugin Shell di Tauri [29]) che legge lo stdout riga per riga.

## 5. Codex da riga di comando (abbonamento ChatGPT o chiave API)

- **Mandare e ricevere a pezzi:** ci sono due vie.
  (a) `codex exec --json` emette `thread.started`, `turn.started`, `item.*`, `turn.completed`, `turn.failed` ed `error` [19].
  (b) `codex app-server` usa JSON-RPC 2.0 su stdio, un messaggio JSON per riga. Si chiamano `thread/start` e `turn/start`, e il testo arriva in `item/agentMessage/delta` fino a `turn/completed`; `turn/interrupt` interrompe il turno. Lo schema si genera con `codex app-server generate-ts` o `generate-json-schema`, e vale per la versione installata [20].
- **Continuare una conversazione:** `codex exec resume <SESSION_ID>` oppure `--last` [19]. Nell'app-server: `thread/resume`, `thread/fork`, `thread/list` e `thread/read` [20].
- **Togliere gli strumenti:** `codex exec` gira in una sandbox in sola lettura per impostazione predefinita [19]. Nell'app-server la sandbox si sceglie per thread o per turno (`sandbox`, `sandboxPolicy` `readOnly`, `approvalPolicy`) [20]. Nella configurazione c'è `features.shell_tool`, che attiva gli strumenti che eseguono comandi ed è acceso di base [21]. Non ho trovato un equivalente documentato di `--tools ""`: la sola lettura limita cosa possono fare i comandi, ma non toglie gli strumenti.
- **Token, costo, limiti:** `turn.completed` contiene `usage` con `input_tokens`, `cached_input_tokens`, `output_tokens` e `reasoning_output_tokens` [19]. L'app-server invia `thread/tokenUsage/updated` [20]. **Nessun costo in dollari** in nessuna delle due vie.
  Per l'abbonamento, l'app-server offre `account/rateLimits/read` e la notifica `account/rateLimits/updated`. Le finestre `primary` e `secondary` contengono `usedPercent`, `windowDurationMins` e `resetsAt`, divise per `limitId` [20]. C'è anche `account/usage/read`, che restituisce riepiloghi giornalieri dei token [20].
- **Dove salva:** `$CODEX_HOME/sessions/AAAA/MM/GG/rollout-<timestamp>-<thread_id>.jsonl`, con `CODEX_HOME` predefinito `~/.codex`, e i thread archiviati in `archived_sessions/` [22][23]. La base legge anche le versioni compresse `.jsonl.zst` (`history/discovery.rs`). Il formato delle righe non è documentato come stabile. `--ephemeral` non salva il file [19].
- **Rust/Tauri:** Codex è scritto in Rust e il sorgente ufficiale contiene il crate `codex-app-server-protocol` (`codex-rs/app-server-protocol`, Apache-2.0). Però la copia pubblicata su crates.io con quel nome appartiene a un altro utente (`namastex888`) e punta a un fork, quindi non è ufficiale. La via pratica è un processo figlio con JSON per riga, come fa la base.

## 6. Agent Client Protocol (ACP)

- **Cos'è:** JSON-RPC 2.0. Il programma che mostra la chat (client) avvia l'agente come processo figlio. I metodi sono `initialize`, `session/new`, `session/load` (se l'agente lo supporta), `session/prompt` e `session/cancel`, con le notifiche `session/update` per i pezzi di risposta [24].
- **Strumenti:** file e terminale passano dal client (`fs/read_text_file`, `fs/write_text_file`, `terminal/*`), e solo se il client li dichiara come capacità [24]. Un client che non li dichiara non dà all'agente file né terminale tramite ACP. Gli strumenti interni dell'agente, però, dipendono dall'agente stesso.
- **Uso e costo:** lo schema ha `usage_update`, con `used` e `size` (token nel contesto e finestra totale), e un `cost` facoltativo (`amount`, `currency`) cumulativo per sessione [25]. **Non ci sono campi per le finestre dell'abbonamento** (5 ore, 7 giorni).
- **Chi lo parla:** Claude tramite l'adattatore `claude-agent-acp` (repo `agentclientprotocol/claude-agent-acp`, che usa l'Agent SDK); Codex tramite l'adattatore `codex-acp`; Gemini CLI direttamente con `gemini --acp`; e altri come OpenCode, Copilot CLI e Kimi [26]. **Ollama non c'è** [26]. Le API dirette non sono agenti ACP.
- **Rust:** c'è un crate ufficiale, `agent-client-protocol` (repo `agentclientprotocol/rust-sdk`, versione 5.9.0) [27][28].
- **Copertura:** un'interfaccia sola coprirebbe Claude Code e Codex (tramite adattatori Node o Rust da installare) e altre CLI, ma non le API dirette né Ollama. In più si perderebbero i dati sui limiti dell'abbonamento, che ACP non trasporta.

---

## Tabella riassuntiva

| Fonte | A pezzi | Continuare | Togliere strumenti | Token | Costo $ | Limiti abbonamento | Dove salva | Rust/Tauri |
|---|---|---|---|---|---|---|---|---|
| API Anthropic | SSE, `stream: true` | rimandare la storia (thread in beta, brevi) | basta non passare `tools` | `usage` (cumulativo in streaming) | no, da calcolare | no (solo intestazioni di velocità e tetto di spesa) | nulla (lo fa l'app) | `reqwest` + SSE; nessun SDK ufficiale |
| API OpenAI | SSE, `stream: true` | storia, `previous_response_id` o Conversations | basta non passare `tools` | `usage` con cache e ragionamento | no, da calcolare | no (solo intestazioni di velocità) | server OpenAI se `store` (30 gg) o conversation | `reqwest` + SSE; `async-openai` non ufficiale |
| Ollama | NDJSON, predefinito | rimandare la storia | basta non passare `tools` | `prompt_eval_count`, `eval_count` | 0 in locale | non dichiarati (cloud: non trovato) | nulla | `reqwest`; `ollama-rs` non ufficiale |
| Claude Code CLI | `stream-json` + parziali | `--resume <id>` | `--tools ""` | `usage`, `modelUsage` | sì, stima del client | sì, `rate_limit_event` (5h, 7gg...) | `~/.claude/projects/.../<id>.jsonl`, 30 gg | processo figlio; nessun SDK Rust ufficiale |
| Codex CLI | `exec --json` o app-server | `exec resume <id>` o `thread/resume` | solo sandbox in sola lettura | `usage` / `tokenUsage` | no | sì, `account/rateLimits/*` (app-server) | `~/.codex/sessions/AAAA/MM/GG/rollout-*.jsonl` | processo figlio; crate del protocollo solo nel sorgente |
| ACP (per CLI) | `session/update` | `session/load` se supportato | il client non dà fs/terminale | `usage_update` (contesto) | facoltativo, `cost` | no | dipende dall'agente | crate ufficiale `agent-client-protocol` |

---

## Cosa cambia per le decisioni

### Una AI per conversazione o cambio a metà

- Per le **API dirette e Ollama** la conversazione è un array di messaggi tenuto dall'app. Passare da una all'altra a metà vuol dire rimandare la stessa storia a un'altra API, con piccole conversioni di formato tra Anthropic, OpenAI e Ollama. Tecnicamente è la strada più facile per cambiare a metà.
- Per **Claude Code e Codex** la conversazione vive dentro la CLI, legata al suo id (`--resume`, `thread/resume`). Un'altra AI non può riprendere quell'id. Per cambiare a metà bisognerebbe leggere il file JSONL di una CLI e consegnare il testo all'altra come nuovo prompt. Quei file hanno un formato "interno" che cambia tra versioni [2], e l'altra CLI aprirebbe comunque una sessione nuova.
- La base oggi lega ogni sessione a un motore: la chiave della tabella `sessions` è `(engine, session_id)`.
- Con ACP si avrebbe un solo modo di parlare con le CLI, ma non con le API dirette né con Ollama. Il cambio a metà resterebbe comunque un passaggio di testo.

### Dove vive la cronologia

- **API dirette e Ollama:** non salvano niente, quindi la cronologia deve tenerla l'app. Unica eccezione: OpenAI con `store` attivo o con conversations, che tiene una copia sui suoi server, per 30 giorni nel primo caso.
- **Claude Code e Codex:** salvano già da soli in JSONL, nelle proprie cartelle. Claude li cancella dopo 30 giorni se non si cambia `cleanupPeriodDays`, e in entrambi i casi il formato non è garantito stabile.
  La base oggi lascia la cronologia in quei file e tiene solo un indice in SQLite (`db.rs`, `history/`). Se l'app volesse una cronologia sua, dovrebbe copiare il testo man mano che arriva dal flusso. Esistono anche le opzioni per non far salvare la CLI: `--no-session-persistence` e `--ephemeral`. Con queste, però, `--resume` non funziona più.
- Avere due posti (l'app per API e Ollama, le CLI per gli abbonamenti) significa due formati e due politiche di cancellazione.

### Cosa può mostrare il contatore dei costi

- **Token:** tutte e sei le fonti li riportano, con nomi di campo diversi.
- **Dollari:**
  - Solo Claude Code dà un valore pronto (`total_cost_usd`, `costUSD`), ed è una stima [5].
  - Per le API Anthropic e OpenAI va calcolato con una tabella dei prezzi. La base ne ha già una, presa da LiteLLM (`usage_stats/pricing.rs`), che non dà prezzo ai modelli sconosciuti.
  - Codex non dà dollari: per chi usa una chiave API va calcolato allo stesso modo.
  - Per Ollama in locale il costo in denaro è zero.
  - ACP può portare un `cost` facoltativo.
- **Limiti dell'abbonamento:**
  - Claude Code li manda nel flusso (`rate_limit_event`: utilizzo e reset per finestra). Questo permette di aggiornare il contatore a ogni turno, senza interrogazioni periodiche.
  - Codex li dà tramite l'app-server (`account/rateLimits/read` più la notifica `updated`), non tramite `exec --json`.
  - Le API danno solo intestazioni di velocità e un tetto di spesa mensile, non finestre di utilizzo.
  - La base oggi legge invece le credenziali delle CLI e interroga due endpoint che non ho trovato nella documentazione ufficiale (`api.anthropic.com/api/oauth/usage`, `chatgpt.com/backend-api/wham/usage`), con consenso e cache.
- **Per l'abbonamento Claude il "costo" ha due significati:** quanto vale in dollari a prezzo di listino (la stima di `total_cost_usd`) e quanta parte della finestra di 5 ore o 7 giorni si è consumata (`utilization`). Il contatore potrebbe mostrare l'uno, l'altro o entrambi.
- **Vincolo da tenere presente:** la documentazione dell'Agent SDK dice che, senza approvazione, i prodotti di terzi non possono offrire il login claude.ai né i suoi limiti [3]. Questo tocca sia l'uso dell'abbonamento via CLI dentro crocevia, sia la lettura delle credenziali che fa la base.

---

## Fonti

Esito del verificatore: **28 confermate, 1 no** ([22], "pagina vera, dato assente", controllata a mano con `gh api`: contiene `SESSIONS_SUBDIR = "sessions"` e `ARCHIVED_SESSIONS_SUBDIR = "archived_sessions"`).

1. Claude Code, uso programmatico (`-p`): https://code.claude.com/docs/en/headless
2. Claude Code, gestione sessioni: https://code.claude.com/docs/en/sessions
3. Agent SDK, panoramica: https://code.claude.com/docs/en/agent-sdk/overview
4. Agent SDK, sessioni: https://code.claude.com/docs/en/agent-sdk/sessions
5. Agent SDK, costi e uso: https://code.claude.com/docs/en/agent-sdk/cost-tracking
6. Agent SDK Python, `RateLimitInfo`: https://code.claude.com/docs/en/agent-sdk/python
7. Claude Code, status line (`rate_limits`): https://code.claude.com/docs/en/statusline
8. Anthropic, streaming: https://platform.claude.com/docs/en/build-with-claude/streaming
9. Anthropic, Messages API: https://platform.claude.com/docs/en/build-with-claude/working-with-messages
10. Anthropic, rate limits: https://platform.claude.com/docs/en/api/rate-limits
11. Anthropic, SDK ufficiali: https://platform.claude.com/docs/en/cli-sdks-libraries/overview
12. OpenAI, streaming: https://developers.openai.com/api/docs/guides/streaming-responses
13. OpenAI, stato della conversazione: https://developers.openai.com/api/docs/guides/conversation-state
14. OpenAI, rate limits: https://developers.openai.com/api/docs/guides/rate-limits
15. OpenAI, riferimento `responses.create`: https://developers.openai.com/api/reference/resources/responses/methods/create
16. Ollama, `/api/chat`: https://docs.ollama.com/api/chat
17. Ollama, streaming: https://docs.ollama.com/api/streaming
18. Ollama, compatibilità OpenAI: https://docs.ollama.com/api/openai-compatibility
19. Codex, modalità non interattiva: https://learn.chatgpt.com/docs/non-interactive-mode
20. Codex, app-server: https://learn.chatgpt.com/docs/app-server
21. Codex, riferimento configurazione: https://developers.openai.com/codex/config-reference
22. Codex, sorgente `rollout/src/lib.rs`: https://raw.githubusercontent.com/openai/codex/main/codex-rs/rollout/src/lib.rs
23. Codex, sorgente `rollout_file_name.rs`: https://raw.githubusercontent.com/openai/codex/main/codex-rs/rollout/src/rollout_file_name.rs
24. ACP, panoramica del protocollo: https://agentclientprotocol.com/protocol/overview
25. ACP, schema: https://agentclientprotocol.com/protocol/schema
26. ACP, agenti supportati: https://agentclientprotocol.com/get-started/agents
27. ACP, SDK Rust: https://github.com/agentclientprotocol/rust-sdk
28. ACP, documentazione del crate: https://docs.rs/agent-client-protocol/latest/agent_client_protocol/
29. Tauri, plugin Shell: https://v2.tauri.app/plugin/shell/

Altri dati controllati senza citarli come fonte: i proprietari dei crate su crates.io (API `crates.io/api/v1/crates/<nome>/owners`) e l'esistenza dei repo GitHub (`gh api repos/...`).
