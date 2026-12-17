# Misure di base delle parti lente di Thock (ticket #99)

Data: 17/12/2026. Ramo `wayfinder/misure-lentezza` (base `origin/dev`, c8ea6ee).
Macchina: AMD Ryzen 5 7530U (12 thread), 12 GB, Ubuntu GNOME su Wayland,
WebKitGTK 2.52.6, Node 24.19.0. App installata 0.2.0-rc.3.

Ogni misura è stata fatta da sola, a macchina scarica (carico < 2), salvo dove
è scritto altrimenti. Un primo giro del banco nativo, fatto mentre un'altra
sessione eseguiva la suite Vitest (carico 10), è stato scartato.

I quattro tempi richiesti da AGENTS.md:

- **arrivo dal motore**: quando il CLI produce il testo;
- **attesa IPC**: dal Rust al WebView (raggruppamento in `EventSink`, emit di Tauri);
- **elaborazione**: router degli eventi, store, React, Markdown;
- **schermo**: dallo store al DOM e ai frame.

## 1. Risposta in arrivo (testo a scatti, app che si blocca)

### Misure

**Elaborazione nello store (Node, `pnpm bench:chat-stream`, 5 ripetizioni).**
10 sessioni × 100.000 righe. Valori in ms per gestire tutte e 10 le sessioni una volta.

| Fase | P50 | P95 |
|---|---|---|
| buffer dei delta | 0,05–0,06 | 0,09–0,13 |
| flush nello store | 5,7–6,2 | 13–15 |
| inizio strumento | 27,6–30,0 | 35–50 |
| risultato strumento | 26,5–29,5 | 36–48 |

Andamento con la lunghezza della cronologia (copia temporanea del benchmark, 3 ripetizioni):

| Righe per sessione | flush P50 | inizio strumento P50 | risultato strumento P50 |
|---|---|---|---|
| 1.000 | 0,05–0,09 | 0,33–0,38 | 0,33–0,41 |
| 10.000 | 0,25–0,45 | 1,6–2,9 | 2,3–3,9 |
| 100.000 | 6,5–6,9 | 31–35 | 33–35 |
| 300.000 | 21–22 | 95–103 | 83–95 |

Il costo cresce in modo lineare con la cronologia.

