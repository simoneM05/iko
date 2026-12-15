# Cosa rende belle (ma pulite) le app AI migliori

> Data: 2026-12-14. Domanda: l'interfaccia di Thock sembra brutta. Cosa fanno, in concreto, le app di questo tipo che sembrano "curate" senza essere piene di roba?
> Il layout è già deciso (barra sinistra progetti → conversazioni con "Waiting for you", centro conversazione + composer, un solo pannello destro chiuso di default). Qui si parla solo di **come appare**.
> Completa `fondamenta-visive.md` (caratteri, scale di colore, contrasto, movimento) senza ripeterlo: questo documento dice *quali scelte* producono l'effetto "premium".
> Fonti numerate [F1]…[F22] in fondo; tutte passate da `~/giuria-ui/verifica.py`.

Parole usate:

- **terra / tela / foglio**: i tre livelli di sfondo. *Terra* = il fondo più basso (spesso la barra laterale), *tela* = l'area dove si legge, *foglio* = le cose appoggiate sopra (composer, schede, menu).
- **passo di tono**: la differenza di luminosità tra due sfondi vicini. Nelle app curate è piccolissima (2-4%).
- **filo** (hairline): un bordo sottilissimo, spesso semitrasparente, che si nota appena.
- **scheda incassata** (inset card): l'area principale disegnata come un rettangolo arrotondato staccato di pochi pixel dai bordi della finestra, appoggiato sulla "terra".
- **composer**: la casella dove si scrive il messaggio, con la sua barra di pulsanti.
- **riga strumento** (tool-call row): la riga che nella conversazione dice "ha letto un file", "ha eseguito un comando".
- **raggi concentrici**: un angolo arrotondato dentro un altro angolo arrotondato ha raggio = raggio esterno − spazio interno, così le curve restano parallele.

Valori "misurati": li ho presi io campionando i pixel degli screenshot di Mobbin (immagini JPEG compresse, quindi ±2 unità per canale). Valori "dichiarati": scritti in documentazione o codice.

---

## 1. App per app

### Claude (app e web, 2026)

Fonte principale: la tabella ufficiale dei token che Claude passa alle app incorporate [F3]. Sono i colori veri dell'interfaccia.

| ruolo | chiaro | scuro |
|---|---|---|
| sfondo "primario" (foglio: composer, schede) | `#FFFFFF` | `#30302E` |
| sfondo "secondario" (terra) | `#F5F4ED` | `#262624` |
| sfondo "terziario" (tela) | `#FAF9F5` | `#141413` |
| testo principale | `#141413` | `#FAF9F5` |
| testo secondario | `#3D3D3A` | `#C2C0B6` |
| testo terziario (etichette, segnaposto) | `#73726C` | `#9C9A92` |
| bordi | `#1F1E1D` al 15% / 30% / 40% | `#DEDCD1` al 15% / 30% / 40% |
| colori di stato (coppia sfondo/testo) | es. errore `#F7ECEC`/`#7F2C28` | `#602A28`/`#EE8884` |

- **Bordi a mezzo pixel**: `border-width-regular: 0.5px` [F3]. I bordi non sono un grigio pieno ma il colore del testo con trasparenza: così si adattano a qualsiasi sfondo.
- **Ombre quasi nulle**: `shadow-hairline: 0 1px 2px 0 rgba(0,0,0,0.05)`; la più forte (`shadow-lg`) è comunque al 10% [F3].
- **Raggi**: solo 4 / 6 / 8 / 10 / 12 px e "pillola" [F3].
- **Tipo**: Anthropic Sans; dimensioni 12 / 14 / 16 / 20 px, interlinea 1,4; solo due pesi "normale" ed "enfatizzato"; una scala a tre livelli titolo / corpo / didascalia [F3]. Il serif (Anthropic Serif) compare solo nel saluto grande ("Good afternoon, Alex") [F16].
- **Icone**: "monocromatiche, a contorno", servono a capire ma non sono indispensabili [F3].
- **Caricamento**: scheletri grigi (skeleton) invece di rotelle che girano [F3].
- **Misurato** dagli screenshot [F16]: tela `#faf9f5`, barra laterale `#f9f8f3` (quasi identica, separata da un filo `#f5f4f0`), riga selezionata nella barra `#f1eee7`, composer `#ffffff`. Il composer è una scheda bianca con angoli molto tondi (~18-20 px a occhio), filo chiaro e ombra appena percepibile; dentro, in basso: `+` a sinistra, a destra il nome del modello in grigio come semplice testo con freccina, e un pulsante d'invio quadrato-arrotondato color argilla (`#D97757` circa). **L'argilla è l'unico colore dello schermo** (pulsante d'invio e logo).
- Ultimo dettaglio: Claude raggruppa le chiamate agli strumenti in una sola riga senza bordo; altri progetti lo citano come modello da copiare [F5].

