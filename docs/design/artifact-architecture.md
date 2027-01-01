# Proposta di architettura degli artifact di Kitsubi

Proposta del 30 dicembre 2026, basata sul codice locale di fix/early-stream. Non descrive funzionalità già distribuite. Le modifiche locali precedenti alla pubblicazione risolvono una parte del problema e richiedono integrazione con questo modello.

## Problemi verificati

- Il registro locale in crates/thock-files/src/artifacts.rs riconosce HTML. La pubblicazione in crates/thock-terminal/src/artifact accetta anche Markdown. Il concetto di artifact cambia tra i due percorsi.
- Il registro locale conserva copie e un identificativo, ma lookup e frontend sono prevalentemente indicizzati per percorso. Spostare un file può separare la sua identità dalla cronologia.
- follow-edits.ts ricostruisce creazione e modifica dai nomi degli strumenti, dai percorsi e dalle date dei file. adopt deduce persino che una pagina abbia sostituito un template e rimuove quest'ultimo dal registro. La relazione tra sorgente e risultato non è esplicita.
- Il protocollo comune contiene FileDraft, ma l'implementazione specifica di lettura incrementale esaminata è quella di Claude. Un motore senza questa capacità deve comunque poter produrre un artifact completo.
- La finalizzazione e l'avvio degli aggiornamenti dipendono da codice della chat nel frontend. La coda di aggiornamento appena aggiunta vive in memoria e non è un registro persistente dei lavori.
- published_url e la nuova autorizzazione sync incorporano un'unica destinazione nella struttura locale. La destinazione concreta avvia Claude Code con un modello per leggere e pubblicare il file. Anche un artifact prodotto da un altro agente passa attraverso Claude per arrivare online.

Questi punti spiegano l'accoppiamento. Il registro e l'anteprima locale sono già riutilizzabili, quindi non serve riscriverli integralmente.

## Modello proposto

Un artifact è un risultato identificabile e versionato del lavoro in Kitsubi. Può esistere e funzionare completamente sul computer. L'agente che lo produce, il modo di visualizzarlo e la destinazione online sono proprietà separate.

| Entità | Responsabilità |
| --- | --- |
| Artifact | Identificativo stabile, titolo, tipo, progetto, collegamenti alle conversazioni |
| Revision | Manifesto dei file e copia immutabile del risultato completato, collegamento al turno che lo ha prodotto |
| Draft | Scrittura in corso, anche senza streaming, con stato completato, interrotto o fallito |
| Renderer | Anteprima locale in base al tipo, con capacità dichiarate |
| Publication | Destinazione, identificativo remoto, link, revisione confermata online, consenso e stato del lavoro |

Il produttore è metadato di provenienza. Il renderer HTML riusa l'anteprima isolata esistente. Un documento Markdown può avere un renderer distinto. Per i risultati composti, il manifesto distingue il file iniziale, le risorse e i sorgenti. Non si presume che un servizio remoto supporti ogni tipo.

Il consenso scelto dall'utente resta valido come requisito di prodotto. Una conferma abilita gli aggiornamenti di quell'artifact verso quella destinazione. Cambiare account o destinazione richiede una nuova scelta. Un vecchio link non dimostra l'autorizzazione agli aggiornamenti.

## Flusso comune

1. Un agente registra un risultato locale tramite uno strumento Kitsubi comune, specificando file iniziale e risorse. La scrittura può continuare con gli strumenti nativi del motore.
2. Il backend associa la registrazione al progetto, alla conversazione e al turno reali della chiamata. Questi dati non vengono accettati alla cieca dal testo dell'agente.
3. L'adattatore del motore può segnalare progressi di scrittura. Questa capacità è facoltativa.
4. Alla conclusione del turno il backend verifica i file registrati e crea una revisione immutabile. Un'interruzione lascia la bozza disponibile e l'ultima revisione completa utilizzabile.
5. Il frontend riceve lo stato e mostra l'anteprima. Riaprire una conversazione ricostruisce lo stato persistente.
6. Se esiste il consenso, un coordinatore del backend prepara la pubblicazione della revisione completa tramite la destinazione scelta. La chat non deve ricordarsi di chiamare un altro modello.
7. Solo la conferma della destinazione marca quella revisione come pubblicata. Una modifica successiva mantiene distinguibili la versione locale e quella online.

