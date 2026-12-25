import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowLeft from "lucide-react/dist/esm/icons/arrow-left";
import FileText from "lucide-react/dist/esm/icons/file-text";
import LayoutGrid from "lucide-react/dist/esm/icons/layout-grid";
import MessageSquare from "lucide-react/dist/esm/icons/message-square";
import Plug from "lucide-react/dist/esm/icons/plug";
import Puzzle from "lucide-react/dist/esm/icons/puzzle";
import Search from "lucide-react/dist/esm/icons/search";
import X from "lucide-react/dist/esm/icons/x";
import { ipc, type ContextMessages, type ContextTarget, type ContextUsage } from "@thock/ipc";
import { isWeb } from "@thock/ipc/transport";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@thock/ui/shadcn/dialog";
import { cx } from "@thock/ui/utils/cx";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { contextLevel, LEVEL_BAR, LEVEL_TEXT } from "../../../components/application/ai-chat/context-meter";
import { LIST_OF, switchContextItems, useContextOff } from "../context-off";
import { BlockMap, Measuring, type Tile } from "./BlockMap";
import { GLASS_BUTTON, GLASS_PRIMARY, ICON_BUTTON } from "./GlassDialog";
import { buildLevels, growth, offBlocks, searchSkills, type Block, type Level, type OffBlock, type Switchable } from "./levels";
import { TextEditor } from "./TextEditor";

/**
 * The context map: what fills the conversation, as blocks as large as they
 * weigh. Skills and MCP servers go off with a click, for this chat; the bar
 * at the bottom takes it back or widens it to the project. It measures when
 * it opens (a click of the user), never by itself.
 */

type View = { level: Level; pack?: string; file?: string };
type Gone = { name: string; what: "skill" | "mcp" | "pack"; items: Switchable[]; where: "Chat" | "Project" };

const SECTIONS = [
  { id: "top", Icon: LayoutGrid },
  { id: "messages", Icon: MessageSquare },
  { id: "skill", Icon: Puzzle },
  { id: "mcp", Icon: Plug },
  { id: "instructions", Icon: FileText },
] as const;

const OUTLINE = "h-9 rounded-[10px]! text-foreground ring-1 ring-border ring-inset hover:bg-(--k-glass-hover)";
const FIELD =
  "rounded-[10px] bg-(--k-glass-hover) text-[13.5px] leading-5 ring-1 ring-border ring-inset placeholder:text-muted-foreground";

/** Kinds of messages whose name does not say it all. */
const ABOUT = new Set(["files", "commands", "edits", "replies", "other"]);

const baseName = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;
const countOf = (block: Block) => block.count ?? 1;

export interface ContextMapDialogProps {
  target: ContextTarget;
  sessionKey: string;
  /** Compact now, keeping what the user wrote; absent = nothing to compact. */
  onCompact?: (keep: string) => void;
  onClose: () => void;
}

