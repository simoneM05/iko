# Chiavi API nel portachiavi del sistema (biglietto #38)

Ricerca del 2026-12-14 sul ramo `dev`. Domanda: come salvare le chiavi API nel portachiavi di GNOME (Secret Service) da Rust, e come migrare quelle che oggi stanno in chiaro in `config.json`.

Fonti: documentazione dei crate su docs.rs e crates.io, repository GitHub di keyring-rs e di Tauri, specifica del portale Secret di xdg-desktop-portal. Il codice di Thock è stato letto senza compilare niente.

**Verifica delle fonti** (`~/giuria-ui/verifica.py`): 10 fonti controllate, **8 confermate**, **2 "pagina vera, dato assente"** (README di keyring-rs su GitHub e pagina docs.rs di linux-keyutils-keyring-store: le pagine esistono, il controllo automatico non ha trovato le parole cercate; il contenuto citato è stato letto a mano). Nessuna inesistente. "Confermata" vuol dire che la pagina contiene il dato, non che l'interpretazione sia giusta.

---

## 1. Raccomandazione

1. **Libreria**: `keyring-core` 1.1 + `zbus-secret-service-keyring-store` 1.0.1 con la feature `rt-tokio-crypto-rust`. È la strada che il progetto keyring consiglia oggi alle applicazioni, e `zbus` 5 è già nel `Cargo.lock` di Thock (5.19.0), quindi non entra una seconda pila D-Bus.
   - Alternativa valida: `oo7` 0.7.3 (mantenuto dal mondo GNOME, solo async, tokio di default). Conviene solo se un giorno Thock finisse in Flatpak, perché lì sceglie da solo il backend giusto (vedi §5). Il biglietto #42 sconsiglia Flatpak, quindi oggi non serve.
2. **Non usare** `tauri-plugin-stronghold`: è deprecato e non esisterà in Tauri v3. Non usa nemmeno il portachiavi del sistema.
3. **Non usare** il backend `keyutils` del kernel come ripiego: le chiavi spariscono al riavvio.
4. **Se il Secret Service non c'è** (sessione senza gnome-keyring o KWallet, SSH, WSL): restare al comportamento di oggi, cioè `~/.thock/config.json` con cartella `0700`, e mostrare nelle impostazioni un avviso chiaro ("le chiavi sono salvate in un file leggibile solo dal tuo utente, non nel portachiavi"). Niente errore bloccante.
5. **Migrazione**: automatica, una volta sola, all'avvio, provider per provider, con rilettura di controllo prima di togliere la chiave dal file (dettagli al §4).

## 2. Cosa c'è oggi in Thock

- Le chiavi dei provider stanno in chiaro in `~/.thock/config.json`, dentro `<motore>.providers.<id>.apiKey` (struct `CliConfig` in `crates/thock-settings/src/config.rs`, lettura `read_config()`, scrittura `write_config()` → `atomic_write`).
- Al lancio di una CLI la chiave diventa una variabile d'ambiente del processo figlio. La tabella è in `crates/thock-settings/src/provider_files.rs`, circa riga 469: `apiKey` → `ANTHROPIC_AUTH_TOKEN`, `KIMI_API_KEY`, `GROK_API_KEY`, `OPENAI_API_KEY`, `CODEBUDDY_API_KEY`.
- `crates/thock-core/src/paths.rs` (`restrict_to_owner`) porta `~/.thock` a `0700`. Il commento dice che lì ci sono anche token di accesso (`settings.json`, campo `web_access_token`).
- Nessun crate keyring nelle dipendenze. Nel lockfile ci sono già `zbus` 5.19.0 e `dbus` 0.9.12 (arrivano da altre dipendenze).
- **Vincolo di AGENTS.md** (sezione sicurezza): niente enumerazione o sondaggio dei portachiavi di sistema (`secret-tool`, API del portachiavi) per mostrare lo stato di login delle CLI, e niente operazioni sensibili al montaggio di un componente, al focus della finestra o a intervalli. Per Thock vuol dire: leggere e scrivere **solo le proprie voci**, cercate per attributi esatti, e solo quando serve (salvataggio dalle impostazioni, lancio di un turno). Mai elencare la collezione.

