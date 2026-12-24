import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import X from "lucide-react/dist/esm/icons/x";
import { ipc, type ContextMessages, type ContextTarget, type ContextUsage } from "@thock/ipc";
import { isWeb } from "@thock/ipc/transport";
import { cx } from "@thock/ui/utils/cx";
import { formatTokens } from "@thock/ui/utils/format-tokens";
import { contextLevel, LEVEL_BAR, LEVEL_TEXT } from "../../../components/application/ai-chat/context-meter";
import { switchContextItem, useContextOff, type SwitchKind } from "../context-off";
import { GLASS_BUTTON, GLASS_FIELD, GLASS_PRIMARY, GlassDialog, Segmented } from "./GlassDialog";
import { TextEditor } from "./TextEditor";
import { buildLevels, growth, pageOf, REST, type Block, type Level } from "./levels";
import { treemap, type Rect } from "./treemap";

/**
 * The context map: what fills the conversation, as blocks as large as they
 * weigh. A block opens what it is made of; a skill or an MCP server goes off
 * with a click, for this chat or for the project. It measures when it opens
 * (a click of the user), never by itself.
 */

const WIDTH = 644;
const HEIGHT = 392;

type Scope = "chat" | "project";
type View = { level: Level; page: number; file?: string };

const TOP: View = { level: "top", page: 0 };

/** Heaviest dark, the others fading towards the ground. */
function tone(index: number, count: number): string {
  if (index === 0) return "var(--foreground)";
  const step = count <= 5 ? Math.min(5, index * 2 - 2) : Math.min(5, Math.floor(((index - 1) * 6) / (count - 1)));
  return `color-mix(in srgb, var(--foreground) ${15 - step * 1.5}%, var(--background))`;
}

function numberSize({ w, h }: Rect): number {
  const side = Math.min(w, h);
  return side > 170 ? 38 : side > 125 ? 26 : side > 96 ? 20 : 15;
}

const baseName = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;

function Tile({ block, rect, index, count, name, detail, action, onClick }: {
  block: Block;
  rect: Rect;
  index: number;
  count: number;
  name: string;
  detail?: string;
  action?: string;
  onClick?: () => void;
}) {
  const first = index === 0;
  const rest = block.id === REST;
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick } : {})}
      data-context-block={block.id}
      title={name}
      aria-label={[action, name, formatTokens(block.tokens)].filter(Boolean).join(" ")}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        background: rest ? "var(--k-glass-hover)" : tone(index, count),
      }}
      className={cx(
        "group absolute flex flex-col overflow-hidden rounded-[14px] p-3 text-left text-[13px] leading-[18px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "transition-[left,top,width,height] duration-(--k-dur-slow) ease-(--k-ease) motion-reduce:transition-none",
        first && !rest ? "text-background" : "text-foreground",
        onClick && "cursor-pointer hover:brightness-95 dark:hover:brightness-110",
      )}
    >
      <span className={cx("shrink-0 font-medium", rect.h > 84 ? "line-clamp-2 break-words" : "truncate")}>{name}</span>
      {detail && rect.w > 150 && rect.h > 84 && <span className="truncate text-[12.5px] opacity-60">{detail}</span>}
      <span className="flex-1" />
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="min-w-0 truncate font-medium tracking-tight tabular-nums" style={{ fontSize: numberSize(rect), lineHeight: 1.05 }}>
          {formatTokens(block.tokens)}
        </span>
        {action && rect.w >= 116 && (
          <span aria-hidden className="shrink-0 text-[12px] opacity-0 transition-opacity duration-(--k-dur-fast) group-hover:opacity-70 group-focus-visible:opacity-70">
            {action}
          </span>
        )}
      </span>
    </Tag>
  );
}