export function ContextMapDialog({ target, sessionKey, onCompact, onClose }: ContextMapDialogProps) {
  const { t } = useTranslation();
  const [usage, setUsage] = useState<ContextUsage | null>(null);
  const [messages, setMessages] = useState<ContextMessages | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ level: "top" });
  const [showOff, setShowOff] = useState(false);
  const [query, setQuery] = useState("");
  const [told, setTold] = useState<string | null>(null);
  const [gone, setGone] = useState<Gone | null>(null);
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState("");
  const off = useContextOff(sessionKey);
  const { workspacePath, sessionId, model, providerId } = target;

  // Late answers after closing, or from an older measure, are dropped.
  const run = useRef(0);
  const open = useRef(true);
  const measure = useCallback(async () => {
    const id = ++run.current;
    setError(null);
    setUsage(null);
    try {
      const [figures, talk] = await Promise.all([
        ipc.contextUsage({ workspacePath, sessionId, model, providerId }),
        sessionId ? ipc.contextMessages(sessionId).catch(() => null) : null,
      ]);
      if (run.current !== id) return;
      // Nothing was said yet: what the CLI files under messages is its own.
      setUsage(sessionId ? figures : { ...figures, system: figures.system + figures.messages, messages: 0 });
      setMessages(talk);
    } catch (reason) {
      if (run.current === id) setError(String(reason));
    }
  }, [workspacePath, sessionId, model, providerId]);
  useEffect(() => {
    open.current = true;
    void measure();
    return () => {
      open.current = false;
      run.current++;
    };
  }, [measure]);

  const levels = useMemo(() => usage && buildLevels(usage, messages, off), [usage, messages, off]);
  const kind = view.level === "skill" || view.level === "mcp" ? view.level : null;
  const offList = useMemo(() => (usage && kind ? offBlocks(usage, off, kind) : []), [usage, off, kind]);
  const pack = view.pack ? levels?.skill.find((block) => block.id === view.pack) : undefined;
  const seesOff = Boolean(kind) && !view.pack && showOff;

  const go = (next: View) => {
    setView(next);
    setShowOff(false);
    setQuery("");
    setTold(null);
    setGone(null);
    setError(null);
  };
  const back = view.file
    ? () => go({ level: "instructions" })
    : view.pack
      ? () => go({ level: "skill" })
      : view.level === "files"
        ? () => go({ level: "messages" })
        : null;

  /** Writes the project's own settings; each one that worked shows at once. */
  const setProject = async (items: Switchable[], on: boolean): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    let unmeasured = false;
    try {
      for (const { kind: what, name } of items) {
        await ipc.contextSetProject(workspacePath, what, name, on);
        const list = LIST_OF[what];
        const found =
          what === "plugin"
            ? usage?.skills.some((item) => item.plugin === name)
            : usage?.[what === "skill" ? "skills" : "mcp"].some((item) => item.name === name);
        unmeasured ||= on && !found;
        setUsage(
          (current) =>
            current && {
              ...current,
              projectOff: {
                ...current.projectOff,
                [list]: [...current.projectOff[list].filter((entry) => entry !== name), ...(on ? [] : [name])],
              },
            },
        );
      }
      return true;
    } catch (reason) {
      unmeasured = false;
      setError(String(reason));
      return false;
    } finally {
      setBusy(false);
      // It was off before the measure, so its weight is not known: ask again.
      if (unmeasured && open.current) void measure();
    }
  };

  const switchOff = (block: Block) => {
    if (!block.off) return;
    switchContextItems(sessionKey, block.off, false);
    setGone({
      name: block.label ?? block.id,
      what: block.count !== undefined ? "pack" : view.level === "mcp" ? "mcp" : "skill",
      items: block.off,
      where: "Chat",
    });
    setTold(null);
    // The last one of its package: nothing to look at in there.
    if (view.pack && (block.id === view.pack || pack?.count === 1)) setView({ level: "skill" });
  };
  const turnOn = async (blocks: OffBlock[]) => {
    const chat = blocks.filter((block) => block.chat).flatMap((block) => block.off);
    if (chat.length) switchContextItems(sessionKey, chat, true);
    const project = blocks.filter((block) => block.project).flatMap((block) => block.off);
    return project.length === 0 || (await setProject(project, true));
  };
  const widen = async () => {
    if (!gone || !(await setProject(gone.items, false))) return;
    // One place to turn it back on, not two.
    switchContextItems(sessionKey, gone.items, true);
    setGone({ ...gone, where: "Project" });
  };
  const undo = async () => {
    if (!gone) return;
    if (gone.where === "Chat") switchContextItems(sessionKey, gone.items, true);
    else if (!(await setProject(gone.items, true))) return;
    setGone(null);
  };
  // A single skill of a plugin has no switch in the project's settings.
  const canWiden =
    !isWeb &&
    gone?.where === "Chat" &&
    !gone.items.some((item) => item.kind === "skill" && usage?.skills.find((skill) => skill.name === item.name)?.plugin);

  const packCount = (block: Block) =>
    block.count === block.total
      ? t("chat.contextMap.packSkills", { count: block.count })
      : t("chat.contextMap.packSome", { on: block.count, total: block.total });

  const tileOf = (block: Block): Tile => {
    const base = { id: block.id, tokens: block.tokens, name: block.label ?? block.id };
    if (view.level === "top") {
      const detail =
        block.id === "skill"
          ? t("chat.contextMap.skillsOn", { count: levels?.skills.length })
          : block.id === "mcp"
            ? t("chat.contextMap.mcpOn", { count: levels?.mcp.length })
            : block.id === "instructions"
              ? t("chat.contextMap.files", { count: levels?.instructions.length })
              : t(`chat.contextMap.about.${block.id}`);
      return {
        ...base,
        name: t(`chat.contextMap.group.${block.id}`),
        detail,
        ...(block.id === "system"
          ? { tell: t("chat.contextMap.tell.system") }
          : { action: t("chat.contextMap.open"), onClick: () => go({ level: block.id as Level }) }),
      };
    }
    if (view.level === "messages") {
      const opens = block.id === "files" && Boolean(levels?.files.length);
      return {
        ...base,
        name: t(`chat.contextMap.kind.${block.id}`),
        detail: ABOUT.has(block.id) ? t(`chat.contextMap.about.${block.id}`) : undefined,
        ...(opens
          ? { action: t("chat.contextMap.open"), onClick: () => go({ level: "files" }) }
          : { tell: t(`chat.contextMap.tell.${block.id}`) }),
      };
    }
    if (view.level === "files") return { ...base, name: baseName(block.id), tell: block.id };
    if (view.level === "instructions") {
      return {
        ...base,
        name: baseName(block.id),
        action: t("chat.contextMap.open"),
        onClick: () => go({ level: "instructions", file: block.id }),
      };
    }
    if (block.count !== undefined) {
      return {
        ...base,
        detail: packCount(block),
        action: t("chat.contextMap.open"),
        onClick: () => go({ level: "skill", pack: block.id }),
      };
    }
    return {
      ...base,
      detail: view.pack ? undefined : block.pack,
      ...(block.off
        ? { action: t("chat.contextMap.switchOff"), onClick: () => switchOff(block) }
        : { tell: t(kind === "mcp" ? "chat.contextMap.fixedMcp" : "chat.contextMap.fixed") }),
    };
  };
  const offTile = (block: OffBlock): Tile => {
    const locked = block.project && isWeb;
    return {
      id: `${block.off[0].kind}/${block.id}`,
      tokens: block.tokens,
      name: block.label ?? block.id,
      off: true,
      detail: block.project
        ? t("chat.contextMap.inProject")
        : block.count !== undefined
          ? packCount(block)
          : block.pack,
      ...(locked ? {} : { action: t("chat.contextMap.turnOn"), onClick: () => void turnOn([block]) }),
    };
  };

  const wanted = query.trim().toLowerCase();
  const tiles: Tile[] = !levels
    ? []
    : seesOff
      ? offList.filter((block) => (block.label ?? block.id).toLowerCase().includes(wanted)).map(offTile)
      : (view.pack
          ? levels.skills.filter((block) => `${block.pack}:` === view.pack)
          : view.level === "skill" && wanted
            ? searchSkills(levels, wanted)
            : levels[view.level]
        ).map(tileOf);

  const used = levels ? levels.top.reduce((total, block) => total + block.tokens, 0) : 0;
  const pct = usage?.max ? Math.min(100, Math.round((used / usage.max) * 100)) : 0;
  const level = contextLevel(pct);
  const weightOf = (id: Level) => levels?.top.find((block) => block.id === id)?.tokens ?? 0;
  const offWeight = offList.reduce((total, block) => total + block.tokens, 0);
  // A chat that already read its skills keeps them until it is compacted.
  const later = kind === "skill" && Boolean(sessionId) && offList.some((block) => block.chat);
  const grown = growth(messages);

  const title = view.file
    ? baseName(view.file)
    : view.pack
      ? view.pack.slice(0, -1)
      : view.level === "top"
        ? t("chat.contextMap.overview")
        : view.level === "files"
          ? t("chat.contextMap.kind.files")
          : t(`chat.contextMap.group.${view.level}`);
  const detail = view.file
    ? formatTokens(usage?.instructions.find((file) => file.name === view.file)?.tokens ?? 0)
    : view.pack
      ? pack && `${packCount(pack)}, ${formatTokens(pack.tokens)}`
      : view.level === "top"
        ? null
        : view.level === "files"
          ? formatTokens(levels?.files.reduce((total, block) => total + block.tokens, 0) ?? 0)
          : formatTokens(weightOf(view.level));

  const hint = !usage
    ? t("chat.contextMap.measuring")
    : view.pack
      ? t(later ? "chat.contextMap.afterCompact" : "chat.contextMap.clickInPack")
      : view.level === "skill"
        ? t(later ? "chat.contextMap.afterCompact" : "chat.contextMap.clickSkill")
        : view.level === "mcp"
          ? t("chat.contextMap.clickMcp")
          : view.level === "instructions"
            ? t("chat.contextMap.readEveryChat")
            : view.level !== "top"
              ? t("chat.contextMap.estimated")
              : usage.pending > 0
                ? t("chat.contextMap.pending", { count: usage.pending })
                : !sessionId
                  ? t("chat.contextMap.beforeWriting")
                  : grown
                    ? t("chat.contextMap.grown", { tokens: formatTokens(grown.tokens), most: t(`chat.contextMap.kind.${grown.most}`) })
                    : t("chat.contextMap.biggerHeavier");

  let footer: ReactNode;
  if (error) {
    footer = <span role="alert" title={error} className="min-w-0 flex-1 truncate text-(--k-out)">{error}</span>;
  } else if (gone && kind) {
    footer = (
      <>
        <span role="status" className="min-w-0 flex-1 truncate">
          <span className="font-medium text-foreground">{gone.name}</span> {t(`chat.contextMap.gone.${gone.what}${gone.where}`)}
        </span>
        {canWiden && (
          <button type="button" disabled={busy} className={cx(GLASS_BUTTON, "h-9 rounded-[10px]! font-normal hover:bg-(--k-glass-hover) hover:text-foreground")} onClick={() => void widen()}>
            {t("chat.contextMap.everywhere")}
          </button>
        )}
        <button type="button" disabled={busy} className={cx(GLASS_BUTTON, OUTLINE)} onClick={() => void undo()}>
          {t("chat.contextMap.undo")}
        </button>
      </>
    );
  } else if (seesOff && offList.length > 0) {
    const returning = offList.filter((block) => !(isWeb && block.project));
    footer = (
      <>
        <span className="min-w-0 flex-1 truncate">
          {later
            ? t("chat.contextMap.afterCompact")
            : offWeight > 0
              ? t("chat.contextMap.less", { tokens: formatTokens(offWeight) })
              : t("chat.contextMap.clickOff")}
        </span>
        {returning.length > 0 && (
          <button
            type="button"
            disabled={busy}
            className={cx(GLASS_BUTTON, OUTLINE)}
            onClick={() => void turnOn(returning).then((done) => done && setShowOff(false))}
          >
            {t("chat.contextMap.allOn")}
          </button>
        )}
      </>
    );
  } else if (view.level === "messages" && onCompact && usage) {
    footer = (
      <form
        className="flex min-w-0 flex-1 items-center gap-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          onCompact(keep);
          onClose();
        }}
      >
        <input
          value={keep}
          onChange={(event) => setKeep(event.target.value)}
          maxLength={500}
          aria-label={t("chat.contextMap.keep")}
          placeholder={t("chat.contextMap.keepPlaceholder")}
          className={cx(FIELD, "h-9 min-w-0 flex-1 px-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/60")}
        />
        <button type="submit" className={cx(GLASS_BUTTON, GLASS_PRIMARY, "h-9 rounded-[10px]!")}>{t("chat.contextMap.compact")}</button>
      </form>
    );
  } else {
    footer = <span title={hint} className="min-w-0 flex-1 truncate">{hint}</span>;
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          if (!told && !back) return;
          event.preventDefault();
          if (told) setTold(null);
          else back?.();
        }}
        className="flex h-[594px] max-h-[calc(100%-2rem)] gap-0 overflow-hidden rounded-[20px] border-0 bg-popover p-0 text-[13.5px] leading-5 text-popover-foreground shadow-2xl ring-1 ring-border max-sm:flex-col sm:max-w-[min(948px,calc(100%-2rem))]"
      >
        <nav
          aria-label={t("chat.contextMap.sections")}
          className="k-thin-scroll flex shrink-0 border-border bg-black/[0.025] px-2.5 max-sm:gap-1 max-sm:overflow-x-auto max-sm:border-b max-sm:py-2 sm:w-[200px] sm:flex-col sm:border-r sm:py-5 dark:bg-black/20"
        >
          <div className="px-2.5 pb-[18px] max-sm:hidden">
            <div className="text-[15px] font-semibold">{t("chat.contextTitle")}</div>
            <div className={cx("mt-2 text-[26px] leading-[34px] font-semibold tabular-nums", LEVEL_TEXT[level])}>{usage ? `${pct}%` : "—"}</div>
            <div className="mt-1.5 mb-2 h-1 overflow-hidden rounded-full bg-(--k-ring-track)">
              <div data-context-bar={level} className={cx("h-full rounded-full transition-[width] duration-(--k-dur-slow) motion-reduce:transition-none", LEVEL_BAR[level])} style={{ width: `${pct}%` }} />
            </div>
            <div className="min-h-5 text-[12.5px] text-muted-foreground tabular-nums">
              {usage && t("chat.contextUsedOf", { used: formatTokens(used), max: formatTokens(usage.max) })}
            </div>
          </div>
          {SECTIONS.filter(({ id }) => id !== "messages" || sessionId).map(({ id, Icon }) => {
            const here = view.level === id || (id === "messages" && view.level === "files");
            return (
              <button
                key={id}
                type="button"
                data-context-section={id}
                aria-current={here ? "page" : undefined}
                disabled={!usage}
                onClick={() => go({ level: id })}
                className={cx(
                  "flex h-9 shrink-0 cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 text-left outline-none transition-colors duration-(--k-dur-fast) focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-default",
                  here ? "bg-(--k-glass-hover) font-medium text-foreground" : "text-muted-foreground enabled:hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="flex-1">{id === "top" ? t("chat.contextMap.overview") : t(`chat.contextMap.group.${id}`)}</span>
                {id !== "top" && usage && (
                  <span className="text-[12.5px] font-normal text-muted-foreground tabular-nums">{formatTokens(weightOf(id))}</span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-[62px] shrink-0 items-center gap-2 pr-3 pl-5">
            {back && (
              <button type="button" aria-label={t("chat.contextMap.back")} onClick={back} className={cx(ICON_BUTTON, "-ml-2")}>
                <ArrowLeft className="size-[17px]" aria-hidden />
              </button>
            )}
            <DialogTitle className="min-w-0 truncate text-base leading-5 font-semibold">{title}</DialogTitle>
            {usage && detail && <span className="shrink-0 text-muted-foreground tabular-nums">{detail}</span>}
            {kind && !view.pack && usage && levels && (
              <div role="radiogroup" aria-label={t("chat.contextMap.show")} className="ml-1.5 flex shrink-0 rounded-[10px] p-[3px] ring-1 ring-border ring-inset">
                {[false, true].map((offView) => {
                  const count = offView
                    ? offList.reduce((total, block) => total + countOf(block), 0)
                    : (kind === "skill" ? levels.skills : levels.mcp).length;
                  const label = kind === "skill" ? (offView ? "offSkills" : "onSkills") : offView ? "offMcp" : "onMcp";
                  return (
                    <button
                      key={label}
                      type="button"
                      role="radio"
                      aria-checked={showOff === offView}
                      onClick={() => {
                        setShowOff(offView);
                        setTold(null);
                        setGone(null);
                      }}
                      className={cx(
                        "h-7 cursor-pointer rounded-lg px-3 whitespace-nowrap tabular-nums outline-none transition-colors duration-(--k-dur-fast) focus-visible:ring-2 focus-visible:ring-ring/60",
                        showOff === offView ? "bg-(--k-glass-hover) font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t(`chat.contextMap.${label}`, { count })}
                    </button>
                  );
                })}
              </div>
            )}
            <span className="flex-1" />
            {view.level === "skill" && !view.pack && usage && (
              <label className={cx(FIELD, "flex h-[34px] w-[210px] min-w-0 items-center gap-2 px-[11px] focus-within:ring-ring")}>
                <Search aria-hidden className="size-[15px] shrink-0 text-muted-foreground" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setTold(null);
                  }}
                  aria-label={t("chat.contextMap.searchSkills")}
                  placeholder={t("chat.contextMap.searchSkills")}
                  className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:appearance-none"
                />
              </label>
            )}
            {pack?.off && (
              <button type="button" onClick={() => switchOff(pack)} className={cx(GLASS_BUTTON, OUTLINE, "h-[34px]")}>
                {t("chat.contextMap.packOff")}
              </button>
            )}
            <DialogClose aria-label={t("common.close")} className={ICON_BUTTON}>
              <X className="size-4" aria-hidden />
            </DialogClose>
          </header>
          {view.file ? (
            <InstructionsFile key={view.file} path={view.file} workspacePath={workspacePath} />
          ) : (
            <>
              {usage ? (
                <BlockMap
                  id={`${view.level}/${view.pack ?? ""}/${seesOff}`}
                  tiles={tiles}
                  even={seesOff}
                  invert={!wanted}
                  max={usage.max}
                  told={told}
                  onTell={setTold}
                  empty={
                    wanted && kind === "skill"
                      ? t("chat.contextMap.noMatch")
                      : seesOff
                        ? t(kind === "skill" ? "chat.contextMap.allSkillsOn" : "chat.contextMap.allMcpOn")
                        : t("chat.contextMap.empty")
                  }
                />
              ) : error ? (
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <button type="button" className={cx(GLASS_BUTTON, GLASS_PRIMARY)} onClick={() => void measure()}>
                    {t("chat.contextMap.retry")}
                  </button>
                </div>
              ) : (
                <Measuring label={t("chat.contextMap.measuring")} />
              )}
              <footer className="flex h-14 shrink-0 items-center gap-2.5 pr-[22px] pl-5 text-muted-foreground">{footer}</footer>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function InstructionsFile({ path, workspacePath }: { path: string; workspacePath: string }) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    ipc.contextReadInstructions(path).then(
      (content) => live && setText(content),
      (reason) => live && setError(String(reason)),
    );
    return () => {
      live = false;
    };
  }, [path]);
  if (text === null) {
    return (
      <div role={error ? "alert" : "status"} className="flex min-h-0 flex-1 items-center justify-center px-5 text-muted-foreground">
        {error ?? t("common.loading")}
      </div>
    );
  }
  return (
    <TextEditor
      text={text}
      workspacePath={workspacePath}
      label={baseName(path)}
      readOnly={isWeb}
      fill
      onSave={async (next) => {
        try {
          await ipc.contextWriteInstructions(path, text, next);
          setText(next);
          return null;
        } catch (reason) {
          return String(reason) === "changed" ? t("chat.contextMap.fileChanged") : String(reason);
        }
      }}
    />
  );
}
