# Iko · Audit della struttura frontend · 30 dicembre 2026

Revisione locale aa2942a8, release/0.7.25. Il confronto con origin/dev (7a3fbc21) non mostra modifiche alla logica esaminata. Priorità basate sull'impatto potenziale. La frequenza in produzione è sconosciuta.

## 1. La chat può perdere la fine di una risposta · Alta

In packages/chat/src/features/chat/store/messaging.ts (374, 411, 556) l'invio viene registrato prima di conoscere il vero runId. Al ritorno si associa l'identificativo e si riproducono gli eventi in attesa. In engine-events.ts (100–112, 167–201, 1953–1986), con due invii pendenti dello stesso motore e senza sessionId, il destinatario può restare ambiguo. Il buffer conserva i primi 256 eventi per run. Scarta tutti i successivi, compreso done. Esiste anche un limite di 64 run con espulsione del meno recente, da verificare separatamente.

| Delta prima di done | streaming dopo il replay | Esito |
|---|---|---|
| 0 | false | corretto |
| 255 | false | corretto |
| 256 | true | difetto riprodotto |

Prova sintetica con Claude come valore del campo engine, senza collegamento al servizio. Il codice del limite è condiviso. La prova non stabilisce se un motore reale raggiunga questa soglia o quanto duri lo stato errato.

**Intervento consigliato.** Estrarre dal gestore degli eventi la registrazione, l'associazione e il replay in un modulo con stato isolabile per test. Mantenere limiti di memoria, conservare l'esito terminale e rendere esplicita l'eventuale perdita di contenuto. Verificare con il backend come recuperare il testo completo prima di dichiarare la risposta completa. Alzare la soglia sposta il difetto. Accettare la correzione solo con testo integro e ordinato, chiusura esattamente una volta e nessuna contaminazione tra chat. Provare anche errore, interruzione, duplicati, 65 run e ritorno degli invii in ordine inverso.

## 2. Il gestore degli eventi dipende indirettamente dallo store · Medio-alta

Un solo gruppo ciclico di più file nel grafo degli import statici esaminato, tutto in packages/chat/src/features/chat. Percorso concreto:

    store.ts → store/messaging.ts → store/engine-events.ts
      → notifications.ts → store.ts

Il gruppo comprende anche store/sessions.ts, split/store.ts e cleared-chats.ts. L'import di ChatStore in engine-events.ts è solo di tipo, ma le funzioni di notifica (righe 18–26) leggono gli store di chat e split in notifications.ts (13–14, 276–315). Il controllo dei livelli tra pacchetti non intercetta questo ciclo interno. Non è stato osservato un errore d'inizializzazione.

**Intervento consigliato.** Passare le funzioni di notifica tramite EngineEventDeps e collegarle nel punto di inizializzazione dell'app, fuori dal ciclo. Conservare le letture dello stato corrente al momento della notifica. Verificare focus, split, sessione in background e duplicati. Ripetere l'analisi del grafo e aggiungere un controllo CI sugli import statici tra moduli di produzione.

## 3. Le due interfacce entrano nello stesso grafo iniziale · Media

apps/desktop/src/App.tsx (4, 34, 41–48, 153) importa ChatPage e AppShell prima di scegliere la modalità. La modalità classica resta selezionabile in shell/use-shell-commands.ts. Escludendo ChatPage dalla visita statica che parte da App.tsx si raggiungono 37 moduli in meno. È un conteggio del sorgente, non una misura del bundle o dei tempi.

**Intervento consigliato.** Misurare prima il bundle e il tempo fino alla prima chat utilizzabile. Provare il caricamento su richiesta di ChatPage mantenendo la modalità classica. Confrontare lo stesso scenario prima e dopo, verificando anche apertura diretta delle impostazioni e cambio modalità. Eseguire pnpm build e pnpm check:startup. Evitare di spostare la shell principale dietro un caricamento aggiuntivo senza dati.