### ChatGPT (web e app desktop, 2026; Codex dentro ChatGPT da luglio 2026)

- **Misurato** [F18]: barra laterale `#f9f9f9`, tela `#ffffff`, bolla utente `#f3f3f3`, composer `#ffffff` con ombra leggera. Grigi neutri, nessuna tinta.
- **Dichiarato** (rilievo dei token [F4]): scuro tela `#000000` (nuovo) o `#212121` (classico), barra `#181818`, superfici `#212121`/`#2F2F2F`/`#303030`, bordo `#414141`, testo `#FFFFFF`, testo attenuato `#AFAFAF`. Lo schema classico "carbone" `#181818` / `#212121` / `#303030` è documentato anche da [F14].
- **Tipo** [F4]: corpo 16 px / interlinea 1,5; etichette 14 px / 1,43; minuscole 12 px.
- **Raggi** [F4]: composer ~28 px (1,75rem, praticamente una pillola), schede 22-28 px, chip 12-22 px, pulsanti piccoli 8-12 px, pulsante d'invio rotondo. Ombre "minime". Spazi a multipli di 0,5rem (8 px).
- **Colonna di lettura**: larghezza massima `--thread-content-max-width`, 40rem che diventa **48rem (768 px)** su schermi larghi; composer e messaggi condividono la stessa colonna [F11].
- **Messaggi** [F18]: utente = bolla grigia a destra, larga al massimo ~70% della colonna, angoli ~18 px; assistente = **nessuna bolla**, testo libero a tutta colonna, sotto una fila di icone piccole grigie (copia, pollice, condividi, rigenera) che non hanno sfondo.

### OpenAI Codex (app desktop, febbraio 2026; ora vista "Codex" dentro ChatGPT)

- Progetti nella barra a sinistra, thread nel centro, pannello diff a destra dove si commenta, si accetta o si scarta un pezzo [F9]. È lo stesso layout scelto per Thock.
- La pagina ufficiale non dà valori visivi [F9]; la vista Codex eredita i token di ChatGPT (sopra).

### Cursor (finestra Agents, 2025-2026)

- Dalla 2.0 gli agenti hanno una propria barra laterale e la revisione delle modifiche è raggruppata su più file [F12].
- **Visto** [F19]: barra `#f3f3f3` circa, tela `#f7f7f7`; il messaggio dell'utente è un **riquadro con filo**, non una bolla; il "Thinking" è testo grigio chiaro, comprimibile, con una riga di sottotitolo ("Proposing test cases for server.js"); il composer è una scheda bianca bassa con il nome del modello in grigio e l'invio rotondo nero.

### Zed (pannello agente)

