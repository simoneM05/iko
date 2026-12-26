/** One server on the MCP page: what it is, how it is, and the one thing to do. */
import { useTranslation } from "react-i18next";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { cn } from "@thock/ui/shadcn/utils";
import type { ServerBlock } from "./blocks";
import { engineLabel, readonlyReasonText, type Translate } from "./labels";
import { LIT, lookStyle, MARK_LIT, ServiceMark } from "./ServiceMark";
import { lookOf, SERVICES, serviceOf, type ServiceId } from "./services";
import { canSignIn } from "./sign-in-store";
import type { McpEngineId } from "./types";

export const PILL =
  "inline-flex h-[30px] shrink-0 cursor-pointer items-center rounded-full bg-foreground/8 px-3.5 text-small font-medium whitespace-nowrap text-foreground outline-none hover:bg-foreground/16 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50";
export const PILL_PRIMARY = "bg-primary text-primary-foreground hover:bg-primary/85";

const UNLIT = new Set<ServerBlock["state"]>(["off", "auth", "fail", "approve", "waiting"]);
export const isLit = (block: ServerBlock) => !UNLIT.has(block.state);

/** Known services by their own name, the others by the one they were given. */
export const titleOf = (name: string, service: ServiceId | null, custom = true) =>
  service && (!custom || name.toLowerCase() === service) ? SERVICES[service].name : name;

/** The line under the name. */
export function lineOf(t: Translate, block: ServerBlock, engine: McpEngineId): string {
  const { state, entry } = block;
  if (state === "auth" && !entry) return t("mcp.page.line.authElsewhere", { engine: engineLabel(engine) });
  if (["off", "auth", "fail", "approve", "waiting", "checking", "onDemand"].includes(state)) return t(`mcp.page.line.${state}`);
  const service = serviceOf(block.name, entry);
  if (service) return t(`mcp.services.${service}.line`);
  if (block.toolCount > 0) return t("mcp.page.tools", { count: block.toolCount });
  if (!entry) return t("mcp.page.line.ownedBy", { engine: engineLabel(engine) });
  return t(entry.url ? "mcp.page.line.online" : "mcp.page.line.program");
}

export interface BlockActions {
  toggle: (block: ServerBlock, enabled: boolean) => void;
  signIn: (block: ServerBlock) => void;
  cancelSignIn: (block: ServerBlock) => void;
  check: (block: ServerBlock) => void;
}

/** The switch; one that cannot be used says why. */
export function BlockSwitch({ block, pending, onToggle }: { block: ServerBlock; pending: boolean; onToggle: BlockActions["toggle"] }) {
  const { t } = useTranslation();
  const { entry } = block;
  if (!entry) return null;
  return (
    <span title={entry.writable ? undefined : readonlyReasonText(t, entry)} className="flex">
      <Switch
        aria-label={t("mcp.toggle", { name: block.name })}
        isSelected={entry.enabled}
        isDisabled={pending || !entry.writable}
        onChange={(enabled) => onToggle(block, enabled)}
        className="data-[state=unchecked]:bg-foreground/20 h-[22px] w-[38px] [&>span]:size-[18px]"
      />
    </span>
  );
}

function Control({ block, pending, actions }: { block: ServerBlock; pending: boolean; actions: BlockActions }) {
  const { t } = useTranslation();
  const { state, entry, name } = block;
  if (!entry) return null;
  const spinner = <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-hidden />;
  if (state === "waiting") {
    return (
      <>
        {spinner}
        <button type="button" className={PILL} aria-label={t("mcp.page.cancelSignIn", { name })} onClick={() => actions.cancelSignIn(block)}>{t("common.cancel")}</button>
      </>
    );
  }
  if (state === "auth" && canSignIn(entry)) {
    return <button type="button" className={PILL} aria-label={t("mcp.page.signInTo", { name })} onClick={() => actions.signIn(block)}>{t("mcp.page.signIn")}</button>;
  }
  if (state === "fail") {
    return <button type="button" className={PILL} aria-label={t("mcp.page.retryName", { name })} onClick={() => actions.check(block)}>{t("mcp.page.retry")}</button>;
  }
  if (state === "approve") {
    return <button type="button" className={PILL} aria-label={t("mcp.probe.check", { name })} onClick={() => actions.check(block)}>{t("mcp.page.check")}</button>;
  }
  return (
    <>
      {state === "checking" ? spinner : null}
      <BlockSwitch block={block} pending={pending} onToggle={actions.toggle} />
    </>
  );
}

const TILE = "relative h-[132px] rounded-[18px] bg-muted transition-colors duration-200 motion-reduce:transition-none dark:bg-[oklch(0.185_0_0)]";
const FACE =
  "absolute inset-0 flex w-full cursor-pointer flex-col items-start rounded-[18px] p-4 text-left outline-none hover:bg-foreground/4 focus-visible:ring-[3px] focus-visible:ring-ring/50";
const LINE = "max-w-full truncate text-small text-muted-foreground";

export function ServiceTile({ block, engine, pending, actions, onOpen }: {
  block: ServerBlock;
  engine: McpEngineId;
  pending: boolean;
  actions: BlockActions;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const service = serviceOf(block.name, block.entry);
  const lit = isLit(block);
  const title = titleOf(block.name, service);
  return (
    <li data-tile={block.id} data-lit={lit} style={lookStyle(lookOf(block.name, block.entry))} className={cn(TILE, lit && LIT)}>
      <button type="button" aria-haspopup="dialog" onClick={onOpen} className={FACE}>
        <span className={cn("text-muted-foreground transition-colors duration-200", lit && MARK_LIT)}>
          <ServiceMark name={block.name} entry={block.entry} size={26} />
        </span>
        <span className="mt-auto max-w-full truncate text-[15px] leading-5 font-medium" title={block.name}>{title}</span>
        <span className={cn(LINE, lit && "text-foreground/78")}>{lineOf(t, block, engine)}</span>
      </button>
      <div className="absolute top-3.5 right-3.5 flex items-center gap-2">
        <Control block={block} pending={pending} actions={actions} />
      </div>
    </li>
  );
}

/** A service that can be connected from here. */
export function CatalogTile({ service, busy, onConnect, onOpen }: { service: ServiceId; busy: boolean; onConnect: () => void; onOpen: () => void }) {
  const { t } = useTranslation();
  const { name } = SERVICES[service];
  return (
    <li data-tile={`catalog:${service}`} className={TILE}>
      <button type="button" aria-haspopup="dialog" onClick={onOpen} className={FACE}>
        <span className="text-muted-foreground"><ServiceMark name={service} entry={null} size={26} /></span>
        <span className="mt-auto max-w-full truncate text-[15px] leading-5 font-medium">{name}</span>
        <span className={LINE}>{t(`mcp.services.${service}.line`)}</span>
      </button>
      <button type="button" disabled={busy} className={cn(PILL, "absolute top-3.5 right-3.5")} aria-label={t("mcp.page.connectName", { name })} onClick={onConnect}>
        {t("mcp.page.connect")}
      </button>
    </li>
  );
}
