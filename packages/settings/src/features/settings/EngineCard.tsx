/**
 * What is inside the open tile of an engine: how it is paid and how much is
 * left, what it works with, and the one thing to do. The rest is one step in
 * ("More choices"); what does not fit a card is on the engine's own page.
 *
 * Opening it asks for the version, like opening that page does. It never
 * mounts a sign-in section: those read the CLI's credentials and live only on
 * the page of an engine that is on.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ArrowLeft from "@thock/ui/icons/arrow-left";
import ArrowRight from "@thock/ui/icons/arrow-right";
import Check from "@thock/ui/icons/check";
import ChevronRight from "@thock/ui/icons/chevron-right";
import Ellipsis from "@thock/ui/icons/ellipsis";
import ExternalLink from "@thock/ui/icons/external-link";
import FolderOpen from "@thock/ui/icons/folder-open";
import GripVertical from "@thock/ui/icons/grip-vertical";
import LoaderCircle from "@thock/ui/icons/loader-circle";
import Pencil from "@thock/ui/icons/pencil";
import Plus from "@thock/ui/icons/plus";
import RefreshCw from "@thock/ui/icons/refresh-cw";
import X from "@thock/ui/icons/x";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { WorkspaceSortableList } from "@thock/ui/components/application/ai-chat/workspace-sortable-list";
import { GrowingCard } from "@thock/ui/components/application/settings/growing-card";
import { FOCUS, INK, Meter, PILL, PILL_PRIMARY, SWITCH, toneStyle } from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES, ENGINE_COLORS } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { DialogTitle } from "@thock/ui/shadcn/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { setUiPref } from "@thock/ui/kit/ui-prefs";
import { ipc } from "@thock/ipc";
import { isWeb, openExternal } from "@thock/ipc/platform";
import { formatUsd } from "@thock/chat/features/chat/cost-counter";
import { formatResetTime, isFiveHours, windowLabel, type LimitRow } from "@thock/chat/features/chat/usage-limits";
import { ENGINE_DOCS_URLS, PSEUDO_LOCAL, type EngineId, type ProviderEntry } from "@thock/workbench/features/settings/providers";
import { useOpenSettingsPage } from "../../components/application/settings/settings-nav";
import { moveKey } from "../../components/application/settings/use-drag-order";
import { CliDeleteConfirm, CliProviderDialog } from "./CliConfigDialogs";
import { CliOfficialEditDialog } from "./CliOfficialEditDialog";
import { CliUpdateSteps } from "./CliUpdateDialog";
import { ModelsForm, PathForm, pathOf, pathTexts, useClaudeBrowser, useEngineAppSettings, useModelsFolder } from "./engine-forms";
import { paceKey, payOf, type EngineMonth } from "./engine-state";
import { useCliConfig, type CliConfigState } from "./useCliConfig";
import { useCliUpdateFlow } from "./useCliUpdateFlow";
import { useCliVersionStatus, type CliVersionStatusView } from "./useCliVersionStatus";

const SOFT = "text-foreground/70";
const ROUND = cn("grid size-8 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-foreground/8 disabled:cursor-default disabled:opacity-50 [&_svg]:size-4", FOCUS);
const LINK = cn("flex cursor-pointer items-center gap-1 rounded-[9px] px-2 py-1.5 text-small hover:bg-foreground/8 hover:text-foreground", SOFT, FOCUS);
const BOX = "rounded-[13px] bg-foreground/8 transition-colors duration-150";

/** The engines with a part too long for a card, and what it is about. */
const LONG_AREA: Partial<Record<EngineId, "access" | "signIn" | "host">> = { pi: "access", omp: "access", ...(isWeb ? {} : { codex: "signIn" as const }), codebuddy: "signIn", dsh: "host" };

export function limitName(row: LimitRow, t: (key: string, options?: Record<string, unknown>) => string): string {
  return isFiveHours(row.window.id) ? t("pages.engines.fiveHours") : windowLabel(row.window.id, t);
}

export const percentText = (row: LimitRow) => (row.percent === null ? "–" : `${Math.round(row.percent)}%`);

/** "2.1.358 (Claude Code)" without the name after it. */
const shortVersion = (version: string | null | undefined) => version?.split(" (")[0] ?? "";