## 4. Superficie pubblica del pacchetto chat · Media

packages/chat/package.json dichiara 270 chiavi di export. Si osservano 64 percorsi di import distinti verso chat dall'esterno del pacchetto nel codice di produzione esaminato. 35 moduli esterni importano direttamente features/chat/store. Questi conteggi non dimostrano che gli altri export siano inutilizzati. Test e strumenti possono usarli.

**Intervento consigliato.** Partire dai consumatori di store/persistence, store/types e store/watched. Esporre le operazioni necessarie attraverso punti di ingresso per funzionalità, migrare i chiamanti e verificare test e strumenti prima di ritirare percorsi. Evitare un singolo modulo che importi tutta la chat.

## Verifiche e riproduzione

- dependency-cruiser su apps/desktop/src e packages con .dependency-cruiser.cjs e output JSON, senza ignorare violazioni. 1.539 moduli, 6.558 dipendenze, zero violazioni. Per i cicli e la raggiungibilità esclusi test, benchmark, setup, import dinamici e dipendenze classificate type-only o type-import. Analisi statica, non tracciamento del bundle finale.
- early-events.patch modifica solo il test esistente. Applicabilità verificata con git apply --check. In una copia di lavoro dedicata applicare la patch dalla radice e da apps/desktop eseguire il comando seguente.

      pnpm exec vitest run src/features/chat/store/engine-events.lifecycle.test.ts --maxWorkers=1

- Vitest 3.2.4 in copia isolata, 7 casi superati su 8. Fallisce solo il caso con 256 delta. La pulizia del test invia un evento terminale dopo l'asserzione se necessario. Nessuna modifica applicata al prodotto. Nessuna build, suite completa, verifica nativa, audit Rust o misurazione di prestazioni.

## early-events.patch

```diff
--- a/apps/desktop/src/features/chat/store/engine-events.lifecycle.test.ts
+++ b/apps/desktop/src/features/chat/store/engine-events.lifecycle.test.ts
@@ -43,7 +43,8 @@
     unregisterRunLifecycle("placeholder-b");
   });
 
-  it("replays an ambiguous early event after its send result identifies the owner", async () => {
+  it.each([0, 255, 256])("settles after %i ambiguous early deltas and done", async (count) => {
+    const runId = `early-burst-${count}`;
     pending("placeholder-a");
     pending("placeholder-b");
     const key = "new:claude:/tmp/workspace";
@@ -79,15 +80,29 @@
       upsertSessionMeta: vi.fn(),
     };
     handleEngineEvents(
-      [{ runId: "run-x", sessionId: null, engine: "claude", seq: 1, kind: "done", data: { usage: null } }],
+      [
+        ...Array.from({ length: count }, (_, i) => ({
+          runId, sessionId: null, engine: "claude", seq: i + 1, kind: "delta" as const, data: "x",
+        })),
+        { runId, sessionId: null, engine: "claude", seq: count + 1, kind: "done", data: { usage: null } },
+      ],
       deps as never,
     );
     // Ambiguous: buffered, the turn is still running.
     expect(state.bySession[key].streaming).toBe(true);
 
-    bindRunLifecycle("placeholder-a", "run-x");
-    routeRun("run-x", key);
-    replayBufferedEngineEvents("run-x", deps as never);
+    bindRunLifecycle("placeholder-a", runId);
+    routeRun(runId, key);
+    fixtureDisposers.push(() => {
+      if (state.bySession[key].streaming) {
+        handleEngineEvents(
+          [{ runId, sessionId: null, engine: "claude", seq: count + 2, kind: "done", data: { usage: null } }],
+          deps as never,
+        );
+      }
+      unregisterRunLifecycle(runId);
+    });
+    replayBufferedEngineEvents(runId, deps as never);
     await Promise.resolve();
 
     expect(state.bySession[key].streaming).toBe(false);

```
