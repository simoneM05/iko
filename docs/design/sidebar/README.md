# Sidebar: prototipi

Stato al 30 dicembre 2026: **proposta, non ancora scelta e non ancora nell'app**.
Le pagine si aprono con doppio clic, funzionano da sole e usano dati inventati.

| Pagina | Cosa è |
| --- | --- |
| [`semplice.html`](semplice.html) | La proposta attuale, ridotta all'essenziale |
| [`completa.html`](completa.html) | La versione precedente, scartata: troppe cose insieme |
| [`proposte.html`](proposte.html) | Le prime tre idee accanto alla sidebar di oggi |

## La proposta attuale

![Sidebar semplice](img/semplice.webp)

| Tema scuro | Menu in basso |
| --- | --- |
| ![Tema scuro](img/semplice-scuro.webp) | ![Menu](img/semplice-menu.webp) |

| Selezione | Spostamento |
| --- | --- |
| ![Selezione](img/semplice-selezione.webp) | ![Spostamento](img/semplice-spostamento.webp) |

- In alto solo cerca e nuova chat. Il campo di ricerca appare quando serve.
- Una lista sola: progetti e chat. Circa quattro chat per progetto, poi «Tutte le N». Le chat attive, fissate o aperte si vedono sempre.
- Tre segni di stato: mano arancione (aspetta te), griglia (lavora), punto (da leggere). Un progetto chiuso mostra il più importante.
- Trascinare sposta chat e progetti. Tra le fissate si fissa, sul foglio si apre di fianco. Da tastiera: Alt e frecce.
- Ctrl clic e Maiusc clic scelgono più chat. Una barra di una riga agisce su tutte.
- Il resto sta nel menu «…» in basso e nel tasto destro.

Tolti rispetto alla versione completa: sezione «Attive», titoli, orari, conteggi, versione dell'app, varianti di aspetto.

## Le versioni precedenti

![Versione completa](img/completa.webp)

![Tre proposte](img/proposte.webp)

## Limiti noti

- Provata solo in Chromium senza finestra, non in Kitsubi (WebKitGTK) né con un mouse vero.
- Trascinando in prima posizione, la linea di arrivo copre il nome del progetto.

## Prossimi passi

1. Scegliere: va bene così o si toglie ancora qualcosa?
2. Portarla nell'app sul ramo `feat/sidebar-redesign`. Codice: `apps/desktop/src/shell/sidebar/` e `packages/chat/src/features/chat/sidebar-order.ts`.
3. Tenere tutte le voci dei menu di oggi (copia, apri di fianco, worktree, alias, icona, motore, archivio).
4. Aggiornare `docs/ui-ux-spec.md`, testi in italiano e inglese, test.
5. Poi: menu dei permessi (#229) e stati del pannello artifact (#226).

`tests/browser/release-shots.html?crowd` riempie la sidebar vera con circa 120 chat inventate, per confrontare.

Controllo del prototipo: `node docs/design/sidebar/check.mjs 1`, poi `2` e `3`.