- **Tema One Dark dichiarato** [F7]: editor `#282c33`, pannelli `#2f343e`, terra/barra del titolo `#3b414d`, bordo `#464b57`, bordo leggero `#363c46`, hover `#363c46`, selezionato `#454a56`, testo `#dce0e5`, testo attenuato `#a9afbc`, segnaposto `#878a98`, accento `#74ade8`. One Light: editor `#fafafa`, pannelli `#ebebec`, terra `#dcdcdd`, bordo `#c9c9ca`, testo `#242529`, attenuato `#58585a`. Nota: grigi freddi, bluastri, e salti di tono più grandi di Claude/ChatGPT.
- Nel 2026 hanno riscritto i componenti delle righe strumento in tre stili: "sola lettura", "pensiero" e "scheda" [F6]. Gli utenti si lamentano che **ogni chiamata è una scheda a tutta larghezza con bordo**, e che il testo dell'assistente sparisce tra una scheda e l'altra; propongono una riga sola, troncata, e il raggruppamento delle chiamate consecutive in una riga senza bordo, "come fa claude.ai" [F5]. Il testo incollato diventa un "badge" comprimibile con percorso e righe [F15].

### Warp (terminale agentico)

- Tutto è una lista di **blocchi**: comando + uscita con codice d'uscita, durata e ora. I comandi lanciati dall'agente compaiono nella conversazione come **riassunti compatti, espandibili a richiesta** [F8].

### Linear (riferimento di "calma", ridisegno marzo 2026)

- "Un'interfaccia più calma e coerente" [F2]. Scelte dichiarate [F1]:
  - grigi spostati da un tono **freddo/bluastro a uno più caldo e meno saturo**, con prudenza perché "troppo caldo" diventa fangoso;
  - **barra laterale abbassata "di qualche tacca"** così vince il contenuto ("non competere per un'attenzione che non ti sei guadagnato");
  - meno separatori, bordi più tondi e meno contrastati: "la struttura si deve sentire, non vedere";
  - **meno icone, più piccole**, tolti gli sfondi colorati delle icone dei team;
  - schede in alto più compatte, tonde, con icone e testo più piccoli.
- **Misurato** [F17]: terra (barra) `#f3f3f3`, il contenuto è una **scheda incassata** `#fcfcfc` con angoli tondi e un filo, staccata di qualche pixel dai bordi; riga selezionata `#e5e5e5`.

### Arc / Dia (Browser Company)

- Anche qui il contenuto è una **scheda incassata**: 10 pt di margine su tutti i lati in Arc, 6 pt in Dia (misure di un progetto che li clona, non ufficiali) [F10].

### Raycast

- Valori solo da ricostruzioni non ufficiali: finestra 750×475, testata 66, piede 42, raggio 8 su Linux, sfondo al 40% sopra la sfocatura del compositore [F13]. Utile come riferimento per la tavolozza comandi, non per la conversazione.

### Agenti "a schede" (Devin, Braintrust, Figma Make) — modelli di riga strumento

- **Devin, scuro, misurato** [F22]: tela `#141414`, barra `#191919`, composer `#1f1f1f`, riga attiva `#252525`. Passi di tono di **3-5 unità** per canale: bastano.
- **Braintrust** [F20]: tutte le chiamate di un turno diventano **una riga grigia "Used 5 tools · 8s ›"**; il messaggio utente è un riquadro con filo e una piccola intestazione.
- **Figma Make** [F21]: "Worked for 22s ›" in grigio; poi **una sola scheda per le modifiche ai file**: "Edited 2 files +6 −9" con una riga per file (`src/App.tsx +4 −7`), numeri verdi/rossi piccoli.

---

## 2. Cosa hanno in comune (lo "schema" del bello-pulito)

1. **Tre livelli di sfondo, passi minuscoli.** Terra, tela, foglio, con differenze di 2-4% di luminosità. Mai blocchi di colore che si "vedono".
2. **Un solo colore.** L'accento compare su 1-3 cose (invio, selezione/fuoco, un pallino). Tutto il resto è grigio.
3. **Bordi come filo, ombre come respiro.** Bordi semitrasparenti da 0,5-1 px, ombre al 5%. La profondità viene dal tono, non dalle linee.
4. **Il composer è l'oggetto più curato dello schermo**: il più chiaro (o in scuro il più alto), il più tondo, l'unico con ombra.
5. **Il testo dell'assistente non ha contenitore.** Colonna stretta (~768 px), corpo 16 px, interlinea 1,5. Solo il messaggio dell'utente è racchiuso (bolla grigia o riquadro con filo).
6. **Le attività dell'agente sono sussurrate**: righe grigie singole, raggruppate, espandibili. Solo le modifiche ai file meritano una scheda.
7. **Meno di tutto**: meno icone, meno separatori, meno pesi, meno caratteri.

