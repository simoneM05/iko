# Pacchetti per Linux (biglietto #42)

Ricerca del 2026-12-14 sul ramo `dev`. Domanda: AppImage, .deb, Flatpak (più rpm, Snap e AUR): cosa produce Tauri 2, cosa serve per ognuno, dove pubblicarli, come si sposano con l'aggiornamento automatico.

Fonti: documentazione ufficiale di Tauri v2 (sezione Distribute e plugin updater), sorgente di `tauri-plugin-updater` 2.14.1, documentazione di Flathub, Flatpak e Snapcraft. Sono stati letti anche `tauri.conf.json` e `.github/workflows/release.yml`, senza compilare niente.

**Verifica delle fonti** (`~/giuria-ui/verifica.py`): 12 fonti controllate, **8 confermate** e **4 "pagina vera, dato assente"**:
- `updater.rs` del plugin e PR #2624: il contenuto è stato letto a mano con `gh api`;
- requisiti di Flathub e revisione dei classic snap: pagine lette con WebFetch.

Nessuna fonte inesistente. "Confermata" vuol dire che la pagina contiene il dato, non che l'interpretazione sia giusta.

---

## 1. Raccomandazione

| Formato | Verdetto | Perché |
|---|---|---|
| **.deb** | **Sì, principale** | È il formato di Ubuntu, quello di Simone. Le dipendenze (WebKitGTK 4.1, GTK3) le installa apt. Pacchetto piccolo. Dal plugin updater 2.10 si aggiorna da solo (`dpkg -i` con pkexec). Oggi la CI **non lo produce**: basta un passo in più |
| **AppImage** | **Sì, secondario** | Già prodotto dalla CI e già firmato per l'updater. Va bene per chi non usa Ubuntu e per provare una versione senza installarla. È grande (70+ MB) e WebKitGTK incluso dà problemi, che il repo già aggira |
| **.rpm** | Tenere, a costo zero | Già prodotto dalla CI, con le dipendenze Fedora già scritte. L'auto-aggiornamento richiede la voce `linux-x86_64-rpm` in `latest.json` |
| **AUR** | Più avanti, facile | Un PKGBUILD `thock-bin` che estrae il .deb della release. Mezz'ora, da fare quando qualcuno su Arch lo chiede |
| **Flatpak** | **No** | Thock lancia CLI installate sull'host (`claude`, `codex`, `gemini`…) e legge `~/.claude`, `~/.codex`. In sandbox servirebbe `flatpak-spawn --host`, cioè uscire del tutto dalla sandbox. Flathub vuole inoltre la build da sorgente offline (vendoring di cargo e pnpm): molto lavoro per una protezione che poi si annulla |
| **Snap** | **No** | Stesso problema. Il confinamento stretto non vede le CLI nell'home; quello `classic` richiede una revisione manuale di Canonical |

Ordine di lavoro: 1) aggiungere `--bundles deb` alla CI, 2) mettere in `latest.json` le voci per tipo di pacchetto (quando l'updater tornerà nell'app), 3) AUR su richiesta.

## 2. Stato attuale nel repo

- `apps/desktop/src-tauri/tauri.conf.json`: `bundle.targets: "all"`. Per rpm sono dichiarati `depends: webkit2gtk4.1, gtk3, libappindicator-gtk3, librsvg2` e compressione zstd. Identificativo: `io.github.simonem05.thock`.
- `.github/workflows/release.yml`, job `build_linux` (ubuntu-24.04):
  - compila una volta con `tauri build --no-bundle`;
  - poi lancia `tauri bundle --bundles appimage` e `--bundles rpm`, il secondo con tre tentativi da 25 minuti per i blocchi noti di rpm-rs;
  - **niente .deb**.
