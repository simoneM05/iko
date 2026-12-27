import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModelOption } from "../../../components/application/ai-chat/cli-menu";
import type { ChannelOption } from "../../../components/application/ai-chat/engine-model-panel";
import { ipc, type CliConfig, type EngineCatalog, type EngineInfo } from "@thock/ipc";
import {
  CLI_CONFIG_CHANGED_EVENT,
  isPseudoProvider,
  providerEntries,
  providerFamilyModels,
  providerModel,
  PSEUDO_LOCAL,
  type EngineId,
} from "@thock/workbench/features/settings/providers";

// Stable fallbacks: a fresh `{}` per render would re-run every effect and
// memo keyed on `catalogs`/`pending` below.

/** Probe identity: an engine whose availability flips (CLI installed or
 *  removed) is worth one fresh probe. */
const probeKey = (engine: EngineInfo) => `${engine.id}:${engine.available ? 1 : 0}`;

/** What the composer's model picker consumes from [`useEngineModels`]. */
export interface EngineModelsState {
  catalogs: Record<string, EngineCatalog>;
  modelsByEngine: Record<string, ModelOption[]>;
  channelsByEngine: Record<string, ChannelOption[]>;
  refresh: () => Promise<void>;
  /** The user opened the picker: ask the CLIs that wait for it, once. */
  pickerOpened: () => void;
  pendingEngines: Record<string, true>;
}

/** Provider configs and per-engine model catalogs feeding the CLI menu's
 * per-engine model flyouts, plus the pin effect that repairs unset or stale
 * stored model picks. */

/** Raw record of a channel. `channelId` empty → engine `section.current`. */
function channelRaw(
  engineId: string,
  cliConfig: CliConfig | null,
  channelId?: string,
): unknown {
  const section = cliConfig?.[engineId as EngineId];
  const id = (channelId || section?.current || "").trim();
  if (!id || isPseudoProvider(id)) return undefined;
  return section?.providers?.[id];
}

function configuredModel(
  engineId: string,
  cliConfig: CliConfig | null,
  channelId?: string,
): string {
  const raw = channelRaw(engineId, cliConfig, channelId);
  return raw ? providerModel(engineId as EngineId, raw).trim() : "";
}

/** Catalog ids can be `provider/model` composites (DSH's session/modelCatalog
 *  flattens to them) while the channel's configured model is stored bare —
 *  the same model then listed twice: once raw, once catalogued. Resolve a
 *  bare id to its unique composite catalog entry so the two collapse into
 *  one row. */
function resolveCompositeId(id: string, catalogIds: string[]): string {
  if (!id || id.includes("/") || catalogIds.includes(id)) return id;
  const matches = catalogIds.filter((cid) => cid.endsWith(`/${id}`));
  return matches.length === 1 ? matches[0] : id;
}

