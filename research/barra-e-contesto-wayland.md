# Barra rapida e contesto automatico su Ubuntu GNOME Wayland

Ricerca per la issue #3. Domanda: su Ubuntu 26.04 con GNOME e Wayland, cosa può fare un'app Tauri 2 per la barra rapida (scorciatoia globale, finestra in primo piano e centrata) e per il contesto automatico (testo selezionato, appunti, schermata, finestra o file attivo).

Solo fatti e implicazioni, nessuna decisione.

## Il PC di riferimento (verificato con comandi di sola lettura, 2026-12-13)

| Cosa | Valore | Comando |
|---|---|---|
| Sistema | Ubuntu 26.04.1 LTS | `lsb_release -ds` |
| GNOME Shell | 50.1 | `gnome-shell --version` |
| Sessione | `wayland`, con Xwayland attivo (`DISPLAY=:0`) | `echo $XDG_SESSION_TYPE`, `ps` |
| xdg-desktop-portal | 1.21.1 | `dpkg -l` |
| xdg-desktop-portal-gnome | 50.0 | `dpkg -l` |
| Backend portali | `gnome.portal`, `gtk.portal`, `gnome-keyring.portal`; preferito `gnome;gtk` | `ls /usr/share/xdg-desktop-portal/portals`, `gnome-portals.conf` |
| Portale GlobalShortcuts | presente, `version = 1`, servito dal backend GNOME | `gdbus introspect --session -d org.freedesktop.portal.Desktop -o /org/freedesktop/portal/desktop` |
| Portale Screenshot | `version = 2` (manca la versione 3 con l'opzione `target`) | idem |
| Portale ScreenCast | `version = 5`, `AvailableSourceTypes = 7` (schermo, finestra, virtuale) | idem |
| Portale Clipboard | `version = 1` | idem |
| Registro app non sandbox | `org.freedesktop.host.portal.Registry` presente | idem |
| Finestre nuove centrate | `org.gnome.mutter center-new-windows = true` | `gsettings get` |
| Incolla con tasto centrale | `gtk-enable-primary-paste = false` | `gsettings get` |
| Estensioni utente attive | nessuna (`enabled-extensions = []`) | `gsettings get org.gnome.shell enabled-extensions` |
| Lettura appunti da client X11 senza focus | funziona: `xclip -o -selection primary` e `-selection clipboard` restituiscono dati (letti solo i byte, non il contenuto) | `xclip ... \| wc -c` |

## Tabella: capacità → si può / come / limiti

| Capacità | Si può? | Come | Limiti |
|---|---|---|---|
| Scorciatoia globale | Sì, ma **non** con il plugin Tauri così com'è | (a) portale `GlobalShortcuts` via D-Bus (crate `ashpd` o `zbus`); (b) scorciatoia personalizzata di GNOME che lancia un comando che "sveglia" l'app già aperta; (c) forzare l'app in Xwayland | Il plugin `global-shortcut` usa `global-hotkey`, che su Linux è "X11 Only": sotto Wayland la registrazione riesce ma il tasto arriva solo quando ha il focus una finestra Xwayland [2][5][32][33]. Col portale la combinazione la decide l'utente in una finestra di GNOME: l'app propone, non impone [6][7]. Una sessione può fare `BindShortcuts` una volta sola [6] |
| Finestra sempre in primo piano | No in Wayland nativo; sì in Xwayland | Wayland: nessun meccanismo per un client normale. Xwayland (`GDK_BACKEND=x11`): `always_on_top` funziona | In GTK3 su Wayland `set_keep_above` è una funzione vuota [14]; Tauri lo documenta come bloccato a monte [12][13][25]. Mutter non implementa layer-shell [15] |
| Finestra centrata | Sì, ma decide GNOME | Wayland: si lascia fare a Mutter; su questo PC `center-new-windows = true`. Xwayland: `center()` / `set_position` funzionano | In Wayland `set_position` e `center` di Tauri non fanno nulla, senza errore [13]. Il centraggio di Mutter vale per finestre nuove: se la barra viene nascosta e rimostrata, non è garantito che torni al centro (non verificato) |
| Prendere il focus quando compare | Sì, con un token di attivazione | Il segnale `Activated` del portale GlobalShortcuts porta un `activation_token` [6][7]; GTK3 lo usa con `gtk_window_set_startup_id(token)`, che chiama `xdg_activation_v1_activate` [14]; Mutter supporta `xdg-activation` [15] | Senza token GNOME può rifiutare il focus e mostrare la notifica "è pronta" (caso visto su Ubuntu 26.04 / GNOME 50.1 in NexQ [5]). Le scorciatoie personalizzate di GNOME lanciano il comando con `G_APP_INFO_CREATE_NONE` [21], quindi senza notifica di avvio: probabile che il processo lanciato non riceva un token (dedotto dal codice, non provato). Ulauncher per questo chiede di installare `wmctrl` [22]. Tauri non espone il token: serve accedere alla finestra GTK sottostante (non provato) |
| Testo selezionato in un'altra app | Sì, con la "selezione primaria" | Wayland: Mutter implementa `primary-selection` [15]; un client la riceve quando ha il focus, quindi la barra la legge dopo essere comparsa. Xwayland: un client X11 la legge anche senza focus (verificato con `xclip` su questo PC). In Rust: `arboard` con `LinuxClipboardKind::Primary` [30] | Il plugin `clipboard-manager` non espone la selezione primaria [16]. Dipende dall'app sorgente: GTK4 pubblica la selezione anche con l'incolla col tasto centrale disattivato [18], altre app possono non farlo. Non dice da quale app viene il testo, e può essere vecchio (l'ultima selezione fatta, anche minuti prima) |
| Appunti | Sì | Plugin `clipboard-manager` (testo e immagini) [16], basato su `arboard` con la funzione `wayland-data-control` [31] | Mutter non implementa `data-control` [15], quindi `arboard` ripiega su X11/Xwayland [30]: funziona finché Xwayland è attivo. Il portale `Clipboard` serve solo dentro una sessione RemoteDesktop/InputCapture, non per leggere gli appunti in generale [17]. Nessun accesso in background "pulito" via Wayland: GNOME non lo prevede |
| Schermata | Sì, con il portale | Portale `Screenshot` [8]: modalità non interattiva (schermo intero) o interattiva (l'utente sceglie area/finestra). Per una finestra precisa senza scegliere ogni volta: portale `ScreenCast` con `persist_mode`/`restore_token` [26] | Prima schermata non interattiva: GNOME chiede "Consentire a X di fare schermate?"; la risposta viene salvata e le volte dopo non chiede più [9][10]. Se l'app non ha un app id, il permesso vale per tutte le app non sandbox [9]; l'app id si dichiara con `host.portal.Registry` [11]. Su questo PC Screenshot è versione 2: manca l'opzione `target` (finestra attiva) della versione 3 [8]. `xcap` (già nella base) su Wayland è segnato "non pienamente supportato" [24] |
| Sapere la finestra attiva | No per un'app normale | Solo con un'estensione GNOME Shell scritta apposta (espone titolo/classe via D-Bus), oppure in Xwayland vedendo solo le finestre Xwayland | L'interfaccia `org.gnome.Shell.Introspect` (`GetWindows`, `GetRunningApplications`) risponde solo ai backend dei portali GNOME e GTK, o in "unsafe mode" [19][20]. Mutter non offre `foreign-toplevel` ai client [15] |
| Sapere il file attivo | No in modo diretto | Indizi: file recenti in `~/.local/share/recently-used.xbel` [28]; selezione primaria se contiene un percorso; trascinamento o scelta file (portale FileChooser) | Nessuna API dice "il file aperto nella finestra in primo piano". I file recenti dicono solo cosa è stato aperto di recente |

## Dettagli per capacità

### Scorciatoia globale

- **Plugin Tauri `global-shortcut`**: dipende da `global-hotkey` 0.11 [32], che su Linux usa `x11rb` [33] ed è dichiarato "Linux (X11 Only)" [2]. La richiesta di supporto Wayland è aperta in Tauri [3]; una PR che usa il portale GlobalShortcuts esiste ma non è unita [4].
- **Cosa succede su questo stesso sistema**: in NexQ (app Tauri) su Ubuntu 26.04.1 / GNOME 50.1 le scorciatoie non scattano quando ha il focus un'app Wayland nativa, e quando scattano GNOME blocca il cambio di focus. Risolto passando al portale GlobalShortcuts con `ashpd` [5]. Stesso problema riportato da Handy su COSMIC, Sway e Hyprland [27].
- **Portale GlobalShortcuts** [6]: `CreateSession` → `BindShortcuts` (id, descrizione, `preferred_trigger` facoltativo) → segnali `Activated`/`Deactivated`. Il backend GNOME passa le scorciatoie a Impostazioni (`GlobalShortcutsProvider`), che mostra una finestra all'utente; poi chiede a GNOME Shell di intercettarle [7]. `ConfigureShortcuts` (riaprire la configurazione) arriva con la versione 2; su questo PC il portale dichiara versione 1.
- **Scorciatoia personalizzata di GNOME che lancia un comando**: è la via documentata da Ulauncher (`ulauncher-toggle`) [22] e Albert (`albert toggle`, oppure un messaggio sul suo socket IPC; GNOME non passa il comando a una shell) [23]. Ulauncher 6 crea da solo la scorciatoia nelle impostazioni del desktop [29]. L'app deve già girare e ricevere il comando (D-Bus, socket, o un'istanza unica).