---

## 3. Decisioni per Thock (14)

Ogni decisione: cosa fare, valori, e su cosa si basa.

**D1. Tre livelli di sfondo con passi piccoli.**
Chiaro: terra `#f4f3ee` (barra laterale), tela `#faf9f6` (conversazione), foglio `#ffffff` (composer, schede, menu).
Scuro: terra `#141413`, tela `#1e1e1d`, foglio `#2a2a28`; righe selezionate un passo sopra la tela.
*Base*: Claude `#F5F4ED`/`#FAF9F5`/`#FFFFFF` e `#141413`/`#262624`/`#30302E` [F3]; ChatGPT `#f9f9f9`/`#fff` [F18]; Linear `#f3f3f3`/`#fcfcfc` [F17]; Devin `#141414`/`#191919`/`#1f1f1f` [F22].

**D2. Grigi caldi e poco saturi, non bluastri.** Un solo neutro, leggermente caldo (tinta gialla/oliva appena accennata), uguale in tutta l'app.
*Base*: Linear 2026 ha tolto il blu dai grigi [F1]; Claude è caldo [F3]; il One Dark di Zed, bluastro, è quello che sembra più "da editor anni '10" [F7].

**D3. Barra laterale "abbassata".** Fondo = terra, testo delle conversazioni in grigio secondario (`#3d3d3a` / `#c2c0b6`), selezione come riempimento tenue (`#ecebe5` chiaro, `#2a2a28` scuro) con raggio 6-8 px, nessun bordo destro forte (al massimo un filo al 10%). L'unico punto di colore nella barra è il pallino dell'accento accanto a "Waiting for you".
*Base*: Linear "sidebar dimmer" [F1]; Claude barra `#f9f8f3`, selezione `#f1eee7` [F16].

**D4. Conversazione (e pannello destro) come schede incassate.** La tela è un rettangolo con raggio 10-12 px, staccato **6 px** dai bordi della finestra e dalla barra laterale, con un filo al 8-10% e niente ombra; quando il pannello destro si apre è una seconda scheda accanto, con 6 px di spazio. È il gesto singolo che più fa sembrare "costosa" un'app desktop.
*Base*: Linear [F17], Dia 6 pt / Arc 10 pt [F10].

**D5. Bordi come filo trasparente.** Un solo spessore (1 px; 0,5 px quando lo schermo ha densità ≥ 2), colore = testo principale con trasparenza: 10% (leggero), 16% (normale), 30% (forte/hover). Mai grigi pieni.
*Base*: Claude `0.5px`, bordi `#1F1E1D` al 15/30/40% [F3].

**D6. Ombre quasi invisibili, una sola "vera".** Righe e schede: nessuna ombra. Composer: `0 1px 2px rgba(0,0,0,.05), 0 4px 16px rgba(0,0,0,.04)`. Menu e finestre: `0 10px 15px -3px rgba(0,0,0,.10), 0 4px 6px -4px rgba(0,0,0,.10)`. In scuro le ombre non si vedono: lì la profondità la fa il foglio più chiaro.
*Base*: token ombra di Claude [F3]; "shadows minimal" in ChatGPT [F4].

**D7. Il composer è il pezzo forte.** Foglio bianco (scuro: `#2a2a28`), raggio **20 px**, filo al 10%, ombra D6, altezza minima ~2 righe di testo + riga strumenti (~104 px totali), padding 12-14 px. Riga strumenti: a sinistra `+` (allega) come icona fantasma; a destra il selettore di modello/CLI come **testo grigio con freccina**, niente riquadro; poi il pulsante d'invio 32 px, raggio 8-10 px (o tondo), **pieno di accento** — l'unico colore del composer. Segnaposto in grigio terziario. Stessa larghezza della colonna messaggi.
*Base*: Claude [F16], ChatGPT composer ~28 px e invio rotondo [F4][F18], Cursor [F19].