function hostOf(url: string): string {
  try {
    return new URL(url.includes("://") ? url : `https://${url}`).host;
  } catch {
    return url;
  }
}

function Choice({ name, line, chosen, busy, onChoose, handle, children }: {
  name: string;
  line: string;
  chosen: boolean;
  busy: boolean;
  onChoose: () => void;
  handle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={cn(BOX, "relative flex min-h-[58px] items-center gap-2 py-2.5 pr-2 pl-3.5 hover:bg-foreground/14")}>
      <button type="button" aria-pressed={chosen} aria-label={name} disabled={busy} onClick={() => { if (!chosen) onChoose(); }} className={cn("absolute inset-0 cursor-pointer rounded-[13px]", FOCUS)} />
      {handle}
      <span className="pointer-events-none relative min-w-0 flex-1">
        <span className="block truncate text-ui font-medium">{name}</span>
        <span className={cn("block truncate text-small", SOFT)}>{line}</span>
      </span>
      {/* Keeps its place, so choosing moves nothing. */}
      <Check className={cn("pointer-events-none relative size-4 shrink-0", !chosen && "invisible")} aria-hidden />
      {children ? <span className="relative">{children}</span> : <span className="w-1" />}
    </div>
  );
}

/** What the engine works with: its own configuration or a channel. */
function Channels({ cli, pay, onEditOwn }: { cli: CliConfigState; pay: "subscription" | "api" | null; onEditOwn: (() => void) | null }) {
  const { t } = useTranslation();
  const { engine, entries, currentId, busy, activate, setDialog, setPendingDelete, mutate } = cli;
  const own = pay ?? "own";
  const ids = entries.map((entry) => entry.id);
  const reorder = (next: string[]) => void mutate(() => ipc.reorderProviders(engine, next));

  const menu = (entry: ProviderEntry, index: number) => (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={busy} aria-label={t("pages.engines.works.moreOf", { name: entry.name })} className={cn(ROUND, "data-[state=open]:bg-foreground/8")}>
        <Ellipsis aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setDialog({ entry })}>{t("settings.cliEdit")}</DropdownMenuItem>
        {index > 0 ? <DropdownMenuItem onSelect={() => reorder(moveKey(ids, entry.id, ids[index - 1]!))}>{t("pages.engines.works.up")}</DropdownMenuItem> : null}
        {index < ids.length - 1 ? <DropdownMenuItem onSelect={() => reorder(moveKey(ids, entry.id, ids[index + 1]!))}>{t("pages.engines.works.down")}</DropdownMenuItem> : null}
        {/* The one in use cannot go away under the engine. */}
        <DropdownMenuItem disabled={entry.id === currentId} onSelect={() => setPendingDelete(entry)}>{t("settings.cliDelete")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <h3 className={cn("mt-5 mb-2 text-small font-medium", SOFT)}>{t("pages.engines.works.title")}</h3>
      <div role="group" aria-label={t("pages.engines.works.title")} className="flex flex-col gap-1.5">
        <Choice
          name={t(`pages.engines.works.${own}`)}
          line={t(`pages.engines.works.${own}Line`)}
          chosen={currentId === PSEUDO_LOCAL}
          busy={busy}
          onChoose={() => activate(PSEUDO_LOCAL)}
        >
          {onEditOwn ? (
            <button type="button" disabled={busy} aria-label={t("pages.engines.works.editOwn")} title={t("pages.engines.works.editOwn")} className={ROUND} onClick={onEditOwn}>
              <Pencil aria-hidden />
            </button>
          ) : null}
        </Choice>
        <WorkspaceSortableList
          items={entries}
          disabled={busy}
          onReorder={reorder}
          className="flex flex-col gap-1.5 empty:hidden"
          renderItem={(entry, drag) => (
            <Choice
              name={entry.name}
              line={[entry.remark, entry.baseUrl && hostOf(entry.baseUrl), entry.model].filter(Boolean).join(", ")}
              chosen={entry.id === currentId}
              busy={busy}
              onChoose={() => activate(entry.id)}
              handle={drag ? (
                <button type="button" {...drag.dragHandleProps} tabIndex={-1} aria-label={t("settings.cliDrag")} title={t("settings.cliDrag")} className={cn("relative -ml-1.5 grid h-7 w-5 shrink-0 cursor-grab touch-none place-items-center", SOFT)}>
                  <GripVertical className="size-4" aria-hidden />
                </button>
              ) : undefined}
            >
              {menu(entry, ids.indexOf(entry.id))}
            </Choice>
          )}
        />
      </div>
      <button type="button" disabled={busy} onClick={() => setDialog({})} className={cn(LINK, "mt-1.5 -ml-2 gap-1.5")}>
        <Plus className="size-3.5" aria-hidden />
        {t("pages.engines.works.add")}
      </button>
    </>
  );
}

