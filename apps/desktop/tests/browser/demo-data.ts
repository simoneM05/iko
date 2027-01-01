// The invented life behind ?demo of release-shots: what the app looks like in
// daily use, with every state of a chat and pages that answer when used. It
// also runs outside the dev server (demo.config.ts). Nothing of a real account.
type Answer = (args: never) => unknown;
type Issue = { number: number; closed: boolean; title: string; labels: { name: string; color: string }[]; assignees: string[]; issueType: string | null; blockedBy: number[]; parent: number | null };

const HOUR = 3600_000;
const REPO = "https://github.com/acme/storefront";
const COLORS: Record<string, string> = { ordini: "1d76db", ricerca: "0e8a16", email: "d4c5f9", telefono: "fbca04" };

export function demo(now: number) {
  const home = (name: string) => `/home/ada/${name}`;
  const workspace = (id: string, name: string, icon: string, extra: object = {}) => ({ id, name, path: home(name), icon, lastOpenedAt: now, sortOrder: null, groupId: null, ...extra });
  const workspaces = [
    workspace("w1", "storefront", "shopping-cart"),
    workspace("w2", "mobile-app", "smartphone"),
    workspace("w3", "infrastructure", "server"),
    workspace("w4", "email-link", "shopping-cart", { path: "/home/ada/worktrees/email-link", kind: "worktree", parentId: "w1", meta: { worktree: { branch: "fix/email-link", repoRoot: home("storefront") } } }),
  ];
  const pull = (n: number) => ({ pullUrl: `${REPO}/pull/${n}` });
  const about = (n: number) => ({ issueUrl: `${REPO}/issues/${n}` });
  // engine, id, folder, title, hours ago, what it is linked to, state, last words
  const chats: [string, string, string, string, number, object, "" | "working" | "waiting" | "unread", string, string][] = [
    ["claude", "s1", home("storefront"), "Ordini senza creare un account", 0.1, { ...about(42), ...pull(48) }, "", "", ""],
    ["codex", "s2", home("storefront"), "Ricerca prodotti più veloce", 0.3, about(37), "working", "La ricerca impiega quasi un secondo: trova il perché.", "Misuro prima dove va il tempo, poi provo un indice per nome e marca."],
    ["gemini", "s3", home("mobile-app"), "Foto che si girano da sole", 0.6, {}, "waiting", "Le foto dal telefono arrivano ruotate.", "Ho trovato la causa. Serve una libreria in più per leggere l'orientamento."],
    ["opencode", "s4", "/home/ada/worktrees/email-link", "Link scaduto nelle email", 1.5, { ...about(45), ...pull(51) }, "unread", "Il link nelle email scade troppo presto.", "Ora vale 30 giorni e, se scade, la pagina ne manda uno nuovo."],
    ["claude", "s5", home("infrastructure"), "Copie di notte in un'altra regione", 3, {}, "", "Porta le copie in una seconda regione.", "Le copie partono alle due di notte e avvisano solo se qualcosa non va."],
    ["codex", "s6", home("mobile-app"), "Liste salvate senza rete", 25, {}, "", "Le liste devono aprirsi anche senza rete.", "Si aprono subito dal telefono e si aggiornano quando torna la rete."],
    ["claude", "s7", home("storefront"), "Totale sbagliato con due sconti", 28, { ...about(39), ...pull(46) }, "", "Con due sconti il totale è sbagliato.", "Gli sconti ora si applicano uno dopo l'altro, nell'ordine giusto."],
    ["pi", "s8", home("infrastructure"), "Certificati in scadenza", 75, {}, "", "Quali certificati scadono presto?", "Due entro marzo: li ho messi in elenco con la data."],
    ["kimi", "s9", home("storefront"), "Tradurre le email degli ordini", 98, about(33), "", "Traduci le email degli ordini.", "Tradotte tutte e sette, con lo stesso tono."],
    ["claude", "s10", home("mobile-app"), "Chiusura improvvisa con la fotocamera", 170, {}, "", "L'app si chiude se nego la fotocamera.", "Ora spiega perché le serve e lascia scegliere una foto."],
  ];
  const sessions = chats.map(([engine, sessionId, workspacePath, title, hours, links]) => ({
    engine, sessionId, workspacePath, filePath: "", fileSize: 1, fileMtimeMs: 0, title, preview: title, createdAt: now - (hours + 1) * HOUR, updatedAt: now - hours * HOUR,
    messageCount: 4, pinned: sessionId === "s1", customTitle: null, ...links,
  }));
  const say = (seq: number, role: string, text: string, kind = "text") => ({ seq, role, text, kind, ts: new Date(now - (10 - seq) * 60_000).toISOString() });
  const messagesOf = new Map<string, object[]>(chats.map(([, id, , , , , state, asked, answered]) => [id, [
    say(1, "user", asked), say(2, "assistant", answered),
    ...(state === "waiting" ? [{ ...say(3, "question", "shell"), question: { runId: "r3", requestId: "1", questions: [], status: "pending", permission: { toolName: "shell", input: { command: "pnpm add exif-reader", cwd: home("mobile-app"), reason: "Legge l'orientamento scritto nella foto." } } } }] : []),
  ]]));
  messagesOf.set("s1", [
    say(1, "user", "Chi compra deve poter ordinare senza creare un account. Chi ne ha uno tiene lo storico."),
    say(2, "assistant", ["Ora un ordine può non avere un utente: basta un indirizzo email.", "", "- `Order.userId` può essere vuoto, con una migrazione per gli ordini esistenti.", "- Il link nell'email di conferma si apre senza accesso, per 30 giorni.", "- Chi si iscrive dopo con lo stesso indirizzo ritrova i suoi ordini.", "", "| Controllo | Esito |", "| --- | --- |", "| Test | 214 passati |", "| Ordine con account | come prima |", "| Ordine senza account | funziona |"].join("\n")),
    say(3, "user", "E dopo 30 giorni il link smette di funzionare?"),
    say(4, "assistant", "Sì. La pagina chiede l'indirizzo email e manda un link nuovo; quello vecchio resta spento."),
  ]);

  const issue = (number: number, title: string, area: string, issueType: string, extra: object = {}) => ({
    number, title, url: `${REPO}/issues/${number}`, closed: false, labels: [{ name: area, color: COLORS[area] }], assignees: [] as string[], comments: 0,
    createdAt: new Date(now - (60 - number) * 40 * HOUR).toISOString(), updatedAt: new Date(now - (60 - number) * 5 * HOUR).toISOString(),
    parent: null, blockedBy: [] as number[], subTotal: 0, subDone: 0, issueType, ...extra,
  });
  const issues: Issue[] = [
    issue(42, "Ordinare senza creare un account", "ordini", "Feature", { assignees: ["ada"], comments: 3 }),
    issue(37, "La ricerca impiega quasi un secondo", "ricerca", "Bug", { assignees: ["luca"], comments: 1 }),
    issue(45, "Il link nelle email scade troppo presto", "email", "Bug", { assignees: ["ada"] }),
    issue(50, "Mostrare i prezzi senza decimali nel riepilogo", "ordini", "Task"),
    issue(52, "Avviso quando un prodotto torna disponibile", "email", "Feature", { comments: 2 }),
    issue(54, "Il carrello si taglia sui telefoni piccoli", "telefono", "Bug"),
    issue(49, "Pagare con un solo tocco", "ordini", "Feature", { blockedBy: [42], comments: 4 }),
    issue(53, "Filtri che restano dopo aver aperto un prodotto", "ricerca", "Feature", { blockedBy: [37] }),
    issue(39, "Totale sbagliato con due sconti", "ordini", "Bug", { closed: true, assignees: ["ada"] }),
    issue(33, "Tradurre le email degli ordini", "email", "Task", { closed: true }),
  ];
  const comments = new Map<number, object[]>([[42, [{ author: "luca", createdAt: new Date(now - 30 * HOUR).toISOString(), body: "Chi si iscrive dopo deve ritrovare gli ordini già fatti." }]]]);
  const issueOf = (number: number) => issues.find((one) => one.number === number)!;

  const day = (add: number) => new Date(now + add * 24 * HOUR).toLocaleDateString("sv");
  const task = (id: number, text: string, dueDay: string | null, dueTime: string | null = null, extra: object = {}) =>
    ({ id, text, notes: "", dueDay, dueTime, remindBefore: dueTime ? 10 : null, issue: null, createdAt: now, doneAt: null as number | null, notifiedAt: null, ...extra });
  let tasks = [
    task(1, "Rispondere ad Ada sul rimborso", day(-1)), task(2, "Provare un ordine senza account", day(0), "23:30", { notes: "Anche dal telefono." }),
    task(3, "Rileggere le email degli ordini", day(0)), task(4, "Scegliere la nuova icona", day(1), "10:00"), task(5, "Chiamare il corriere", day(1)),
    task(6, "Pulire le vecchie copie", null), task(7, "Leggere la guida di Tailwind", null), task(8, "Spostare le copie di notte", day(0), null, { doneAt: now - HOUR }),
  ];

  const target = (id: string, label: string) => ({ id, label, path: `/home/ada/.${id}/skills`, readonly: false, available: true });
  const targets = [target("claude", "Claude Code"), target("codex", "Codex"), target("opencode", "OpenCode"), target("pi", "Pi")];
  let skills = ([
    ["revisione", "Rilegge le modifiche e segnala solo i problemi veri.", ["claude", "codex"]], ["test", "Scrive prima il test, poi il codice che lo fa passare.", ["claude"]],
    ["note-di-versione", "Racconta cosa è cambiato con parole semplici.", ["claude", "opencode"]], ["ricerca", "Cerca nelle fonti ufficiali e riporta i collegamenti.", ["claude", "codex", "pi"]],
    ["grafici", "Sceglie il grafico giusto per i numeri che riceve.", []],
  ] as [string, string, string[]][]).map(([name, description, on]) => ({
    id: name, key: name, name, description, directory: name, readmeUrl: null, repoOwner: null, repoName: null, repoBranch: null, installedAt: now, managed: true, sourceKind: "managed", readonly: false,
    targets: on, targetStates: Object.fromEntries(targets.map(({ id }) => [id, on.includes(id) ? "synced" : "off"])),
  }));
  const hub: Record<string, () => unknown> = {
    installed: () => ({ targets, skills, generatedAt: now }),
    arriving: () => ({ available: true, error: null, usage: { revisione: { count: 31, lastUsedAt: now - HOUR }, test: { count: 12, lastUsedAt: now - 30 * HOUR } }, off: [], account: null, plugins: [],
      bundled: { on: true, skills: [["docx", "Documenti Word"], ["pdf", "Legge e scrive PDF"], ["xlsx", "Fogli di calcolo"]].map(([name, description]) => ({ name, description, directory: name })) } }),
    updates: () => ({ updates: {}, checkedAt: now, cached: false }),
    skill_content: () => ({ directory: "", path: "", markdown: "# Come lavora\n\nLegge prima il progetto, poi propone.\n", truncated: false }),
  };

  const page = (name: string, title: string, session: string, project: string, hours: number) => ({
    path: `${home(project)}/${name}.html`, name: `${name}.html`, title, session, workspace: home(project), createdAt: now - hours * HOUR, updatedAt: now - hours * HOUR,
    versions: [{ n: 1, at: now - hours * HOUR }], current: 1, hasScripts: false, made: true, placeholder: false, missing: false, publishedUrl: null,
  });

  const answers: Record<string, unknown> = {
    git_heads: Object.fromEntries([["storefront", "feat/checkout"], ["mobile-app", "main"], ["infrastructure", "main"]].map(([name, branch]) => [home(name), branch])),
    usage_session_total: [],
    artifact_list: [page("riepilogo-ordini", "Riepilogo degli ordini", "claude/s1", "storefront", 2), page("tempi-ricerca", "Tempi della ricerca", "codex/s2", "storefront", 5), page("mappa-copie", "Mappa delle copie", "claude/s5", "infrastructure", 30)],
    git_github_issues: () => ({ repo: "acme/storefront", issues: structuredClone(issues), relations: true, openTotal: null, openPartial: false, openMore: false }),
    git_github_issue_search: [],
    git_github_issue: (({ number }) => ({
      number, author: "ada", createdAt: new Date(now - 90 * HOUR).toISOString(), comments: comments.get(number) ?? [],
      body: "Oggi chi compra si ferma quando gli chiediamo di iscriversi.\n\n## Cosa serve\n- Basta un indirizzo email\n- Il link nell'email apre l'ordine\n- Chi ha un account non nota differenze",
    })) as (args: { number: number }) => unknown as Answer,
    git_github_issue_update: ((({ number, update }: { number: number; update: { title?: string; state?: string; labels?: string[]; assignees?: string[]; issueType?: string } }) => {
      const one = issueOf(number);
      if (update.title) one.title = update.title;
      if (update.state) one.closed = update.state === "closed";
      if (update.labels) one.labels = update.labels.map((name) => ({ name, color: COLORS[name] ?? "cccccc" }));
      if (update.assignees) one.assignees = update.assignees;
      if (update.issueType !== undefined) one.issueType = update.issueType || null;
      return null;
    }) as Answer),
    git_github_issue_comment: ((({ number, body }: { number: number; body: string }) => (comments.set(number, [...(comments.get(number) ?? []), { author: "ada", createdAt: new Date().toISOString(), body }]), null)) as Answer),
    git_github_issue_relation: ((({ number, change }: { number: number; change: { kind: string; other: number } }) => {
      const one = issueOf(number);
      if (change.kind === "addBlocker") one.blockedBy.push(change.other);
      if (change.kind === "removeBlocker") one.blockedBy = one.blockedBy.filter((other) => other !== change.other);
      if (change.kind === "setParent") one.parent = change.other;
      if (change.kind === "removeParent") one.parent = null;
      return null;
    }) as Answer),
    git_github_choices: { labels: Object.entries(COLORS).map(([name, color]) => ({ name, color })), types: ["Task", "Bug", "Feature"], people: ["ada", "luca", "mia"] },
    tasks_list: () => structuredClone(tasks),
    tasks_add: ((({ input }: { input: object }) => {
      const added = { ...task(Math.max(0, ...tasks.map(({ id }) => id)) + 1, "", null), ...input };
      tasks.push(added);
      return added;
    }) as Answer),
    tasks_update: ((({ id, input }: { id: number; input: object }) => (tasks = tasks.map((one) => (one.id === id ? { ...one, ...input } : one))).find((one) => one.id === id)) as Answer),
    tasks_set_done: ((({ id, done }: { id: number; done: boolean }) => ((tasks = tasks.map((one) => (one.id === id ? { ...one, doneAt: done ? Date.now() : null } : one))), null)) as Answer),
    tasks_remove: ((({ id }: { id: number }) => ((tasks = tasks.filter((one) => one.id !== id)), null)) as Answer),
    tasks_restore: ((({ task: back }: { task: (typeof tasks)[number] }) => (tasks.push(back), null)) as Answer),
    tasks_claim_due: [],
    skills_hub_query: ((({ mode }: { mode: string }) => hub[mode]?.() ?? null) as Answer),
    skills_hub_mutate: ((({ action, payload }: { action: string; payload: { id?: string; targets?: string[] } }) => {
      if (action === "set_targets") skills = skills.map((one) => (one.id === payload.id ? { ...one, targets: payload.targets!, targetStates: Object.fromEntries(targets.map(({ id }) => [id, payload.targets!.includes(id) ? "synced" : "off"])) } : one));
      return { ok: true };
    }) as Answer),
  };
  const by = (state: string) => chats.filter((chat) => chat[6] === state).map(([engine, id, folder]) => ({ engine, sessionId: id, workspacePath: folder }));
  return { answers, workspaces, sessions, messagesOf, working: by("working"), unread: by("unread") };
}
