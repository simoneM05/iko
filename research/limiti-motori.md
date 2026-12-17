# Quali motori dichiarano i propri limiti, e in che forma

Ricerca per la issue #94. Data: 17 dicembre 2026. Solo fatti e implicazioni, nessuna decisione.

**Domanda:** quali motori pilotati da Thock dichiarano i limiti del loro abbonamento o piano (finestre come 5 ore e 7 giorni, percentuale usata, momento del reset)? Con quale evento o comando, in che forma? Li mandano da soli o solo su richiesta? Thock li legge già?

**Metodo:** ho letto il sorgente ufficiale e la documentazione di ogni CLI: `raw.githubusercontent.com`, `gh api`, il pacchetto npm pubblicato quando il sorgente non è su GitHub, e le pagine di documentazione ufficiali. **Nessuna CLI è stata avviata** e nessun file di credenziali è stato letto. Il codice di Thock l'ho letto sul ramo `main` (commit `c8ea6ee`).

---

## Elenco dei motori

Il registro dei motori è `crates/thock-engine-host/src/engine/mod.rs` (righe ~88-103). Ci sono 13 id:

| id | Crate | CLI e trasporto usato da Thock |
|---|---|---|
| `claude` | `thock-engine-claude` | `claude -p` con `stream-json` |
| `codebuddy` | `thock-engine-claude` (`codebuddy.rs`) | `codebuddy` con `stream-json`, letto dal parser di Claude |
| `codex` | `thock-engine-codex` | `codex exec --json` oppure `codex app-server` |
| `kimi` | `thock-engine-kimi` | `kimi acp` |
| `minimax` | `thock-engine-minimax` | `mcode acp` (MiniMax Code CLI) |
| `grok` | `thock-engine-grok` | CLI `grok` di xAI, in ACP |
| `pi` | `thock-engine-pi` | `pi --print --mode json` |
| `omp` | `thock-engine-pi` | `omp --mode rpc-ui`, oppure `--mode acp` per i piani |
| `dsh` | `thock-engine-dsh` | host `dsh web` (DeepSeek Harness), RPC HTTP `/api/<namespace>/<method>` |
| `agy` | `thock-engine-agy` | Antigravity CLI di Google: `agy -p --output-format stream-json` |
| `opencode` | `thock-engine-opencode` | `opencode serve`, HTTP più SSE |
| `qoder`, `qoder-cn` | `thock-engine-qoder` | `qodercli --acp` / `qoderclicn --acp` |

**Gemini CLI** e **Qwen Code** non sono motori di Thock: nel registro non c'è nessun id `gemini` o `qwen`. Gemini lo copro comunque più sotto, perché la issue lo nomina ed esiste già la ricerca `docs/ricerca/gemini-acp.md`. Qwen Code non l'ho ricercato.

### Cosa legge già Thock

- `EngineEvent::RateLimits(Vec<RateLimitWindow>)` (`crates/thock-engine-api/src/events.rs:164`). La forma è normalizzata: `{id, usedPercent 0-100, resetsAt in secondi unix, status?}` (`crates/thock-engine-api/src/usage.rs:15-28`).
- Solo due motori producono questo evento:
  - Claude, da `rate_limit_event` (`claude.rs:729`, `rate_limit_windows`);
  - Codex, da `account/rateLimits/updated`, solo in modalità app-server (`codex_app.rs:496`, `rate_limit_windows` alla riga 1367). Thock **non** invia mai la richiesta `account/rateLimits/read`: sfrutta solo la notifica che arriva da sola.
- CodeBuddy passa dal parser di Claude (`codebuddy.rs:441`). Se emettesse `rate_limit_event`, Thock lo leggerebbe. Però non lo emette (vedi sotto).
- In più c'è `crates/thock-usage`, che legge il login di Claude o Codex (con consenso) e interroga gli endpoint web. Esiste solo per questi due.
- Ho cercato nel codice `x.ai/billing`, `_omp/usage`, `usageLimit` e `getBalance`: nessun risultato. Nessun altro motore viene interrogato.

---

## Tabella riassuntiva