La registrazione esplicita evita di dipendere dai nomi degli strumenti. Per agenti che non la usano, l'individuazione attuale resta un recupero compatibile che propone file candidati. Non deve dedurre automaticamente che due risultati siano lo stesso artifact, cancellare un template o autorizzare un caricamento.

## Pubblicazione

Il coordinatore conserva i lavori e gestisce annullamento, revisione richiesta e revisione effettivamente pubblicata. La chiave del lavoro comprende artifact, revisione e destinazione. Una nuova versione può sostituire una richiesta ancora in attesa, ma non il contenuto di un upload già iniziato.

Stati minimi del lavoro: in attesa, in corso, completato, fallito, annullato ed esito sconosciuto. Dopo un'interruzione di processo, un upload con esito sconosciuto va riconciliato con la destinazione prima di riprovarlo. Non tutti i servizi garantiscono deduplicazione o lettura dello stato remoto.

L'attuale integrazione claude.ai diventa un adattatore con le sue capacità e i suoi limiti. Esportazione locale e anteprima funzionano senza Claude. Una revisione si può pubblicare su più destinazioni solo per scelta esplicita: nessun fallback verso il cloud quando un upload fallisce.

## Hosting Kitsubi: self-hosted o gestito

| Destinazione | Contratto |
| --- | --- |
| Locale | Registro, versioni, anteprima ed esportazione senza account né rete. |
| Kitsubi self-hosted | Stesso protocollo e stessa immagine del servizio gestito. L'utente configura URL HTTPS e credenziali del proprio server. Nessuna dipendenza dal servizio Kitsubi a pagamento. |
| Kitsubi gestito | Stesso servizio sul server Kitsubi, con account, quote e abbonamento per l'hosting. |
| Claude | Destinazione opzionale separata che usa l'integrazione esistente; nessun upload parallelo a Kitsubi. |

Il primo rilascio su `kitsubi.dev` ospita soltanto revisioni statiche verificate: HTML sanificato, CSS e risorse ammesse dal manifesto, senza JavaScript lato browser. Gli artifact interattivi restano locali finché la consegna non ha un dominio registrabile indipendente. Nessuna build da sorgente, esecuzione di codice dell'artifact sul server o funzione backend. Il servizio riceve solo i file dichiarati e approvati, mai l'intero workspace. Valida limiti di richiesta, numero e dimensione dei file, percorsi e tipi; non accetta URL da scaricare, link simbolici o archivi da estrarre. Gli artifact sono privati di default: la condivisione è un'azione esplicita, distinta dalla pubblicazione, e la revoca ferma gli accessi successivi, non le copie già scaricate.

Sul server girano due servizi applicativi in container distinti:

1. **Artifact Host**: autenticazione e autorizzazione per workspace, API di pubblicazione idempotente, metadati, storage privato, quote, servizio di consegna delle revisioni. L'API e il contenuto non condividono il dominio registrabile né i cookie. La pagina interattiva viene mostrata in un iframe sandbox senza `allow-same-origin`; la risposta del contenuto impone la sandbox anche fuori dall'iframe. Il profilo iniziale disabilita connessioni applicative esterne via CSP e non offre bridge a IPC, filesystem, credenziali o API Kitsubi. Questa configurazione non è una garanzia di egress zero per JavaScript arbitrario: niente segreti nel contenuto e niente accesso ad API esterne nel primo rilascio. API esterne o codice server richiedono un progetto di sicurezza separato.
2. **Billing** (solo gestito): checkout esterno, verifica dei webhook, elaborazione idempotente e aggiornamento dei diritti dell'account. Il servizio artifact applica quote e diritti lato server, non in base a un flag del client. Lo stato dell'abbonamento non modifica il consenso alla pubblicazione. Allo scadere, bloccare i nuovi upload senza cancellare immediatamente i dati; tempi di esportazione e cancellazione da definire prima di vendere il servizio.

## Installazione pilota sul VPS

Il piano operativo per il singolo nodo, con repository e immagini privati, OpenTofu, SwarmCD e SOPS, è in [Infrastruttura privata per Artifact Host](artifact-infra.md).