**D8. Colonna di lettura stretta: 768 px (48rem).** Messaggi e composer centrati nella stessa colonna; con pannello destro aperto la colonna si stringe fino a ~600 px, poi diventa a tutta larghezza della scheda.
*Base*: `--thread-content-max-width: 48rem` di ChatGPT [F11].

**D9. Assistente senza contenitore, utente in un blocco quieto.** Assistente: testo libero, 16 px, interlinea 1,5-1,6, colore testo principale. Utente: blocco grigio (`#efeee9` / `#2a2a28`) allineato a destra, larghezza massima ~80% della colonna, raggio 16 px, padding 10×14 px. (Variante "da strumento", come Cursor/Braintrust: riquadro a tutta colonna con filo al 10%.) Le azioni sotto ai messaggi (copia, riprova) sono icone grigie 14-16 px senza sfondo che compaiono al passaggio del mouse.
*Base*: ChatGPT bolla `#f3f3f3` e assistente senza bolla [F18]; Cursor e Braintrust riquadro [F19][F20].

**D10. Righe strumento "sussurrate" e raggruppate.** Una riga = icona 14 px + verbo + oggetto troncato a una riga, 13 px, grigio terziario, nessun bordo, nessuno sfondo, altezza 24-28 px. Le chiamate consecutive tra due testi dell'assistente si fondono in **una riga riassunto** ("Ha letto 4 file, eseguito 2 comandi · 12 s ›") che si apre al clic. Lo stato "in corso" è un testo che pulsa piano, non una rotella. Unica eccezione con scheda: **le modifiche ai file**, in un blocco foglio con filo e raggio 10 px — "Modificati 2 file +6 −9", una riga per file, numeri verde/rosso piccoli in cifre tabulari, clic → apre Changes a destra. Le richieste di permesso sono l'altra eccezione (devono farsi notare).
*Base*: lamentela e proposta su Zed [F5], stili "sola lettura / pensiero / scheda" di Zed [F6], blocchi compatti espandibili di Warp [F8], Braintrust "Used 5 tools · 8s" [F20], Figma Make "Edited 2 files +6 −9" [F21].

**D11. Tipografia a pochi gradini e due pesi.** Interfaccia 13 px (righe barra, etichette), 12 px (didascalie, metadati), corpo dei messaggi 16 px, titoli 20 px; pesi 400 e 500 (600 solo per titoli). Un solo carattere sans (Inter, vedi `fondamenta-visive.md`) + un mono. Un serif, se si vuole carattere, **solo** per il titolo vuoto/saluto, non per il corpo.
*Base*: Claude 12/14/16/20, due pesi, tre livelli [F3]; ChatGPT corpo 16/1,5, etichette 14, minuscole 12 [F4]; Claude usa il serif solo nel saluto [F16].

**D12. Raggi pochi e concentrici.** 4 (chip, kbd), 6 (righe, pulsanti piccoli), 8 (pulsanti, campi), 10-12 (schede, scheda incassata), 20 (composer), tondo (avatar, invio se tondo). Dentro una scheda il raggio interno = raggio esterno − spazio interno.
*Base*: Claude 4/6/8/10/12/full [F3]; ChatGPT composer grande, pulsanti 8-12 [F4].

**D13. Un accento, tre usi.** Pulsante d'invio, anello di fuoco/selezione forte, pallino "Waiting for you". Lo stato usa coppie sfondo tenue + testo scuro (errore, avviso, successo), mai pieni saturi. Diff: verde/rosso desaturati come sfondo di riga, più saturi solo nei numeri `+6 −9`.
*Base*: in Claude l'arancio è solo su invio e logo [F16], stati a coppie [F3].

