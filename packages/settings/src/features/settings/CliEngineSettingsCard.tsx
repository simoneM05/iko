/**
 * Engine settings rows under the enable switch, one SettingsCard with
 * hairline-separated rows:
 *   Official config — the CLI's own config files: Use (radio-style switch) + Edit
 *     (claude/codex/kimi/grok/agy open the multi-file editor; pi/omp hand
 *     off to their models.json/models.yml editor;
 *     dsh has no native config file and hides the row).
 *   Custom CLI path — AppSettings.<engine>Bin override (dsh keeps its own
 *     picker inside DshHostSection and hides the row here). Codex hides
 *     this row: its one path control is the config-home row below, which
 *     also seeds `$home/bin/codex`.
 *   Custom config directory — AppSettings.codexHome (Codex only; other engines keep
 *     their implicit ~/.<engine> homes).
 *   Models folder — AppSettings.localModelsDir (local only: its models are the
 *     files in it, so it has no Official config and no Custom models).
 *   claude.ai connectors — AppSettings.claudeAiConnectors (Claude only).
 *   Your browser — AppSettings.claudeBrowser (Claude only, desktop only).
 *   Custom models — AppSettings.customModels[engine] list, merged into the chat
 *     model picker by use-engine-models.
 *
 * The official row's state lives in useCliConfig; the forms of the other rows
 * are in engine-forms.tsx, shared with the open card on the Engines page.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronRight from "@thock/ui/icons/chevron-right";
import { Button } from "@thock/ui/components/base/buttons/button";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { InfoTip } from "@thock/ui/components/base/tooltip/tooltip";
import { SettingsCard, useSettingsAnchorFlash } from "@thock/ui/components/application/settings/settings-rows";
import { ModalShell } from "@thock/ui/components/dialogs";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { cx } from "@thock/ui/utils/cx";
import { isWeb } from "@thock/ipc/platform";
import { Badge, ChannelAvatar, ROW } from "./CliChannelRow";
import { PSEUDO_LOCAL, type EngineId } from "@thock/workbench/features/settings/providers";
import { ModelsForm, PathForm, pathOf, pathTexts, useClaudeBrowser, useEngineAppSettings, useModelsFolder } from "./engine-forms";
import type { CliConfigState } from "./useCliConfig";

function RowShell({
  title,
  desc,
  onClick,
  anchor,
  children,
}: {
  title: React.ReactNode;
  desc?: string;
  onClick?: () => void;
  /** Settings-search anchor for this row (see `settings-search.ts`). */
  anchor?: string;
  children?: React.ReactNode;
}) {
  const interactive = Boolean(onClick);
  const flashing = useSettingsAnchorFlash(anchor);
  return (
    <div
      data-setting-anchor={anchor}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      className={cx(
        ROW,
        interactive && "cursor-pointer",
        flashing && "rounded-2lg ring-2 ring-inset ring-border-focus-ring",
      )}
      onClick={onClick}
      onKeyDown={(e) => {
        if (!interactive || e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick?.();
        }
      }}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="flex items-center gap-1.5 text-body-regular text-text-primary">{title}</p>
        {desc && (
          <p className="truncate text-body-2-regular text-text-secondary" title={desc}>{desc}</p>
        )}
      </div>
      {children}
    </div>
  );
}

function RowChevron({ label }: { label: string }) {
  return (
    <span
      aria-label={label}
      className="flex size-7 shrink-0 items-center justify-center rounded-lg text-foreground-icon-secondary"
    >
      <ChevronRight className="size-4" aria-hidden />
    </span>
  );
}

// ── Official config ────────────────────────────────────────────────────────────

function OfficialRow({
  cli,
  onEdit,
}: {
  cli: CliConfigState;
  /** pi/omp: open the models.json/models.yml editor in the auth section. */
  onEdit: () => void;
}) {
  const { t, engine, officialActive, busy, activate } = cli;
  // Official files stay live regardless of which in-app channel is the
  // engine default, so the editor is never gated on Official config being current.
  const editButton = (
    <Button
      variant="secondary"
      size="small"
      disabled={busy}
      onClick={onEdit}
    >
      {t("settings.cliEdit")}
    </Button>
  );
  return (
    <RowShell
      anchor="cliOfficial"
      title={
        <>
          <ChannelAvatar fallbackEngine={engine} />
          <span className="truncate">{t("settings.cliOfficial")}</span>
          <Badge>{t("settings.cliBuiltin")}</Badge>
        </>
      }
      desc={t("settings.cliOfficialDesc")}
      onClick={() => !busy && activate(PSEUDO_LOCAL)}
    >
      <span onClick={(e) => e.stopPropagation()} className="flex items-center gap-2">
        {editButton}
        <Switch
          size="sm"
          aria-label={t("settings.cliOfficial")}
          isSelected={officialActive}
          onChange={(on) => {
            if (on) activate(PSEUDO_LOCAL);
          }}
          isDisabled={busy}
        />
      </span>
    </RowShell>
  );
}

// ── Where the CLI is, models added by hand ──────────────────────────────────

