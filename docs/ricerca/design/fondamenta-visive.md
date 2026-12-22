# Fondamenta visive di Thock

> Data: 2026-12-14. Scopo: decidere i "mattoni" dell'aspetto di Thock (caratteri, colori, spazi, angoli, ombre, movimento, icone) prima di ricostruire l'interfaccia.
> Segue `docs/ricerca/ui-riferimenti.md` (layout, flussi, comportamenti): qui non si ripete niente di quello, si parla solo di **come appare**.
> Fonti numerate [S1]…[S28], elencate in fondo; ognuna è passata da `~/giuria-ui/verifica.py`.

Parole che tornano spesso:

- **token**: un valore con un nome (`--fg-1 = #21201c`). I componenti usano il nome, mai il valore: cambiando il token cambia tutta l'app.
- **scala** (o rampa): una serie ordinata di sfumature dello stesso colore, dalla più chiara alla più scura (o il contrario nel tema scuro).
- **neutro**: il grigio usato per sfondi, testo e bordi. È il 90% di quello che si vede.
- **accento**: l'unico colore "di marca", usato poco: pulsante principale, selezione, anello di fuoco.
- **contrasto**: quanto il testo si stacca dallo sfondo. Si misura con un rapporto (WCAG, es. 4,5:1) o con un punteggio Lc (APCA, es. Lc 75). Più alto = più leggibile.
- **anello di fuoco** (focus ring): il bordo che mostra quale elemento riceve la tastiera.
- **elevazione**: quanto un elemento "galleggia" sopra gli altri (menu, finestre di dialogo).
- **numeri tabulari**: cifre tutte della stessa larghezza, così `+12` e `+98` stanno in colonna e un contatore che cambia non fa "ballare" il testo.

---

## 1. Cosa fanno i migliori (riassunto delle fonti)

**Radix Colors** [S1][S2]. Ogni colore è una scala di **12 passi**, e ogni passo ha un compito fisso: 1–2 sfondi dell'app, 3–5 sfondi dei componenti (normale, passaggio del mouse, premuto/selezionato), 6–8 bordi (leggero, interattivo, forte/anello di fuoco), 9–10 colore pieno e il suo hover, 11–12 testo (secondario e principale). Garanzia: il passo 11 raggiunge **Lc 60** e il passo 12 **Lc 90** sopra il passo 2 della stessa scala [S1]. Per il grigio si sceglie una variante "intonata" all'accento (Slate, Mauve, Sage, Olive, Sand) [S2]. Vantaggio enorme: nel tema scuro cambiano solo le scale, i compiti dei passi restano uguali.

**Vercel Geist** [S3][S4][S5]. Stessa idea con 10 passi (100–1000): 100–300 sfondi dei componenti, 400–600 bordi, 700–800 sfondi pieni, 900–1000 testo e icone; più due sfondi di pagina [S3]. La tipografia non è un elenco di dimensioni ma di **ruoli** con la misura nel nome: `label-13` (riga singola), `copy-14` (testo su più righe, interlinea più alta), `button-14`, `heading-24`, e varianti `-mono` [S4]. Geist Sans e Geist Mono sono liberi [S5] (Thock li ha già nel tema "Notte").

**Linear** [S6]. Nel ridisegno del 2024 un tema è passato da **98 variabili** a **tre ingressi**: colore di base, accento e contrasto, calcolati nello spazio colore **LCH** (dove "stessa luminosità" vuol dire davvero stessa luminosità percepita). Hanno ridotto il blu nei grigi per un aspetto più neutro, scurito testo e icone in chiaro e schiarito in scuro, e usano **Inter Display** per i titoli e Inter per il resto.