### Finestra in primo piano e centrata

- In GTK3 su Wayland `gdk_wayland_window_set_keep_above` è vuota [14]; Tauri usa GTK3, per cui `alwaysOnTop` non ha effetto [12][25] e nemmeno `set_position` [13].
- Con l'app in Xwayland (`GDK_BACKEND=x11`, o `WAYLAND_DISPLAY` vuoto) `always_on_top` funziona [25]. Prezzo: la finestra è X11 (scalatura frazionaria e input diversi da Wayland nativo; non verificato su questo PC).
- Il focus si chiede con il token di attivazione (`xdg-activation`, supportato da Mutter [15], usato da GTK3 [14]).

### Testo selezionato e appunti

- Mutter implementa `primary-selection` e non implementa `ext-data-control` né `wlr-data-control` [15]. Conseguenza: un client Wayland legge appunti e selezione solo quando ha il focus; un client X11 tramite Xwayland li legge anche senza focus (prova fatta su questo PC con `xclip`).
- `arboard` (sotto il plugin `clipboard-manager` [31]): senza data-control "non funziona in un ambiente Wayland puro" e consiglia Xwayland [30].
- Non esiste un modo generale per leggere "la selezione corrente di un'altra app" se l'app non pubblica la selezione primaria. Simulare Ctrl+C richiederebbe un'iniezione di tasti, che su GNOME Wayland passa dal portale RemoteDesktop (con conferma utente).