"Spinto" vuol dire che la CLI lo manda da sola nel flusso. "Su richiesta" vuol dire che il client deve chiamare un metodo o lanciare un comando.

| Motore | Fonte dei limiti | Spinto o su richiesta | Forma | Thock lo legge? |
|---|---|---|---|---|
| Claude Code | evento `rate_limit_event` | spinto | `rate_limit_info.unifiedWindows.{five_hour,seven_day}`: `{utilization 0-1, resetsAt in s unix, status}` | **sì** |
| Codex | notifica `account/rateLimits/updated`, richiesta `account/rateLimits/read` (app-server) | entrambi | `rateLimits{limitId, primary, secondary:{usedPercent 0-100, windowDurationMins, resetsAt}}` | **sì**, solo la notifica e solo in app-server |
| Grok (xAI) | metodo di estensione ACP `x.ai/billing` | su richiesta | `config{creditUsagePercent 0-100, currentPeriod{type WEEKLY/MONTHLY, start, end RFC 3339}, prepaidBalance, onDemandCap/Used in centesimi USD, …}`, `subscriptionTier` | no |
| OMP (oh-my-pi) | metodo ACP `_omp/usage`; comando `omp usage --json`; in RPC `get_state.usageLimit` | su richiesta | `{reports: UsageReport[]}`: `limits[]{window{id "5h"/"7d", durationMs, resetsAt ms}, amount{usedFraction 0-1, unit…}, status}`, per provider | no |
| Antigravity (`agy`) | `agy usage --json` = `agy -p "/usage" --output-format json`; comando `/usage` in `agy acp` | su richiesta | righe per gruppo di modelli (finestre settimanale e 5 ore), con `remaining_fraction` e `remaining_amount`; il nome del campo di reset non è documentato | no |
| MiniMax Code (`mcode`) | solo la TUI interroga `GET /v1/api/openplatform/coding_plan/remains` | su richiesta, solo TUI | `model_remains[]{current_interval_*, current_weekly_*, remains_time ms}`, ridotto a `{fiveHour, weekly}{remainingPercent, resetSeconds}` | no, e via ACP non arriva |
| Kimi | comando `/usage` (alias `/status`) solo nella shell interattiva: `GET {base}/usages` | su richiesta, solo shell | `{usage{limit, used/remaining, resetTime}, limits[]{window{duration, timeUnit}, detail{…}}}` | no, e via ACP non arriva |
| OpenCode | `GET /api/experimental/usage/limits` | su richiesta | `{workspace, go?{rolling, weekly, monthly:{percent 0-100, limited, resetsAt ms}}, budgets[]}`, solo OpenCode Go e Console | no |
| Qoder | controllo SDK `get_usage_info` (`getUsageInfo()`); `/usage` solo nella TUI | su richiesta | `{userQuota{total, used, remaining, percentage, unit}, addOnQuota, orgResourcePackage, totalUsagePercentage, isQuotaExceeded, expiresAt, session{total_credits}}`, in crediti e senza finestre | no; via ACP non verificato |
| DeepSeek Harness (`dsh`) | RPC host `account.getBalance` (namespace remoto `account`) | su richiesta | saldo prepagato `normal_wallets`/`bonus_wallets` come stringhe `{currency, balance}`, nessuna finestra; errore `QUOTA`/`ACCOUNT_QUOTA` quando finisce | no |
| CodeBuddy | nessuna lettura; solo nell'errore 6004 (limite di frequenza o quota gratuita esaurita) | solo dentro l'errore | `resetAt` in s unix, `quota{model, status, percent, resetAt, sharedModels}` nel corpo dell'errore ACP | no |
| Pi | nessuna | — | solo token e costo (`get_session_stats`) | — |
| Gemini CLI (non è un motore) | `/stats` nella UI interattiva chiama `retrieveUserQuota` | su richiesta, solo UI | `buckets[]{remainingAmount, remainingFraction, resetTime, tokenType, modelId}` | — |