## 3. Le opzioni, fatti verificati

### keyring v4 = keyring-core + un crate per ogni archivio

- `keyring` 4.2.0 è diventato un involucro. La documentazione dice che le applicazioni che vogliono scegliere gli archivi devono dipendere da `keyring-core` e dai crate degli archivi specifici ([docs.rs keyring](https://docs.rs/keyring/latest/keyring/)). Il README spiega che la parte libreria/API è passata in `keyring-core` e gli archivi in crate separati ([keyring-rs](https://github.com/open-source-cooperative/keyring-rs)).
- `keyring-core` 1.1.0 espone `set_default_store` e simili e ha un archivio finto (`mock`) per i test ([docs.rs keyring-core](https://docs.rs/keyring-core/latest/keyring_core/)). Il finto serve per i test di Thock senza toccare il portachiavi vero.
- `zbus-secret-service-keyring-store` 1.0.1 ([docs.rs](https://docs.rs/zbus-secret-service-keyring-store/latest/zbus_secret_service_keyring_store/)):
  - cerca le voci per gli attributi `service` e `username`, in tutte le collezioni;
  - senza `target` scrive nella collezione predefinita (il portachiavi "login" di GNOME); con `target` crea una collezione con quel nome;
  - l'etichetta predefinita è `keyring:{user}@{service}`, oppure quella passata con il modificatore `label`;
  - in ambienti senza interfaccia grafica zbus e gnome-keyring hanno problemi noti: la documentazione suggerisce di avviare `gnome-keyring-daemon` sbloccato;
  - sotto WSL non esiste una collezione predefinita;
  - KWallet accetta solo UTF-8: per Thock non è un problema, le chiavi API sono testo.
- Feature del crate (devi sceglierne una sola): `rt-tokio-crypto-rust`, `rt-tokio-crypto-openssl`, `rt-async-io-crypto-rust`, `rt-async-io-crypto-openssl`, `crypto-rust`, `crypto-openssl` ([crates.io API](https://crates.io/api/v1/crates/zbus-secret-service-keyring-store)). Thock usa tokio, quindi `rt-tokio-crypto-rust` (niente OpenSSL in più).
- Sugli altri sistemi esistono crate gemelli (`apple-native-keyring-store`, `windows-native-keyring-store`), così lo stesso codice copre le build Windows e macOS che `release.yml` produce ancora.

### keyutils del kernel: no

`linux-keyutils-keyring-store`: il servizio del kernel è "completamente in memoria e non sopravvive ai riavvii". Il portachiavi persistente scade dopo qualche giorno di inattività ([docs.rs](https://docs.rs/linux-keyutils-keyring-store/latest/linux_keyutils_keyring_store/)). Per chiavi API che l'utente inserisce una volta sola non va bene.

### oo7: alternativa nativa GNOME

`oo7` 0.7.3 ([docs.rs](https://docs.rs/oo7/latest/oo7/)):
- due backend: D-Bus (Secret Service) e file cifrato compatibile con libsecret;
- dentro una sandbox la chiave del file arriva dal portale Secret, e la libreria sceglie da sola il backend;
- `oo7::migrate(...)` sposta i segreti dal Secret Service dell'host al file nella sandbox;
- feature: `tokio` (predefinita) o `async-std`, crittografia `native_crypto` (predefinita) o `openssl_crypto`.

Svantaggio per Thock: copre solo Linux, quindi Windows e macOS richiederebbero un secondo codice.

### tauri-plugin-stronghold: deprecato

- Il biglietto ufficiale "Stronghold Plugin Deprecation Notice" (2026-07-16) dice: il plugin è deprecato, non verrà più sviluppato, **"The plugin will not be available in Tauri v3"**. Il crate `stronghold` a monte non è mantenuto e il piano è un sostituto basato sui portachiavi del sistema ([plugins-workspace #3494](https://github.com/tauri-apps/plugins-workspace/issues/3494)).
- Stronghold cifra un file `vault.hold` con una password da cui si ricava un hash di 32 byte, con argon2 e un `salt.txt` nella cartella dati ([Tauri: Stronghold](https://v2.tauri.app/plugin/stronghold/)). L'utente dovrebbe quindi inventare e ricordare una password in più, oppure la password andrebbe salvata da qualche parte, e si torna al problema di partenza.

## 4. Come farlo in Thock (proposta, da decidere nel biglietto di implementazione)

**Dove**: in un modulo nuovo di `thock-settings` (per esempio `secrets.rs`) con tre funzioni: `put(engine, provider_id, key)`, `get(engine, provider_id)`, `delete(engine, provider_id)`. Restituiscono un errore tipizzato che distingue "voce assente" da "portachiavi non disponibile". All'avvio, `set_default_store` con l'archivio Secret Service. Se fallisce, si registra "portachiavi non disponibile" e si resta sul file.

**Identità della voce**:
- `service` = `io.github.simonem05.thock` (l'identifier di `tauri.conf.json`);
- `user` = `<motore>/<id provider>`;
- `label` leggibile, per esempio `Thock: chiave API kimi/custom_123`, così l'utente la riconosce in Seahorse ("Password e chiavi").

**Nel file**: al posto di `"apiKey": "sk-…"` resta un segnaposto, per esempio `"apiKeyStore": "keyring"`, senza il segreto. Così `config.json` resta sincronizzabile e copiabile senza chiavi dentro (utile per la sincronizzazione della mappa #1).

**Lettura**: solo in `resolve_provider_env` (al lancio del turno) e quando l'utente apre il modulo di modifica di un provider. Mai all'avvio per tutti i provider, mai al focus. Al frontend si manda solo "chiave presente / assente", mai il testo, come già fa la regola di AGENTS.md per le aree di login.

**Migrazione una tantum**, all'avvio, dentro il lock di `ConfigStore`:
1. si leggono `config.json` e ogni `apiKey` non vuota;
2. `put` nel portachiavi, poi `get` di controllo e confronto;
3. solo se coincidono si sostituisce `apiKey` con il segnaposto e si scrive con `atomic_write`;
4. se il portachiavi non risponde o è bloccato, non si tocca nulla e si riprova al prossimo avvio, con l'avviso nelle impostazioni;
5. dopo la scrittura, nessuna copia di backup di `config.json` con le chiavi deve restare in `~/.thock` (va verificato che `atomic_write` non lasci file temporanei).

Lo stesso trattamento va poi esteso a `settings.json` → `web_access_token`.

**Da verificare sul PC prima di implementare** (non coperto dalle fonti lette):
- con l'accesso automatico di Ubuntu il portachiavi "login" resta bloccato, e la prima scrittura apre una richiesta di sblocco di GNOME. Va provato, e il primo accesso va fatto partire da un'azione dell'utente, non a freddo all'avvio;
- il comportamento quando l'utente rifiuta la richiesta di sblocco: deve tornare un errore, non un blocco.

## 5. Flatpak, per completezza

- In Flatpak parlare con il Secret Service dell'host richiede il permesso D-Bus `org.freedesktop.secrets`, che espone i segreti anche ad altre app. Per questo `oo7` preferisce il file cifrato dentro la sandbox ([oo7](https://docs.rs/oo7/latest/oo7/)).
- Il portale `org.freedesktop.portal.Secret` dà a ogni app una "master secret" con `RetrieveSecret()`, unica per app e stabile finché l'app resta installata. L'app la usa, passata da una KDF, per cifrare i propri dati ([portale Secret](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Secret.html)).
- Se un giorno Thock andasse in Flatpak, basterebbe cambiare l'archivio dietro le tre funzioni del §4 (oo7 o un archivio file), senza toccare il resto. Il biglietto #42 però sconsiglia Flatpak per Thock.