**GitHub Primer** [S8][S9]. Il riferimento per la densità: altezze dei controlli **24 / 28 / 32 / 40 / 48 px**, raggi **3 / 6 / 12 px**, bordi **1 px** (2 px quelli spessi), anello di fuoco **2 px** con scostamento −2 px (cioè disegnato *dentro* l'elemento) [S8]. I token sono a due livelli: primitivi (valori) e funzionali (ruoli) [S9].

**Zed, Warp, Raycast, Ghostty** [S7][S18][S19][S20]. I temi sono **semantici**: Zed descrive un tema con chiavi come `element.background`, `border` (normale, focused, selected), `text` (normale, muted, accent) e `appearance` chiaro/scuro [S7]; Warp ricava un tema da pochi colori (sfondo, testo, accento, colori del terminale) [S19]; in Raycast i colori di sistema si adattano da soli a chiaro e scuro [S20]; Ghostty ha un'opzione `minimum-contrast` che alza il contrasto del testo quando i colori scelti sono troppo vicini [S18].

**GNOME / libadwaita** [S10][S12]. Su Linux il carattere di sistema di GNOME è **Adwaita Sans, una variante di Inter** [S10]: usare Inter fa sembrare Thock "di casa". Regole HIG: pochi stili (Body, Heading, Caption, Title 1–4), pochi pesi e dimensioni, niente corsivo, niente tutto-maiuscolo [S10]. libadwaita espone l'accento scelto dall'utente nel sistema (`--accent-bg-color`, 9 accenti: blu `#3584e4`, verde, giallo, arancio, rosso, rosa, viola, ardesia, ottanio) e colori di stato con coppie "sfondo pieno / testo" separate per chiaro e scuro [S12].

**Caratteri** [S13][S14]. Inter offre `tnum` (numeri tabulari), `zero` (zero barrato), `ss02`/`ss04` (insiemi che distinguono meglio caratteri simili come I, l, 1) e un asse di **dimensione ottica** da "text" (occhio più alto, più leggibile piccolo) a "display" (più pulito per i titoli) [S13]. JetBrains Mono è pensato per il codice, con legature opzionali, licenza OFL [S14].

**Contrasto** [S15]. Livelli APCA: **Lc 90** preferito per testo da leggere (14 px/400 o più), **Lc 75** minimo per testo continuo e per testo non continuo a 15 px/400, **Lc 60** minimo per testo "di contorno" (etichette brevi), **Lc 45** titoli grandi e icone a contorno piccole, **Lc 30** minimo assoluto per segnaposto e testo disattivato, **Lc 15** minimo per divisori e anelli di fuoco spessi [S15].

**Movimento** [S17]. IBM Carbon, il sistema più esplicito sui tempi per strumenti di lavoro: **70 ms** micro-interazioni (pulsanti, interruttori), **110 ms** dissolvenze, **150 ms** piccole espansioni, **240 ms** espansioni e notifiche, **400 ms** grandi espansioni; curve "produttive" `cubic-bezier(0.2, 0, 0.38, 0.9)` (standard), `(0, 0, 0.38, 0.9)` (entrata), `(0.2, 0, 1, 0.9)` (uscita). Dettaglio utile: un pannello laterale che si chiude ma si può riaprire usa la curva *standard*, non quella d'uscita [S17].

**Tailwind v4** [S16]. Le variabili dichiarate in `@theme` diventano classi (`--color-x` → `bg-x`, `text-x`); con `@theme inline` la classe punta alla variabile, quindi il tema si cambia a runtime cambiando la variabile.

## 2. Come funziona oggi in Thock (solo quanto serve)

- `packages/themes/src/themes/*.json`: 9 temi, ognuno con ~40 token piatti (`bg`, `side`, `surface`, `text`, `soft`, `muted`, `accent`, `ok`, `warn`, `radius`, `row-h`, `icon-stroke`…).
- `theme.ts` li scrive come `--thock-*` su `<html>`; `thock-mapping.css` li travasa sui ~60 token ereditati dalla base (`--color-background-secondary-default`…), con una rampa d'accento ricavata a `color-mix`.
- `apps/desktop/src/styles/globals.css` li espone a Tailwind con `@theme inline`; il tema scuro è la classe `.dark` su `<html>`.
- Icone: `lucide-react` 0.562 è già dipendenza di 9 pacchetti. Caratteri: `index.css` importa 13 famiglie (Inter, JetBrains Mono, Geist, Geist Mono, IBM Plex, Manrope, Newsreader…).

Problemi: i colori di stato sono solo due (`ok`, `warn`: manca "errore", "sta lavorando", diff); i grigi sono valori scelti a mano tema per tema, senza garanzia di contrasto; i nomi ereditati sono lunghi e ambigui (`background-tertiary-default`).

**Proposta di integrazione**: tre livelli, come Primer [S9] e Radix [S1].
1. **Primitivi**: scale da 12 passi (`--gray-1…12`, `--accent-1…12`, `--green-*`, `--red-*`, `--amber-*`). Sono l'unica cosa che cambia tra chiaro e scuro, e l'unica cosa che un tema deve dare.
2. **Semantici**: ruoli (`--bg-app`, `--fg-2`, `--line`, `--status-waiting`, `--diff-add-bg`), definiti **una volta sola** sopra i primitivi.
3. **Tailwind**: `@theme inline` espone i semantici come classi (`bg-app`, `text-fg-2`, `border-line`).

Un tema Thock diventa quindi "grigio + accento (+ caratteri)", come Linear [S6]. Durante il passaggio `thock-mapping.css` può far puntare i vecchi nomi ai nuovi (`--color-text-primary: var(--fg-1)`), così i componenti vecchi non si rompono.

## 3. Tipografia

**Caratteri**: interfaccia **Inter Variable** (già incluso; di casa su GNOME perché Adwaita Sans deriva da Inter [S10]); codice e terminale **JetBrains Mono Variable** (già incluso) [S14]. Geist/Geist Mono restano disponibili per i temi che li vogliono [S5]. Le altre 9 famiglie importate in `index.css` andrebbero caricate solo quando un tema le chiede (pesano sull'avvio).

**Scala** (px; il carattere di base del documento resta 16 px, così gli spazi di Tailwind non cambiano):

| Token | Dim./interlinea | Peso | Dove si usa |
|---|---|---|---|
| `caption` | 11 / 16 | 500 | badge, scorciatoie (`Ctrl K`), conteggi minuscoli |
| `small` | 12 / 16 | 400 | riga di stato del composer, metadati, orari, seconda riga nella barra laterale |
| `ui` | **13 / 20** | 400 (500 se attivo) | **predefinito**: righe della barra laterale, menu, pulsanti, schede, campi |
| `read` | 14 / 22 | 400 | testo delle risposte e dei messaggi (regolabile a 15/24 nelle impostazioni) |
| `title-sm` | 14 / 20 | 600 | titoli di sezione, intestazione di un pannello |
| `title` | 16 / 24 | 600 | titolo della conversazione, titoli delle finestre di dialogo |
| `display` | 20 / 28 | 600 | stati vuoti, schermata di benvenuto (usare con parsimonia) |
| `mono` | 12 / 18 | 400 | blocchi di codice, diff, output del terminale e degli strumenti |
| `mono-inline` | 0,92 em | 400 | `codice` dentro una frase |

Regole:
- **Tre pesi soli**: 400, 500, 600. Niente corsivo, niente tutto-maiuscolo nelle etichette (HIG GNOME [S10]).
- **13 px come base** perché è la misura delle app desktop dense (Primer usa controlli da 28–32 px che contengono bene 13 px [S8]); 14 px per leggere a lungo, perché APCA chiede almeno 14 px/400 per Lc 90 sul testo continuo [S15].
- **Numeri tabulari** (`font-variant-numeric: tabular-nums`) su: `+12 −1`, percentuale di contesto, token, orari, contatori, numeri di riga [S13].
- **Interlinea**: 1,5 circa sul testo, più stretta (16/20) sulle righe singole, come la differenza `label`/`copy` di Geist [S4].
- **Funzioni di Inter**: `font-feature-settings: "ss02"` (I/l/1 distinguibili: utile in percorsi e comandi) e `font-optical-sizing: auto` (Inter sceglie da solo il disegno "text" o "display" in base alla misura) [S13]. Niente spaziatura tra lettere a mano, tranne `-0.01em` su `display`.
- **Monospaziato solo per ciò che è codice o macchina**: codice, diff, terminale, percorsi, nomi di comandi e modelli quando sono identificativi (`claude-opus-…`). Non per decorare.

## 4. Colori

### 4.1 Scelte

- **Neutro: Radix Sand** [S2], un grigio leggermente caldo. Linear ha tolto il blu dai grigi per lo stesso motivo [S6]: con un accento blu-indaco, un grigio caldo evita l'effetto "tutto azzurrino".
- **Accento: Radix Indigo**. Blu-violetto sobrio, distinto dal verde/rosso/ambra di stato. Si sostituisce cambiando una scala.
- **Stato: Green, Red, Amber** di Radix: le stesse scale da 12 passi, quindi stesso schema d'uso.
- Valori esatti presi dal pacchetto `@radix-ui/colors` 3.0.0 (scaricati il 2026-12-14).

### 4.2 Neutro (Sand)

| Passo | Compito | Chiaro | Scuro |
|---|---|---|---|
| 1 | sfondo della conversazione e del riquadro destro | `#fdfdfc` | `#111110` |
| 2 | sfondo barra laterale, blocchi di codice, schede strumenti | `#f9f9f8` | `#191918` |
| 3 | sfondo controlli; hover delle righe trasparenti | `#f1f0ef` | `#222221` |
| 4 | hover dei controlli; riga selezionata | `#e9e8e6` | `#2a2a28` |
| 5 | premuto; selezionato + hover | `#e2e1de` | `#31312e` |
| 6 | divisori, bordi non interattivi | `#dad9d6` | `#3b3a37` |
| 7 | bordo dei campi e dei pulsanti | `#cfceca` | `#494844` |
| 8 | bordo forte, hover dei campi | `#bcbbb5` | `#62605b` |
| 9 | testo terziario (segnaposto, disattivato, orari) | `#8d8d86` | `#6f6d66` |
| 10 | hover del passo 9 | `#82827c` | `#7c7b74` |
| 11 | testo secondario, icone normali | `#63635e` | `#b5b3ad` |
| 12 | testo principale, icone attive | `#21201c` | `#eeeeec` |

### 4.3 Accento e stati (passi usati)

| Scala | 3 (sfondo tenue) | 5 (sfondo più forte) | 9 (pieno) | 10 (hover pieno) | 11 (testo/icona) |
|---|---|---|---|---|---|
| Indigo chiaro | `#edf2fe` | `#d2deff` | `#3e63dd` | `#3358d4` | `#3a5bc7` |
| Indigo scuro | `#182449` | `#253974` | `#3e63dd` | `#5472e4` | `#9eb1ff` |
| Green chiaro | `#e6f6eb` | `#c4e8d1` | `#30a46c` | `#2b9a66` | `#218358` |
| Green scuro | `#132d21` | `#174933` | `#30a46c` | `#33b074` | `#3dd68c` |
| Red chiaro | `#feebec` | `#ffcdce` | `#e5484d` | `#dc3e42` | `#ce2c31` |
| Red scuro | `#3b1219` | `#611623` | `#e5484d` | `#ec5d5e` | `#ff9592` |
| Amber chiaro | `#fff7c2` | `#fbe577` | `#ffc53d` | `#ffba18` | `#ab6400` |
| Amber scuro | `#302008` | `#4d3000` | `#ffc53d` | `#ffd60a` | `#ffca16` |

### 4.4 Ruoli di stato e diff

| Ruolo | Colore (icona/testo) | Sfondo tenue | Forma dell'icona |
|---|---|---|---|
| sta lavorando | indigo 11 | indigo 3 | cerchio che gira |
| **aspetta te** (permesso, domanda) | amber 11 | amber 3 | mano alzata, pulsa lentamente |
| finito | green 11 | green 3 | cerchio con spunta |
| errore | red 11 | red 3 | cerchio con X |
| attenzione | amber 11 | amber 3 | triangolo |
| diff: riga aggiunta | segno `+` e barra a sinistra green 9 | green 3 (parola cambiata: green 5) | — |
| diff: riga tolta | segno `−` e barra red 9 | red 3 (parola cambiata: red 5) | — |

Perché così: **il colore non deve mai essere l'unico segnale** (chi non distingue rosso e verde, o lo schermo al sole): ogni stato ha anche una forma diversa. "Aspetta te" e "attenzione" condividono l'ambra, ma la mano e il triangolo li distinguono; l'ambra è il colore che più chiama l'occhio senza dire "errore". Il testo dentro le righe di diff resta neutro 12: il colore sta nello sfondo e nella barra, così il codice resta leggibile. Pulsanti pieni con testo: solo accento (bianco su indigo 9 = **5,2:1**); sull'ambra 9 il testo va scuro (`#21201c`), come fa libadwaita con `--warning-fg-color` scuro [S12].

### 4.5 Contrasto: obiettivi e verifica

Obiettivi: testo da leggere ≥ **Lc 75** (meglio 90); etichette ≥ **Lc 60**; testo disattivato/segnaposto ≥ **Lc 30**; icone a contorno piccole ≥ **Lc 45**; divisori e anelli di fuoco ≥ **Lc 15** [S15]. In parallelo i rapporti WCAG 2.x classici (4,5:1 testo normale, 3:1 elementi non testuali): le pagine W3C bloccano lo strumento di verifica, quindi non le cito come fonte, ma sono lo standard di legge in molti Paesi.

Rapporti WCAG calcolati sui valori proposti:

| Coppia | Chiaro | Scuro |
|---|---|---|
| testo 12 su sfondo 1 | 16,0:1 | 16,3:1 |
| testo 11 su sfondo 2 (barra laterale) | 5,7:1 | 8,4:1 |
| testo 9 su sfondo 1 (solo testo non essenziale) | 3,3:1 | 3,7:1 |
| bianco su indigo 9 (pulsante principale) | 5,2:1 | 5,2:1 |
| verde / rosso / ambra 11 su sfondo 1 | 4,6 / 5,1 / 4,5:1 | 10,1 / 9,0 / 12,3:1 |
| anello di fuoco indigo 9 su sfondo 1 | 5,1:1 | 3,6:1 |

Radix garantisce inoltre Lc 60 (passo 11) e Lc 90 (passo 12) sul passo 2 [S1]. Il passo 9 è sotto 4,5:1: va usato solo per ciò che si può non leggere (segnaposto, orari accanto a un titolo).

## 5. Spazi, dimensioni, angoli

**Spazi**: griglia da **4 px**, la stessa di Tailwind (`p-1` = 4 px) e di Primer [S8]. Valori usati: 2, 4, 6, 8, 12, 16, 20, 24, 32, 48. Regola pratica: 4 tra icona e testo vicini, 8 tra controlli in una barra, 12 dentro una scheda, 16 tra blocchi della conversazione, 24 tra sezioni.

**Altezze** (dalla scala Primer [S8]):

| Elemento | Altezza |
|---|---|
| pulsante-icona dentro una riga, chip | 24 px |
| riga della barra laterale, voce di menu, scheda, pulsante normale | **28 px** |
| campo di testo, pulsanti del composer, riga della palette comandi | 32 px |
| barra del titolo / barra superiore | 40 px |

La barra laterale passa da 36 px (oggi) a 28 px per riga: ci stanno più conversazioni senza scorrere.

**Larghezze**: barra laterale 260 px (ridimensionabile 200–400); riquadro destro 480 px (360–50% della finestra); colonna della conversazione al massimo **760 px** di testo (righe troppo lunghe stancano), centrata.

**Angoli** (si usano quelli già presenti in Tailwind v4, nessun token nuovo):

| Classe | Raggio | Dove |
|---|---|---|
| `rounded-sm` | 4 px | badge, tasti delle scorciatoie, caselle di spunta |
| `rounded-md` | 6 px | pulsanti, campi, righe selezionate |
| `rounded-lg` | 8 px | blocchi di codice, schede degli strumenti, composer, menu |
| `rounded-xl` | 12 px | finestre di dialogo, palette comandi |
| `rounded-full` | — | pallini di stato, pillole |

Sono i valori di Primer (3/6/12 [S8]) arrotondati alla griglia da 4. Regola: un elemento dentro un altro ha un raggio **più piccolo** del contenitore.

## 6. Bordi, ombre, elevazione

**Dentro la finestra niente ombre**: le zone si separano con **un cambio di sfondo** (barra laterale passo 2, conversazione passo 1) e **bordi da 1 px** al passo 6. Le ombre si riservano a ciò che galleggia sopra il contenuto, così "ombra" vuol dire sempre "questo sta sopra e si chiude con Esc".

| Livello | Cosa | Sfondo | Bordo | Ombra |
|---|---|---|---|---|
| 0 | conversazione, riquadri | 1 (barra laterale: 2) | divisori 1 px passo 6 | nessuna |
| 1 | schede dentro la conversazione (strumenti, codice, permessi) | 2 | 1 px passo 6 | nessuna |
| 2 | menu, popover, suggerimenti, completamento `@` | chiaro 1 / scuro 3 | 1 px passo 6 | `shadow-popover` |
| 3 | finestra di dialogo, palette comandi | chiaro 1 / scuro 2 | 1 px passo 6 | `shadow-dialog` + velo dietro |
| — | notifica a comparsa (toast) | come livello 2 | | `shadow-popover` |

Nel tema scuro le ombre si vedono poco: l'elevazione si mostra **schiarendo la superficie** (passo 3 per i menu) e tenendo il bordo. Il velo dietro le finestre di dialogo: nero al 30% in chiaro, al 60% in scuro.

**Anello di fuoco**: 2 px pieno, colore accento 9, solo con `:focus-visible` (cioè quando si usa la tastiera, non al clic). Fuori dall'elemento con 1 px di stacco su pulsanti e campi; **dentro** (scostamento −2 px, come Primer [S8]) sulle righe di elenchi e schede, che altrimenti verrebbero tagliate dal contenitore.

## 7. Movimento

| Token | Durata | Uso in Thock |
|---|---|---|
| `--dur-instant` | 70 ms | colore al passaggio del mouse, pressione di un pulsante, interruttori |
| `--dur-fast` | 110 ms | apertura menu, tooltip, dissolvenze |
| `--dur-base` | 150 ms | espandere/chiudere una riga di strumento, una fisarmonica |
| `--dur-slow` | 240 ms | aprire/chiudere il riquadro destro, notifiche a comparsa, finestre di dialogo |

Curve: `--ease-standard: cubic-bezier(0.2, 0, 0.38, 0.9)`, `--ease-enter: cubic-bezier(0, 0, 0.38, 0.9)`, `--ease-exit: cubic-bezier(0.2, 0, 1, 0.9)` [S17]. Il riquadro destro usa `standard` sia in apertura sia in chiusura (si riapre spesso [S17]). Niente oltre 240 ms: è uno strumento di lavoro. Il testo che arriva in streaming **non** si anima parola per parola. Con l'impostazione di sistema "riduci movimento" (`prefers-reduced-motion: reduce`) tutte le durate vanno a 0 e i cerchi che girano diventano un'icona ferma.

## 8. Icone

### 8.1 Quale libreria

| | Lucide | Phosphor | Tabler | Remix |
|---|---|---|---|---|
| Licenza | ISC (permissiva) | MIT [S23] | MIT [S24] | **Remix Icon License v1.0**, aggiornata a gennaio 2026 [S25] |
| Quante | ~3.800 file nella 0.562 installata (alcuni alias) | 9.000+ moduli (icone × 6 pesi) [S23] | 5.618 contorno + 1.373 piene [S24] | 3.200+ [S25] |
| Griglia / tratto | 24 px, tratto 2 px, angoli e terminazioni arrotondati, regole scritte [S21] | 6 pesi: thin, light, regular, bold, fill, duotone [S23] | 24 px, tratto 2 px regolabile [S24] | 24 px, contorno + pieno [S25] |
| Concetti da sviluppatore | `git-branch`, `git-commit-horizontal`, `git-fork`, `file-diff`, `terminal`, `square-terminal`, `bot`, `plug`, `shield-*`, `folder-git-2` | buoni, stile più morbido | i più numerosi, molte icone di marchi | buoni, solo coppie contorno/pieno |
| React e peso | `lucide-react`, `sideEffects: false` (si includono solo le icone usate); tratto fisso con `absoluteStrokeWidth` [S22] | serve importare per percorso (`/dist/csr/…`) per non rallentare il bundler [S23] | `@tabler/icons-react` [S24] | — |
| Già in Thock | **sì, in 9 pacchetti** | no | no | no |

**Scelta: Lucide.** È già ovunque nel codice (zero migrazione), ha regole di disegno scritte che rendono il tratto uniforme [S21], copre git/terminale/diff/agente, e la licenza è la più semplice. Phosphor è più ricco di pesi ma il suo stile morbido stona con un'app da terminale e il pacchetto pesa sul bundler; Tabler è un'ottima riserva (stessa griglia e tratto, si mescola bene se manca un'icona); Remix è scartato per la licenza propria, cambiata da poco.

Cosa manca in Lucide: un simbolo per **MCP** e i **marchi** degli agenti (Lucide non accetta loghi per motivi legali [S26]). Per MCP si usa `plug`; se serve un'icona propria, si disegna sulla stessa griglia 24 px con le regole di [S21] e si mette in `packages/ui` accanto alle altre.

### 8.2 Misure e tratto per contesto

In Lucide lo spessore `strokeWidth` è misurato sulla griglia da 24: alla misura 16 px uno spessore 1,5 diventa 1 px reale, nitido [S22]. Decisione di Simone (dicembre 2026): si usa il tratto 2 di Lucide, perché l'1,5 risultava sbiadito (`iconSizes` in `packages/ui/src/kit/icons.ts`).

| Contesto | Misura | `strokeWidth` | Colore |
|---|---|---|---|
| barra laterale, intestazione, menu, pulsanti | **16 px** | 2 | come il testo accanto (fg-2; fg-1 se attivo) |
| riga di stato del composer, righe degli strumenti, badge | 14 px | 2 | fg-2, o colore di stato |
| pallino di stato nella barra laterale | 8 px (cerchio pieno) o icona 14 px | — / 1,75 | colore di stato |
| stati vuoti | 32 px | 1,5 | fg-3 |

Mai icone su sfondo colorato "a pastiglia" (Linear le ha tolte [S6]); mai due misure diverse sulla stessa riga.

### 8.3 Icona + testo o icona sola

- **Icona sola** solo per gesti universali: chiudi (`x`), nuovo (`plus` / `square-pen`), cerca, impostazioni, copia, altro (`ellipsis`), apri/chiudi riquadro, invia (`arrow-up`), ferma (`square`). Sempre con **tooltip** che dice nome + scorciatoia ("Nuova conversazione · Ctrl N"), alla Raycast.
- **Icona + testo** per tutto il resto: modalità di permesso, motore/modello, Stage/Scarta/Commit, schede del riquadro destro, voci di menu.
- Nella barra laterale la riga della conversazione ha solo l'icona di stato a sinistra e il titolo: lo stato è spiegato dal tooltip.

### 8.4 Mappa concetto → icona (nomi Lucide verificati nella 0.562 installata)

| Area | Concetto → icona |
|---|---|
| Navigazione | progetto → `folder` (`folder-git-2` se è un repository git) · conversazione → `message-square` · nuova conversazione → `square-pen` · cerca → `search` · palette comandi → `command` · impostazioni → `settings` · archivia → `archive` · ripristina a qui → `history` |
| Motori | Claude Code, Codex, Gemini CLI, OpenCode → marchio ufficiale (§8.5), riserva `bot` · API remota → `cloud` · modello locale → `cpu` · uso del contesto → `gauge` |
| Permessi | solo lettura / piano → `eye` · chiedi sempre → `shield` · accetta modifiche → `file-check` · automatico → `shield-check` · senza limiti (nascosto, rosso) → `shield-off` · richiesta di permesso → `shield-question` |
| Strumenti | legge → `file-text` · modifica → `file-pen-line` · crea → `file-plus` · elimina → `file-x` · esegue un comando → `terminal` · cerca nel codice → `text-search` · cerca file per nome → `file-search` · web → `globe` · MCP → `plug` · sotto-agente → `bot` · elenco attività → `list-todo` · ragionamento → `brain` |
| Stati | sta lavorando → `loader-circle` (gira) · aspetta te → `hand` · finito → `circle-check` · errore → `circle-x` · attenzione → `triangle-alert` · in coda → `clock` |
| Riquadro destro | Modifiche → `file-diff` · Terminale → `square-terminal` · File → `folder-tree` · apri/chiudi → `panel-right-open` / `panel-right-close` |
| Git | stage / togli → `plus` / `minus` · scarta → `undo-2` · commit → `git-commit-horizontal` · ramo → `git-branch` · worktree → `folder-git-2` |
| Messaggio | copia → `copy` · riprova → `rotate-ccw` · dirama da qui (fork) → `git-fork` · interrompi → `square` · allega → `paperclip` · menziona → `at-sign` · invia → `arrow-up` |

Regola: **un concetto = un'icona in tutta l'app**, e la stessa icona non indica due cose diverse (per questo il comando eseguito è `terminal` e la scheda Terminale è `square-terminal`).

### 8.5 Marchi dei motori, in modo legale

I loghi (Claude, OpenAI/Codex, Gemini, OpenCode) sono marchi registrati con regole d'uso che **non permettono di modificarli** [S26]. Quindi:
1. Prendere l'SVG dalla **pagina ufficiale dei materiali del marchio** di ciascuna azienda (Lucide stesso indica questa strada [S26]); Simple Icons [S28] è comodo ma avverte che la licenza CC0 non copre ogni icona e che **va controllata la guida del marchio** e chiesto il permesso dove serve [S27].
2. Non ridisegnarli a tratto, non ricolorarli se la guida non lo consente (la versione monocromatica è spesso ammessa: va verificato caso per caso).
3. Mostrarli piccoli (14–16 px) e **sempre col nome accanto** ("Claude Code"): servono a riconoscere il motore, non a suggerire un accordo con l'azienda. Una riga nelle informazioni su Thock: "I marchi appartengono ai rispettivi proprietari; Thock non è affiliato".
4. Tenere per ogni file SVG una nota con fonte e data del download, così si ricontrolla quando le regole cambiano [S27].
5. Se un marchio non ha guida chiara: riquadro neutro con iniziale (es. "G") o `bot`, più il nome.

### Compatibilità con `docs/ui-ux-spec.md`

Le regole già in uso restano valide salvo decisione esplicita: oggi la barra laterale si apre/chiude in 300 ms, `Collapsible` in 200 ms, i tooltip compaiono dopo 500 ms con 150 ms di entrata, e le impostazioni offrono dimensioni del carattere regolabili (predefinite 16 / 14 / 13 px per interfaccia, contenuto, codice). Questa proposta porta l'interfaccia a 13 px e le animazioni a ≤ 240 ms: le misure della §3 vanno quindi lette come **predefinite**, scalate dall'impostazione dell'utente, e ogni cambio di durata o di aspetto base va riportato in `docs/ui-ux-spec.md` nello stesso commit, come chiede `AGENTS.md`.

## 9. Blocco CSS pronto da incollare

Va in un file nuovo (es. `packages/ui/src/styles/tokens.css`) importato in `globals.css` **prima** di `thock-mapping.css`. I semantici sono definiti una volta: in `.dark` cambiano solo primitivi e ombre.

```css
:root {
  /* ----- Primitivi: neutro (Radix Sand) ----- */
  --gray-1:#fdfdfc; --gray-2:#f9f9f8; --gray-3:#f1f0ef; --gray-4:#e9e8e6;
  --gray-5:#e2e1de; --gray-6:#dad9d6; --gray-7:#cfceca; --gray-8:#bcbbb5;
  --gray-9:#8d8d86; --gray-10:#82827c; --gray-11:#63635e; --gray-12:#21201c;
  /* ----- Primitivi: accento (Radix Indigo) e stati (passi usati) ----- */
  --accent-3:#edf2fe; --accent-5:#d2deff; --accent-9:#3e63dd; --accent-10:#3358d4; --accent-11:#3a5bc7;
  --green-3:#e6f6eb; --green-5:#c4e8d1; --green-9:#30a46c; --green-11:#218358;
  --red-3:#feebec;   --red-5:#ffcdce;   --red-9:#e5484d;   --red-11:#ce2c31;
  --amber-3:#fff7c2; --amber-5:#fbe577; --amber-9:#ffc53d; --amber-11:#ab6400;
  --overlay: rgb(0 0 0 / 0.3);
  --shadow-popover-value: 0 4px 12px rgb(0 0 0 / 0.08), 0 1px 2px rgb(0 0 0 / 0.06);
  --shadow-dialog-value: 0 16px 48px rgb(0 0 0 / 0.16), 0 2px 6px rgb(0 0 0 / 0.08);
  --bg-popover: var(--gray-1);
  --bg-dialog: var(--gray-1);

  /* ----- Semantici (uguali in chiaro e scuro) ----- */
  --bg-app: var(--gray-1);         /* conversazione, riquadro destro */
  --bg-sidebar: var(--gray-2);
  --bg-raised: var(--gray-2);      /* schede strumenti, codice, permessi */
  --bg-control: var(--gray-3);
  --bg-hover: var(--gray-3);
  --bg-selected: var(--gray-4);
  --bg-pressed: var(--gray-5);
  --line-subtle: var(--gray-6);    /* divisori */
  --line: var(--gray-7);           /* campi, pulsanti */
  --line-strong: var(--gray-8);
  --fg-1: var(--gray-12);          /* testo principale */
  --fg-2: var(--gray-11);          /* secondario, icone */
  --fg-3: var(--gray-9);           /* segnaposto, disattivato */
  --accent: var(--accent-9);
  --accent-hover: var(--accent-10);
  --accent-text: var(--accent-11);
  --accent-soft: var(--accent-3);
  --on-accent: #ffffff;
  --on-amber: #21201c;
  --focus-ring: var(--accent-9);
  --status-working: var(--accent-11);  --status-working-bg: var(--accent-3);
  --status-waiting: var(--amber-11);   --status-waiting-bg: var(--amber-3);
  --status-done: var(--green-11);      --status-done-bg: var(--green-3);
  --status-error: var(--red-11);       --status-error-bg: var(--red-3);
  --status-warning: var(--amber-11);   --status-warning-bg: var(--amber-3);
  --diff-add-bg: var(--green-3); --diff-add-word: var(--green-5); --diff-add-mark: var(--green-9);
  --diff-del-bg: var(--red-3);   --diff-del-word: var(--red-5);   --diff-del-mark: var(--red-9);

  /* ----- Caratteri ----- */
  --font-ui: "Inter Variable", "Adwaita Sans", system-ui, sans-serif;
  --font-code: "JetBrains Mono Variable", "Adwaita Mono", ui-monospace, monospace;

  /* ----- Movimento ----- */
  --dur-instant: 70ms; --dur-fast: 110ms; --dur-base: 150ms; --dur-slow: 240ms;
  --ease-standard: cubic-bezier(0.2, 0, 0.38, 0.9);
  --ease-enter: cubic-bezier(0, 0, 0.38, 0.9);
  --ease-exit: cubic-bezier(0.2, 0, 1, 0.9);
}

.dark {
  --gray-1:#111110; --gray-2:#191918; --gray-3:#222221; --gray-4:#2a2a28;
  --gray-5:#31312e; --gray-6:#3b3a37; --gray-7:#494844; --gray-8:#62605b;
  --gray-9:#6f6d66; --gray-10:#7c7b74; --gray-11:#b5b3ad; --gray-12:#eeeeec;
  --accent-3:#182449; --accent-5:#253974; --accent-9:#3e63dd; --accent-10:#5472e4; --accent-11:#9eb1ff;
  --green-3:#132d21; --green-5:#174933; --green-9:#30a46c; --green-11:#3dd68c;
  --red-3:#3b1219;   --red-5:#611623;   --red-9:#e5484d;   --red-11:#ff9592;
  --amber-3:#302008; --amber-5:#4d3000; --amber-9:#ffc53d; --amber-11:#ffca16;
  --overlay: rgb(0 0 0 / 0.6);
  --shadow-popover-value: 0 4px 12px rgb(0 0 0 / 0.5);
  --shadow-dialog-value: 0 16px 48px rgb(0 0 0 / 0.6);
  --bg-popover: var(--gray-3);     /* in scuro l'elevazione si vede schiarendo */
  --bg-dialog: var(--gray-2);
}

@media (prefers-reduced-motion: reduce) {
  :root { --dur-instant: 0ms; --dur-fast: 0ms; --dur-base: 0ms; --dur-slow: 0ms; }
}

/* ----- Esposizione a Tailwind v4: bg-app, text-fg-2, border-line, ... ----- */
@theme inline {
  --color-app: var(--bg-app); --color-sidebar: var(--bg-sidebar); --color-raised: var(--bg-raised);
  --color-popover: var(--bg-popover); --color-dialog: var(--bg-dialog); --color-control: var(--bg-control);
  --color-hover: var(--bg-hover); --color-selected: var(--bg-selected); --color-pressed: var(--bg-pressed);
  --color-line-subtle: var(--line-subtle); --color-line: var(--line); --color-line-strong: var(--line-strong);
  --color-fg-1: var(--fg-1); --color-fg-2: var(--fg-2); --color-fg-3: var(--fg-3);
  --color-accent: var(--accent); --color-accent-hover: var(--accent-hover); --color-accent-text: var(--accent-text);
  --color-accent-soft: var(--accent-soft); --color-on-accent: var(--on-accent);
  --color-working: var(--status-working);   --color-working-bg: var(--status-working-bg);
  --color-waiting: var(--status-waiting);   --color-waiting-bg: var(--status-waiting-bg);
  --color-done: var(--status-done);         --color-done-bg: var(--status-done-bg);
  --color-error: var(--status-error);       --color-error-bg: var(--status-error-bg);
  --color-warning: var(--status-warning);   --color-warning-bg: var(--status-warning-bg);
  --color-diff-add: var(--diff-add-bg);  --color-diff-add-word: var(--diff-add-word);  --color-diff-add-mark: var(--diff-add-mark);
  --color-diff-del: var(--diff-del-bg);  --color-diff-del-word: var(--diff-del-word);  --color-diff-del-mark: var(--diff-del-mark);
  --font-sans: var(--font-ui); --font-mono: var(--font-code);
  --text-caption: 11px;  --text-caption--line-height: 16px; --text-caption--font-weight: 500;
  --text-small: 12px;    --text-small--line-height: 16px;
  --text-ui: 13px;       --text-ui--line-height: 20px;
  --text-read: 14px;     --text-read--line-height: 22px;
  --text-title-sm: 14px; --text-title-sm--line-height: 20px; --text-title-sm--font-weight: 600;
  --text-title: 16px;    --text-title--line-height: 24px;    --text-title--font-weight: 600;
  --text-display: 20px;  --text-display--line-height: 28px;  --text-display--font-weight: 600;
  --text-code: 12px;     --text-code--line-height: 18px;
  --shadow-popover: var(--shadow-popover-value); --shadow-dialog: var(--shadow-dialog-value);
  --ease-thock: var(--ease-standard); /* classe ease-thock */
}
```

Attenzione: `--color-accent` esiste già in `thock-mapping.css` come rampa `--color-accent-50…950`; i nomi qui sopra non si scontrano (nessun suffisso numerico), ma nel passaggio conviene sostituire quella rampa con la scala a 12 passi. I radii restano quelli predefiniti di Tailwind (`rounded-sm/md/lg/xl` = 4/6/8/12 px).

Base globale suggerita: `body { font: 400 13px/20px var(--font-ui); font-feature-settings: "ss02"; font-optical-sizing: auto; color: var(--fg-1); background: var(--bg-app); }` e `:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }`.

## 10. Come un tema resta personalizzabile

- Un tema = **una scala neutra + una scala d'accento** (+ facoltativi caratteri e raggio). Tutto il resto viene dai semantici. È lo schema di Linear (3 ingressi invece di 98 [S6]) e di Warp [S19].
- I 9 temi esistenti si convertono scegliendo per ciascuno la scala Radix più vicina (Slate, Mauve, Sage, Olive, Sand per i grigi [S2]); i temi "fuori scala" (Industriale, Rack) possono dare le 12 tinte a mano.
- **Accento di sistema** come opzione: su GNOME leggere l'accento scelto dall'utente (i 9 colori libadwaita [S12]) e generare la scala; da decidere se vale la complessità.
- **Controllo automatico**: un test che, per ogni tema, calcola il contrasto fg-1/fg-2 su bg-app e bg-sidebar e fallisce sotto le soglie del §4.5 (come la garanzia di Radix [S1] e l'idea del `minimum-contrast` di Ghostty [S18]).

---

## Fonti

Verifica con `python3 ~/giuria-ui/verifica.py stdin` il 2026-12-14.
**43 indirizzi controllati, 29 reggono.** Dei 14 scartati: 6 pagine vere dove lo strumento non trova il testo (documentazione temi di Zed e schema JSON, tipografia Primer, classi di stile libadwaita, pagina JetBrains Mono, MDN), 5 bloccati (w3.org ×3, Apple HIG, sito Phosphor), 2 pagine inesistenti (alpha di Radix, metriche dinamiche di Inter: risultava "confermata" ma è una pagina 404 servita con codice 200, quindi scartata a mano). Nel testo ne uso 27: le due che reggono ma restano fuori sono `vercel.com/font` (doppione di [S5]) e la pagina "UI styling" dell'HIG GNOME (non letta a fondo).
I valori dei colori vengono dal pacchetto `@radix-ui/colors` 3.0.0 su unpkg; i nomi delle icone e la licenza ISC di Lucide dal pacchetto `lucide-react` 0.562 installato nel repo.

- [S1] Radix Colors — Understanding the scale: https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale
- [S2] Radix Colors — Composing a palette: https://www.radix-ui.com/colors/docs/palette-composition/composing-a-palette
- [S3] Vercel Geist — Colors: https://vercel.com/geist/colors
- [S4] Vercel Geist — Typography: https://vercel.com/geist/typography
- [S5] Geist font (repository): https://github.com/vercel/geist-font
- [S6] Linear — How we redesigned the Linear UI: https://linear.app/now/how-we-redesigned-the-linear-ui
- [S7] Zed Docs — Theme extensions: https://zed.dev/docs/extensions/themes
- [S8] Primer — Size primitives: https://primer.style/foundations/primitives/size
- [S9] Primer primitives (repository): https://github.com/primer/primitives
- [S10] GNOME HIG — Typography: https://developer.gnome.org/hig/guidelines/typography.html
- [S12] libadwaita — CSS variables: https://gnome.pages.gitlab.gnome.org/libadwaita/doc/main/css-variables.html
- [S13] Inter: https://rsms.me/inter/
- [S14] JetBrains Mono (repository): https://github.com/JetBrains/JetBrainsMono
- [S15] APCA in a Nutshell: https://git.apcacontrast.com/documentation/APCA_in_a_Nutshell
- [S16] Tailwind CSS — Theme variables: https://tailwindcss.com/docs/theme
- [S17] IBM Carbon — Motion: https://carbondesignsystem.com/elements/motion/overview/
- [S18] Ghostty — Configuration reference: https://ghostty.org/docs/config/reference
- [S19] Warp Docs — Custom themes: https://docs.warp.dev/terminal/appearance/custom-themes
- [S20] Raycast API — Colors: https://developers.raycast.com/api-reference/user-interface/colors
- [S21] Lucide — Icon design guide: https://lucide.dev/guide/design/icon-design-guide
- [S22] Lucide — Stroke width: https://lucide.dev/guide/basics/stroke-width
- [S23] Phosphor Icons for React: https://github.com/phosphor-icons/react
- [S24] Tabler Icons: https://github.com/tabler/tabler-icons
- [S25] Remix Icon: https://github.com/Remix-Design/RemixIcon
- [S26] Lucide — Brand logos statement: https://github.com/lucide-icons/lucide/blob/main/BRAND_LOGOS_STATEMENT.md
- [S27] Simple Icons — Disclaimer: https://github.com/simple-icons/simple-icons/blob/develop/DISCLAIMER.md
- [S28] Simple Icons: https://simpleicons.org/

Numero mancante (S11): fonte che regge ma non usata.