**In breve:** solo Claude e Codex **spingono** i limiti nel flusso. Grok, OMP e agy li danno **su richiesta**, tramite il canale che Thock già usa o un comando headless, senza che Thock debba leggere credenziali. MiniMax, Kimi e Qoder li hanno solo nella loro interfaccia o nel loro SDK. OpenCode li ha solo per i suoi piani (Go e Console). DSH ha un saldo, non finestre. Pi non ha niente. CodeBuddy li fa vedere solo nell'errore quando il limite è già finito.

---

## Dettaglio per motore

### Claude Code e Codex (già noti, #65)

- **Claude:** `rate_limit_event` con `rate_limit_info.unifiedWindows.{five_hour,seven_day}`, ognuna `{utilization 0-1, resetsAt in s unix, status}`. Il parser è `crates/thock-engine-claude/src/claude.rs`, `rate_limit_windows`.
- **Codex app-server:** notifica `account/rateLimits/updated` con `rateLimits: {limitId, primary, secondary}`. Ogni finestra è `{usedPercent 0-100, windowDurationMins, resetsAt}`. Esiste anche la richiesta `account/rateLimits/read`. Il parser è `crates/thock-engine-codex/src/codex_app.rs`.
- In modalità `codex exec --json` i limiti non arrivano (vedi la ricerca `research/motori-e-costi.md` sul ramo `research/motori-e-costi`).

### Grok (CLI `grok` di xAI, sorgente `xai-org/grok-build`)

- Il sorgente del CLI è pubblico, Apache-2.0. Ho letto la revisione `SOURCE_REV` `559751fd`.
- L'agente ACP risponde al metodo di estensione **`x.ai/billing`** (`acp_agent.rs:2266` → `crates/codegen/xai-grok-shell/src/extensions/billing.rs`). Anche la TUI di Grok lo usa per la sua barra dei crediti (`xai-grok-pager/src/views/credit_bar.rs`, `app/effects/mod.rs:4907`), con parametri `{}`.
- L'handler chiama `{cli_chat_proxy}/billing?format=credits` con il login della CLI stessa: Thock non tocca credenziali. Senza login con grok.com risponde con un errore ("Run `grok login`").
- Forma della risposta (`BillingConfigResponse`):
  - `config.creditUsagePercent`: da 0 a 100, è il campo da preferire;
  - `config.currentPeriod {type: "USAGE_PERIOD_TYPE_WEEKLY" | …MONTHLY, start, end}`, con le date in RFC 3339;
  - `config.prepaidBalance`, `onDemandCap`, `onDemandUsed`: oggetti `Cent {val}` in centesimi di USD;
  - campi deprecati `monthlyLimit`, `used`, `billingPeriodStart`, `billingPeriodEnd`;
  - `history[]`, `isUnifiedBillingUser`;
  - fuori da `config`: `onDemandEnabled` e `subscriptionTier` (per esempio "SuperGrok Heavy").
- **Non ci sono finestre di 5 ore**: un solo periodo, settimanale o mensile, con una percentuale.
- Esiste anche `x.ai/auto-topup-rule`.
- Non ho trovato notifiche spinte sui limiti. `rate_limit_waits.rs` gestisce solo le attese dopo un 429 per i subagenti.
- Sul filo il metodo dovrebbe essere `_x.ai/billing`, perché in ACP i metodi di estensione hanno il prefisso `_`. Thock già chiama `_x.ai/ask_user_question` (`grok_acp.rs:52`). Questa è una deduzione, non l'ho provato dal vivo.

### OMP (oh-my-pi, `can1357/oh-my-pi`, ramo `main`)