/** The map while the CLI is being asked: the same shape, nothing in it. */
function Measuring({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="absolute inset-0 animate-pulse motion-reduce:animate-none">
      {treemap([40, 22, 14, 9, 6], WIDTH, HEIGHT).map((rect, index) => (
        <div key={index} className="absolute rounded-[14px] bg-(--k-glass-hover)" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />
      ))}
    </div>
  );
}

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
  const [view, setView] = useState<View>(TOP);
  const [origin, setOrigin] = useState("50% 50%");
  const [scope, setScope] = useState<Scope>("chat");
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState("");
  const off = useContextOff(sessionKey);
  const { workspacePath, sessionId, model, providerId } = target;

  // Late answers after closing, or from an older measure, are dropped.
  const run = useRef(0);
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
    void measure();
    return () => {
      run.current++;
    };
  }, [measure]);

  const levels = useMemo(() => usage && buildLevels(usage, messages, off), [usage, messages, off]);
  const blocks = levels?.[view.level] ?? [];
  const { shown, rest } = pageOf(blocks, view.page);
  // The others together would outweigh the blocks they are lighter than.
  const restWeight = Math.min(
    rest.reduce((total, block) => total + block.tokens, 0),
    (shown[Math.floor(shown.length / 2)]?.tokens ?? 0),
  );
  const tiles: Block[] = rest.length
    ? [...shown, { id: REST, tokens: rest.reduce((total, block) => total + block.tokens, 0) }]
    : shown;
  const rects = treemap([...shown.map((block) => block.tokens), ...(rest.length ? [restWeight] : [])], WIDTH, HEIGHT);

  const used = levels ? levels.top.reduce((total, block) => total + block.tokens, 0) : 0;
  const pct = usage?.max ? Math.min(100, Math.round((used / usage.max) * 100)) : 0;
  const kind: SwitchKind | null = view.level === "mcp" || view.level === "skill" ? view.level : null;
  const offNames = kind && usage
    ? scope === "chat"
      ? off[kind === "skill" ? "skills" : "mcp"]
      : usage.projectOff[kind === "skill" ? "skills" : "mcp"]
    : [];

  const switchItem = async (name: string, on: boolean) => {
    if (!kind || !usage) return;
    if (scope === "chat") {
      switchContextItem(sessionKey, kind, name, on);
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await ipc.contextSetProject(workspacePath, kind, name, on);
      if (on) {
        // Its weight was never measured here: ask again.
        await measure();
      } else {
        const list = kind === "skill" ? "skills" : "mcp";
        setUsage((current) => current && {
          ...current,
          [list]: current[list].filter((item) => item.name !== name),
          projectOff: { ...current.projectOff, [list]: [...current.projectOff[list], name] },
        });
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const go = (next: View, rect?: Rect) => {
    setOrigin(rect ? `${rect.x + rect.w / 2}px ${rect.y + rect.h / 2}px` : "50% 50%");
    setError(null);
    setView(next);
  };
  const back = () => {
    if (view.file) return go({ level: "instructions", page: 0 });
    if (view.page > 0) return go({ ...view, page: view.page - 1 });
    go(view.level === "files" ? { level: "messages", page: 0 } : TOP);
  };

  const blockName = (block: Block): string => {
    if (block.id === REST) return t("chat.contextMap.others", { count: rest.length });
    if (view.level === "top") return t(`chat.contextMap.group.${block.id}`);
    if (view.level === "messages") return t(`chat.contextMap.kind.${block.id}`);
    if (view.level === "files" || view.level === "instructions") return baseName(block.id);
    return block.id;
  };
  const opens = (block: Block): View | null => {
    if (block.id === REST) return { ...view, page: view.page + 1 };
    if (view.level === "top" && block.id !== "system") return { level: block.id as Level, page: 0 };
    if (view.level === "messages" && block.id === "files" && levels?.files.length) return { level: "files", page: 0 };
    if (view.level === "instructions") return { level: "instructions", page: 0, file: block.id };
    return null;
  };

  const title = view.file
    ? baseName(view.file)
    : view.level === "top"
      ? t("chat.contextTitle")
      : view.level === "files"
        ? t("chat.contextMap.kind.files")
        : t(`chat.contextMap.group.${view.level}`);
  const weight = view.file
    ? usage?.instructions.find((file) => file.name === view.file)?.tokens ?? 0
    : blocks.reduce((total, block) => total + block.tokens, 0);
  const grown = growth(messages);
  const hint = error
    ? error
    : !usage
      ? t("chat.contextMap.measuring")
      : kind
        ? offNames.length > 0
          ? null
          : t("chat.contextMap.clickToSwitchOff")
        : view.level === "files" || view.level === "messages"
          ? t("chat.contextMap.estimated")
          : view.level === "instructions"
            ? t("chat.contextMap.readEveryChat")
            : usage.pending > 0
              ? t("chat.contextMap.pending", { count: usage.pending })
              : !sessionId
                ? t("chat.contextMap.beforeWriting")
                : grown
                  ? t("chat.contextMap.grown", { tokens: formatTokens(grown.tokens), most: t(`chat.contextMap.kind.${grown.most}`) })
                  : t("chat.contextMap.biggerHeavier");
  const level = contextLevel(pct);

  return (
    <GlassDialog
      title={title}
      detail={usage && (view.level === "top" ? t("chat.contextUsedOf", { used: formatTokens(used), max: formatTokens(usage.max) }) : formatTokens(weight))}
      onBack={view.level === "top" ? undefined : back}
      onClose={onClose}
      aside={usage && (
        <span className={cx("flex items-center gap-2.5 text-[13px] tabular-nums", LEVEL_TEXT[level])}>
          <span className="h-1 w-24 overflow-hidden rounded-full bg-(--k-ring-track)">
            <span className={cx("block h-full rounded-full transition-[width] duration-(--k-dur-slow)", LEVEL_BAR[level])} style={{ width: `${pct}%` }} />
          </span>
          {pct}%
        </span>
      )}
    >
      {view.file ? (
        <InstructionsFile key={view.file} path={view.file} workspacePath={workspacePath} />
      ) : (
        <>
          <div className="k-thin-scroll mt-3 overflow-x-auto">
            <div className="relative" style={{ width: WIDTH, height: HEIGHT }}>
              {!usage && !error && <Measuring label={t("chat.contextMap.measuring")} />}
              {error && !usage && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <button type="button" className={cx(GLASS_BUTTON, GLASS_PRIMARY)} onClick={() => void measure()}>
                    {t("chat.contextMap.retry")}
                  </button>
                </div>
              )}
              {levels && (
                <div key={`${view.level}/${view.page}`} className="k-map-in absolute inset-0" style={{ transformOrigin: origin }}>
                  {tiles.length === 0 && (
                    <div className="flex size-full items-center justify-center text-[13.5px] text-muted-foreground">{t("chat.contextMap.empty")}</div>
                  )}
                  {tiles.map((block, index) => {
                    const next = opens(block);
                    const switches = kind !== null && block.id !== REST && block.switchable;
                    return (
                      <Tile
                        key={block.id}
                        block={block}
                        rect={rects[index]}
                        index={index}
                        count={tiles.length}
                        name={blockName(block)}
                        detail={
                          view.level === "top"
                            ? t(`chat.contextMap.about.${block.id}`)
                            : kind && block.id !== REST && !block.switchable
                              ? t("chat.contextMap.fromPlugin")
                              : undefined
                        }
                        action={next ? t("chat.contextMap.open") : switches ? t("chat.contextMap.switchOff") : undefined}
                        onClick={next ? () => go(next, rects[index]) : switches ? () => void switchItem(block.id, false) : undefined}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          <footer className="mt-3 flex min-h-8 shrink-0 items-center gap-3 text-[13px] leading-5 text-muted-foreground">
            {hint && (view.level !== "messages" || !onCompact || error) && (
              <span role={error ? "alert" : undefined} title={hint} className={cx("min-w-0 flex-1 truncate", error && "text-(--k-out)")}>{hint}</span>
            )}
            {kind && !hint && (
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="shrink-0">{t(kind === "skill" ? "chat.contextMap.offSkills" : "chat.contextMap.offMcp")}</span>
                <span className="k-thin-scroll flex min-w-0 gap-1.5 overflow-x-auto py-1">
                  {offNames.map((name) => (
                    <button
                      key={name}
                      type="button"
                      disabled={busy}
                      aria-label={t("chat.contextMap.switchOn", { name })}
                      onClick={() => void switchItem(name, true)}
                      className="flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-(--k-glass-selected) py-0.5 pr-1.5 pl-2.5 text-[12.5px] text-foreground outline-none hover:bg-(--k-glass-hover) focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50"
                    >
                      {name}
                      <X className="size-3 text-muted-foreground" aria-hidden />
                    </button>
                  ))}
                </span>
                {kind === "skill" && sessionId && (
                  <span className="min-w-0 truncate text-[12.5px]" title={t("chat.contextMap.afterCompact")}>{t("chat.contextMap.afterCompact")}</span>
                )}
              </span>
            )}
            {view.level === "messages" && onCompact && !error && (
              <form
                className="flex min-w-0 flex-1 items-center gap-2"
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
                  className={cx(GLASS_FIELD, "h-8 min-w-0 flex-1")}
                />
                <button type="submit" className={cx(GLASS_BUTTON, GLASS_PRIMARY)}>{t("chat.contextMap.compact")}</button>
              </form>
            )}
            {kind && !isWeb && usage && (
              <Segmented
                label={t("chat.contextMap.scope")}
                value={scope}
                onChange={setScope}
                options={[
                  { id: "chat", label: t("chat.contextMap.thisChat") },
                  { id: "project", label: t("chat.contextMap.project") },
                ]}
              />
            )}
          </footer>
        </>
      )}
    </GlassDialog>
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
      <div role={error ? "alert" : "status"} className="mt-3 flex h-[436px] items-center justify-center text-[13.5px] text-muted-foreground">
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