### Schermata

- Portale Screenshot non interattivo: il frontend controlla la tabella permessi; se non c'è una risposta salvata mostra la richiesta "Consentire a %s di fare schermate?" e salva Sì/No [9]; il backend GNOME, se il permesso è già stato controllato, salta la propria finestra [10]. Per app non sandbox senza app id la richiesta diventa "Consentire alle app di fare schermate?" e vale per tutte [9].
- Il risultato è un URI di file [8].
- ScreenCast: l'utente sceglie schermo o finestra; con `persist_mode` si ottiene un `restore_token` per non richiederlo ogni volta [26].

### Finestra e file attivi

- `org.gnome.Shell.Introspect` ha `GetWindows` con titolo, classe e `has-focus`, ma accetta chiamate solo da `org.freedesktop.impl.portal.desktop.gtk` e `.gnome` [19], salvo unsafe mode [20].
- Strada pratica usata dagli strumenti GNOME: un'estensione GNOME Shell che espone queste informazioni su D-Bus. Va installata e abilitata dall'utente e va aggiornata a ogni versione di GNOME Shell (dato generale, non verificato con una fonte primaria in questa ricerca).

## Cosa c'è già nella base (desktop-cc-gui, ramo `main` del fork)

Controllati `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json` e il codice Rust.