L'inventario iniziale in sola lettura ha trovato Ubuntu, Docker e Traefik già attivi. Traefik pubblica TCP 80/443 su IPv4 e IPv6 e usa il file provider, senza mount del socket Docker. La porta 80 serve al redirect HTTPS e alla challenge HTTP-01. UFW nega per default ingresso e forwarding e ammette 22/80/443; SSH è raggiungibile, accetta chiavi e per l'account verificato nega password e tastiera interattiva. Il login root è disabilitato e Fail2ban ha il jail `sshd`. Portainer e Dozzle sono legati al loopback e hanno accesso al socket Docker: anche il mount in sola lettura non rende l'API Docker di sola lettura. Nella pulizia successiva, Portainer e Dozzle sono stati fermati e spostati nel profilo Compose opzionale `admin`, senza rimuovere immagini o volumi. Traefik è rimasto attivo. Dal client di amministrazione, in IPv4, TCP 80/443 rispondono e 8081/9000 non sono raggiungibili. Questo non verifica tutti i filtri del provider né l'accesso esterno IPv6. Le regole del firewall non sono state modificate.

- Riutilizzare Traefik e il file provider. Su una rete dedicata collegare a Traefik solo i listener web necessari; database, storage e connessioni interne fra servizi stanno su reti private e senza `ports:`. Niente socket Docker o mount dell'host nei container applicativi; utenti non root, filesystem in sola lettura salvo volumi necessari, limiti espliciti e immagini con versione fissata. Rivedere necessità e accesso di Portainer e Dozzle prima di ospitare dati di clienti.
- Per lasciare pubbliche soltanto 80/443, spostare SSH su un canale amministrativo privato oppure limitarlo a un'origine amministrativa stabile (in quest'ultimo caso 22 rimane autorizzata per quell'origine). Prima di toccare la 22, verificare la console di recupero OVH, conservare aperta la sessione corrente, provare un secondo login dal canale scelto e predisporre rollback. Non mettere SSH dietro il routing HTTP di Traefik. Verificare IPv4 e IPv6 e l'esposizione Docker dall'esterno: le porte pubblicate da Docker non sono necessariamente filtrate come ci si aspetta da UFW.
- Prima del lancio pagante: provare isolamento tra due account, revoca dei link, quote, riavvio a metà di un upload, duplicati e riordino dei webhook, e ripristino da backup fuori dal VPS. Un singolo VPS non offre alta disponibilità.

## Sequenza di migrazione

1. Esporre e usare l'identificativo già presente nel registro. Separare metadati locali, revisioni e record di pubblicazione, importando i vecchi link senza concedere aggiornamenti impliciti.
2. Aggiungere registrazione comune e finalizzazione nel backend, mantenendo compatibili le vecchie conversazioni e i file esistenti. Spostare il coordinamento fuori da follow-edits.ts.
3. Collegare l'attuale pubblicatore claude.ai alla nuova interfaccia. Migrare la conferma per artifact e la revoca già sviluppate. Rendere espliciti gli upload con esito incerto.
4. Aggiungere Markdown al registro e all'anteprima. Introdurre manifesti per più file quando la raccolta delle risorse è verificata. I sorgenti e il risultato compilato conservano una relazione esplicita.
5. Collegare i nuovi stati al design di Claude. Valutare altre destinazioni senza modificare il ciclo locale degli artifact.

## Verifiche necessarie

- Lo stesso contratto produce artifact locali con Claude, Codex e OMP. Senza Claude installato restano possibili creazione, modifica, versioni, anteprima ed esportazione.
- Il frontend può chiudersi senza perdere registrazione e finalizzazione.
- Rinomina, due chat sullo stesso file e build con più risultati conservano identità e provenienza senza eliminazioni dedotte dalle date.
- Un file trovato in una scansione non riceve implicitamente autorizzazioni per eseguire script o per essere caricato.
- Una revisione in pubblicazione non cambia quando il file di lavoro viene modificato.
- Duplicati, annullamento, perdita di connessione, riavvio e revoca non causano upload automatici inattesi.
- La pagina mostra chiaramente quando la revisione locale è più recente di quella online.

La revisione corrente è un'analisi del sorgente e una proposta. Non sono stati verificati nuovi servizi online né implementato questo modello completo.
