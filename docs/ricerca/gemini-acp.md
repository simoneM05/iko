# Gemini CLI tramite ACP (biglietto #21)

Ricerca del 2026-12-14 sul ramo `dev`. Domanda: cosa trasporta `gemini --acp` (testo, permessi, costi, limiti), come fa il login, cosa dicono i termini di Google per un'app di terzi, e cosa serve al codice ACP di Thock.

Fonti: il repository ufficiale `google-gemini/gemini-cli` (documentazione in `docs/` e sorgente di `packages/cli/src/acp/`, ramo `main`, ultima release v0.73.0 del 2026-12-08) e docs.rs. Il codice di Thock è stato letto senza compilare niente. **Gemini CLI non è installato su questo PC**, quindi i fatti vengono dal sorgente e dalla documentazione, non da una prova dal vivo.

**Verifica delle fonti** (`~/giuria-ui/verifica.py`): 12 fonti controllate, **10 confermate**, **2 "pagina vera, dato assente"** (`acpSession.ts` e `authentication.mdx`: i file esistono; le righe citate sono state lette a mano nel sorgente scaricato). Nessuna inesistente. "Confermata" vuol dire che la pagina contiene il dato, non che l'interpretazione sia giusta.

---

## 1. Risposta breve

- **Si può fare, ed è la strada consentita.** `gemini --acp` è un modo ufficiale della CLI, pensato per IDE e strumenti. Thock lancia la CLI ufficiale con il login dell'utente, come per Claude (decisione #12). Google vieta solo di **usare direttamente** i servizi dietro la CLI con software di terzi, per esempio riusando le credenziali OAuth della CLI.
- **Trasporta**: testo e ragionamento a pezzi, chiamate agli strumenti, richieste di permesso, token per turno e per modello, riempimento della finestra di contesto. **Non trasporta**: costo in dollari e quota residua dell'abbonamento.
- **Login**: tre metodi annunciati in `initialize` (account Google, chiave Gemini API, Vertex AI) più un gateway. Il driver di Thock oggi non chiama mai `authenticate`. Basta che l'utente abbia già fatto il login una volta con `gemini` nel terminale, oppure che Thock passi `GEMINI_API_KEY` nell'ambiente.
- **Per Thock**: un dialetto nuovo sul driver ACP esistente, come Kimi. Serve `session/load` al posto di `session/resume`, una modalità di sola lettura (prima versione: niente azioni) e la lettura dell'evento `usage_update`. Non serve passare al crate `agent-client-protocol`.

## 2. Come si avvia

- Flag attuale: `--acp` ("Starts the agent in ACP mode"). `--experimental-acp` esiste ancora ma è segnato come deprecato: "use --acp instead" ([config.ts](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/packages/cli/src/config/config.ts)). La pagina `cli-reference.md` è ancora indietro e cita solo `--experimental-acp`. Fa fede il sorgente.
- La comunicazione è JSON-RPC 2.0 su stdio, ndjson ([acp-mode.md](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/acp-mode.md)). È lo stesso trasporto che `crates/thock-acp` già parla.
- Altri flag utili, dallo stesso `config.ts`:
  - `--model/-m`;
  - `--approval-mode` con le scelte `default`, `auto_edit`, `yolo`, `plan`;
  - `--skip-trust` (fidarsi della cartella per questa sessione).
- Debug: `gemini --acp --debug`, oppure telemetria su file con `GEMINI_TELEMETRY_ENABLED=true`, `GEMINI_TELEMETRY_TARGET=local` e `GEMINI_TELEMETRY_OUTFILE=…` ([acp-mode.md](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/acp-mode.md)).
- Installazione (non fatta): `npm install -g @google/gemini-cli`.

## 3. Cosa trasporta

Dal sorgente `acpRpcDispatcher.ts` ([link](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/packages/cli/src/acp/acpRpcDispatcher.ts)) e `acpSession.ts` ([link](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/packages/cli/src/acp/acpSession.ts)).

**Risposta a `initialize`**:
- `agentInfo`: `{name: "gemini-cli", title: "Gemini CLI", version}`;
- `agentCapabilities`:
  - `loadSession: true`;
  - `sessionCapabilities.close`;
  - `promptCapabilities`: `image`, `audio`, `embeddedContext` (tutti veri);
  - `mcpCapabilities`: `http`, `sse`.

