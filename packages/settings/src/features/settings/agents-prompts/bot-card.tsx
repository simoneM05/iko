/**
 * What is inside the tile of an agent: it says itself what it can do, which
 * engine it works with, what it remembers. "Edit" changes name, line and face
 * here; the rest is in the full view (bot-editor.tsx).
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowLeft from "@thock/ui/icons/arrow-left";
import Ellipsis from "@thock/ui/icons/ellipsis";
import X from "@thock/ui/icons/x";
import { AgentAvatar } from "@thock/ui/components/application/agent-avatar/agent-avatar";
import { GrowingCard } from "@thock/ui/components/application/settings/growing-card";
import { CHOICE, FIELD, FOCUS, PILL, PILL_PRIMARY } from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { DialogTitle } from "@thock/ui/shadcn/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { BotAvatarView } from "@thock/agents/features/bots/bot-avatar";
import { avatarConfig, BOT_COLOR_PRESETS, BOT_EYES, BOT_FOLD_SHAPES, normalizeAvatar, randomAvatar } from "@thock/agents/features/bots/bot-avatar-model";
import { useBotStore } from "@thock/agents/features/bots/bot-store";
import { useMemoryStore, useMemoryView } from "@thock/agents/features/bots/memory";
import { useChatStore } from "@thock/chat/features/chat/store";
import type { BotAvatar, BotConfig } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { botEngine, botTone } from "./bot-look";
import { NEW_BOT } from "./bot-tile";
import { SureButton } from "./sure-button";
import type { BotDraft } from "./use-bot-draft";

const SOFT = "text-foreground/72";
const ROUND = "grid size-8 cursor-pointer place-items-center rounded-full outline-none hover:bg-foreground/8 focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4";
const PAPER = 480;

const Heading = ({ children }: { children: ReactNode }) => <h3 className={cn("mt-4 mb-1.5 text-small font-medium", SOFT)}>{children}</h3>;

export function CloseButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return <button type="button" aria-label={t("common.close")} title={t("common.close")} className={cn(ROUND, "-mr-1.5")} onClick={onClick}><X aria-hidden /></button>;
}

export function BackTitle({ label, children, onBack }: { label: string; children: ReactNode; onBack: () => void }) {
  return (
    <button type="button" autoFocus aria-label={label} onClick={onBack} className={cn("-ml-2 flex h-8 min-w-0 cursor-pointer items-center gap-2.5 rounded-full pr-3 pl-2 text-[15px] font-semibold hover:bg-foreground/8", FOCUS)}>
      <ArrowLeft className="size-4 shrink-0" aria-hidden />
      <span className="truncate">{children}</span>
    </button>
  );
}

/** One choice out of a row of small pictures. */
function Pictures<T extends string>({ label, value, options, onChange, className, children }: {
  label: string;
  value: T | undefined;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  className: string;
  children: (value: T) => ReactNode;
}) {
  const at = Math.max(0, options.findIndex((option) => option.value === value));
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={className}
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = (at + step + options.length) % options.length;
        event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
        onChange(options[next].value);
      }}
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={option.label}
          title={option.label}
          tabIndex={index === at ? 0 : -1}
          onClick={() => onChange(option.value)}
          className={cn(
            "grid cursor-pointer place-items-center rounded-xl py-1 transition-colors duration-150",
            FOCUS,
            option.value === value ? "bg-foreground/7 ring-[1.5px] ring-foreground ring-inset" : "hover:bg-foreground/7",
          )}
        >
          {children(option.value)}
        </button>
      ))}
    </div>
  );
}

/** Name, line and face: the same for a new agent and for one that exists. The
 *  small faces do not move, only the big one does. */