/** One line of "More choices"; pressed, it opens what it is about. */
function DetailRow({ name, value, onOpen, icon: Icon = ChevronRight, children }: { name: string; value?: string; onOpen?: () => void; icon?: typeof ChevronRight; children?: ReactNode }) {
  const inside = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-ui font-medium">{name}</span>
        {value ? <span className={cn("block text-small first-letter:uppercase", onOpen && "truncate", SOFT)} title={onOpen && value}>{value}</span> : null}
      </span>
      {children}
      {onOpen ? <Icon className="mr-2 size-4 shrink-0 opacity-60" aria-hidden /> : null}
    </>
  );
  const look = "flex min-h-12 w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left";
  return onOpen
    ? <button type="button" onClick={onOpen} className={cn(look, "cursor-pointer hover:bg-foreground/8", FOCUS)}>{inside}</button>
    : <div className={look}>{inside}</div>;
}

function versionLine(t: (key: string, options?: Record<string, unknown>) => string, version: CliVersionStatusView): string {
  const { status, loading, error } = version;
  if (!status) return t(`pages.engines.detail.${loading || !error ? "checking" : "failed"}`);
  if (!status.installed) return t("pages.engines.detail.notInstalled");
  const news = loading ? t("pages.engines.detail.checking")
    : error ? t("pages.engines.detail.failed")
    : status.updateAvailable ? t("pages.engines.detail.newer", { version: shortVersion(status.latestVersion) })
    : status.latestVersion ? t("pages.engines.detail.latest")
    : null;
  return [shortVersion(status.localVersion), news].filter(Boolean).join(", ");
}

export interface EngineCardProps {
  engine: EngineId;
  /** Still mounted while closed, to follow an install it started. */
  open: boolean;
  /** Opened by "Update" on the tile. */
  startUpdate: boolean;
  /** Wanted width; the tile behind may change size meanwhile. */
  width: number;
  /** null: nobody knows yet whether it is on this computer. */
  available: boolean | null;
  enabled: boolean;
  limits: readonly LimitRow[];
  month: EngineMonth | undefined;
  /** Chosen as the engine new chats start with. */
  starts: boolean;
  /** `keep`: an install is running, do not let go of it. */
  onClosed: (keep: boolean) => void;
}

