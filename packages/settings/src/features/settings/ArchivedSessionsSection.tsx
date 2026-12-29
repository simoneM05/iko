import { clockOptions } from "@thock/ui/kit/clock";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { INK, Lead, LIT, OFF, OFF_HOVER, PILL, PILL_QUIET, Quiet, TILE_GRID, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { ProjectIcon } from "@thock/ui/kit/project-icons";
import { RadioGroup, RadioGroupOption } from "@thock/ui/shadcn/radio-group";
import { cn } from "@thock/ui/shadcn/utils";
import { errorText } from "@thock/ipc/errors";
import { listenSessionsChanged } from "@thock/ipc/events";
import { ipc, type SessionAction, type SessionMeta } from "@thock/ipc";
import { sessionTitle } from "@thock/ipc/session-title";
import { PickBox } from "@thock/workbench/features/select/PickBox";
import { selectionId as keyOf, useArchiveSelection } from "@thock/workbench/features/select/selection";
import { SelectionBar } from "@thock/workbench/features/select/SelectionBar";
import { daysSince, folderName, projectColor, useProjects } from "./project-look";
import { SecondPressPill, Swap, useSecondPress } from "./second-press";

const ALL = "*";
/** Cards drawn at once; an archive can hold hundreds. */
const STEP = 60;

/** Where archived chats come from: a project, or a folder that is not one. */
interface Origin {
  key: string;
  name: string;
  icon: string | null;
  color: string;
}

const ArchivedChat = memo(function ArchivedChat({ session, title, origin, when, busy, error, picked, onPick, onRestore, onDelete }: {
  session: SessionMeta;
  title: string;
  origin: Origin;
  /** Full date of its last message. */
  when: string;
  busy: boolean;
  error: string | null;
  /** Null while nothing is being chosen. */
  picked: boolean | null;
  onPick: (session: SessionMeta, range: boolean) => void;
  onRestore: (session: SessionMeta) => void;
  onDelete: (session: SessionMeta) => void;
}) {
  const { t } = useTranslation();
  const second = useSecondPress(() => onDelete(session));
  const days = session.updatedAt ? daysSince(session.updatedAt) : null;
  const idle = days === null ? "" : days === 0 ? t("pages.projects.archive.idleToday") : t("pages.projects.archive.idle", { count: days });
  if (picked !== null) {
    return (
      <li style={toneStyle(origin.color)}>
        <button
          type="button"
          role="checkbox"
          aria-checked={picked}
          title={title}
          onMouseDown={(event) => event.shiftKey && event.preventDefault()}
          onClick={(event) => onPick(session, event.shiftKey)}
          className={cn(
            "flex min-h-[148px] w-full cursor-pointer flex-col rounded-2xl px-4 pt-4 pb-3.5 text-left transition-colors duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            picked ? LIT : [OFF, OFF_HOVER],
          )}
        >
          <span className="flex w-full items-center gap-2 text-small text-muted-foreground">
            <ProjectIcon icon={origin.icon} size={18} className={cn("shrink-0", INK)} />
            <span className="min-w-0 flex-1 truncate">{origin.name}</span>
            <PickBox picked={picked} />
          </span>
          <span className="mt-3 w-full truncate text-[15px] leading-5 font-medium">{title}</span>
          <span className="mt-0.5 text-small text-muted-foreground">{idle}</span>
        </button>
      </li>
    );
  }
  return (
    <li style={toneStyle(origin.color)} className={cn("flex min-h-[148px] flex-col rounded-2xl px-4 pt-4 pb-3.5", OFF)}>
      <span className="flex items-center gap-2 text-small text-muted-foreground">
        <ProjectIcon icon={origin.icon} size={18} className={cn("shrink-0", INK)} />
        <span className="min-w-0 flex-1 truncate" title={origin.name}>{origin.name}</span>
        <EngineIcon engine={session.engine} size={14} className="shrink-0 opacity-70" />
      </span>
      <span className="mt-3 truncate text-[15px] leading-5 font-medium" title={title}>{title}</span>
      <span aria-live="polite" className="mt-0.5 text-small text-muted-foreground" title={when || undefined}>
        <Swap on={second.armed} off={idle} second={t("pages.projects.archive.fileToo")} />
      </span>
      {error ? <span role="alert" className="mt-1 text-small wrap-anywhere">{error}</span> : null}
      <span className="mt-auto flex items-center gap-1 pt-3">
        <button type="button" disabled={busy} className={PILL} aria-label={t("pages.projects.archive.restoreName", { name: title })} onClick={() => onRestore(session)}>
          {t("pages.projects.archive.restore")}
        </button>
        <SecondPressPill
          label={t("pages.projects.archive.remove")}
          name={t("pages.projects.archive.removeName", { name: title })}
          sure={t("pages.projects.archive.forever")}
          second={second}
          disabled={busy}
          className={second.armed ? "" : cn(PILL_QUIET, "font-normal")}
        />
      </span>
    </li>
  );
});

/** Settings › Projects › Archive: app-owned markers hide sessions without
 *  moving native CLI files. Deleting from here removes the native file too. */
export function ArchivedSessionsSection() {
  const { t, i18n } = useTranslation();
  const untitled = t("chat.untitledSession");
  const { projectAt } = useProjects();
  /** null = not read yet. */
  const [sessions, setSessions] = useState<SessionMeta[] | null>(null);
  const [only, setOnly] = useState(ALL);
  const [shown, setShown] = useState(STEP);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [unread, setUnread] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const reads = useRef(0);

  const refresh = useCallback(async () => {
    const read = ++reads.current;
    try {
      const list = await ipc.listArchivedSessions();
      if (read !== reads.current) return;
      setSessions(list);
      setUnread(null);
    } catch (error) {
      if (read === reads.current) setUnread(errorText(error));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unlisten = listenSessionsChanged(() => void refresh());
    return () => {
      reads.current += 1;
      void unlisten.then((off) => off());
    };
  }, [refresh]);

  // Building an Intl formatter is slow; do it once per locale, not per card.
  const date = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short", ...clockOptions() }),
    [i18n.language],
  );
  const { cards, origins } = useMemo(() => {
    const byKey = new Map<string, Origin>();
    const list = (sessions ?? []).map((session) => {
      const project = projectAt(session.workspacePath);
      const key = project?.id ?? session.workspacePath;
      let origin = byKey.get(key);
      if (!origin) {
        origin = project
          ? { key, name: project.name, icon: project.icon, color: project.color }
          : { key, name: folderName(session.workspacePath) || t("settings.archivedUnknownWorkspace"), icon: null, color: projectColor(null) };
        byKey.set(key, origin);
      }
      return { session, origin };
    });
    return { cards: list, origins: [...byKey.values()] };
  }, [sessions, projectAt, t]);

  const act = useCallback(async (session: SessionMeta, work: () => Promise<void>, done: string) => {
    const key = keyOf(session);
    setSaid("");
    setErrors(({ [key]: _, ...rest }) => rest);
    setBusy((keys) => new Set(keys).add(key));
    try {
      await work();
      setSessions((list) => list?.filter((item) => keyOf(item) !== key) ?? null);
      setSaid(done);
      await refresh();
    } catch (error) {
      setErrors((all) => ({ ...all, [key]: errorText(error) }));
    } finally {
      setBusy((keys) => {
        const next = new Set(keys);
        next.delete(key);
        return next;
      });
    }
  }, [refresh]);

  const restore = useCallback((session: SessionMeta) => {
    const name = sessionTitle(session, untitled);
    const project = projectAt(session.workspacePath);
    void act(
      session,
      () => ipc.restoreSession(session.engine, session.sessionId),
      project
        ? t("pages.projects.archive.restored", { name, project: project.name })
        : t("pages.projects.archive.restoredLoose", { name, folder: session.workspacePath }),
    );
  }, [act, projectAt, t, untitled]);
  // Deletion also removes the archive marker in the same DB tx.
  const remove = useCallback(
    (session: SessionMeta) => void act(session, () => ipc.deleteSession(session.engine, session.sessionId), ""),
    [act],
  );

  // The last chat of the chosen project is gone: back to all of them.
  const filter = origins.some((origin) => origin.key === only) ? only : ALL;
  const matching = filter === ALL ? cards : cards.filter(({ origin }) => origin.key === filter);
  const total = sessions?.length ?? 0;

  const selection = useArchiveSelection();
  const choosing = selection.on || selection.run !== null;
  const chosen = useMemo(() => (sessions ?? []).filter((session) => selection.picked.has(keyOf(session))), [sessions, selection.picked]);
  // Leaving the page ends the choice; work under way goes on.
  useEffect(() => () => {
    useArchiveSelection.getState().leave();
    useArchiveSelection.getState().dismiss();
  }, []);
  // Esc ends the choice first; on the document, before Settings closes on it.
  useEffect(() => {
    if (!selection.on) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      useArchiveSelection.getState().leave();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selection.on]);
  const order = useRef<string[]>([]);
  order.current = matching.slice(0, shown).map(({ session }) => keyOf(session));
  const pick = useCallback((session: SessionMeta, range: boolean) => {
    const { extend, toggle } = useArchiveSelection.getState();
    if (range) extend(order.current, keyOf(session));
    else toggle(keyOf(session));
  }, []);
  const originOf = useMemo(() => new Map(cards.map(({ session, origin }) => [keyOf(session), origin.name])), [cards]);
  const actOnChosen = (action: SessionAction, picked: readonly SessionMeta[]) => {
    setSaid("");
    setErrors({});
    void selection.carryOut({
      action,
      sessions: picked,
      name: (session) => sessionTitle(session, untitled),
      onDone: (session) => setSessions((list) => list?.filter((item) => keyOf(item) !== keyOf(session)) ?? null),
    });
  };
  const allPicked = matching.length > 0 && matching.every(({ session }) => selection.picked.has(keyOf(session)));

  return (
    <div className="pb-14">
      {unread ? (
        <div role="alert" className="mb-5 flex items-center gap-3 text-ui">
          <span className="min-w-0 flex-1 wrap-anywhere">{unread}</span>
          <button type="button" className={PILL} onClick={() => void refresh()}>{t("pages.projects.archive.retry")}</button>
        </div>
      ) : null}
      {sessions ? (
        <Lead className="wrap-anywhere">
          {total > 0 ? t("pages.projects.archive.count", { count: total }) : t("pages.projects.archive.empty")}{" "}
          {/* What was just done takes this place: the cards stay where they are. */}
          <span role="status"><Quiet>{said || t(total > 0 ? "pages.projects.archive.countMore" : "pages.projects.archive.emptyMore")}</Quiet></span>
        </Lead>
      ) : null}
      {origins.length > 1 ? (
        <RadioGroup
          aria-label={t("pages.projects.archive.filter")}
          value={filter}
          onValueChange={(next) => {
            setOnly(next);
            setShown(STEP);
            setSaid("");
          }}
          className="mb-4 flex flex-wrap gap-1.5"
        >
          {[{ key: ALL, name: t("pages.projects.archive.all"), icon: null, color: projectColor(null) }, ...origins].map(({ key, name, icon, color }) => (
            <RadioGroupOption
              key={key}
              value={key}
              title={name}
              style={toneStyle(color)}
              className={cn(
                "flex h-9 max-w-[240px] cursor-pointer items-center gap-2 rounded-full px-3.5 text-[13.5px] font-medium transition-colors duration-150",
                key === filter ? [LIT, "text-foreground"] : [OFF, OFF_HOVER, "text-muted-foreground hover:text-foreground"],
              )}
            >
              {key === ALL ? null : <ProjectIcon icon={icon} size={16} className="shrink-0" />}
              <span className="truncate">{name}</span>
            </RadioGroupOption>
          ))}
        </RadioGroup>
      ) : null}
      {total > 1 && !selection.run ? (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {selection.on ? (
            // Every one of the filter, those not drawn yet too.
            <button type="button" aria-pressed={allPicked} className={PILL} onClick={() => selection.set(matching.map(({ session }) => keyOf(session)), !allPicked)}>
              {t("chat.select.all", { count: matching.length })}
            </button>
          ) : (
            <button type="button" className={PILL} onClick={() => selection.start()}>{t("chat.select.startMany")}</button>
          )}
        </div>
      ) : null}
      <ul className={TILE_GRID}>
        {matching.slice(0, shown).map(({ session, origin }) => {
          const key = keyOf(session);
          return (
            <ArchivedChat
              key={key}
              session={session}
              title={sessionTitle(session, untitled)}
              origin={origin}
              when={session.updatedAt ? date.format(session.updatedAt) : ""}
              busy={busy.has(key)}
              error={errors[key] ?? null}
              picked={choosing ? selection.picked.has(key) : null}
              onPick={pick}
              onRestore={restore}
              onDelete={remove}
            />
          );
        })}
      </ul>
      {matching.length > shown ? (
        <div className="mt-4 flex justify-center">
          <button type="button" className={PILL} onClick={() => setShown(shown + STEP)}>
            {t("pages.projects.archive.more", { count: Math.min(STEP, matching.length - shown) })}
          </button>
        </div>
      ) : null}
      <SelectionBar
        selection={selection}
        sessions={chosen}
        projectOf={(session) => originOf.get(keyOf(session)) ?? folderName(session.workspacePath)}
        other="restore"
        onAct={actOnChosen}
        className="k-enter sticky bottom-4 z-10 mt-6 rounded-2xl border border-border bg-popover p-3.5 text-popover-foreground shadow-lg"
      />
    </div>
  );
}
