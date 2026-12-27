/** What an engine keeps in AppSettings: where the CLI is and the models added
 *  by hand, as forms, and the folder of the models that run here. In a dialog on the engine's own page, inside the
 *  open card on the Engines page. */
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import X from "@thock/ui/icons/x";
import { FIELD, PILL, PILL_PRIMARY } from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { cn } from "@thock/ui/shadcn/utils";
import { ipc, type AppSettings, type ClaudeBrowserLink } from "@thock/ipc";
import { errorText } from "@thock/ipc/errors";
import { pickDirectory, pickFile } from "@thock/ipc/platform";
import { notifyCliConfigChanged, type EngineId } from "@thock/workbench/features/settings/providers";

/** AppSettings path per engine: the program, for Codex its config folder (dsh
 *  has its own picker in DshConnectionCard, next to the host it works with). */
const PATH_FIELDS = {
  claude: "claudeBin",
  kimi: "kimiBin",
  grok: "grokBin",
  codex: "codexHome",
  pi: "piBin",
  omp: "ompBin",
  dsh: "dshBin",
  agy: "agyBin",
  opencode: "opencodeBin",
  qoder: "qoderBin",
  "qoder-cn": "qoderCnBin",
  minimax: "minimaxBin",
  codebuddy: "codebuddyBin",
  local: "localBin",
} as const satisfies Record<EngineId, keyof AppSettings>;

type Save = (patch: Partial<AppSettings>) => Promise<string | null>;

/** Patches go onto a fresh read, never onto a stale copy. */
export function useEngineAppSettings(): { settings: AppSettings | null; save: Save } {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  useEffect(() => {
    void ipc.getAppSettings().then(setSettings).catch(() => {});
  }, []);
  /** Returns the error message or null. */
  const save = useCallback<Save>(async (patch) => {
    try {
      const latest = await ipc.getAppSettings();
      const next = { ...latest, ...patch };
      await ipc.updateAppSettings(next);
      setSettings(next);
      return null;
    } catch (e) {
      return errorText(e);
    }
  }, []);
  return { settings, save };
}

/** The user's own browser in Claude chats: the switch and the line under it,
 *  which says what is missing after it was turned on. */