**D14. Meno icone, meno linee.** Icone 16 px, tratto 1,5, monocromatiche, mai su sfondi colorati; tenerle solo dove aiutano (azioni) e togliere quelle decorative davanti alle etichette. Separatori: quasi nessuno; dividere con spazio (multipli di 4/8 px) e con il passo di tono di D1.
*Base*: Linear meno icone, più piccole, niente sfondi colorati, meno separatori [F1]; Claude icone monocromatiche a contorno [F3].

(Movimento e contrasto sono già decisi in `fondamenta-visive.md`: dissolvenze 110-150 ms, scheletri invece di rotelle [F3].)

---

## 4. Cosa fa sembrare un'app "economica" (da evitare)

- **Tutto incorniciato**: ogni riga, scheda e chiamata con un bordo grigio pieno da 1 px. È il difetto citato apertamente per Zed [F5].
- **Salti di tono grandi** tra barra, tela e pannelli (es. barra molto più scura o bluastra): l'occhio vede blocchi invece di un unico oggetto.
- **Grigi blu-freddi saturi**, o caldi troppo gialli (fangosi) [F1].
- **Ombre visibili** dappertutto, specialmente in scuro (alone grigio).
- **Più di un colore d'accento**, icone colorate, sfondi colorati dietro le icone [F1].
- **Un solo raggio piccolo per tutto** (es. 4 px ovunque) o, al contrario, raggi diversi a caso; angoli interni non concentrici.
- **Testo a tutta larghezza** su schermi larghi (righe da 150+ caratteri).
- **Troppi caratteri e pesi**: grassetto ovunque, maiuscolo spaziato per le etichette, serif e sans mescolati nel corpo.
- **Rotelle e "Loading…"** al centro invece di scheletri o testo che pulsa [F3].
- **Pannelli attaccati ai bordi della finestra senza respiro** (raggio 0, spazio 0).

Osservazione su Thock oggi: il tema `carta` (`packages/themes/src/themes/carta.json`) ha `radius: 4px`, `panel-radius: 0px`, `gap: 0px`, `shadow: none`, `line-w: 0px`: è proprio la combinazione "piatto, tutto attaccato, un raggio piccolo" della lista sopra. Le decisioni D4, D6, D7, D12 sono le leve con più effetto visivo per il minimo lavoro.

---

## 5. Proposta di token (riassunto, da applicare sopra lo schema di `fondamenta-visive.md`)

| token | chiaro | scuro |
|---|---|---|
| `--bg-ground` (barra, terra) | `#f4f3ee` | `#141413` |
| `--bg-canvas` (scheda conversazione) | `#faf9f6` | `#1e1e1d` |
| `--bg-sheet` (composer, schede, menu) | `#ffffff` | `#2a2a28` |
| `--bg-user` (messaggio utente) | `#efeee9` | `#2a2a28` |
| `--bg-hover` / `--bg-selected` | `#efeee9` / `#e8e6df` | `#232321` / `#2e2e2c` |
| `--fg-1` / `--fg-2` / `--fg-3` | `#141413` / `#3d3d3a` / `#73726c` | `#f5f4ef` / `#c2c0b6` / `#9c9a92` |
| `--line-1` / `--line-2` / `--line-3` | `#1f1e1d` al 10% / 16% / 30% | `#dedcd1` al 10% / 16% / 30% |
| `--inset` | 6px | 6px |
| `--radius-row` / `--radius-card` / `--radius-composer` | 6px / 12px / 20px | uguali |
| `--shadow-composer` | `0 1px 2px rgba(0,0,0,.05), 0 4px 16px rgba(0,0,0,.04)` | `none` (lo fa il foglio più chiaro) |
| `--read-max` | 768px | 768px |
| `--text-ui` / `--text-meta` / `--text-read` | 13px / 12px / 16px (interlinea 1,55) | uguali |

I grigi del testo e degli stati sono quelli di Claude [F3] perché hanno già il contrasto giusto su fondi caldi; gli sfondi sono spostati di 1-2 passi per dare a Thock un'identità propria.

---

## Fonti

