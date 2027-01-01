/** What is inside an open tile: what the service does, how free it is, what to
 *  ask it. The full list of tools and the technical details are one step in. */
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowLeft from "@thock/ui/icons/arrow-left";
import ArrowRight from "@thock/ui/icons/arrow-right";
import ChevronRight from "@thock/ui/icons/chevron-right";
import Ellipsis from "@thock/ui/icons/ellipsis";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import Search from "@thock/ui/icons/search";
import X from "@thock/ui/icons/x";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { DialogTitle } from "@thock/ui/shadcn/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc } from "@thock/ipc";
import { openExternal } from "@thock/ipc/platform";
import type { ServerBlock } from "./blocks";
import { GrowingCard } from "@thock/ui/components/application/settings/growing-card";
import { engineLabel, readonlyReasonText, type Translate } from "./labels";
import { probeable } from "./probe-store";
import { INK, PILL, PILL_PRIMARY } from "@thock/ui/components/application/settings/page-kit";
import { lookStyle, ServiceMark } from "./ServiceMark";
import { lookOf, SERVICES, serviceOf, type ServiceId } from "./services";
import { BlockSwitch, isLit, lineOf, titleOf, type BlockActions } from "./ServiceTile";
import { canSignIn } from "./sign-in-store";
import type { McpAccessLevel, McpConfigEntry, McpEngineId, McpLaunchMode, McpToolDetail } from "./types";

const LEVELS: McpAccessLevel[] = ["read", "ask", "free"];
const SOFT = "text-foreground/70";
const ROUND = "grid size-8 cursor-pointer place-items-center rounded-full outline-none hover:bg-foreground/8 focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4";

/** A tool that does not say what it does counts as one that changes things. */
const changes = (tool: McpToolDetail) => tool.readOnly !== true;

/** One sentence on what it does and how far it may go. */
function sentence(t: Translate, service: ServiceId | null, block: ServerBlock | null): { does: string; may: string | null } {
  const tools = block?.tools ?? [];
  const count = block?.toolCount ?? 0;
  const writing = tools.filter(changes).length;
  const does = service
    ? t(`mcp.services.${service}.does`)
    : count > 0
      ? t("mcp.page.has", { count })
      : t(block?.entry ? "mcp.page.unknownTools" : "mcp.page.ownedTools");
  const level = block?.entry?.accessLevel ?? null;
  const canWrite = tools.length > 0 ? writing > 0 : service !== null ? SERVICES[service].writes : level !== null;
  if (!canWrite) return { does, may: tools.length > 0 ? t("mcp.page.may.nothing") : null };
  // Nothing declared, and not a service we know: no claim either way.
  if (!service && level === null && tools.every((tool) => tool.readOnly === null)) return { does, may: null };
  const what = service && SERVICES[service].writes ? t(`mcp.services.${service}.can`) : t("mcp.page.changeThings");
  return { does, may: t(`mcp.page.may.${level ?? "chat"}`, { what }) };
}

/** Which levels can be chosen: "read" needs to know the tools apart. */
function levelsOf(entry: McpConfigEntry): McpAccessLevel[] {
  if (entry.accessUnsupported === null) return LEVELS;
  return entry.accessUnsupported === "tools_unknown" ? ["ask", "free"] : [];
}