- L'AppImage viene ripulita dalle `libwayland-*` incluse con `apps/desktop/scripts/prune-appimage-wayland-libs.mjs`, perché sugli host con una libwayland diversa va in crash. Poi viene rifirmata con `tauri signer sign`.
- `latest.json` (circa riga 690 di `release.yml`) mette solo la chiave generica `linux-<arch>`, che punta all'AppImage.
- **Il plugin updater oggi non c'è nell'app**: `tauri-plugin-updater` non compare in `src-tauri/Cargo.toml` né in `package.json`. La parte di release che produce `latest.json` è un'eredità della base. La compatibilità con l'aggiornamento automatico conta solo quando si deciderà di rimetterlo.
- Il programma si compila dentro un container Ubuntu 22.04 (`scripts/release/build-linux.sh`, glibc 2.35), quindi parte anche su 22.04 e Debian 12. L'AppImage si impacchetta su ubuntu-24.04 e chiede glibc 2.38.

## 3. Cosa produce Tauri e cosa serve, formato per formato

### .deb ([Tauri: Debian](https://v2.tauri.app/distribute/debian/))

- Contiene icone, file .desktop e le dipendenze `libwebkit2gtk-4.1-0` e `libgtk-3-0`. Con l'icona nella barra serve anche `libappindicator3-1`.
- Altre dipendenze e file si aggiungono in `bundle > linux > deb` (`depends`, `files`).
- **glibc**: si compila sulla base più vecchia che si vuole supportare e che ha ancora WebKitGTK 4.1 (esempi: Ubuntu 22.04, Debian 12). Compilando su un sistema nuovo, i sistemi vecchi falliscono con `GLIBC_2.33' not found` e simili. Per Thock: passare la CI a `ubuntu-22.04` se si vuole coprire 22.04, altrimenti dichiarare "Ubuntu 24.04 o più recente".
- ARM: cross-compilazione manuale (`aarch64-unknown-linux-gnu`, `dpkg --add-architecture`, `PKG_CONFIG_SYSROOT_DIR`). In alternativa i runner GitHub `ubuntu-22.04-arm` / `ubuntu-24.04-arm`.
- Dove: allegato alla release GitHub. Un repository apt proprio (o un PPA) è lavoro in più, che per un utente solo non vale.

### AppImage ([Tauri: AppImage](https://v2.tauri.app/distribute/appimage/))

- Include le dipendenze, quindi passa "da 2-6 MB a 70+ MB".
- Stessa regola della glibc: si compila sulla base più vecchia supportata.
- `bundleMediaFramework` aggiunge GStreamer (serve solo per audio e video). `linuxdeploy` non cross-compila ARM.
- Problema concreto di Thock: WebKitGTK e le librerie Wayland incluse si scontrano con quelle dell'host. Il repo lo risolve già togliendo le `libwayland-*` e rifacendo l'immagine (vedi §2).
- Su GNOME l'AppImage non si integra da sola nel menu delle applicazioni e richiede `libfuse2` (la CI lo installa per costruirla). Per l'uso quotidiano di Simone il .deb è più comodo.

### .rpm

