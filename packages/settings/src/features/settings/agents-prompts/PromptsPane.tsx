/**
 * Settings → Prompt, a notebook: the list on the left (for every project, then
 * project by project), the page on the right, written directly and saved on its
 * own (prompt-notebook.ts). Each prompt is a markdown file; its title is the
 * file's name and what is typed after `!` in the chat.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FOCUS, HeaderActions, OFF, PILL, PILL_PRIMARY, PILL_QUIET, SearchField, Segments } from "@thock/ui/components/application/settings/page-kit";
import { CenteredSpinner } from "@thock/ui/components/base/empty-state";
import { cn } from "@thock/ui/shadcn/utils";
import {
  discardEdits,
  editPrompt,
  flushAllPrompts,
  flushPrompt,
  isUnsaved,
  keepMine,
  leavePrompt,
  newPrompt,
  openPrompt,
  promptFileName,
  relocatePrompt,
  removePrompt,
  reopenPrompt,
  startNotebook,
  usePromptNotebook,
  type PromptDoc,
} from "@thock/agents/features/prompts/prompt-notebook";
import { matchPrompts, usePromptStore, type RootPrompts } from "@thock/agents/features/prompts/prompt-store";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ipc, type CustomPromptEntry, type PromptScope } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { putInChat } from "./open-chat";
import { SureButton } from "./sure-button";

interface Project {
  root: string;
  name: string;
}

/** A line of the list: a file, with the unsaved edits of its page on top. */
interface Row {
  /** Does not change when the row is opened: it holds the focus. */
  key: string;
  root: string;
  scope: PromptScope;
  name: string;
  line: string;
  entry: CustomPromptEntry | null;
  doc: PromptDoc | null;
}

/** The open project first; archived ones are left out. */
function useProjects(): Project[] {
  const active = useChatStore((s) => s.active?.workspacePath ?? null);
  const workspaces = useChatStore((s) => s.workspaces);
  const archived = useChatStore((s) => s.archivedWorkspaces);
  return useMemo(() => {
    const all = workspaces
      .filter((workspace) => workspace.path === active || !archived?.includes(workspace.id))
      .map((workspace) => ({ root: workspace.path, name: workspace.name }));
    if (active && !all.some((project) => project.root === active)) {
      all.push({ root: active, name: active.split(/[\\/]/).filter(Boolean).pop() ?? active });
    }
    return all.sort((a, b) => Number(b.root === active) - Number(a.root === active));
  }, [active, workspaces, archived]);
}

function rowsOf(projects: Project[], byRoot: Record<string, RootPrompts>, docs: Record<string, PromptDoc>): Row[] {
  const entries = new Map<string, { root: string; entry: CustomPromptEntry }>();
  // The global ones are in every project's list.
  for (const { root } of projects) {
    for (const entry of byRoot[root]?.entries ?? []) if (!entries.has(entry.path)) entries.set(entry.path, { root, entry });
  }
  const all = Object.values(docs);
  const rows = [...entries.values()].map(({ root, entry }): Row => {
    const doc = all.find((item) => item.path === entry.path) ?? null;
    const text = doc?.draft ?? entry;
    return { key: entry.path, root, scope: entry.scope, name: text.name, line: text.description || text.content, entry, doc };
  });
  // Pages without a file: new, or whose file is gone.
  const loose = all
    .filter((doc) => doc.path === null || !entries.has(doc.path))
    .map((doc): Row => ({ key: doc.id, root: doc.root, scope: doc.scope, name: doc.draft.name, line: doc.draft.description || doc.draft.content, entry: null, doc }));
  return [...loose, ...rows];
}

const matches = (row: Row, query: string) =>
  matchPrompts([{ ...(row.entry ?? { path: row.key, scope: row.scope }), ...(row.doc?.draft ?? {}) } as CustomPromptEntry], query).length > 0;