function AccessChoice({ level, allowed, disabled, onChange }: { level: McpAccessLevel | null; allowed: McpAccessLevel[]; disabled: boolean; onChange: (level: McpAccessLevel) => void }) {
  const { t } = useTranslation();
  const at = level ? LEVELS.indexOf(level) : -1;
  return (
    <div
      role="radiogroup"
      aria-label={t("mcp.page.access.label")}
      className="relative mt-4 grid grid-cols-3 rounded-[13px] bg-foreground/8 p-[3px]"
      onKeyDown={(event) => {
        if (!event.key.startsWith("Arrow")) return;
        event.preventDefault();
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
        const now = items.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : LEVELS.length - 1;
        let next = (now + step) % LEVELS.length;
        while (!allowed.includes(LEVELS[next])) next = (next + step) % LEVELS.length;
        items[next].focus();
        if (!disabled) onChange(LEVELS[next]);
      }}
    >
      {at >= 0 ? (
        <span
          aria-hidden
          style={{ transform: `translateX(${at * 100}%)` }}
          className="absolute inset-y-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-[10px] bg-primary transition-transform duration-200 ease-out motion-reduce:transition-none"
        />
      ) : null}
      {LEVELS.map((item, index) => (
        <button
          key={item}
          type="button"
          role="radio"
          aria-checked={item === level}
          // Not `disabled` while saving: it would lose the focus.
          aria-disabled={disabled || !allowed.includes(item) || undefined}
          title={allowed.includes(item) ? undefined : t("mcp.page.toolsLater")}
          tabIndex={index === (at >= 0 ? at : LEVELS.indexOf(allowed[0])) ? 0 : -1}
          onClick={() => { if (!disabled && allowed.includes(item) && item !== level) onChange(item); }}
          className={cn(
            "relative h-9 cursor-pointer rounded-[10px] text-small font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            item === level && "text-primary-foreground",
            !allowed.includes(item) && "cursor-default opacity-45",
          )}
        >
          {t(`mcp.page.access.${item}`)}
        </button>
      ))}
    </div>
  );
}