export function useEngineModels(
  engines: EngineInfo[],
  models: Record<string, string>,
  pinModels: (updates: Record<string, string>, persist?: boolean) => Promise<void>,
  /** Session-resolved channel per engine; falls back to `section.current`. */
  providers: Record<string, string> = {},
): EngineModelsState {
  const { t } = useTranslation();
  const [cliConfig, setCliConfig] = useState<CliConfig | null>(null);
  // One catalog shared by every workspace: the backend answers from the
  // local CLIs.
  const [catalogs, setCatalogs] = useState<Record<string, EngineCatalog>>({});
  // Engine-level custom models (Settings → CLI → Custom models): user-added ids
  // merged into the picker next to the CLI's catalog.
  const [customModels, setCustomModels] = useState<Record<string, string[]>>({});
  // Engines whose catalog probe is still in flight: the picker shows whatever
  // it already knows (usually just the configured model) until it lands, so
  // the panel needs to say "still loading" instead of looking truncated.
  const [pending, setPending] = useState<Record<string, true>>({});
  // Probes already dispatched — see the probe effect.
  const probed = useRef(new Set<string>());

  // Provider configs feed the model picker's per-engine model lists.
  useEffect(() => {
    ipc.getCliConfig().then(setCliConfig).catch(() => {});
  }, []);
  const applyCatalog = useCallback(
    (engineId: string, list: EngineCatalog) =>
      setCatalogs((prev) => ({ ...prev, [engineId]: list })),
    [],
  );
  // Live pending flags: the picker shows what it already
  // knows (usually just the configured model) until a probe lands, so the panel
  // says "still loading" instead of looking truncated. Both directions go
  // through here so a probe's start and settle can never disagree (a set flag
  // replaced rather than merged would outlive its probe).
  const markPending = useCallback(
    (engineId: string, running: boolean) =>
      setPending((prev) => {
        if (running === (engineId in prev)) return prev;
        const next = { ...prev };
        if (running) next[engineId] = true;
        else delete next[engineId];
        return next;
      }),
    [],
  );
  // Model catalogs for every engine (pi/omp probe their CLI; others return
  // empty and fall back to provider-config models below). The CLI menu's
  // per-engine model flyouts all read from this map.
  const probeCatalog = useCallback(
    (engineId: string) => {
      markPending(engineId, true);
      return ipc
        .listEngineModels(engineId)
        .then((list) => applyCatalog(engineId, list))
        .catch(() => {})
        .finally(() => markPending(engineId, false));
    },
    [applyCatalog, markPending],
  );
  useEffect(() => {
    // One probe per engine (per availability state). A probe
    // that resolves without a catalog — a down DSH host, for instance —
    // must not be re-dispatched by a re-render: with `pending` in the deps
    // the flag leaving the map re-ran this effect and refired the probe, so
    // a dead host got one `session/modelCatalog` call per render (~200/s).
    // Retrying is explicit (`refresh`) or follows an availability flip.
    //
    // Disabled (Settings → CLI management) means the engine must not be launched at all:
    // every consumer of these catalogs (the picker, the plugin agent catalog)
    // already hides disabled engines, and the probe itself runs the CLI
    // (`opencode models`, `mcode acp`), so probing one would spawn a process
    // the user turned off. Re-enabling flips `enabled` and the effect picks
    // the engine up — it was never added to `probed`.
    engines
      .filter(
        (engine) =>
          engine.enabled &&
          !(engine.id in catalogs) &&
          !probed.current.has(probeKey(engine)),
      )
      .forEach((engine) => {
        probed.current.add(probeKey(engine));
        probeCatalog(engine.id);
      });
  }, [engines, catalogs, probeCatalog]);

  // Per-engine model lists for the CLI menu flyouts: the backend catalog
  // plus the session (or engine-default) channel's configured model — spawn
  // injects that channel's env, including claude; native files stay official.
  const modelsByEngine = useMemo(() => {
    const result: Record<string, ModelOption[]> = {};
    for (const engine of engines) {
      const catalog = catalogs[engine.id]?.models ?? [];
      const catalogIds = catalog.map((m) => m.id);
      const configured = resolveCompositeId(
        configuredModel(engine.id, cliConfig, providers[engine.id]),
        catalogIds,
      );
      const families = providerFamilyModels(
        engine.id,
        channelRaw(engine.id, cliConfig, providers[engine.id]),
      );
      const providerModels = configured ? [configured] : [];
      const current = resolveCompositeId(models[engine.id]?.trim() ?? "", catalogIds);
      // Channel model leads (it is what the CLI would run unprompted), the
      // backend catalog follows, then engine-level custom models, and the
      // current-override append last so the selection never vanishes.
      const known = [
        ...new Set([
          ...providerModels,
          ...catalog.map((m) => m.id),
          ...(customModels[engine.id] ?? []),
          ...(current ? [current] : []),
        ]),
      ];
      const byId = new Map(catalog.map((m) => [m.id, m]));
      result[engine.id] = known.map((m) => {
        const entry = byId.get(m);
        // The CLI's alias rows (Default/Opus/…) describe the CLI's OWN
        // settings — the official channel's. Under another channel the alias
        // runs that channel's mapped id (spawn injects its env), so the row
        // has to name it; without this the list kept showing the official
        // mapping after a channel switch.
        const mapped = families[m];
        return {
          id: m,
          label: mapped ?? (entry?.name || m),
          // Channel/override ids keep the "provider/model" shape, so the
          // prefix stands in when the catalog doesn't name the provider.
          provider: entry?.provider ?? (m.includes("/") ? m.slice(0, m.indexOf("/")) : undefined),
        };
      });
    }
    return result;
  }, [engines, cliConfig, catalogs, models, customModels, providers]);
  // Selectable ids WITHOUT the current-override append: what the channel,
  // the backend catalog, and the custom model list can actually serve.
  const knownIdsByEngine = useMemo(() => {
    const result: Record<string, Set<string>> = {};
    for (const engine of engines) {
      // Pin/invalidation follows the engine default, not the session channel —
      // opening a session on another channel must not rewrite defaultModels.
      const configured = configuredModel(engine.id, cliConfig);
      const ids = new Set((catalogs[engine.id]?.models ?? []).map((m) => m.id));
      // Custom ids stay selectable past the authoritative-catalog reset.
      if (configured) ids.add(configured);
      for (const id of customModels[engine.id] ?? []) ids.add(id);
      result[engine.id] = ids;
    }
    return result;
  }, [engines, cliConfig, catalogs, customModels]);
  // Official + custom channels for the flyout. Skip the list when the engine
  // has no in-app channels — a lone "Official config" row is noise.
  const channelsByEngine = useMemo(() => {
    const result: Record<string, ChannelOption[]> = {};
    const official: ChannelOption = {
      id: PSEUDO_LOCAL,
      label: t("settings.cliOfficial"),
    };
    for (const engine of engines) {
      const customs = providerEntries(
        engine.id as EngineId,
        cliConfig?.[engine.id as EngineId],
      ).map((entry) => ({ id: entry.id, label: entry.name }));
      result[engine.id] = customs.length > 0 ? [official, ...customs] : [];
    }
    return result;
  }, [engines, cliConfig, t]);
  // No "default" pseudo entry: an unset selection would hide which model
  // actually runs. Pin it to the first entry — the CLI's effective default.
  // An authoritative catalog also invalidates stale stored picks (leftovers
  // from older, broader catalogs) that the CLI's model flag cannot resolve.
  // All engines' pins are computed first and written in ONE store action:
  useEffect(() => {
    const updates: Record<string, string> = {};
    for (const engine of engines) {
      const stored = models[engine.id]?.trim();
      const fallback =
        configuredModel(engine.id, cliConfig) ||
        catalogs[engine.id]?.models[0]?.id ||
        customModels[engine.id]?.[0];
      if (!fallback) continue;
      if (!stored) {
        updates[engine.id] = fallback;
        continue;
      }
      const catalog = catalogs[engine.id];
      if (
        catalog?.authoritative &&
        catalog.models.length > 0 &&
        !knownIdsByEngine[engine.id]?.has(stored)
      ) {
        updates[engine.id] = fallback;
      }
    }
    if (Object.keys(updates).length > 0) void pinModels(updates);
  }, [engines, models, cliConfig, catalogs, customModels, knownIdsByEngine, pinModels]);

  // Re-read one catalog from its CLI. A failed probe keeps the stale catalog
  // rather than blanking the flyout.
  const askCatalog = useCallback(
    (engineId: string) => {
      markPending(engineId, true);
      return ipc
        .listEngineModels(engineId, true)
        .then((list) => applyCatalog(engineId, list))
        .catch(() => {})
        .finally(() => markPending(engineId, false));
    },
    [applyCatalog, markPending],
  );
  // The settings CLI page mutates provider config, custom models and the
  // local engine's models folder outside this tree; refetch so the picker
  // tracks them immediately. The local catalog is that folder's content, so
  // another folder means reading it again; the first read is not a change.
  const modelsDir = useRef<string | null>();
  useEffect(() => {
    const reload = () => {
      ipc.getCliConfig().then(setCliConfig).catch(() => {});
      ipc
        .getAppSettings()
        .then((s) => {
          setCustomModels(s.customModels ?? {});
          const dir = s.localModelsDir ?? null;
          const changed = modelsDir.current !== undefined && modelsDir.current !== dir;
          modelsDir.current = dir;
          if (!changed) return;
          // The old folder's models are not there any more, whatever comes back.
          setCatalogs(({ local: _old, ...rest }) => rest);
          void askCatalog("local");
        })
        .catch(() => {});
    };
    reload();
    window.addEventListener(CLI_CONFIG_CHANGED_EVENT, reload);
    return () => window.removeEventListener(CLI_CONFIG_CHANGED_EVENT, reload);
  }, [askCatalog]);

  // Claude and Grok list every version only when asked, and asking may use the
  // network: it waits for the user to open the picker, never for a mount.
  // State, not a direct call: the picker may open before the first catalog
  // that says `askOnOpen` has landed.
  const [opened, setOpened] = useState(false);
  const pickerOpened = useCallback(() => setOpened(true), []);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!opened) return;
    for (const engine of engines) {
      if (!engine.enabled || !engine.available) continue;
      if (!catalogs[engine.id]?.askOnOpen || asked.current.has(engine.id)) continue;
      asked.current.add(engine.id);
      void askCatalog(engine.id);
    }
  }, [opened, engines, catalogs, askCatalog]);

  // Manual refresh from the flyout: re-read provider configs and re-probe the
  // catalogs. The probe effect skips engines already probed, so settings edits
  // otherwise only land after an app restart.
  const refresh = useCallback(async () => {
    await ipc.getCliConfig().then(setCliConfig).catch(() => {});
    // Disabled engines stay out of the refresh too — same reason as the probe
    // effect: the request spawns the CLI, and disabled engines are hidden
    // from everything the flyout shows. All probes go out at once.
    await Promise.all(
      engines
        .filter((e) => e.enabled)
        .map((engine) => askCatalog(engine.id)),
    );
  }, [engines, askCatalog]);

  return {
    catalogs,
    modelsByEngine,
    channelsByEngine,
    refresh,
    pickerOpened,
    pendingEngines: pending,
  };
}