export function useClaudeBrowser(settings: AppSettings | null) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [link, setLink] = useState<ClaudeBrowserLink>("unknown");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isOn = chosen ?? settings?.claudeBrowser ?? false;

  const change = async (on: boolean) => {
    setError(null);
    setBusy(true);
    try {
      setLink(await ipc.setClaudeBrowser(on));
      setChosen(on);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const line = isOn && link !== "unknown" ? t(`pages.engines.browser.${link}`) : t("pages.engines.browser.about");
  return { isOn, line, error, isDisabled: !settings || busy, change };
}

export const pathOf = (settings: AppSettings | null, engine: EngineId): string | null =>
  settings?.[PATH_FIELDS[engine]] || null;

export function pathTexts(t: (key: string, options?: Record<string, unknown>) => string, engine: EngineId) {
  const name = CLI_DISPLAY_NAMES[engine];
  if (engine === "local") {
    return { title: t("pages.engines.local.program"), about: t("pages.engines.local.programAbout"), unset: t("settings.cliCustomPathUnset"), choose: t("settings.cliCustomPathChoose") };
  }
  return engine === "codex"
    ? { title: t("settings.cliCustomHome", { name }), about: t("settings.cliCustomHomeDesc"), unset: t("settings.cliCustomHomeUnset"), choose: t("settings.cliCustomHomeChoose") }
    : { title: t("settings.cliCustomPath", { name }), about: t("settings.cliCustomPathDesc"), unset: t("settings.cliCustomPathUnset"), choose: t("settings.cliCustomPathChoose") };
}

/** The folder with the models of the local engine: chosen, it is saved at once. */
export function useModelsFolder(settings: AppSettings | null, save: Save) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const folder = settings?.localModelsDir || null;

  const choose = async () => {
    setError(null);
    setBusy(true);
    try {
      const path = await pickDirectory(t("pages.engines.local.folderChoose"));
      if (!path || path === folder) return;
      const failed = await save({ localModelsDir: path });
      if (failed) return setError(failed);
      // The model picker of the chat reads the new folder.
      notifyCliConfigChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return {
    title: t("pages.engines.local.folder"),
    /** Empty until the settings are read: the row must not ask for a folder that is there. */
    line: settings ? folder ?? t("pages.engines.local.folderChoose") : "",
    ready: settings !== null && !busy,
    error,
    choose: () => void choose(),
  };
}

interface FormProps {
  engine: EngineId;
  settings: AppSettings;
  save: Save;
  /** Saved, or given up. */
  onDone: () => void;
}

const ErrorLine = ({ children }: { children: string }) =>
  children ? <p role="alert" className="mt-2 text-small wrap-anywhere text-text-error-primary">{children}</p> : null;

export function PathForm({ engine, settings, save, onDone }: FormProps) {
  const { t } = useTranslation();
  const text = pathTexts(t, engine);
  const current = pathOf(settings, engine);
  const [draft, setDraft] = useState(current ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const wanted = draft.trim();

  const commit = async (value: string | null) => {
    setSaving(true);
    const failed = await save({ [PATH_FIELDS[engine]]: value });
    setSaving(false);
    if (failed) return setError(failed);
    // Whether the engine is there may have changed with it.
    notifyCliConfigChanged();
    onDone();
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (wanted && wanted !== (current ?? "")) void commit(wanted);
      }}
    >
      <div className="flex items-center gap-2">
        <input className={cn(FIELD, "min-w-0 flex-1")} aria-label={text.title} placeholder={text.unset} spellCheck={false} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button
          type="button"
          className={PILL}
          onClick={() => void (engine === "codex" ? pickDirectory(text.title) : pickFile(text.title, [])).then((path) => { if (path) setDraft(path); })}
        >
          {text.choose}
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
      <div className="mt-5 flex justify-end gap-2">
        {current ? <button type="button" className={PILL} disabled={saving} onClick={() => void commit(null)}>{t("settings.cliCustomPathClear")}</button> : null}
        <button type="button" className={PILL} onClick={onDone}>{t("common.cancel")}</button>
        <button type="submit" className={cn(PILL, PILL_PRIMARY)} disabled={saving || !wanted || wanted === (current ?? "")}>{t("common.confirm")}</button>
      </div>
    </form>
  );
}

export function ModelsForm({ engine, settings, save, onDone }: FormProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(settings.customModels?.[engine] ?? []);
  const [newModel, setNewModel] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const add = () => {
    const id = newModel.trim();
    if (!id) return;
    if (draft.includes(id)) return setError(t("settings.cliCustomModelsDup"));
    setError("");
    setDraft((list) => [...list, id]);
    setNewModel("");
  };

  const commit = async () => {
    setSaving(true);
    const latest = await ipc.getAppSettings().catch(() => settings);
    const failed = await save({ customModels: { ...(latest.customModels ?? {}), [engine]: draft } });
    setSaving(false);
    if (failed) return setError(failed);
    // The model picker of the chat reads them again.
    notifyCliConfigChanged();
    onDone();
  };

  return (
    <div>
      {draft.length === 0 ? <p className="mb-2 text-small text-foreground/70">{t("settings.cliCustomModelsEmpty")}</p> : null}
      <ul className="flex flex-col gap-1.5">
        {draft.map((model) => (
          <li key={model} className="flex h-10 items-center gap-2 rounded-xl bg-foreground/7 pr-1.5 pl-3.5">
            <span className="min-w-0 flex-1 truncate font-mono text-small">{model}</span>
            <button
              type="button"
              aria-label={`${t("settings.cliDelete")} ${model}`}
              className="grid size-7 cursor-pointer place-items-center rounded-full outline-none hover:bg-foreground/10 focus-visible:ring-[3px] focus-visible:ring-ring/50"
              onClick={() => setDraft((list) => list.filter((entry) => entry !== model))}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-1.5 flex items-center gap-2">
        <input
          className={cn(FIELD, "min-w-0 flex-1")}
          aria-label={t("settings.cliCustomModelsAdd")}
          placeholder={t("settings.cliCustomModelsPlaceholder")}
          spellCheck={false}
          value={newModel}
          onChange={(event) => {
            setNewModel(event.target.value);
            setError("");
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            add();
          }}
        />
        <button type="button" className={PILL} onClick={add} disabled={!newModel.trim()}>{t("settings.cliCustomModelsAdd")}</button>
      </div>
      <ErrorLine>{error}</ErrorLine>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={PILL} onClick={onDone}>{t("common.cancel")}</button>
        <button type="button" className={cn(PILL, PILL_PRIMARY)} disabled={saving} onClick={() => void commit()}>{t("common.confirm")}</button>
      </div>
    </div>
  );
}