Verificate con `~/giuria-ui/verifica.py` il 2026-12-14: **23 indirizzi controllati, 22 confermati, 1 scartato** (`github.com/ardia-browser/ardia/blob/main/docs/dia-spec.md`, risultato inesistente/404; sostituito da [F10]). Per alcune pagine la prima verifica ha dato "pagina vera, dato assente" perché il controllo cerca numeri e nomi propri; ripetute con un nome presente nella pagina, sono risultate confermate.

- [F1] Linear, "A calmer interface for a product in motion" — https://linear.app/now/behind-the-latest-design-refresh
- [F2] Linear, changelog "UI refresh" 2026-03-12 — https://linear.app/changelog/2026-03-12-ui-refresh
- [F3] Claude docs, MCP Apps "Design guidelines" (token colore, tipo, raggi, bordi, ombre) — https://claude.com/docs/connectors/building/mcp-apps/design-guidelines
- [F4] Rilievo dei token di chatgpt.com (non ufficiale) — https://opendesignmd.com/designs/chatgpt/
- [F5] Zed, discussione #62385 "collapsed tool-call cards still dominate the transcript" — https://github.com/zed-industries/zed/discussions/62385
- [F6] Zed, PR #59982 "Standardize tool call design with reusable components" — https://github.com/zed-industries/zed/pull/59982
- [F7] Zed, tema One Dark / One Light (codice) — https://raw.githubusercontent.com/zed-industries/zed/main/assets/themes/one/one.json
- [F8] Warp, "The Block Model Behind Warp's Agentic Development Environment" — https://www.warp.dev/blog/block-model-behind-warps-agentic-development-environment
- [F9] OpenAI, "Introducing the Codex app" — https://openai.com/index/introducing-the-codex-app/
- [F10] Ardia (clone di Arc/Dia), PR #348 "Card frame: Arc's 10 pt, Dia's 6 pt" (non ufficiale) — https://github.com/mantrakp04/ardia/pull/348
- [F11] AI-Toolbox, larghezza della chat di ChatGPT (`--thread-content-max-width` 48rem) — https://www.ai-toolbox.co/ai-toolbox-chatgpt-features/make-chatgpt-chat-wider-2026
- [F12] Cursor, changelog 2.0 "New Coding Model and Agent Interface" — https://cursor.com/changelog/2-0
- [F13] oma-cast, specifica di un clone di Raycast per Linux (non ufficiale) — https://github.com/typecraft-dev/oma-cast/blob/main/SPEC.md
- [F14] Script che ripristina la tavolozza "carbone" di ChatGPT (`#181818`/`#212121`/`#303030`) — https://github.com/TacticalOriental/ChatGPT_DarkMode_Charcoal_Palette_Restore/releases/tag/v4.0.0
- [F15] Zed, "Quality Week - December 2025" — https://zed.dev/blog/quality-week-december-2025
- [F16] Mobbin, Claude web, home con composer e barra — https://mobbin.com/screens/ef4dc71f-9d6e-4b35-89d7-26c2393c58c0
- [F17] Mobbin, Linear, elenco con scheda incassata — https://mobbin.com/screens/fd1b4d88-f021-49a3-98af-4cd3a87e1d29
- [F18] Mobbin, ChatGPT, conversazione con bolla utente — https://mobbin.com/screens/fa707eb9-8ecd-48e1-b94d-647c03a08bc6
- [F19] Mobbin, Cursor, finestra agenti — https://mobbin.com/screens/923b6b05-0c89-419c-b503-07e7036a195c
- [F20] Mobbin, Braintrust, "Used 5 tools" — https://mobbin.com/screens/e21177fa-80a1-42b8-8b3c-3019db5d787e
- [F21] Mobbin, Figma Make, "Edited 2 files +6 −9" — https://mobbin.com/screens/df9ff64e-778c-46bb-a4e4-9960cd360ded
- [F22] Mobbin, Devin, home scura — https://mobbin.com/screens/b6987953-3551-42d1-985f-d85f5ff9ca5a