export function EngineCard({ engine, open, startUpdate, width, available, enabled, limits, month, starts, onClosed }: EngineCardProps) {
  const { t, i18n } = useTranslation();
  const openPage = useOpenSettingsPage();
  const cli = useCliConfig(engine);
  const version = useCliVersionStatus(engine);
  const flow = useCliUpdateFlow(engine);
  const { settings, save } = useEngineAppSettings();
  const browser = useClaudeBrowser(settings);
  const folder = useModelsFolder(settings, save);
  const [view, setView] = useState<"main" | "more" | "path" | "models">("main");
  const [saveError, setSaveError] = useState<string | null>(null);

  const begin = useRef(flow.begin);
  begin.current = flow.begin;
  useEffect(() => {
    if (startUpdate) void begin.current();
  }, [startUpdate]);

  if (!open) return null;

  const name = CLI_DISPLAY_NAMES[engine];
  const missing = available === false;
  const on = !missing && (cli.config ? cli.enabled : enabled);
  const lit = on && available === true;
  const now = Date.now();
  const { status } = version;
  const updating = version.updating || flow.state.status === "running";
  const shown = flow.state.status === "idle" ? view : "update";
  const channel = on ? cli.entries.find((entry) => entry.id === cli.currentId) : undefined;
  const pay = payOf(limits, month);
  const spent = month && month.spend.usd > 0 ? formatUsd(month.spend.usd, month.spend.estimated, i18n.language) : null;
  const longArea = LONG_AREA[engine];
  const local = engine === "local";
  const plan = lit && !channel ? limits : [];

  const sentence = (): [string, string | null] => {
    if (updating) return [t(`pages.engines.say.${missing ? "install" : "update"}Busy`), null];
    if (missing && local) return [t("pages.engines.local.missing"), t("pages.engines.local.missingMore")];
    if (missing) {
      const how = status && status.updateKind === null ? "noInstall" : "install";
      return [`${t(`pages.engines.makers.${engine}`)} ${t(`pages.engines.say.${how}`)}`, t(`pages.engines.say.${how}More`)];
    }
    if (!on) return [t("pages.engines.say.off"), t("pages.engines.say.offMore")];
    if (local) return [t("pages.engines.local.on"), t("pages.engines.local.onMore")];
    const thisMonth = spent ? t("pages.engines.say.month", { amount: spent }) : null;
    if (channel) return [t("pages.engines.say.channel", { name: channel.name }), thisMonth];
    if (pay === "subscription") {
      const pace = paceKey(limits, now);
      return [t("pages.engines.say.subscription"), pace ? t(`pages.engines.pace.${pace}`) : null];
    }
    if (pay === "api") return [t("pages.engines.say.api"), thisMonth];
    return available === null ? [t("pages.engines.unknown"), null] : [t("pages.engines.say.ready"), t("pages.engines.say.readyMore")];
  };

  const closed = () => {
    // A run in this window goes on, and so does its log; anything else starts
    // over the next time. An installer in the terminal is followed by the store.
    const running = flow.state.status === "running";
    if (!running) flow.close();
    setView("main");
    onClosed(running);
  };

  const closeButton = (close: () => void) => (
    <button type="button" aria-label={t("common.close")} className={cn(ROUND, "-mr-1.5")} onClick={close}><X aria-hidden /></button>
  );
  const spinner = <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />;

  const main = (close: (then?: () => void) => void) => {
    const [says, more] = sentence();
    return (
      <>
        <div className="shrink-0 px-5 pt-4 pb-2.5">
          <div className="flex items-start justify-between">
            <span className={cn("pt-1 text-muted-foreground", lit && INK)}><EngineIcon engine={engine} size={26} /></span>
            <div className="flex items-center gap-2">
              {missing ? null : (
                <Switch
                  aria-label={t("pages.engines.toggle", { name })}
                  isSelected={on}
                  isDisabled={cli.busy || !cli.config}
                  onChange={(next) => void cli.mutate(() => ipc.setEngineEnabled(engine, next))}
                  className={SWITCH}
                />
              )}
              {closeButton(() => close())}
            </div>
          </div>
          <DialogTitle className="mt-4 text-[21px] leading-[27px] font-semibold">{name}</DialogTitle>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-2">
          <p role="status" className="text-[17px] leading-[25px] text-pretty">
            {says}{more ? <span className="text-foreground/66"> {more}</span> : null}
          </p>
          {plan.length > 0 ? (
            <div className="mt-4 grid gap-3.5">
              {plan.map((row) => (
                <div key={row.window.id}>
                  <div className="flex justify-between gap-3 text-ui">
                    <span className="font-medium">{limitName(row, t)}</span>
                    <span className="tabular-nums">{[percentText(row), formatResetTime(row.window.resetsAt, now, i18n.language, t)].filter(Boolean).join(", ")}</span>
                  </div>
                  <Meter value={row.percent ?? 0} className="mt-[7px] h-1.5" />
                </div>
              ))}
            </div>
          ) : null}
          {local ? (
            <button
              type="button"
              disabled={missing ? !settings : !folder.ready}
              onClick={missing ? () => setView("path") : folder.choose}
              className={cn(BOX, "mt-4 flex min-h-[58px] w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left hover:bg-foreground/14 disabled:cursor-default", FOCUS)}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-ui font-medium">{missing ? t("pages.engines.local.have") : folder.title}</span>
                <span className={cn("block truncate text-small", SOFT)} title={missing ? undefined : folder.line}>{(missing ? t("pages.engines.local.haveLine") : folder.line) || "\u00a0"}</span>
              </span>
              {missing ? <ArrowRight className="size-4 shrink-0 opacity-60" aria-hidden /> : <FolderOpen className="size-4 shrink-0 opacity-60" aria-hidden />}
            </button>
          ) : null}
          {folder.error ? <p role="alert" className="mt-3 text-small wrap-anywhere">{folder.error}</p> : null}
          {cli.config && on && !missing && !local ? (
            <Channels
              cli={cli}
              pay={pay}
              onEditOwn={
                engine === "dsh" ? null
                  // Their files are edited next to their sign-ins.
                  : engine === "pi" || engine === "omp" ? () => close(() => openPage(`cli:${engine}`))
                  : () => cli.setOfficialEditing(true)
              }
            />
          ) : null}
          {longArea && !missing ? (
            <button type="button" onClick={() => close(() => openPage(`cli:${engine}`))} className={cn(BOX, "mt-3 flex w-full cursor-pointer items-center gap-3 px-3.5 py-[11px] text-left text-ui hover:bg-foreground/14", FOCUS)}>
              <span className="flex-1">{t(`pages.engines.area.${longArea}`)}</span>
              <ArrowRight className="size-4 opacity-60" aria-hidden />
            </button>
          ) : null}
          {cli.error ? <p role="alert" className="mt-3 text-small wrap-anywhere">{cli.error}</p> : null}
          {version.error && (missing || status?.updateAvailable) ? <p role="alert" className="mt-3 text-small wrap-anywhere">{version.error}</p> : null}
        </div>
        <div className="flex min-h-[61px] shrink-0 items-center gap-2 px-5 pt-3 pb-[18px]">
          <button type="button" onClick={() => setView("more")} className={cn(LINK, "-ml-2")}>
            {t("pages.engines.more")}
            <ChevronRight className="size-3.5" aria-hidden />
          </button>
          <span className="flex-1" />
          {actions()}
        </div>
      </>
    );
  };

  const actions = () => {
    if (updating) return spinner;
    if (missing) {
      if (!status) {
        return version.loading || !version.error
          ? spinner
          : <button type="button" className={PILL} onClick={version.refresh}>{t("pages.engines.retry")}</button>;
      }
      return status.updateKind === null
        ? <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={() => openExternal(ENGINE_DOCS_URLS[engine])}>{t("pages.engines.guide")}</button>
        : <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={() => void flow.begin()}>{t("pages.engines.install")}</button>;
    }
    return (
      <>
        {status?.updateAvailable && status.updateKind !== null ? (
          <button type="button" className={PILL} onClick={() => void flow.begin()}>{t("pages.engines.update")}</button>
        ) : null}
        {!lit ? null : starts ? (
          <span className={cn("text-small", SOFT)}>{t("pages.engines.startsHere")}</span>
        ) : (
          <button type="button" className={cn(PILL, PILL_PRIMARY)} onClick={() => setUiPref("newChatEngine", engine)}>{t("pages.engines.startWith")}</button>
        )}
      </>
    );
  };

  const moreChoices = (close: (then?: () => void) => void) => {
    const models = settings?.customModels?.[engine]?.length ?? 0;
    return (
      <div className="-mx-3">
        <DetailRow name={t("pages.engines.detail.version")} value={versionLine(t, version)}>
          <button type="button" aria-label={t("pages.engines.detail.check")} title={t("pages.engines.detail.check")} disabled={version.loading || updating} className={ROUND} onClick={version.refresh}>
            <RefreshCw className={cn(version.loading && "animate-spin")} aria-hidden />
          </button>
        </DetailRow>
        <DetailRow
          name={t(`pages.engines.detail.${engine === "codex" ? "codexHome" : "path"}`)}
          value={pathOf(settings, engine) ?? (engine === "codex" ? t("settings.cliCustomHomeUnset") : t("pages.engines.detail.pathAuto"))}
          onOpen={() => setView("path")}
        />
        {local ? null : <DetailRow name={t("pages.engines.detail.models")} value={models > 0 ? String(models) : t("pages.engines.detail.modelsNone")} onOpen={() => setView("models")} />}
        {engine === "claude" ? (
          <DetailRow name={t("pages.engines.detail.connectors")} value={t("settings.claudeConnectorsDesc")}>
            <Switch
              aria-label={t("pages.engines.detail.connectors")}
              isDisabled={!settings}
              isSelected={settings?.claudeAiConnectors ?? true}
              onChange={(next) => void save({ claudeAiConnectors: next }).then(setSaveError)}
              className={cn(SWITCH, "shrink-0")}
            />
          </DetailRow>
        ) : null}
        {engine === "claude" && !isWeb ? (
          <DetailRow name={t("pages.engines.browser.name")} value={browser.line}>
            <Switch
              aria-label={t("pages.engines.browser.name")}
              isDisabled={browser.isDisabled}
              isSelected={browser.isOn}
              onChange={(next) => void browser.change(next)}
              className={cn(SWITCH, "shrink-0")}
            />
          </DetailRow>
        ) : null}
        <DetailRow name={t("pages.engines.detail.guide")} icon={ExternalLink} onOpen={() => openExternal(ENGINE_DOCS_URLS[engine])} />
        <DetailRow name={t("pages.engines.detail.allSettings")} icon={ArrowRight} onOpen={() => close(() => openPage(`cli:${engine}`))} />
        {saveError || browser.error ? <p role="alert" className="mt-2 px-3 text-small wrap-anywhere">{saveError ?? browser.error}</p> : null}
      </div>
    );
  };

  const step = (close: (then?: () => void) => void) => {
    const inner = view === "path" || view === "models";
    const title = shown === "update" ? t(`pages.engines.${missing ? "install" : "update"}`)
      : inner ? t(`pages.engines.detail.${view === "models" ? "models" : engine === "codex" ? "codexHome" : "path"}`)
      : name;
    const back = shown === "update" ? null : () => setView(inner ? "more" : "main");
    return (
      <>
        <div className="flex shrink-0 items-center justify-between px-5 pt-3.5 pb-2">
          {back ? (
            <button type="button" autoFocus aria-label={t("pages.engines.back", { name: inner ? t("pages.engines.more") : name })} onClick={back} className={cn("-ml-2 flex h-8 cursor-pointer items-center gap-2.5 rounded-full pr-3 pl-2 text-[15px] font-semibold hover:bg-foreground/8", FOCUS)}>
              <ArrowLeft className="size-4" aria-hidden />
              {title}
            </button>
          ) : (
            <span className="flex h-8 items-center gap-2.5 text-[15px] font-semibold"><EngineIcon engine={engine} size={18} />{`${title} ${name}`}</span>
          )}
          {closeButton(() => close())}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          {shown === "update" ? <CliUpdateSteps engine={engine} flow={flow} /> : null}
          {shown === "more" ? moreChoices(close) : null}
          {shown === "path" && settings ? (
            <>
              <p className={cn("mt-1 mb-4 text-small", SOFT)}>{pathTexts(t, engine).about}</p>
              <PathForm
                engine={engine}
                settings={settings}
                save={save}
                onDone={() => {
                  // Set from the front of the card: back to it, now with the program there.
                  if (local) version.refresh();
                  setView(local ? "main" : "more");
                }}
              />
            </>
          ) : null}
          {shown === "models" && settings ? (
            <>
              <p className={cn("mt-1 mb-4 text-small", SOFT)}>{t("settings.cliCustomModelsDialogDesc")}</p>
              <ModelsForm engine={engine} settings={settings} save={save} onDone={() => setView("more")} />
            </>
          ) : null}
        </div>
      </>
    );
  };

  return (
    <>
      <GrowingCard tileId={engine} label={name} lit={lit} style={toneStyle(ENGINE_COLORS[engine]!)} view={shown} width={width} onClosed={closed}>
        {(close) => (shown === "main" ? main(close) : step(close))}
      </GrowingCard>
      <CliProviderDialog cli={cli} />
      <CliOfficialEditDialog cli={cli} />
      <CliDeleteConfirm cli={cli} />
    </>
  );
}