- **Plugin Tauri presenti**: `opener`, `dialog`, `updater`, `process`, `notification`, `global-shortcut`. **Assenti**: `clipboard-manager`, `single-instance`, `window-state` come plugin.
- **`global-shortcut`**: usato solo per "Esc per fermare" durante una sessione computer-use (`src-tauri/src/computer_use.rs`, handler in `src-tauri/src/lib.rs`). Stesso plugin X11-only descritto sopra: su GNOME Wayland non scatta con app Wayland in primo piano.
- **Finestre sempre in primo piano**: `pet_overlay.rs` e `cu_overlay.rs` usano `.always_on_top(true)`; il commento in `pet_overlay.rs` già nota che su Wayland la posizione del cursore globale non c'è e tao risponde `(0, 0)`.
- **Appunti**: `src-tauri/src/clipboard.rs` legge liste di file dagli appunti solo su macOS e Windows; su Linux restituisce una lista vuota ("non colleghiamo lo stack GTK/X11 delle selezioni"). Nessun accesso nativo a testo o immagini degli appunti lato Rust; il frontend usa `navigator.clipboard` (`src/lib/clipboard.ts`).
- **Schermate**: `xcap` 0.9 ed `enigo` sono usati solo dal binario separato `ccgui-computer-use`, non dall'app principale (c'è un test che lo garantisce). `xcap` su Wayland è "non pienamente supportato" [24].
- **Capability**: `default.json` vale per le finestre `main` e `pet-overlay`; non include permessi di clipboard né di global-shortcut lato JavaScript (il plugin è usato solo da Rust).
- **Wayland/Xwayland**: nessuna gestione di `GDK_BACKEND` o rilevamento della sessione nel codice Rust.
- **Identificatore app**: `com.zhukunpenglinyutong.ccgui` in `tauri.conf.json`: è il valore che servirebbe come app id per il registro dei portali e per il file `.desktop`.

## Cosa cambia per le decisioni

Implicazioni, non decisioni.

**Barra rapida**

- Il plugin `global-shortcut` già presente non basta per una barra che compare sopra app Wayland: serve un secondo percorso (portale GlobalShortcuts, oppure comando lanciato da una scorciatoia di GNOME), con il plugin che resta utile solo su X11.
- Col portale la combinazione finale la sceglie e conferma l'utente in una finestra di GNOME; l'interfaccia di crocevia dovrebbe mostrare il tasto che il portale restituisce, non quello proposto.
- In Wayland nativo "sempre in primo piano" non esiste e la posizione la decide GNOME. Le opzioni sono tre, con costi diversi: accettare il comportamento di GNOME (centra le finestre nuove su questo PC, focus con token), girare in Xwayland (posizione e primo piano funzionano, ma è X11), oppure un'estensione GNOME Shell.
- Il focus quando la barra compare dipende dal token di attivazione: col portale arriva insieme al tasto; con una scorciatoia personalizzata di GNOME probabilmente no. Serve una prova pratica.
- La barra va tenuta in vita in background (avvio automatico o tray) perché la scorciatoia "svegli" un processo già pronto; la base non ha `single-instance`.

**Contesto automatico**

- Appunti: fattibili subito con `clipboard-manager`, ma su GNOME funzionano grazie a Xwayland; se Xwayland mancasse, si leggerebbero solo quando la barra ha il focus.
- Testo selezionato: fattibile con la selezione primaria letta quando la barra compare; non è garantito che ci sia, né che sia recente, né da quale app venga. Il plugin ufficiale non la espone: serve codice Rust (`arboard` o GTK).
- Schermata: fattibile col portale, con una richiesta di permesso la prima volta; per non far valere il permesso per "tutte le app" serve registrare un app id. Su questo PC solo schermo intero o scelta interattiva, non "finestra attiva" in automatico.
- Finestra attiva e file attivo: non ottenibili da un'app normale su GNOME Wayland. Le alternative sono un'estensione GNOME Shell (da mantenere per ogni versione di GNOME), indizi deboli (file recenti), o lasciare che sia l'utente ad allegare file e finestre.
- In tutti i casi la stessa funzione avrà comportamenti diversi tra GNOME Wayland, KDE (che ha `ext-data-control`) e X11: va previsto un rilevamento della sessione.

## Fonti

Verifica con `python3 ~/giuria-ui/verifica.py`: **33 fonti; 31 confermate, 2 "pagina vera, dato assente"** ([31] e [32], file `Cargo.toml` aperti e controllati a mano: contengono `arboard ... wayland-data-control` e `global-hotkey = 0.11`). Al primo giro 7 fonti su GitLab GNOME risultavano "non verificabili" (GitLab risponde 406 ai programmi): sono state sostituite dai mirror ufficiali GNOME su GitHub, poi confermate. Per i file di codice lo strumento conferma che la pagina esiste e contiene il nome del file/tipo; le righe citate sono state lette a mano scaricando il sorgente.