const toolName = (name: string) => {
  const words = name.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function ToolList({ block }: { block: ServerBlock }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = block.tools.filter((tool) => !needle || `${toolName(tool.name)} ${tool.name} ${tool.description ?? ""}`.toLowerCase().includes(needle));
  const level = block.entry?.accessLevel ?? null;
  const groups = [
    { key: "reads", tools: shown.filter((tool) => tool.readOnly === true) },
    { key: "writes", tools: shown.filter((tool) => tool.readOnly === false) },
    { key: "unsaid", tools: shown.filter((tool) => tool.readOnly === null) },
  ].filter((group) => group.tools.length > 0);
  return (
    <>
      {block.tools.length > 8 ? (
        <label className="mb-1 flex h-[38px] shrink-0 items-center gap-2.5 rounded-xl bg-foreground/8 px-3 focus-within:ring-[3px] focus-within:ring-ring/50">
          <Search className={cn("size-4", SOFT)} aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t("mcp.page.searchTool")}
            placeholder={t("mcp.page.searchTools", { count: block.tools.length })}
            className="min-w-0 flex-1 bg-transparent text-ui outline-none placeholder:text-foreground/70"
          />
        </label>
      ) : null}
      {groups.map(({ key, tools }) => (
        <section key={key}>
          <h4 className={cn("mt-3.5 mb-1 text-small font-medium", SOFT)}>{t(`mcp.page.group.${key}`)}</h4>
          <ul>
            {tools.map((tool) => (
              <li key={tool.name} title={tool.description ?? tool.name} className={cn("flex min-h-[38px] items-center gap-3 text-ui", key !== "reads" && level === "read" && "opacity-55")}>
                <span className="shrink-0 font-medium">{toolName(tool.name)}</span>
                <span className={cn("ml-auto truncate text-right text-small", SOFT)}>
                  {key !== "reads" && level ? t(`mcp.page.tool.${level}`) : tool.description}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {groups.length === 0 ? <p className={cn("py-4 text-ui", SOFT)}>{t("mcp.page.noTool")}</p> : null}
      {block.toolCount > block.tools.length ? (
        <p className={cn("pt-3 text-small", SOFT)}>{t("mcp.page.moreTools", { count: block.toolCount - block.tools.length })}</p>
      ) : null}
    </>
  );
}

function Details({ entry, pending, onLaunchMode }: { entry: McpConfigEntry; pending: boolean; onLaunchMode: (mode: McpLaunchMode) => void }) {
  const { t } = useTranslation();
  const onDemand = entry.launchMode === "onDemand";
  const blocked = entry.launchModeUnsupported
    ? t(`mcp.launch.unsupported.${entry.launchModeUnsupported}`, { defaultValue: t("mcp.launch.unsupported.engine") })
    : entry.enabled ? null : t("mcp.launch.disabledEntry");
  const rows: [string, string | null][] = [
    [t("mcp.detail.command"), entry.command && `${entry.command}${entry.argsCount > 0 ? ` +${entry.argsCount}` : ""}`],
    [t("mcp.detail.url"), entry.url],
    [t("mcp.detail.env"), entry.envKeys.join(", ")],
    [t("mcp.detail.headers"), entry.headerKeys.join(", ")],
    [t("mcp.detail.source"), t(`mcp.source.${entry.source}`)],
    [t("mcp.detail.path"), entry.path],
  ];
  return (
    <>
      <div className="flex items-center justify-between gap-3 pt-1">
        <span className="text-ui font-medium">{t("mcp.launch.title")}</span>
        <Switch
          size="sm"
          aria-label={t("mcp.launch.toggle", { name: entry.name })}
          isSelected={onDemand}
          // Going back to the normal start is always allowed.
          isDisabled={pending || (blocked !== null && !onDemand)}
          onChange={(next) => onLaunchMode(next ? "onDemand" : "eager")}
        />
      </div>
      <p className={cn("mt-1 mb-3 text-small", SOFT)}>{blocked ?? t("mcp.launch.description")}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-small">
        {rows.filter(([, value]) => value).map(([name, value]) => (
          <div key={name} className="contents">
            <dt className={SOFT}>{name}</dt>
            <dd className="text-right wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      {!entry.writable ? <p className={cn("mt-4 text-small", SOFT)}>{readonlyReasonText(t, entry)}</p> : null}
      {entry.crudReasonCode ? <p className={cn("mt-2 text-small", SOFT)}>{t(`mcp.crudReason.${entry.crudReasonCode}`, { defaultValue: "" })}</p> : null}
      <p className={cn("mt-4 text-small", SOFT)}>{t("mcp.detail.restartHint")}</p>
    </>
  );
}

function Asks({ service, onAsk }: { service: ServiceId; onAsk: ((text: string) => void) | null }) {
  const { t } = useTranslation();
  return (
    <div className="mt-4">
      <h3 className={cn("mb-2 text-small font-medium", SOFT)}>{t("mcp.page.tryAsking")}</h3>
      {["ask1", "ask2"].map((key) => {
        const text = t(`mcp.services.${service}.${key}`);
        return onAsk ? (
          <button key={key} type="button" onClick={() => onAsk(text)} className="mb-1.5 flex w-full cursor-pointer items-center gap-3 rounded-[13px] bg-foreground/8 px-3.5 py-[11px] text-left text-ui outline-none hover:bg-foreground/14 focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <span className="flex-1">{text}</span>
            <ArrowRight className="size-4 opacity-60" aria-hidden />
          </button>
        ) : (
          <p key={key} className="mb-1.5 rounded-[13px] px-3.5 py-[11px] text-ui ring-1 ring-foreground/12 ring-inset">{text}</p>
        );
      })}
    </div>
  );
}

const FIELD = "h-[38px] min-w-0 flex-1 rounded-xl bg-foreground/8 px-3 text-ui outline-none placeholder:text-foreground/70 focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** For when no browser opened, or it is on another computer: the address to
 *  open, and where to paste the one it ends on. Both only live here. */
function SignInByHand({ block, actions }: { block: ServerBlock; actions: BlockActions }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<"closed" | "asking" | "none" | "open">("closed");
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [address, setAddress] = useState("");
  const [answer, setAnswer] = useState<"sending" | "sent" | "refused" | null>(null);

  const show = async () => {
    setStep("asking");
    const found = await actions.signInLink(block).catch(() => null);
    setLink(found ?? "");
    setStep(found ? "open" : "none");
  };
  const send = async () => {
    if (!address.trim() || answer === "sending") return;
    setAnswer("sending");
    try {
      await actions.returnAddress(block, address.trim());
      setAddress("");
      setAnswer("sent");
    } catch {
      setAnswer("refused");
    }
  };

  if (step !== "open") {
    return (
      <div className="mt-3">
        <button type="button" disabled={step === "asking"} onClick={() => void show()} className={cn(PILL, "-ml-1")}>{t("mcp.page.byHand.ask")}</button>
        {step === "none" ? <p role="alert" className={cn("mt-2 text-small", SOFT)}>{t("mcp.page.byHand.none")}</p> : null}
      </div>
    );
  }
  return (
    <div className="mt-3 text-small">
      <p className={SOFT}>{t("mcp.page.byHand.open")}</p>
      <div className="mt-1.5 flex items-center gap-2">
        <input readOnly value={link} aria-label={t("mcp.page.byHand.link")} onFocus={(event) => event.target.select()} className={cn(FIELD, "font-mono text-small")} />
        <button type="button" className={PILL} onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => undefined)}>{t(copied ? "common.copied" : "common.copy")}</button>
        <button type="button" className={PILL} onClick={() => openExternal(link)}>{t("common.open")}</button>
      </div>
      <p className={cn("mt-4", SOFT)}>{t("mcp.page.byHand.paste")}</p>
      <form className="mt-1.5 flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <input
          value={address}
          onChange={(event) => { setAddress(event.target.value); setAnswer(null); }}
          aria-label={t("mcp.page.byHand.address")}
          aria-invalid={answer === "refused" || undefined}
          placeholder="http://localhost:…"
          autoComplete="off"
          spellCheck={false}
          className={FIELD}
        />
        <button type="submit" disabled={!address.trim() || answer === "sending"} className={PILL}>{t("mcp.page.byHand.send")}</button>
      </form>
      {answer === "refused" ? <p role="alert" className="mt-2">{t("mcp.page.byHand.refused")}</p> : null}
      {answer === "sent" ? <p role="status" className={cn("mt-2", SOFT)}>{t("mcp.page.byHand.sent")}</p> : null}
    </div>
  );
}

export interface ServiceCardProps {
  tileId: string;
  engine: McpEngineId;
  /** null: a service of the catalog, not connected yet. */
  block: ServerBlock | null;
  service: ServiceId | null;
  pending: boolean;
  /** What went wrong with the last thing asked here. */
  error: string | null;
  /** The sign-in to this server worked a moment ago. */
  justSignedIn: boolean;
  actions: BlockActions;
  onConnect: (service: ServiceId) => void;
  onAccess: (entry: McpConfigEntry, level: McpAccessLevel) => void;
  onLaunchMode: (entry: McpConfigEntry, mode: McpLaunchMode) => void;
  /** null: this entry cannot be changed here. */
  onEdit: ((entry: McpConfigEntry) => void) | null;
  onRemove: ((entry: McpConfigEntry) => Promise<boolean>) | null;
  /** null: no project to open a chat in. */
  onAsk: ((text: string) => void) | null;
  onClosed: () => void;
}

export function ServiceCard({ tileId, engine, block, service, pending, error, justSignedIn, actions, onConnect, onAccess, onLaunchMode, onEdit, onRemove, onAsk, onClosed }: ServiceCardProps) {
  const { t } = useTranslation();
  const [view, setView] = useState<"main" | "tools" | "details">("main");
  const [confirming, setConfirming] = useState(false);
  const entry = block?.entry ?? null;
  const state = block?.state ?? "catalog";
  const name = block?.name ?? service ?? "";
  const known = service ?? serviceOf(name, entry);
  const title = titleOf(name, known, block !== null);
  const lit = block !== null && isLit(block);
  const { does, may } = sentence(t, known, block);
  const ready = lit && state !== "checking";
  const needsUser = state === "auth" || state === "fail" || state === "approve";
  const mayChange = block !== null && (block.tools.length > 0 ? block.tools.some(changes) : known === null || SERVICES[known].writes);
  // Also when it already answers: some services work without an account too.
  const account = entry !== null && entry.enabled && canSignIn(entry) && !["auth", "approve", "waiting"].includes(state);
  const choice = entry && entry.enabled && !needsUser && state !== "waiting" && mayChange && levelsOf(entry).length > 0 ? entry : null;

  const head = (close: () => void) => (
    <div className="flex items-center gap-2">
      {entry && state !== "approve" && state !== "waiting" ? <BlockSwitch block={block!} pending={pending} onToggle={actions.toggle} /> : null}
      {entry ? (
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={t("mcp.page.more")} className={cn(ROUND, "data-[state=open]:bg-foreground/8")}>
            <Ellipsis aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setView("details")}>{t("mcp.page.details")}</DropdownMenuItem>
            {probeable(entry) && entry.enabled ? <DropdownMenuItem onSelect={() => actions.check(block!)}>{t("mcp.page.checkAgain")}</DropdownMenuItem> : null}
            {account ? <DropdownMenuItem onSelect={() => actions.signIn(block!)}>{t("mcp.page.signIn")}</DropdownMenuItem> : null}
            {account ? <DropdownMenuItem onSelect={() => actions.signOut(block!)}>{t("mcp.page.signOut")}</DropdownMenuItem> : null}
            {onEdit && entry.updatable ? <DropdownMenuItem onSelect={() => onEdit(entry)}>{t("mcp.page.edit")}</DropdownMenuItem> : null}
            <DropdownMenuItem onSelect={() => void ipc.revealInFileManager(entry.path)}>{t("mcp.detail.reveal")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <button type="button" aria-label={t("common.close")} className={cn(ROUND, "-mr-1.5")} onClick={close}><X aria-hidden /></button>
    </div>
  );

  let body: ReactNode;
  if (state === "approve") body = <p className="text-ui">{t("mcp.page.trust")}</p>;
  else if (state === "fail") {
    body = (
      <>
        <p className="text-ui">{t("mcp.page.failed")}</p>
        {block?.message ? <pre className="mt-2 rounded-[10px] bg-foreground/8 px-3 py-2.5 font-mono text-small whitespace-pre-wrap wrap-anywhere">{block.message}</pre> : null}
      </>
    );
  } else {
    body = (
      <>
        <p role="status" className="text-[17px] leading-[25px] text-pretty">
          {does}{may ? <span className="text-foreground/66"> {may}</span> : null}
        </p>
        {state === "auth" ? (
          <p className={cn("mt-3 text-ui", SOFT)}>
            {entry && canSignIn(entry) ? t("mcp.page.browserSignIn") : t("mcp.page.line.authElsewhere", { engine: engineLabel(engine) })}
          </p>
        ) : null}
        {state === "auth" && entry?.workspaceFile && entry.url ? <p className={cn("mt-1 font-mono text-small wrap-anywhere", SOFT)}>{entry.url}</p> : null}
        {state === "waiting" && block ? <SignInByHand block={block} actions={actions} /> : null}
        {ready && justSignedIn ? <p role="status" className={cn("mt-3 text-ui", SOFT)}>{t("mcp.page.signedIn")}</p> : null}
        {choice ? <AccessChoice level={choice.accessLevel ?? null} allowed={levelsOf(choice)} disabled={pending} onChange={(level) => onAccess(choice, level)} /> : null}
        {state === "signedIn" && block?.tools.length === 0 ? <p className={cn("mt-3 text-small", SOFT)}>{t("mcp.page.toolsLater")}</p> : null}
        {known && state !== "waiting" ? <Asks service={known} onAsk={ready ? onAsk : null} /> : null}
      </>
    );
  }

  return (
    <GrowingCard tileId={tileId} label={title} lit={lit} style={lookStyle(lookOf(name, entry))} view={view} width={506} onClosed={onClosed}>
      {(close) => {
        const shut = () => close();
        if (view !== "main" && block) {
          return (
            <>
              <div className="flex shrink-0 items-center justify-between px-5 pt-3.5 pb-2">
                <button type="button" autoFocus aria-label={t("mcp.page.backTo", { name: title })} onClick={() => setView("main")} className="-ml-2 flex h-8 cursor-pointer items-center gap-2.5 rounded-full pr-3 pl-2 text-[15px] font-semibold outline-none hover:bg-foreground/8 focus-visible:ring-[3px] focus-visible:ring-ring/50">
                  <ArrowLeft className="size-4" aria-hidden />
                  {title}
                </button>
                <button type="button" aria-label={t("common.close")} className={cn(ROUND, "-mr-1.5")} onClick={shut}><X aria-hidden /></button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
                {view === "tools" ? <ToolList block={block} /> : entry ? <Details entry={entry} pending={pending} onLaunchMode={(mode) => onLaunchMode(entry, mode)} /> : null}
                {error ? <p role="alert" className="mt-3 text-small">{error}</p> : null}
              </div>
            </>
          );
        }
        return (
          <>
            <div className="shrink-0 px-5 pt-4 pb-2.5">
              <div className="flex items-start justify-between">
                <span className={cn("pt-1 text-muted-foreground", lit && INK)}><ServiceMark name={name} entry={entry} size={26} /></span>
                {head(shut)}
              </div>
              <DialogTitle className="mt-4 text-[21px] leading-[27px] font-semibold wrap-anywhere">{title}</DialogTitle>
              {block && needsUser ? <p className={cn("mt-0.5 text-small", SOFT)}>{lineOf(t, block, engine)}</p> : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-2">
              {body}
              {error ? <p role="alert" className="mt-3 text-small">{error}</p> : null}
            </div>
            <div className="flex shrink-0 items-center gap-2 px-5 pt-3 pb-[18px]">
              {block && block.tools.length > 0 && !needsUser ? (
                <button type="button" onClick={() => setView("tools")} className={cn("-ml-2 flex cursor-pointer items-center gap-1 rounded-[9px] px-2 py-1.5 text-small outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50", SOFT)}>
                  {t("mcp.page.tools", { count: block.toolCount })}
                  <ChevronRight className="size-3.5" aria-hidden />
                </button>
              ) : null}
              {state === "waiting" || state === "checking" ? (
                <span className={cn("flex items-center gap-2 text-small", SOFT)}>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                  {block ? lineOf(t, block, engine) : null}
                </span>
              ) : null}
              <span className="flex-1" />
              {entry && entry.deletable && onRemove && state !== "waiting" ? (
                <button
                  type="button"
                  title={entry.path}
                  disabled={pending}
                  onBlur={() => setConfirming(false)}
                  onClick={() => {
                    if (!confirming) return setConfirming(true);
                    void onRemove(entry).then((gone) => { if (gone) shut(); });
                  }}
                  className={cn(PILL, "bg-transparent font-normal", SOFT, confirming && "bg-foreground/8 font-medium text-foreground")}
                >
                  {t(confirming ? "mcp.page.confirmRemove" : "mcp.page.remove")}
                </button>
              ) : null}
              {block && state === "waiting" ? <button type="button" className={PILL} onClick={() => actions.cancelSignIn(block)}>{t("common.cancel")}</button> : null}
              {block && state === "fail" ? <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={() => actions.check(block)}>{t("mcp.page.retry")}</button> : null}
              {block && state === "approve" ? (
                <>
                  <button type="button" className={PILL} onClick={shut}>{t("mcp.page.notNow")}</button>
                  <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={() => actions.check(block)}>{t("mcp.page.check")}</button>
                </>
              ) : null}
              {block && entry && state === "auth" && canSignIn(entry) ? <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={() => actions.signIn(block)}>{t("mcp.page.signIn")}</button> : null}
              {!block && service ? <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={() => close(() => onConnect(service))}>{t("mcp.page.connect")}</button> : null}
            </div>
          </>
        );
      }}
    </GrowingCard>
  );
}