**Metodi**:
- `authenticate`;
- `session/new`, `session/load` (non c'è `session/resume`), `session/prompt`, `session/cancel`;
- `session/set_mode`;
- `unstable_setSessionModel` (cambio di modello), `unstable_closeSession`.

**Notifiche `session/update`**:
- `agent_message_chunk` e `agent_thought_chunk`: testo e ragionamento a pezzi. Nei tentativi ripetuti arrivano con `_meta: {retry: true, reset: true}`, che vuol dire "butta il testo parziale";
- `user_message_chunk`: nel replay di `session/load`;
- `tool_call` e `tool_call_update`;
- `available_commands_update`: comandi `/memory`, `/init` e altri;
- **`usage_update`** con `used` (token di input + output del turno) e `size` (finestra di contesto del modello).

**Permessi**: `session/request_permission`, dalla CLI al client. Per gli strumenti MCP la richiesta porta `toolCall._meta['gemini-cli'].mcp` con `server_name` e `tool_name`.

**File**: se il client dichiara `fs` in `clientCapabilities`, la CLI legge e scrive i file passando dal client (proxy del file system).

**Modalità** (`acpUtils.ts`, [link](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/packages/cli/src/acp/acpUtils.ts)):

| id | Effetto |
|---|---|
| `default` | chiede l'approvazione |
| `autoEdit` | approva da solo le modifiche |
| `yolo` | approva tutto |
| `plan` | "Read-only mode", presente solo se la modalità piano è abilitata nelle impostazioni |

**Costi e limiti**: la risposta a `session/prompt` porta:

```json
{ "stopReason": "end_turn",
  "usage": { "inputTokens": 0, "outputTokens": 0, "cachedReadTokens": 0,
             "thoughtTokens": 0, "totalTokens": 0 },
  "_meta": { "quota": { "token_count": {"input_tokens": 0, "output_tokens": 0},
                        "model_usage": [ {"model": "…", "token_count": {…}} ] } } }
```

- **Nessun costo in dollari** e **nessuna quota residua**. Il costo va calcolato dai token con il listino, come per gli altri motori (decisione #2).
- I limiti giornalieri sono solo nella documentazione ([quota-and-pricing.md](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/resources/quota-and-pricing.md)):
  - account Google (Code Assist individuale): 1.000 richieste al giorno;
  - Google AI Pro: 1.500 richieste al giorno;
  - Google AI Ultra: 2.000 richieste al giorno;
  - chiave API gratuita: 250 richieste al giorno, solo modelli Flash.

  Thock potrebbe al massimo contare le richieste fatte da sé, non quelle fatte dal terminale.

## 4. Login

- `initialize` annuncia quattro `authMethods`, con gli id di `AuthType` ([contentGenerator.ts](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/packages/core/src/core/contentGenerator.ts)):

  | id | Metodo |
  |---|---|
  | `oauth-personal` | Log in with Google |
  | `gemini-api-key` | chiave Gemini API |
  | `vertex-ai` | Vertex AI |
  | `gateway` | gateway personalizzato |

- `authenticate {methodId, _meta: {"api-key": "…"}}` accetta la chiave direttamente nel messaggio, oppure `_meta.gateway` con `baseUrl` e `headers`. Salva poi il metodo scelto in `security.auth.selectedType`, nelle impostazioni utente di Gemini (`~/.gemini/settings.json`). Cambiando metodo cancella le credenziali in cache.
- **Senza `authenticate`**, `session/new` usa il metodo salvato in `~/.gemini/settings.json`. Se non c'è, usa `gemini-api-key` (o `gateway` se c'è `GOOGLE_GEMINI_BASE_URL`). Se il login manca risponde con l'errore JSON-RPC `-32000` e il messaggio "Authentication required." o "Gemini API key is missing or not configured." ([acpSessionManager.ts](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/packages/cli/src/acp/acpSessionManager.ts)).
- Per l'uso senza interfaccia la documentazione indica `GEMINI_API_KEY` nell'ambiente, oppure Vertex con `GOOGLE_CLOUD_PROJECT` ([authentication.mdx](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/get-started/authentication.mdx)).

**Per Thock**:
- **account Google**: l'utente fa il login una volta con `gemini` nel terminale. Thock non legge mai le credenziali OAuth, lancia la CLI e basta;
- **chiave API**: la chiave sta nel portachiavi (biglietto #38) e viene passata come `GEMINI_API_KEY` all'avvio del figlio, come per gli altri motori in `provider_files.rs`;
- sull'errore `-32000` Thock mostra "Fai il login con `gemini` nel terminale oppure inserisci una chiave API". Niente flusso OAuth dentro Thock.

## 5. Termini di Google

Da [tos-privacy.md](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/resources/tos-privacy.md):

- La CLI è Apache 2.0. Usandola per accedere ai servizi Google valgono i termini di quei servizi.
- **Il divieto**: "Directly accessing the services powering Gemini CLI (for example, the Gemini Code Assist service) using third-party software, tools, or services (for example, using OpenClaw with Gemini CLI OAuth) is a violation of applicable terms and policies", e può portare alla sospensione dell'account.
- Termini per metodo di login:
  - account Google: termini di Gemini Code Assist (individuale, oppure Google One per AI Pro e Ultra);
  - chiave API: Gemini API Terms, con versioni diverse per servizi gratuiti e a pagamento;
  - Vertex: termini di Google Cloud.

**Lettura per Thock**: lanciare il binario ufficiale in modalità ACP è l'uso previsto, lo stesso degli IDE (Zed, JetBrains). La documentazione ACP cita il registro degli agenti ACP, dove Gemini CLI è elencato. Vietato invece leggere `~/.gemini/oauth_creds.json` (o simili) e chiamare Code Assist con un client proprio. È lo stesso confine della decisione #12 per Claude.

Nota: con la chiave API gratuita i dati possono essere usati da Google per migliorare i prodotti (termini "Unpaid Services"). Va detto all'utente nelle impostazioni del motore.

## 6. Cosa serve nel codice di Thock

Stato attuale:
- `crates/thock-acp/src/qoder_session.rs` è il driver ACP scritto a mano, con `ACP_PROTOCOL_VERSION = 1`;
- `crates/thock-acp/src/dialect.rs` definisce il trait `AcpDialect`, con gli agganci `initialization`, `attach_session`, `usage` e `agent_request`. Kimi lo usa già (`crates/thock-engine-kimi/src/kimi_acp.rs`);
- Gemini compare solo in `thock-agents/skills_hub` (cartella `~/.gemini`), non tra i 13 `ENGINES` di `thock-settings/src/config.rs`.

Lavoro per un motore `gemini` (stima: M, mezza giornata o un giorno, più le prove con la CLI installata):

1. **Crate motore** `thock-engine-gemini`, sul modello di `thock-engine-kimi`. Va aggiunto a `ENGINES` e alla mappa delle variabili in `provider_files.rs` (`apiKey` → `GEMINI_API_KEY`). Comando: `gemini --acp [--model …] [--approval-mode …]`.
2. **`attach_session`**: `session/new` con `{cwd, mcpServers: []}` oppure `session/load` con `sessionId`, come fa già Kimi. Il driver generico usa `session/resume`, che Gemini non ha.
3. **Modalità**: il driver generico manda `session/set_mode` con `bypassPermissions`, che in Gemini non esiste. Per la prima versione ("solo conversare", mappa #1) va bene una di queste due strade:
   - `--approval-mode plan`, se la modalità piano è attiva;
   - `default` con un `agent_request` del dialetto che **rifiuta** le richieste di permesso (`reject_once`). Oggi `permission_auto_answer` sceglie sempre la prima opzione `allow*`, il contrario di quello che serve.

   Inoltre conviene non dichiarare `fs.writeTextFile` in `initialization()`.
4. **`usage`**: la risposta del prompt ha già `usage` nella forma che il driver legge (`result.get("usage")`). Il dialetto deve in più mappare `usage_update` (`used`/`size`) sul riempimento del contesto, e da `_meta.quota.model_usage` ricavare i token per modello, per calcolare il costo con il listino.
5. **Ripetizioni**: gestire `_meta.retry/reset` sui pezzi di messaggio, altrimenti il testo di un tentativo fallito resta nella risposta.
6. **Login**: sull'errore `-32000` in `session/new`, mostrare il messaggio del §4. In alternativa chiamare `authenticate` con il `methodId` scelto dall'utente nelle impostazioni.

**Crate ufficiale `agent-client-protocol`** (5.9.0 su [docs.rs](https://docs.rs/agent-client-protocol/latest/agent_client_protocol/), SDK per client e agenti, indipendente dal runtime): non serve per Gemini. Il driver scritto a mano copre già tutto quello che Gemini usa. Passare all'SDK è una decisione a parte, che riguarda tutti e cinque i motori ACP.

## 7. Da provare quando la CLI sarà installata

- Che `session/load` rimandi la cronologia con `user_message_chunk` e `agent_message_chunk`, e come si comporta con la cronologia salvata da Thock.
- Se `plan` è disponibile senza toccare le impostazioni di Gemini.
- Il messaggio esatto e il codice d'errore senza login, e se `oauth-personal` cerca di aprire il browser dentro la sessione ACP.