- OMP ha un sottosistema dedicato ai limiti, `packages/ai/src/usage.ts`, con lettori per molti provider: `claude.ts`, `openai-codex.ts`, `kimi.ts`, `minimax-code.ts`, `zai.ts`, `github-copilot.ts`, `xai-oauth.ts`, `opencode-go.ts` e altri.
- **ACP:** il metodo di estensione **`_omp/usage`** restituisce `{reports: UsageReport[]}` (`packages/coding-agent/src/modes/acp/acp-agent.ts:1812`).
- **CLI:** `omp usage --json`, con le opzioni `--provider` e `--history` (`packages/coding-agent/src/commands/usage.ts`).
- **RPC** (`--mode rpc-ui`, quello che Thock usa per omp): `get_state` contiene `usageLimit?` (`rpc-types.ts:231`, `session/usage-limit.ts`). Appare **solo** quando l'account è oltre il limite: `{stage: "low_priority", resetsAtSec, allowanceLeftPercent?}` oppure `{stage: "wrap_up", resetsAtSec?, extraUsage}`. Oggi lo produce solo l'abbonamento Claude.
- Forma di `UsageReport`: `{provider, fetchedAt, limits: UsageLimit[], resetCredits?, notes?, metadata{subscriptionPlan?}}`.
  - `UsageLimit = {id, label, scope{provider, accountId, modelId, tier, …}, window?{id "5h"|"7d"|…, label, durationMs, resetsAt in ms epoch}, amount{used, limit, remaining, usedFraction 0-1, remainingFraction, unit "percent"|"tokens"|"credits"|"usd"|…}, status "ok"|"warning"|"exhausted"|"unknown"}`.
- È la forma più ricca di tutte, ed è già normalizzata tra provider.
- I report li prepara OMP con **le credenziali che OMP stesso ha salvato**. Thock riceverebbe solo il risultato.

### Antigravity CLI (`agy`)