1. Tauri v2, plugin Global Shortcut — https://v2.tauri.app/plugin/global-shortcut/
2. tauri-apps/global-hotkey, README — https://github.com/tauri-apps/global-hotkey
3. Tauri issue #3578, supporto Wayland per Global Shortcut — https://github.com/tauri-apps/tauri/issues/3578
4. global-hotkey PR #162, Wayland via portale — https://github.com/tauri-apps/global-hotkey/pull/162
5. NexQ issue #222, Ubuntu 26.04.1 / GNOME 50.1 — https://github.com/naxhq/NexQ/issues/222
6. Specifica portale GlobalShortcuts — https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.GlobalShortcuts.html
7. xdg-desktop-portal-gnome, `globalshortcuts.c` — https://raw.githubusercontent.com/GNOME/xdg-desktop-portal-gnome/main/src/globalshortcuts.c
8. Specifica portale Screenshot — https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Screenshot.html
9. xdg-desktop-portal, `desktop-portal/screenshot.c` — https://raw.githubusercontent.com/flatpak/xdg-desktop-portal/main/desktop-portal/screenshot.c
10. xdg-desktop-portal-gnome, `screenshotdialog.c` — https://raw.githubusercontent.com/GNOME/xdg-desktop-portal-gnome/main/src/screenshotdialog.c
11. Specifica `org.freedesktop.host.portal.Registry` — https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.host.portal.Registry.html
12. Tauri issue #3117, always on top su Wayland — https://github.com/tauri-apps/tauri/issues/3117
13. Tauri issue #14913, posizione e ordine finestre su Wayland — https://github.com/tauri-apps/tauri/issues/14913
14. GTK 3.24, `gdk/wayland/gdkwindow-wayland.c` — https://raw.githubusercontent.com/GNOME/gtk/gtk-3-24/gdk/wayland/gdkwindow-wayland.c
15. Mutter, `src/meson.build` (elenco protocolli Wayland) — https://raw.githubusercontent.com/GNOME/mutter/main/src/meson.build
16. Tauri v2, plugin Clipboard — https://v2.tauri.app/plugin/clipboard/
17. Specifica portale Clipboard — https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Clipboard.html
18. GTK 4, `gtk/gtktext.c` — https://raw.githubusercontent.com/GNOME/gtk/main/gtk/gtktext.c
19. GNOME Shell, `js/misc/introspect.js` — https://raw.githubusercontent.com/GNOME/gnome-shell/main/js/misc/introspect.js
20. GNOME Shell, `js/misc/util.js` (`DBusSenderChecker`) — https://raw.githubusercontent.com/GNOME/gnome-shell/main/js/misc/util.js
21. gnome-settings-daemon, `gsd-media-keys-manager.c` — https://raw.githubusercontent.com/GNOME/gnome-settings-daemon/master/plugins/media-keys/gsd-media-keys-manager.c
22. Ulauncher wiki, Hotkey In Wayland — https://github.com/Ulauncher/Ulauncher/wiki/Hotkey-In-Wayland
23. Albert, FAQ — https://albertlauncher.github.io/faq/
24. xcap, README — https://github.com/nashaofu/xcap
25. tao issue #1134, always on top su Wayland — https://github.com/tauri-apps/tao/issues/1134
26. Specifica portale ScreenCast — https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html
27. Handy issue #949 — https://github.com/cjpais/Handy/issues/949
28. Specifica Desktop Bookmark (file recenti) — https://www.freedesktop.org/wiki/Specifications/desktop-bookmark-spec/
29. Ulauncher, discussione #1347 (Ulauncher 6) — https://github.com/Ulauncher/Ulauncher/discussions/1347
30. arboard, README — https://raw.githubusercontent.com/1Password/arboard/master/README.md
31. plugin clipboard-manager, `Cargo.toml` — https://raw.githubusercontent.com/tauri-apps/plugins-workspace/v2/plugins/clipboard-manager/Cargo.toml
32. plugin global-shortcut, `Cargo.toml` — https://raw.githubusercontent.com/tauri-apps/plugins-workspace/v2/plugins/global-shortcut/Cargo.toml
33. global-hotkey, `Cargo.toml` — https://raw.githubusercontent.com/tauri-apps/global-hotkey/dev/Cargo.toml