function PromptList({ rows, projects, current, onOpen }: { rows: Row[]; projects: Project[]; current: string | null; onOpen: (row: Row) => void }) {
  const { t } = useTranslation();
  const groups = [
    { key: "global", title: t("pages.prompts.everywhere"), rows: rows.filter((row) => row.scope === "global") },
    ...projects.map((project) => ({
      key: project.root,
      title: t("pages.prompts.only", { project: project.name }),
      rows: rows.filter((row) => row.scope === "workspace" && row.root === project.root),
    })),
  ].filter((group) => group.rows.length > 0);
  return (
    <div className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none] min-[860px]:block">
      {groups.map((group) => (
        <section key={group.key} aria-label={group.title} className="flex shrink-0 gap-1 min-[860px]:block min-[860px]:not-first:mt-4">
          <h2 className="mx-3 mb-1.5 hidden truncate text-small font-medium text-muted-foreground min-[860px]:block" title={group.title}>{group.title}</h2>
          {group.rows.map((row) => (
            <button
              key={row.key}
              type="button"
              aria-current={row.doc !== null && row.doc.id === current}
              onClick={() => onOpen(row)}
              className={cn(
                "block w-auto max-w-[200px] shrink-0 cursor-pointer rounded-xl bg-muted px-3 pt-[9px] pb-2.5 text-left transition-colors duration-150 min-[860px]:w-full min-[860px]:max-w-none min-[860px]:bg-transparent",
                FOCUS,
                row.doc !== null && row.doc.id === current ? "bg-foreground/10 min-[860px]:bg-foreground/7" : "hover:bg-foreground/5",
              )}
            >
              <span className="block truncate text-ui font-medium">{row.name || t("pages.prompts.untitled")}</span>
              <span className="hidden truncate text-small text-muted-foreground min-[860px]:block">
                {row.doc?.problem && row.doc.id !== current ? t("pages.prompts.unsaved") : row.line.trim() || t("pages.prompts.emptyText")}
              </span>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

/** What is wrong, said under the text, and the ways out. */
function Problem({ doc }: { doc: PromptDoc }) {
  const { t } = useTranslation();
  const { problem, id, saved } = doc;
  if (!problem) return null;
  const text =
    problem.kind === "noName" && saved
      ? t("pages.prompts.problem.noNameRename", { name: saved.name })
      : t(`pages.prompts.problem.${problem.kind}`, { message: problem.kind === "failed" ? problem.text : undefined });
  const asked = problem.kind === "changed";
  const canRetry = problem.kind === "failed" || problem.kind === "gone";
  return (
    <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-ui">
      <span className="mr-auto min-w-0 basis-60 grow wrap-anywhere">{text}</span>
      {canRetry && isUnsaved(doc) ? <button type="button" disabled={doc.busy} className={PILL} onClick={() => void flushPrompt(id)}>{t("pages.prompts.retry")}</button> : null}
      {asked ? <button type="button" className={PILL} onClick={() => void keepMine(id)}>{t("pages.prompts.keepMine")}</button> : null}
      {asked || (canRetry && isUnsaved(doc)) ? (
        <button type="button" disabled={doc.busy} className={cn(PILL, PILL_QUIET)} onClick={() => discardEdits(id)}>
          {t(asked ? "pages.prompts.takeOther" : "pages.prompts.drop")}
        </button>
      ) : null}
    </div>
  );
}

/** A textarea as tall as its text: the page scrolls, not the text. */
function PageText({ value, label, placeholder, onChange }: { value: string; label: string; placeholder: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area || (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content"))) return;
    area.style.height = "0px";
    area.style.height = `${area.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      value={value}
      spellCheck={false}
      aria-label={label}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      className="mt-3 field-sizing-content min-h-[230px] w-full flex-1 resize-none overflow-hidden bg-transparent text-[16px] leading-[27px] outline-none placeholder:text-muted-foreground"
    />
  );
}

function PromptPage({ doc, project, projectRoot, titleRef, onDelete }: {
  doc: PromptDoc;
  /** Name and folder of the project "only in" stands for. */
  project: string;
  projectRoot: string;
  titleRef: React.RefObject<HTMLInputElement>;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const { draft, id } = doc;
  const name = promptFileName(draft.name);
  return (
    <div className={cn("flex min-h-[480px] min-w-0 flex-col rounded-[20px] px-5 pt-5 pb-4 sm:px-7 sm:pt-[26px] sm:pb-[18px]", OFF)}>
      <input
        ref={titleRef}
        value={draft.name}
        autoComplete="off"
        spellCheck={false}
        aria-label={t("pages.prompts.title")}
        placeholder={t("pages.prompts.title")}
        aria-invalid={doc.problem !== null && ["taken", "badName"].includes(doc.problem.kind)}
        onChange={(event) => editPrompt(id, { name: event.target.value })}
        onBlur={() => { if (name && name !== draft.name) editPrompt(id, { name }); }}
        className="w-full bg-transparent text-[23px] leading-[30px] font-semibold tracking-[-0.015em] outline-none placeholder:text-muted-foreground"
      />
      <input
        value={draft.description}
        autoComplete="off"
        aria-label={t("pages.prompts.description")}
        placeholder={t("pages.prompts.description")}
        onChange={(event) => editPrompt(id, { description: event.target.value })}
        className="mt-1 w-full bg-transparent text-ui text-muted-foreground outline-none placeholder:text-muted-foreground/70 focus:text-foreground"
      />
      <PageText value={draft.content} label={t("pages.prompts.text")} placeholder={t("pages.prompts.textHint")} onChange={(content) => editPrompt(id, { content })} />
      <Problem doc={doc} />
      <div className="flex items-center gap-2 py-3.5 text-small text-muted-foreground max-sm:flex-wrap">
        <span className="shrink-0">{t("pages.prompts.inChat")}</span>
        <span className="flex h-[26px] min-w-0 flex-[0_1_auto] items-center gap-2 rounded-lg bg-foreground/7 px-2.5 font-mono text-small text-foreground focus-within:ring-[3px] focus-within:ring-ring/50">
          <span className="shrink-[0.2] truncate" title={`!${name}`}>!{name || t("pages.prompts.untitledFile")}</span>
          <input
            value={draft.argumentHint}
            autoComplete="off"
            spellCheck={false}
            aria-label={t("pages.prompts.argument")}
            placeholder={t("pages.prompts.argumentHint")}
            onChange={(event) => editPrompt(id, { argumentHint: event.target.value })}
            className="w-[21ch] min-w-[6ch] shrink-[3] truncate bg-transparent text-muted-foreground outline-none placeholder:text-muted-foreground/60 focus:text-foreground"
          />
        </span>
        <SureButton className="-mr-2 ml-auto" label={t("pages.prompts.delete")} sure={t("pages.prompts.confirmDelete")} disabled={doc.busy} onConfirm={onDelete} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3.5">
        <Segments
          small
          label={t("pages.prompts.where")}
          value={doc.scope}
          options={[
            { value: "global", label: t("pages.prompts.everywhere") },
            { value: "workspace", label: <span className="block max-w-[190px] truncate">{t("pages.prompts.only", { project })}</span> },
          ]}
          onChange={(scope: PromptScope) => void relocatePrompt(id, scope, projectRoot)}
        />
        <button
          type="button"
          disabled={!draft.content.trim()}
          className={cn(PILL, PILL_PRIMARY, "ml-auto")}
          onClick={() => putInChat(projectRoot, draft.content)}
        >
          {t("pages.prompts.use")}
        </button>
      </div>
    </div>
  );
}

export function PromptsPane() {
  const { t } = useTranslation();
  const projects = useProjects();
  const byRoot = usePromptStore((s) => s.byRoot);
  const docs = usePromptNotebook((s) => s.docs);
  const [query, setQuery] = useState("");
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => rowsOf(projects, byRoot, docs), [projects, byRoot, docs]);
  const shown = useMemo(() => (query.trim() ? rows.filter((row) => matches(row, query)) : rows), [rows, query]);
  const doc = currentId ? docs[currentId] : undefined;
  const untitled = t("pages.prompts.untitledFile");

  useEffect(startNotebook, []);
  const roots = projects.map((project) => project.root).join("\n");
  useEffect(() => {
    if (roots) for (const root of roots.split("\n")) usePromptStore.getState().ensure(root);
  }, [roots]);

  // Leaving the page saves what is on it.
  const current = useRef({ id: currentId, untitled });
  useEffect(() => { current.current = { id: currentId, untitled }; });
  useEffect(() => () => {
    if (current.current.id) void leavePrompt(current.current.id, current.current.untitled);
    flushAllPrompts();
  }, []);

  const show = (id: string | null) => {
    if (currentId && currentId !== id) void leavePrompt(currentId, untitled);
    setCurrentId(id);
  };
  const open = (row: Row) => {
    setError(null);
    if (row.entry) return show(openPrompt(row.root, row.entry));
    if (!row.doc) return;
    reopenPrompt(row.doc.id);
    show(row.doc.id);
  };
  const create = () => {
    const root = projects[0]?.root;
    if (!root) return;
    setQuery("");
    setError(null);
    show(newPrompt(root, "global"));
    requestAnimationFrame(() => titleRef.current?.focus());
  };
  const search = (text: string) => {
    setQuery(text);
    // Only the search picks another page. An edit that no longer matches does
    // not take the page away from under the caret.
    const found = text.trim() ? rows.filter((row) => matches(row, text)) : rows;
    if (found[0] && !found.some((row) => row.doc && row.doc.id === currentId)) open(found[0]);
  };

  // Something is always open: the first one, also after a deletion.
  const ordered = [...shown].sort((a, b) => Number(a.scope !== "global") - Number(b.scope !== "global"));
  const first = doc ? null : ordered[0] ?? null;
  useEffect(() => {
    if (first) open(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first?.key]);

  if (projects.length === 0) return <p className="text-ui text-muted-foreground">{t("pages.prompts.noProject")}</p>;

  const loading = projects.some(({ root }) => !byRoot[root] || byRoot[root].status === "loading");
  const unread = projects.filter(({ root }) => byRoot[root]?.status === "error");
  const allUnread = unread.length === projects.length;
  // "Only in…" stands for the prompt's own project, or the open one.
  const home = (doc?.scope === "workspace" ? projects.find((project) => project.root === doc.root) : undefined) ?? projects[0];
  const openFolder = () => {
    setError(null);
    void ipc
      .promptsDirs(home.root)
      .then((dirs) => ipc.revealInFileManager(doc?.scope === "workspace" ? dirs.workspace : dirs.global))
      .catch((e: unknown) => setError(errorText(e)));
  };

  return (
    <div className="pb-14">
      <HeaderActions>
        <SearchField value={query} onChange={search} label={t("pages.prompts.search")} />
        <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={create}>{t("pages.prompts.new")}</button>
      </HeaderActions>
      {error ? <p role="alert" className="mb-5 text-ui wrap-anywhere">{error}</p> : null}
      <div className="grid grid-cols-1 items-start gap-2.5 min-[860px]:grid-cols-[236px_minmax(0,1fr)] min-[860px]:gap-[18px]">
        <div className="min-w-0">
          <PromptList rows={shown} projects={projects} current={currentId} onOpen={open} />
          {query.trim() && shown.length === 0 ? <p className="px-3 py-2 text-ui text-muted-foreground">{t("pages.prompts.noMatch")}</p> : null}
          {loading && rows.length === 0 ? <CenteredSpinner className="py-10" /> : null}
          {unread.length > 0 ? (
            <div role="status" className="mt-4 px-3 text-small text-muted-foreground">
              {allUnread ? <p>{t("pages.prompts.unreadHere")}</p> : unread.map((project) => <p key={project.root}>{t("pages.prompts.unread", { project: project.name })}</p>)}
              <button type="button" className={cn(PILL, "mt-2")} onClick={() => unread.forEach(({ root }) => void usePromptStore.getState().refresh(root))}>
                {t("pages.prompts.retry")}
              </button>
            </div>
          ) : null}
          <button type="button" className={cn(PILL, PILL_QUIET, "mt-3 font-normal max-[859px]:hidden", "px-3")} onClick={openFolder}>{t("pages.prompts.folder")}</button>
        </div>
        {doc ? (
          <PromptPage
            key={doc.id}
            doc={doc}
            project={home.name}
            projectRoot={home.root}
            titleRef={titleRef}
            onDelete={() => void removePrompt(doc.id)}
          />
        ) : rows.length === 0 && !loading && !allUnread ? (
          <div className={cn("flex min-h-[480px] flex-col justify-center rounded-[20px] p-7", OFF)}>
            <p className="max-w-[36ch] text-[17px] leading-[25px] text-pretty">{t("pages.prompts.none")}</p>
            <button type="button" className={cn(PILL, PILL_PRIMARY, "mt-4 self-start")} onClick={create}>{t("pages.prompts.new")}</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