**Lunghezza delle conversazioni vere** (sola lettura di `~/.thock/app.db`, solo
conteggi; non c'è modalità portatile): 60 conversazioni con messaggi, mediana
59 messaggi, P90 299, massimo 591. Testo per conversazione: mediana 5 mila
caratteri, massimo 630 mila.

**Rendering nativo (WebKitGTK, `pnpm bench:chat:native`, 3 giri per caso, tutti PASS).**
Stessa pagina e stesso input di `docs/invariants.md` (10 sessioni, pacchetti ogni 20 ms per 3 s).

| Caso | pacchetto → commit P95 | pacchetto → DOM P95 | store → layout P95 | intervallo frame P95 | frame > 50 ms per prova | render più lungo |
|---|---|---|---|---|---|---|
| plain | 60–70 | 197–223 | 13–16 | 52–63 | 9–12 | 27–35 |
| formatted | 61–68 | 193–223 | 14–15 | 55–63 | 8–12 | 20–31 |
| rich | 67–94 | 201–293 | 9–18 | 55–69 | 6–10 | 19–37 |

Tempo React complessivo per prova: ~300 ms su 60–86 commit (circa 5 ms a commit).
CPU del processo host: 19–25% di un core.

**Stesso replay, stessa macchina, Chromium headless** (`pnpm bench:chat` +
Playwright, 1440 × 960, 3 giri):

| Caso | pacchetto → commit P95 | pacchetto → DOM P95 | store → layout P95 | intervallo frame P95 | frame > 50 ms |
|---|---|---|---|---|---|
| plain | 26–27 | 96–114 | 8 | 17–18 | 0–1 |
| formatted | 28–29 | 100–107 | 7–8 | 18 | 0 |
| rich | 24–26 | 121–138 | 4 | 18 | 1 |

**WebKitGTK con il percorso grafico cambiato** (variabile d'ambiente solo per il banco, 2 giri):

| Variabile | intervallo frame P95 | frame > 50 ms | pacchetto → DOM P95 |
|---|---|---|---|
| nessuna (riferimento) | 52–69 | 6–12 | 193–293 |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1` | 35–47 | 2–5 | 158–229 |
| `WEBKIT_DISABLE_COMPOSITING_MODE=1` | 41–45 | 1–5 | 153–231 |

**Attesa IPC**: non misurata direttamente. Dal codice: gli eventi chat
vengono raggruppati in Rust per al massimo 16 ms o 64 KB
(`crates/thock-core/src/event_sink.rs`) e poi emessi da Tauri.

**Arrivo dal motore**: non misurato (serve un motore vero e un turno a pagamento).

### Ipotesi sulla causa

1. **Lo schermo pesa più di tutto, ed è WebKitGTK.** A parità di codice,
   WebKitGTK fa un frame ogni ~60 ms (Chromium ogni 18) e mostra il testo in
   ~200–290 ms (Chromium 100–138). Il lavoro React è piccolo (≈5 ms a
   commit), quindi i frame lenti non vengono dal nostro JavaScript. Il
   percorso grafico (DMA-BUF/compositing) spiega circa 20 ms a frame; il
   resto è il costo di layout/paint di WebKitGTK, da profilare.
2. **Il ritardo voluto si somma.** Fra commit (~65 ms) e DOM (~210 ms) ci
   sono ~140 ms: animazione di rivelazione (fino a 240 ms per lotto) più
   l'intervallo di analisi del Markdown, che si allarga se il render è lento
   (`nextParseInterval`, 32–160 ms). Su WebKitGTK i render sono più lenti,
   quindi l'intervallo si allarga e il testo arriva a blocchi più grossi.
3. **Lo store non è il problema alle dimensioni vere.** `appendToolMessages`
   (`packages/chat/src/features/chat/store/stream.ts`) scorre e copia tutta
   la cronologia a ogni evento strumento, e il flush copia l'array: è
   lineare, ma con 600 righe costa ~0,02 ms. Conta solo con decine di
   migliaia di righe.

## 2. Conversazioni lunghe (apertura, scorrimento, scrittura)

### Misure

**Analisi della trascrizione in Rust** (release, 5 ripetizioni, le 6 trascrizioni più grandi):

| Motore | File | Messaggi | analisi mediana (ms) | JSON intero | JSON ultimi 100 |
|---|---|---|---|---|---|
| claude | 15,3 MB | 352 | 68,7 | 3,5 MB | 177 KB |
| claude | 9,8 MB | 86 | 22,7 | 3,4 MB | 3,4 MB |
| codex | 5,9 MB | 489 | 29,5 | 265 KB | 21 KB |
| codex | 5,3 MB | 537 | 31,5 | 189 KB | 21 KB |
| codex | 3,2 MB | 185 | 17,4 | 663 KB | 22 KB |
| claude | 2,4 MB | 108 | 13,8 | 297 KB | 292 KB |

Le immagini non erano ancora esternalizzate (`externalize_messages` è interno
al crate), quindi il JSON è un tetto massimo; la pagina reale è limitata a
2 MB (`PAGE_BYTES_BUDGET`).

**Cronologia lunga nativa** (`code100`, 100 mila caratteri in un blocco di codice):
WebKitGTK primo contenuto in 179 ms, formattazione completa in 979 ms, frame
più lungo 179 ms. Chromium sulla stessa macchina: 17 ms, 317 ms, 116 ms.
`grow100` (codice che cresce dentro un blocco aperto): pacchetto → DOM P95
238 ms, frame più lungo 128 ms.

**Nell'app vera**: dalla diagnostica di Simone (sotto).

### Ipotesi sulla causa

- Il Rust non è il collo di bottiglia (≤ 70 ms per 15 MB, e c'è la cache).
- Una pagina può arrivare a 2 MB di JSON in un solo `invoke`: per le
  conversazioni Claude con risultati grossi degli strumenti, il passaggio IPC
  e il parse nel WebView potrebbero pesare più dell'analisi. Da misurare.
- La formattazione (Markdown + evidenziazione del codice) in WebKitGTK è ~3×
  più lenta che in Chromium: è lì che l'apertura si sente.

## 3. Cambio conversazione e apertura di Modifiche, File, terminale

### Misure

Nuovo caso del banco nativo: `pnpm bench:chat:native panels`
(`apps/desktop/tests/browser/panels.tsx`). La pagina monta i componenti veri
(`MessageTimeline`, `ChatSidePanel` con le schede registrate,
`TerminalDock`) con dati finti; tutti i metodi IPC sono sostituiti da stub,
quindi niente git, file o PTY veri. Due conversazioni da 601 righe (domanda,
3 strumenti con risultato da 3 KB, risposta Markdown con elenco, tabella e
30 righe di codice). Tempo dal gesto al primo frame in cui il contenuto è
visibile; "frame più lungo" va dal gesto a 10 frame dopo. 3 giri in
WebKitGTK, tutti PASS; valori in ms (mediana di 10 o 5 gesti per giro / peggiore).

| Gesto | pronto mediana | pronto peggiore | frame più lungo peggiore |
|---|---|---|---|
| cambio fra schede già aperte | 16 | 17 | 18–21 |
| apertura di una conversazione non montata | 16–19 | 40–53 | 40–53 |
| apertura Modifiche (200 file) | 32–33 | 116–133 (prima volta) | 116–133 |
| apertura File (300 voci) | 17–18 | 18–31 | 18–31 |
| apertura terminale (xterm + WebGL) | 88–92 | 154–178 (prima volta) | 116–132 |

In Chromium headless tutti i gesti sono pronti al primo frame (16 ms).

Lato backend, sulla stessa macchina: `git status` sul repo di Thock ~10 ms;
analisi della trascrizione più grande 69 ms (punto 2); shell di login con
oh-my-zsh 155 ms (punto 4), che è anche quella che il terminale avvia.

### Ipotesi sulla causa

- Il rendering di questi gesti è veloce anche in WebKitGTK: un frame per
  cambio scheda e File, 2 frame per Modifiche, ~90 ms per il terminale
  (caricamento di xterm e contesto WebGL; la prima volta ~170 ms).
- Quello che si sente lento è quindi il **backend dietro il gesto**:
  caricamento della pagina di cronologia (fino a 2 MB di JSON per
  `invoke`), avvio della shell interattiva nel PTY (~155 ms con oh-my-zsh
  prima del prompt), stato git e lettura delle cartelle su repo grandi.
  Nessuno di questi è misurato dentro l'app: oggi non c'è un timer per
  comando IPC.
- Nell'app vera il pannello laterale non si smonta quando si chiude; qui si
  misura il montaggio da zero, quindi i numeri sono un tetto.

## 4. Avvio fino al campo di scrittura pronto

### Misure

Binario installato (0.2.0-rc.3), modalità portatile su una copia di
`~/.thock` (cancellata dopo), 5 avvii osservati da fuori via `/proc` ogni 5 ms.
Nessun codice aggiunto. "Pronto" non si vede da fuori su Wayland; si usano
due indicatori: l'apertura della trascrizione della conversazione attiva e il
momento in cui la CPU dei processi dell'app resta ferma per 300 ms.

| Evento (ms dall'avvio) | Valori |
|---|---|
| shell di login avviata | 31–48 |
| `npm config get prefix` | 243–312 |
| WebKitWebProcess avviato | 320–414 |
| trascrizione attiva aperta (3 avvii su 5) | 1223–1391 |
| CPU ferma | 1770–1954 |
| CPU totale fino a quel momento | 2950–3190 ms |

**Shell di login** (`$SHELL -l -i -c`, come la lancia l'app, 10 volte):
mediana 155 ms a macchina scarica, 380 ms sotto carico. Senza file di
configurazione (`zsh -f`): 5 ms.

### Ipotesi sulla causa

- **La shell di login blocca l'avvio.** `LoginShellPath::adopt()`
  (`apps/desktop/src-tauri/src/lib.rs`) aspetta la shell prima di avviare
  Tauri, fino a 3 s. Con oh-my-zsh sono ~150–400 ms persi a ogni avvio.
- **~900 ms fra WebKit e la richiesta della cronologia**: avvio del processo
  web, caricamento e parse del bundle JS, prime chiamate IPC. Da dividere con
  un timer di avvio (nessuno oggi).
- **~600 ms fra cronologia e calma**: render della prima pagina in WebKitGTK
  (vedi punto 2).
- `npm config get prefix` all'avvio è in cache e costa poco.

## Diagnostica dall'app vera

Non fatta: in questa sessione non c'è modo di comandare l'app desktop
(niente controllo del desktop), e Simone ha chiesto di non farla a mano. Il
banco `panels` la sostituisce per il rendering; i tempi dei comandi IPC
nell'app vera restano da misurare (vedi sotto).

## Cosa non è coperto

- Arrivo dal motore e attesa IPC reali: nessuna misura, solo l'analisi del codice.
- Tempi dei comandi IPC nell'app vera (`load_session_page`, `terminal_open`,
  stato git, `list_dir`): serve un timer per comando, che è codice di prodotto.
- Due flussi visibili nello stesso momento (riquadri affiancati, decisi in #83):
  il banco monta una sola timeline; le altre 9 sessioni sono in sottofondo.
- Pittura vera sullo schermo: nessun banco cattura i frame dipinti.
- Il banco nativo gira con l'host in profilo dev; il JS è la build di produzione.