/** Codex has one path, its config folder: it also seeds `$home/bin/codex`. */
function PathRow({ engine }: { engine: EngineId }) {
  const { t } = useTranslation();
  const { settings, save } = useEngineAppSettings();
  const [open, setOpen] = useState(false);
  const text = pathTexts(t, engine);
  return (
    <>
      <RowShell
        anchor={engine === "codex" ? "cliHomePath" : "cliBinPath"}
        title={
          <>
            <span className="truncate">{text.title}</span>
            <InfoTip label={text.about} />
          </>
        }
        desc={pathOf(settings, engine) ?? text.unset}
        onClick={() => setOpen(true)}
      >
        <RowChevron label={text.title} />
      </RowShell>
      {open && settings && (
        <ModalShell onClose={() => setOpen(false)} size="md" title={text.title} description={text.about}>
          <PathForm engine={engine} settings={settings} save={save} onDone={() => setOpen(false)} />
        </ModalShell>
      )}
    </>
  );
}

/** Pressed, it opens the folder picker at once. */
function ModelsFolderRow() {
  const { settings, save } = useEngineAppSettings();
  const folder = useModelsFolder(settings, save);
  return (
    <RowShell
      anchor="localModelsDir"
      title={<span className="truncate">{folder.title}</span>}
      desc={folder.line}
      onClick={() => folder.ready && folder.choose()}
    >
      {folder.error && (
        <span role="alert" className="max-w-64 text-caption-1-regular wrap-anywhere text-text-error-primary">
          {folder.error}
        </span>
      )}
      <RowChevron label={folder.title} />
    </RowShell>
  );
}

function CustomModelsRow({ engine }: { engine: EngineId }) {
  const { t } = useTranslation();
  const { settings, save } = useEngineAppSettings();
  const [open, setOpen] = useState(false);
  const models = settings?.customModels?.[engine] ?? [];
  return (
    <>
      <RowShell
        anchor="cliCustomModels"
        title={<span className="truncate">{t("settings.cliCustomModels")}</span>}
        desc={t("settings.cliCustomModelsDesc")}
        onClick={() => setOpen(true)}
      >
        {models.length > 0 && <span className="shrink-0 text-small text-muted-foreground tabular-nums">{models.length}</span>}
        <RowChevron label={t("settings.cliCustomModels")} />
      </RowShell>
      {open && settings && (
        <ModalShell
          onClose={() => setOpen(false)}
          size="md"
          title={`${t("settings.cliCustomModels")} · ${CLI_DISPLAY_NAMES[engine]}`}
          description={t("settings.cliCustomModelsDialogDesc")}
        >
          <ModelsForm engine={engine} settings={settings} save={save} onDone={() => setOpen(false)} />
        </ModalShell>
      )}
    </>
  );
}

// ── claude.ai connectors ─────────────────────────────────────────────────────

function ClaudeConnectorsRow() {
  const { t } = useTranslation();
  const { settings, save } = useEngineAppSettings();
  const [error, setError] = useState<string | null>(null);
  return (
    <RowShell title={t("settings.claudeConnectors")} desc={t("settings.claudeConnectorsDesc")}>
      {error && (
        <span
          role="alert"
          className="max-w-48 truncate text-caption-1-regular text-text-error-primary"
          title={error}
        >
          {t("common.error")}: {error}
        </span>
      )}
      <Switch
        size="sm"
        aria-label={t("settings.claudeConnectors")}
        isDisabled={!settings}
        isSelected={settings?.claudeAiConnectors ?? true}
        onChange={(on) => void save({ claudeAiConnectors: on }).then(setError)}
      />
    </RowShell>
  );
}

// ── Your browser ─────────────────────────────────────────────────────────────

function ClaudeBrowserRow() {
  const { t } = useTranslation();
  const { settings } = useEngineAppSettings();
  const browser = useClaudeBrowser(settings);
  return (
    <RowShell anchor="claudeBrowser" title={t("pages.engines.browser.name")} desc={browser.line}>
      {browser.error && (
        <span
          role="alert"
          className="max-w-48 truncate text-caption-1-regular text-text-error-primary"
          title={browser.error}
        >
          {t("common.error")}: {browser.error}
        </span>
      )}
      <Switch
        size="sm"
        aria-label={t("pages.engines.browser.name")}
        isDisabled={browser.isDisabled}
        isSelected={browser.isOn}
        onChange={(on) => void browser.change(on)}
      />
    </RowShell>
  );
}

// ── Card ────────────────────────────────────────────────────────────────────

export function CliEngineSettingsCard({
  cli,
  onEditOfficial,
}: {
  cli: CliConfigState;
  /** pi/omp official edit: open the models config editor in the auth
   *  section below (their files are never thock-managed). */
  onEditOfficial: () => void;
}) {
  const { engine } = cli;
  return (
    <SettingsCard>
      {engine !== "dsh" && engine !== "local" && <OfficialRow cli={cli} onEdit={onEditOfficial} />}
      {engine !== "dsh" && <PathRow engine={engine} />}
      {engine === "claude" && <ClaudeConnectorsRow />}
      {engine === "claude" && !isWeb && <ClaudeBrowserRow />}
      {engine === "local" ? <ModelsFolderRow /> : <CustomModelsRow engine={engine} />}
    </SettingsCard>
  );
}