export function CharacterFields({ name, line, avatar, seed, autoFocus, onChange }: {
  name: string;
  line: string;
  avatar: BotAvatar;
  seed: string;
  autoFocus?: boolean;
  onChange: (patch: { name?: string; title?: string; avatar?: BotAvatar }) => void;
}) {
  const { t } = useTranslation();
  const value = normalizeAvatar(avatar, seed);
  const drawn = value.type === "generated" ? value : undefined;
  const config = avatarConfig(value, seed);
  /** Any pick replaces an emoji or an image from an older version. */
  const pick = (patch: Partial<BotAvatar>) => onChange({ avatar: { ...value, type: "generated", value: undefined, ...patch } });
  const color = drawn && drawn.lightness === undefined
    ? BOT_COLOR_PRESETS.find((preset) => preset.hue === drawn.hue && preset.saturation === drawn.saturation)?.gloss
    : undefined;
  return (
    <>
      <div className="flex items-center gap-4">
        <BotAvatarView avatar={avatar} seed={seed} size={112} title={name} />
        <div className="grid min-w-0 flex-1 gap-2">
          <input autoFocus={autoFocus} value={name} maxLength={64} aria-label={t("pages.agents.name")} placeholder={t("pages.agents.nameHint")} onChange={(event) => onChange({ name: event.target.value })} className={FIELD} />
          <input value={line} maxLength={48} aria-label={t("pages.agents.role")} placeholder={t("pages.agents.roleHint")} onChange={(event) => onChange({ title: event.target.value })} className={FIELD} />
        </div>
      </div>
      <Heading>{t("pages.agents.shape")}</Heading>
      <Pictures
        label={t("pages.agents.shape")}
        value={drawn?.foldShape}
        options={BOT_FOLD_SHAPES.map((shape) => ({ value: shape as string, label: t(`settings.botShape.${shape}`) }))}
        onChange={(foldShape) => pick({ foldShape })}
        className="grid grid-cols-5 gap-0.5 min-[480px]:grid-cols-9"
      >
        {(foldShape) => <AgentAvatar paused size={34} config={{ ...config, foldShape: foldShape as typeof config.foldShape }} label="" />}
      </Pictures>
      <Heading>{t("pages.agents.face")}</Heading>
      <Pictures
        label={t("pages.agents.face")}
        value={drawn?.eyes}
        options={BOT_EYES.map((eyes) => ({ value: eyes as string, label: t(`settings.botEyes.${eyes}`) }))}
        onChange={(eyes) => pick({ eyes })}
        className="grid grid-cols-5 gap-0.5 min-[480px]:grid-cols-8"
      >
        {(eyes) => <AgentAvatar paused size={34} config={{ ...config, eyes: eyes as typeof config.eyes }} label="" />}
      </Pictures>
      <Heading>{t("pages.agents.color")}</Heading>
      <Pictures
        label={t("pages.agents.color")}
        value={color}
        options={BOT_COLOR_PRESETS.map((preset) => ({ value: preset.gloss, label: t(`settings.botColor.${preset.gloss}`) }))}
        onChange={(gloss) => {
          const preset = BOT_COLOR_PRESETS.find((item) => item.gloss === gloss)!;
          pick({ hue: preset.hue, saturation: preset.saturation, lightness: undefined });
        }}
        className="flex flex-wrap gap-0.5 [&>button]:size-9 [&>button]:rounded-full [&>button]:p-0"
      >
        {(gloss) => {
          const preset = BOT_COLOR_PRESETS.find((item) => item.gloss === gloss)!;
          return <span aria-hidden className="size-6 rounded-full" style={{ background: `hsl(${preset.hue} ${preset.saturation}% 62%)` }} />;
        }}
      </Pictures>
    </>
  );
}