Già configurato e prodotto. Nota della CI: la compressione rpm-rs a volte si blocca (tauri #11478, #15698), da qui i tentativi con timeout.

### Flatpak ([Tauri: Flatpak](https://v2.tauri.app/distribute/flatpak/))

- Runtime `org.gnome.Platform`/`org.gnome.Sdk` (la guida usa la 51), che contiene WebKitGTK.
- Il manifest compila il progetto e ne estrae il .deb. Per Flathub le dipendenze si scaricano prima: `flatpak-cargo-generator.py` sul `Cargo.lock` produce `cargo-sources.json`, e serve l'equivalente per i pacchetti node.
- Permessi tipici: `--socket=wayland`, `--socket=fallback-x11`, `--device=dri`, `--share=ipc`, e quelli per l'icona nella barra.
- Flathub: "All source available submissions must be built entirely from source code", senza rete durante la build e senza binari nella richiesta. Le app su GitHub usano il prefisso `io.github.` ([requisiti Flathub](https://docs.flathub.org/docs/for-app-authors/requirements)).
- **Il problema per Thock**: le CLI degli AI stanno sull'host (`~/.local/bin`, npm globale) insieme ai loro login. Dalla sandbox si possono lanciare solo con `flatpak-spawn --host`, che "Run the command unsandboxed on the host" e richiede l'accesso a `org.freedesktop.Flatpak` ([Flatpak command reference](https://docs.flatpak.org/en/latest/flatpak-command-reference.html)). Le linee guida chiedono permessi statici "al minimo assoluto". Il risultato sarebbe una sandbox finta, con il lavoro di manutenzione più alto della tabella.

### Snap ([Tauri: Snapcraft](https://v2.tauri.app/distribute/snapcraft/))

- La guida usa `base: core22`, `confinement: strict`, l'estensione `gnome` e un `layout` per `webkit2gtk-4.1`.
- Pubblicazione con `snapcraft upload`, oppure build automatica dal sito.
- In modalità strict la snap non vede le CLI di Thock. In modalità `classic`, Canonical deve verificare e approvare ogni snap classic prima della distribuzione ([classic confinement](https://snapcraft.io/docs/explanation/security/classic-confinement/), [revisione](https://snapcraft.io/docs/reference/administration/reviewing-classic-confinement-snaps/)). Gli strumenti di sviluppo rientrano nelle categorie ammesse, ma servono una richiesta sul forum e un'attesa.

### AUR ([Tauri: AUR](https://v2.tauri.app/distribute/aur/))

- Due modelli: estrarre il .deb della release (`source_x86_64=…deb`, `data.tar.gz` in `${pkgdir}`), oppure compilare da git (`-git`, `pnpm tauri build -b deb`).
- Dipendenze obbligatorie: `cairo desktop-file-utils gdk-pixbuf2 glib2 gtk3 hicolor-icon-theme libsoup pango webkit2gtk-4.1`.
- Lo mantiene chi pubblica, con un account AUR.

## 4. Aggiornamento automatico

- Il plugin updater richiede sempre una firma: "This cannot be disabled". La chiave va in `TAURI_SIGNING_PRIVATE_KEY` al momento della build. Con `createUpdaterArtifacts: true`, su Linux l'artefatto di aggiornamento è l'AppImage più il suo `.sig` ([Tauri: Updater](https://v2.tauri.app/plugin/updater/)).
- Nel sorgente di `tauri-plugin-updater` 2.14.1 ([updater.rs](https://raw.githubusercontent.com/tauri-apps/plugins-workspace/v2/plugins/updater/src/updater.rs)):
  - l'updater riconosce il tipo di pacchetto installato (`bundle_type()`);
  - cerca prima la voce `{os}-{arch}-{bundle_type}` in `latest.json` (es. `linux-x86_64-deb`), poi quella generica;
  - `install_deb` esegue `dpkg -i` e `install_rpm` esegue `rpm -U`, chiedendo i permessi con **pkexec** e, se manca, con zenity o kdialog;
  - questo supporto arriva dalla PR "feat(updater): support bundle-specific targets", unita il 2025-08-26 ([PR #2624](https://github.com/tauri-apps/plugins-workspace/pull/2624)).
- **Conseguenza per Thock**: il `latest.json` di oggi ha solo `linux-x86_64` → AppImage. Un'installazione da .deb riceverebbe l'AppImage e l'aggiornamento fallirebbe (formato sbagliato). Quando l'updater tornerà, `release.yml` deve aggiungere `linux-x86_64-deb` e `linux-x86_64-rpm`, ciascuno con il proprio `.sig` (`tauri signer sign` sul .deb e sul .rpm, come già si fa per l'AppImage ripulita).
- Flatpak, Snap e AUR si aggiornano con i propri strumenti (`flatpak update`, snapd, l'helper AUR). Lì l'updater interno va spento.

## 5. Sforzo stimato

| Lavoro | Sforzo |
|---|---|
| .deb nella CI (`tauri bundle --bundles deb`, upload dell'artefatto) | XS: un'ora con la prova |
| Decidere la base glibc (CI su ubuntu-22.04 oppure "solo 24.04+") | XS da decidere, S se si cambia runner (verificare le dipendenze apt) |
| Voci `-deb`/`-rpm` firmate in `latest.json` | S, solo quando si rimette `tauri-plugin-updater` |
| PKGBUILD AUR `-bin` | S |
| Flatpak su Flathub | L, più la revisione e il problema `flatpak-spawn --host` |
| Snap classic | M, più la richiesta e l'attesa della revisione Canonical |
