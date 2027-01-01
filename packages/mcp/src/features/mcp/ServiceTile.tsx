/** One server on the MCP page: what it is, how it is, and the one thing to do. */
import { useTranslation } from "react-i18next";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import { Switch } from "@thock/ui/components/base/switch/switch";
import type { ServerBlock } from "./blocks";
import { engineLabel, readonlyReasonText, type Translate } from "./labels";
import { PILL, SWITCH, Tile } from "@thock/ui/components/application/settings/page-kit";
import { ServiceMark } from "./ServiceMark";
import { lookOf, SERVICES, serviceOf, type ServiceId } from "./services";
import { canSignIn } from "./sign-in-store";
import type { McpEngineId } from "./types";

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
  signOut: (block: ServerBlock) => void;
  /** null: the sign-in has no address (yet). */
  signInLink: (block: ServerBlock) => Promise<string | null>;
  /** Rejects when it is not the address of this sign-in. */
  returnAddress: (block: ServerBlock, address: string) => Promise<void>;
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
        className={SWITCH}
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

export function ServiceTile({ block, engine, pending, actions, onOpen }: {
  block: ServerBlock;
  engine: McpEngineId;
  pending: boolean;
  actions: BlockActions;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const look = lookOf(block.name, block.entry);
  return (
    <Tile
      id={block.id}
      className="rounded-[17px]"
      color={look.color}
      ink={look.ink}
      lit={isLit(block)}
      mark={<ServiceMark name={block.name} entry={block.entry} size={26} />}
      title={titleOf(block.name, serviceOf(block.name, block.entry))}
      line={lineOf(t, block, engine)}
      control={<Control block={block} pending={pending} actions={actions} />}
      onOpen={onOpen}
    />
  );
}

/** A service that can be connected from here. */
export function CatalogTile({ service, busy, onConnect, onOpen }: { service: ServiceId; busy: boolean; onConnect: () => void; onOpen: () => void }) {
  const { t } = useTranslation();
  const { name, color } = SERVICES[service];
  return (
    <Tile
      id={`catalog:${service}`}
      className="rounded-[17px]"
      color={color}
      lit={false}
      mark={<ServiceMark name={service} entry={null} size={26} />}
      title={name}
      line={t(`mcp.services.${service}.line`)}
      control={
        <button type="button" disabled={busy} className={PILL} aria-label={t("mcp.page.connectName", { name })} onClick={onConnect}>
          {t("mcp.page.connect")}
        </button>
      }
      onOpen={onOpen}
    />
  );
}