function Memories({ bot, onOpen }: { bot: BotConfig; onOpen: () => void }) {
  const { t } = useTranslation();
  const view = useMemoryView(bot.id);
  const error = useMemoryStore((state) => (state.botId === bot.id ? state.error : null));
  useEffect(() => { void useMemoryStore.getState().refresh(bot.id); }, [bot.id]);
  if (!bot.memory.enabled) return <p className={SOFT}>{t("pages.agents.memoryOff")}</p>;
  // An empty line of the same height: the card does not jump when it arrives.
  if (!view) return <p className={SOFT}>{error ?? " "}</p>;
  const entries = [...(view.memory?.entries ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <>
      {entries.slice(0, 2).map((entry) => <p key={entry.id} className="line-clamp-2 wrap-anywhere not-first:mt-1">{entry.content}</p>)}
      {entries.length === 0 ? <p className={SOFT}>{t("pages.agents.remembersNothing")}</p> : null}
      {entries.length > 2 || view.pending.length > 0 ? (
        <button type="button" onClick={onOpen} className={cn("mt-1 -ml-2 cursor-pointer rounded-lg px-2 py-1 text-small hover:bg-foreground/8 hover:text-foreground", SOFT, FOCUS)}>
          {view.pending.length > 0 ? t("pages.agents.memoryWaiting", { count: view.pending.length }) : t("pages.agents.memoryMore", { count: entries.length - 2 })}
        </button>
      ) : null}
    </>
  );
}

/** The engines this app can record for an agent. */
const KINDS = { claude: "claude-code", codex: "codex" } as const;

export function BotCard({ bot, editing, onTalk, onFull, onDelete, onDuplicate, onClosed }: {
  bot: BotDraft;
  /** Open on name and face right away. */
  editing?: boolean;
  /** null: there is no project to open a chat in. */
  onTalk: (() => void) | null;
  onFull: (tab?: "memory") => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onClosed: () => void;
}) {
  const { t } = useTranslation();
  const { draft, save, edit, flush } = bot;
  const engines = useChatStore((state) => state.engines);
  const [view, setView] = useState<"main" | "edit">(editing ? "edit" : "main");
  const chosen = botEngine(draft);
  const usable = (Object.keys(KINDS) as (keyof typeof KINDS)[]).filter((id) => id === chosen || engines.some((engine) => engine.id === id && engine.available && engine.enabled !== false));
  const problem = save.kind === "error" ? (
    <div role="alert" className="mt-3 flex items-center gap-3 text-small">
      <span className="min-w-0 flex-1 wrap-anywhere">{t("pages.agents.saveFailed", { message: save.message })}</span>
      <button type="button" className={PILL} onClick={() => void flush()}>{t("pages.agents.retry")}</button>
    </div>
  ) : null;

  return (
    <GrowingCard tileId={draft.id} label={draft.name} lit={!draft.hidden} style={botTone(draft.avatar, draft.id)} view={view} width={PAPER} onClosed={onClosed}>
      {(close) => view === "edit" ? (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2 px-5 pt-3.5 pb-3">
            <BackTitle label={t("pages.agents.back", { name: draft.name })} onBack={() => setView("main")}>{draft.name || t("pages.agents.name")}</BackTitle>
            <CloseButton onClick={() => close()} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-1">
            <CharacterFields name={draft.name} line={draft.title ?? ""} avatar={draft.avatar} seed={draft.id} onChange={edit} />
            {draft.name.trim() ? null : <p role="status" className="mt-3 text-small">{t("pages.agents.nameNeeded")}</p>}
            {problem}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pt-3.5 pb-[18px]">
            <button type="button" className={PILL} onClick={() => edit({ avatar: randomAvatar() })}>{t("pages.agents.random")}</button>
            <span className="flex-1" />
            <button type="button" className={PILL} onClick={() => onFull()}>{t("pages.agents.all")}</button>
          </div>
        </>
      ) : (
        <>
          <div className="flex shrink-0 items-start justify-between gap-2 px-5 pt-5 pb-2">
            <DialogTitle className="min-w-0 pt-1 text-[21px] leading-[27px] font-semibold wrap-anywhere">{draft.name}</DialogTitle>
            <div className="flex shrink-0 items-center gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger aria-label={t("pages.agents.more")} title={t("pages.agents.more")} className={cn(ROUND, "data-[state=open]:bg-foreground/8")}><Ellipsis aria-hidden /></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => edit({ pinned: !draft.pinned })}>{t(draft.pinned ? "pages.agents.unpin" : "pages.agents.pin")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => edit({ hidden: !draft.hidden })}>{t(draft.hidden ? "pages.agents.show" : "pages.agents.hide")}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={onDuplicate}>{t("pages.agents.duplicate")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <CloseButton onClick={() => close()} />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-1 text-ui">
            <div className="flex items-center gap-4 pt-0.5 pb-1 max-[420px]:flex-col">
              <BotAvatarView avatar={draft.avatar} seed={draft.id} size={116} title={draft.name} />
              <p className="relative flex-1 rounded-2xl bg-foreground/9 px-4 py-3.5 text-[16px] leading-[23px] text-pretty wrap-anywhere before:absolute before:top-1/2 before:-left-[7px] before:-mt-[7px] before:border-[7px] before:border-l-0 before:border-transparent before:border-r-foreground/9 max-[420px]:w-full max-[420px]:before:hidden">
                {draft.description?.trim() || draft.title?.trim() || t("pages.agents.silent")}
              </p>
            </div>
            <Heading>{t("pages.agents.worksWith")}</Heading>
            <div role="group" aria-label={t("pages.agents.worksWith")} className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={chosen === null} className={CHOICE} onClick={() => edit({ runtime: { ...draft.runtime, kind: "direct" } })}>{t("pages.agents.anyEngine")}</button>
              {usable.map((id) => (
                <button key={id} type="button" aria-pressed={chosen === id} className={CHOICE} onClick={() => edit({ runtime: { ...draft.runtime, kind: KINDS[id] } })}>
                  <EngineIcon engine={id} size={16} />
                  {CLI_DISPLAY_NAMES[id].replace(/ CLI$/, "")}
                </button>
              ))}
            </div>
            <p className={cn("mt-1.5 h-[18px] text-small", SOFT)}>{chosen ? t("pages.agents.engineNote") : null}</p>
            <Heading>{t("pages.agents.remembers")}</Heading>
            <Memories bot={draft} onOpen={() => onFull("memory")} />
            {problem}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pt-3.5 pb-[18px]">
            <button type="button" className={PILL} onClick={() => setView("edit")}>{t("pages.agents.edit")}</button>
            <SureButton label={t("pages.agents.delete")} sure={t("pages.agents.confirmDelete")} title={t("pages.agents.deleteHint")} onConfirm={() => close(onDelete)} />
            <span className="ml-auto flex min-w-0 items-center gap-2">
              <span className={cn("shrink-0 text-small max-sm:hidden", SOFT)}>{t("pages.agents.inChat")}</span>
              <span className="truncate rounded-lg bg-foreground/9 px-2.5 py-1 font-mono text-small font-medium" title={`#${draft.slug}`}>#{draft.slug}</span>
              {onTalk ? <button type="button" className={cn(PILL, PILL_PRIMARY, "shrink-0")} onClick={onTalk}>{t("pages.agents.talk")}</button> : null}
            </span>
          </div>
        </>
      )}
    </GrowingCard>
  );
}

/** Nothing is written until "Create"; closing gives it up. */
export function NewBotCard({ onCreated, onClosed }: { onCreated: (bot: BotConfig) => void; onClosed: () => void }) {
  const { t } = useTranslation();
  const [bot, setBot] = useState(() => ({ name: "", title: "", avatar: randomAvatar() }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const style: CSSProperties = botTone(bot.avatar, NEW_BOT);
  return (
    <GrowingCard tileId={NEW_BOT} label={t("pages.agents.new")} lit style={style} view="new" width={PAPER} onClosed={onClosed}>
      {(close) => (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !bot.name.trim()) return;
            setBusy(true);
            setError(null);
            useBotStore.getState().create({ name: bot.name.trim(), title: bot.title.trim() || undefined, avatar: bot.avatar })
              .then((created) => close(() => onCreated(created)))
              .catch((reason: unknown) => {
                setError(errorText(reason));
                setBusy(false);
              });
          }}
        >
          <div className="flex shrink-0 items-start justify-between px-5 pt-5 pb-3">
            <DialogTitle className="pt-1 text-[21px] leading-[27px] font-semibold">{t("pages.agents.new")}</DialogTitle>
            <CloseButton onClick={() => close()} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-1">
            <CharacterFields autoFocus name={bot.name} line={bot.title} avatar={bot.avatar} seed={NEW_BOT} onChange={(patch) => setBot((now) => ({ ...now, ...patch }))} />
            {error ? <p role="alert" className="mt-3 text-small wrap-anywhere">{t("pages.agents.saveFailed", { message: error })}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-2 px-5 pt-3.5 pb-[18px]">
            <button type="button" className={PILL} onClick={() => setBot((now) => ({ ...now, avatar: randomAvatar() }))}>{t("pages.agents.random")}</button>
            <span className="flex-1" />
            <button type="submit" disabled={busy || !bot.name.trim()} className={cn(PILL, PILL_PRIMARY)}>{t("pages.agents.create")}</button>
          </div>
        </form>
      )}
    </GrowingCard>
  );
}