- Il CLI non è open source: il repository `google-antigravity/antigravity-cli` contiene solo README, CHANGELOG ed esempi. Fonti usate: la [pagina ufficiale `/usage`](https://antigravity.google/docs/cli/commands/usage/) e il CHANGELOG del repository.
- `/usage` (alias `/quota`) nella TUI. Senza sessione: **`agy usage`** (da v1.5.22), che con `--json` o `--output-format json|stream-json` "produce lo stesso output di `agy -p "/usage"`". Non avvia un turno e non consuma quota (CHANGELOG, voce sui comandi in sola lettura in print mode).
- Il comando `/usage` è anche in **`agy acp`**: annunciato in `available_commands_update`, restituisce contesto, token e "refreshed account quota without making a model call" (CHANGELOG 1.5.31).
- Forma: la quota è divisa per gruppo di modelli (Gemini; Claude e GPT). Ogni gruppo ha **un limite settimanale e uno di 5 ore**. Ogni riga riporta gruppo, limite, residuo ("una percentuale o un conteggio") e reset.
  - Nomi di campo confermati dal CHANGELOG: `remaining_amount` e `remaining_fraction`, omessi quando mancano.
  - **Non verificati:** il nome del campo di reset e la struttura completa del JSON. Non c'è uno schema pubblico.
- Non funziona con una chiave Gemini API.
- Thock oggi usa `agy -p --output-format stream-json` per i turni. Il `result` porta i token, non la quota.

### MiniMax Code (`mcode`, `MiniMax-AI/minimax-code`, MIT, `main` `787f87af`, release v0.8.5)

- Lettore della quota del "Token Plan": `packages/local-runtime-v2/src/service/subscription-quota/` e `packages/tui/src/account/matrix-account-client.ts`.
  - Fa `GET {platform.minimax.io | www.minimaxi.com}/v1/api/openplatform/coding_plan/remains?business=Agent`, con il token dell'account.
  - Risposta: `model_remains[]` con `model_name` (`general` = quota del testo), `current_interval_remaining_percent` (oppure i vecchi `current_interval_total_count` e `current_interval_usage_count`, dove "usage" vuol dire *residuo*), `current_weekly_*`, `remains_time` e `weekly_remains_time` in **millisecondi** fino al reset, `current_*_status` (3 = illimitato).
  - Normalizzata: `{fiveHour, weekly}: {remainingPercent 0-100 | "unlimited" | "unknown", resetSeconds}`.
- La usa la TUI, nella barra `token-quota` (`packages/tui/src/tui/shell/chrome.ts`).
- **Il trasporto ACP non la espone.**
  - Il comando ACP `/usage` (`packages/tui/src/acp/commands.ts:167`) riporta solo l'uso della sessione: token e contesto.
  - Le estensioni ACP `mcode/session/*` (`acp/extensions.ts`) riguardano coda, obiettivi e deleghe.
  - `usage_update` porta il contesto.
- Thock usa `mcode acp`, quindi oggi non riceve la quota.

### Kimi (`MoonshotAI/kimi-cli`, `main`, release 1.52.0)

- `src/kimi_cli/ui/shell/usage.py`: il comando `/usage` (alias `/status`) funziona **solo con la piattaforma Kimi Code**. Fa `GET {KIMI_CODE_BASE_URL o https://api.kimi.com/coding/v1}/usages` con `Authorization: Bearer`.
- Risposta (letta in modo tollerante):
  - `usage{limit, used|remaining, name, reset_at|resetAt|reset_time|resetTime (ISO) | reset_in|ttl (s)}`, che è il "Weekly limit";
  - `limits[]{window{duration, timeUnit "…MINUTE|HOUR|DAY"}, detail{limit, used|remaining, …}}`: per esempio 300 minuti diventano "5h limit".
  - Unità: conteggi interi (`used`/`limit`), non percentuali.
- È un comando della shell interattiva, registrato in `ui/shell/slash`. Nei file `src/kimi_cli/acp/*.py` non c'è nessun riferimento a usage, quota o `usage_update`. **Via `kimi acp` non arriva niente.**

### OpenCode (`anomalyco/opencode`, ex `sst/opencode`; endpoint presente nella release v2.6.1)

- **`GET /api/experimental/usage/limits`** sul server (`packages/protocol/src/groups/usage.ts`, `packages/server/src/handlers/usage.ts`). Restituisce `UsageLimits.Info | null`, `null` se non c'è login con OpenCode Console.
- Forma (`packages/schema/src/usage-limits.ts`):
  - `{workspace{id, name?, usageURL}, go?: {rolling, weekly, monthly}, budgets: Budget[]}`;
  - ogni `Meter` è `{percent 0-100, limited: bool, resetsAt in ms epoch}`;
  - ogni `Budget` è `{limit, spent in USD, scope, per, coverage, models[], resetsAt, …}`.
- Copre **solo i piani di OpenCode** (Go e i budget di Console), non quelli dei provider usati dietro OpenCode.
- È una richiesta HTTP sul server `opencode serve` che Thock già avvia. Non ho trovato un evento SSE corrispondente.

### Qoder (`qodercli`, closed source; SDK `@qoder-ai/qoder-agent-sdk` 1.0.63)

- La [documentazione](https://docs.qoder.com/cli/usage) dice che `/usage` apre un pannello nella TUI con piano e crediti del ciclo di fatturazione.
- Via codice: `getUsageInfo()` dell'SDK ([pagina costi](https://docs.qoder.com/cli/sdk/cost-usage)). Nel pacchetto npm compilato la funzione chiama `connection.query("get_usage_info", {})`, un controllo del **protocollo SDK** della CLI, non ACP.
- Forma (`dist/protocol/common.d.ts`): `UsageInfo{userType, usageType, totalUsagePercentage, isHighestTier, expiresAt, upgradeUrl, userQuota{total, used, remaining, percentage, unit}, addOnQuota{…, detailUrl}, isQuotaExceeded, isPlanQuotaProrated, orgResourcePackage{used, cap, remaining, percentage, available, unit}, dedicatedResourcePackages[], session{total_credits, model_usage}}`.
- Unità: **crediti**, non finestre temporali. Ogni messaggio porta `usage.credits`.
- **Non verificato:** se `qodercli --acp`, che è quello che usa Thock, esponga lo stesso dato. Non ho trovato documentazione e il binario è chiuso.

### DeepSeek Harness (`dsh`, `deepseek-ai/deepseek-harness`, `master`, npm 0.3.0-rc.3)

- DeepSeek fattura a **saldo prepagato**, non a finestre.
- Il servizio `packages/account/deepseek-account` espone sul namespace remoto `account` le operazioni `getProfile` e `getBalance`. Dietro c'è `GET /api/v0/users/get_user_summary` su `platform.deepseek.com`, e il risultato è `normal_wallets` / `bonus_wallets` con stringhe `{currency, balance}` (README del pacchetto).
- Funziona solo con il login dell'account DeepSeek, non con una chiave API.
- È su richiesta, sullo stesso gateway RPC che Thock già usa (`POST /api/<namespace>/<method>`). Il nome esatto sul filo dovrebbe essere `/api/account/getBalance`: è una deduzione, non verificata.
- Quando il saldo finisce, l'errore del turno ha codice `QUOTA` o `ACCOUNT_QUOTA` (nota `2026-09-18-account-quota-top-up.md`).

### CodeBuddy (`@tencent-ai/codebuddy-code` 2.191.3, closed source)

- Nessun comando documentato per i crediti residui: `/cost` e `/context` riguardano solo la sessione ([costs](https://www.codebuddy.ai/docs/cli/costs)).
- La stringa `rate_limit_event` **non compare** nel pacchetto pubblicato, mentre `usage_update` sì. Quindi il parser di Claude che Thock usa per CodeBuddy non riceverà mai finestre.
- CHANGELOG 2.191.0: l'errore 6004 (limite di frequenza o quota gratuita esaurita) trasferisce nel corpo dell'errore ACP `display.type`, `resetAt` in s unix e `quota{model, status, percent, resetAt, sharedModels}`.
- CHANGELOG 2.99.0: `usage_update` porta `usage.credit`, cioè i crediti consumati, non il residuo.
- Non ho verificato se l'errore 6004 arriva con la stessa forma anche nel modo `stream-json` usato da Thock.

### Pi (`earendil-works/pi`, ex `badlogic/pi-mono`)

- Nessun limite di abbonamento.
- `get_session_stats` (RPC) e `message_update.usage` danno token e costo stimato (`packages/coding-agent/docs/rpc-commands.md`, `json.md`).
- Nell'albero dei sorgenti non c'è nessun file su usage o quota oltre ai totali dei token.

### Gemini CLI (non è un motore di Thock; `google-gemini/gemini-cli` v0.74.0)

- `/stats` nella UI interattiva chiama `refreshUserQuota()`, che usa `retrieveUserQuota` della Code Assist API (`packages/cli/src/ui/commands/statsCommand.ts`).
- Forma: `buckets[]{remainingAmount (stringa), remainingFraction 0-1, resetTime (stringa), tokenType, modelId}` (`packages/core/src/code_assist/types.ts:255`).
- In `gemini --acp` il campo `_meta.quota` della risposta a `session/prompt` contiene **solo conteggi di token** (`acpSession.ts:430`): il nome inganna. Conferma quello che dice `docs/ricerca/gemini-acp.md`.

---

## Cosa cambia per le decisioni

- **Senza lavoro aggiuntivo** (spinti): solo Claude e Codex, ed è già fatto. Per Codex in modalità `exec` non arriva niente; con l'app-server Thock potrebbe anche chiedere `account/rateLimits/read` all'avvio invece di aspettare la prima notifica.
- **Su richiesta, sul canale che Thock già apre, senza leggere credenziali** (la CLI usa il proprio login):
  - Grok, `x.ai/billing`: periodo settimanale o mensile, in percentuale;
  - OMP, `_omp/usage` in ACP, oppure `omp usage --json`: finestre per provider;
  - agy, `/usage` in ACP oppure `agy usage --json`: finestre di 5 ore e 7 giorni per gruppo di modelli;
  - OpenCode, `GET /api/experimental/usage/limits`: solo i piani Go e Console;
  - DSH, `account.getBalance`: saldo, non finestre.

  Queste richieste fanno una chiamata di rete dalla CLI. Per la regola di AGENTS.md non vanno lanciate al montaggio, al focus o con un timer, ma dopo un'azione dell'utente o alla fine di un turno. È da decidere.
- **Non raggiungibili dal trasporto di Thock:**
  - MiniMax e Kimi: solo nella TUI. L'unica alternativa sarebbe chiamare il loro endpoint con il loro token, cioè leggere credenziali, che AGENTS.md vieta senza consenso.
  - Qoder: solo nell'SDK; per ACP non è verificato.
  - CodeBuddy: solo nell'errore.
  - Pi: niente.
- **Unità diverse da normalizzare** in `RateLimitWindow {usedPercent, resetsAt}`:
  - frazioni 0-1 (Claude, OMP, agy, Gemini);
  - percentuali 0-100 (Codex, Grok, OpenCode, Qoder);
  - percentuale *residua* (MiniMax);
  - conteggi (Kimi, Qoder);
  - reset in secondi (Claude, Codex), in millisecondi epoch (OMP, OpenCode), come durata in millisecondi (MiniMax), come RFC 3339 o ISO (Grok, Kimi, Gemini);
  - saldi in valuta (DSH) e crediti (Qoder, CodeBuddy), che non sono finestre.

## Cose non verificate

1. Il nome del campo di reset e la struttura completa del JSON di `agy usage --json`: non c'è uno schema pubblico.
2. Se `qodercli --acp` esponga `get_usage_info` o un equivalente.
3. Il nome esatto sul filo dei metodi di estensione (`_x.ai/billing`, `_omp/usage`) e del metodo RPC di DSH (`/api/account/getBalance`): dedotti dal codice, non provati dal vivo.
4. Se l'errore 6004 di CodeBuddy porta `quota` anche nel modo `stream-json`.
5. Le piattaforme diverse da Kimi Code (per esempio Moonshot open platform): per loro `/usage` di Kimi dice "Usage is available on Kimi Code platform only".

## Fonti

- Thock: `crates/thock-engine-host/src/engine/mod.rs`, `crates/thock-engine-api/src/{events,usage}.rs`, `crates/thock-engine-claude/src/{claude,codebuddy}.rs`, `crates/thock-engine-codex/src/codex_app.rs`, `crates/thock-usage/src/lib.rs`, `crates/thock-engine-grok/src/grok_acp.rs`.
- Grok: https://github.com/xai-org/grok-build: `crates/codegen/xai-grok-shell/src/extensions/billing.rs`, `.../agent/mvp_agent/acp_agent.rs`, `crates/codegen/xai-grok-pager/src/views/credit_bar.rs`.
- OMP: https://github.com/can1357/oh-my-pi: `packages/ai/src/usage.ts`, `packages/coding-agent/src/modes/acp/acp-agent.ts`, `packages/coding-agent/src/commands/usage.ts`, `packages/coding-agent/src/modes/rpc/rpc-types.ts`, `packages/coding-agent/src/session/usage-limit.ts`.
- Pi: https://github.com/earendil-works/pi: `packages/coding-agent/docs/rpc-commands.md`, `json.md`.
- Antigravity: https://antigravity.google/docs/cli/commands/usage/ e https://github.com/google-antigravity/antigravity-cli/blob/HEAD/CHANGELOG.md.
- MiniMax Code: https://github.com/MiniMax-AI/minimax-code: `packages/local-runtime-v2/src/service/subscription-quota/{contracts,transport,projection}.ts`, `packages/tui/src/acp/{agent,commands,extensions}.ts`, `packages/tui/src/account/matrix-account-client.ts`.
- Kimi: https://github.com/MoonshotAI/kimi-cli: `src/kimi_cli/ui/shell/usage.py`, `src/kimi_cli/auth/platforms.py`, `src/kimi_cli/acp/`.
- OpenCode: https://github.com/anomalyco/opencode: `packages/schema/src/usage-limits.ts`, `packages/protocol/src/groups/usage.ts`, `packages/server/src/handlers/usage.ts`.
- Qoder: https://docs.qoder.com/cli/usage, https://docs.qoder.com/cli/sdk/cost-usage, pacchetto npm `@qoder-ai/qoder-agent-sdk@1.0.63` (`dist/index.js`, `dist/protocol/common.d.ts`).
- DeepSeek Harness: https://github.com/deepseek-ai/deepseek-harness: `packages/account/deepseek-account/README.md`, `.agents/notes/archived/feature/2026-09-18-account-quota-top-up.md`.
- CodeBuddy: https://www.codebuddy.ai/docs/cli/costs, pacchetto npm `@tencent-ai/codebuddy-code@2.191.3` (`CHANGELOG.md`, ricerca di stringhe in `dist/`).
- Gemini CLI: https://github.com/google-gemini/gemini-cli: `packages/core/src/code_assist/types.ts`, `packages/cli/src/ui/commands/statsCommand.ts`, `packages/cli/src/acp/acpSession.ts`.
