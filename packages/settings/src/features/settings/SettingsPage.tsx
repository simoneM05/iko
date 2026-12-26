import { useMemo } from "react";
import LayoutGrid from "@thock/ui/icons/layout-grid";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  SettingsShell,
  type SettingsNavGroup,
  type SettingsNavItem,
} from "../../components/application/settings/settings-shell";
import type { SettingsNavTab } from "../../components/application/settings/settings-tabs";
import { settingsRegistry, useRegistry, type SettingsSectionDef } from "@thock/ipc/registry";
import { useChatStore } from "@thock/chat/features/chat/store";
import { ENGINE_IDS, type EngineId } from "@thock/workbench/features/settings/providers";
import { CliHeaderActions } from "./CliHeaderActions";
import {
  orderByStoredKeys,
  useCliNavOrder,
  writeCliNavOrder,
} from "@thock/ipc/cli-nav-order";
import { settingsSearchEntries } from "./settings-search";
import { menuEntryOf, PAGE_ALIASES, SETTINGS_MENU } from "./menu";
// Side-effect import: registers all builtin sections into settingsRegistry
// (and their page-internal search rows, see ./sections).
import "./sections";

/** One-line page descriptions under the title, only for pages that carry no
 *  intro of their own (the others open with their own description line). */
const PAGE_DESCRIPTION_KEYS: Record<string, string> = {
  usage: "usage.pageDesc",
};

const renderPage = (key: string) => {
  const Page = settingsRegistry.get(key)?.component;
  // Keyed: two pages may share a component, and a page never inherits the
  // state of the one before.
  return Page ? <Page key={key} /> : null;
};
/** Engine pages get the docs/version/update cluster next to the title. */
const renderHeaderActions = (key: string) => {
  if (!key.startsWith("cli:")) return null;
  const engine = key.slice("cli:".length);
  if (!(ENGINE_IDS as readonly string[]).includes(engine)) return null;
  return <CliHeaderActions engine={engine as EngineId} />;
};
/** The MCP page has its engines and its search on the title row. */
const ownHeader = (key: string) => key === "mcp";

/**
 * Settings route: fullscreen settings shell. ChatPage itself is mounted once
 * by App on every route, so opening and closing settings never rebuilds
 * the chat tree.
 *
 * Pages come from settingsRegistry (./sections), the menu from ./menu.
 */
export default function SettingsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const sections = useRegistry(settingsRegistry);
  const cliNavOrder = useCliNavOrder();
  /** Engine states; the chat store refreshes them on every CLI config change.
   *  An empty list (probe still running or failed) means "unknown": no engine
   *  is grayed then. */
  const engines = useChatStore((s) => s.engines);

  /** Engine tabs: the usable ones first in the user's own order, then the
   *  ones turned off, then the ones not installed. */
  const engineTabs = useMemo<SettingsNavTab[]>(() => {
    const defs = sections.filter((def) => def.key.startsWith("cli:")).sort((a, b) => a.order - b.order);
    const ordered = orderByStoredKeys(defs, cliNavOrder);
    if (engines.length === 0) return ordered.map(tabOf);
    const byId = new Map(engines.map((engine) => [`cli:${engine.id}`, engine]));
    const rank = (def: SettingsSectionDef) => {
      const engine = byId.get(def.key);
      return !engine?.available ? 2 : engine.enabled ? 0 : 1;
    };
    return [0, 1, 2].flatMap((wanted) =>
      ordered.flatMap((def) =>
        rank(def) !== wanted
          ? []
          : [
              wanted === 0
                ? tabOf(def)
                : {
                    ...tabOf(def),
                    disabled: true,
                    hint: t(wanted === 1 ? "settings.cliDisabledGroup" : "settings.cliNotInstalledGroup"),
                  },
            ],
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections, cliNavOrder, engines, t, i18n.language]);

  const groups = useMemo<SettingsNavGroup[]>(() => {
    const byKey = new Map(sections.map((def) => [def.key, def]));
    const menu = SETTINGS_MENU.map((entries, index) => ({
      id: `menu-${index}`,
      items: entries.flatMap((entry): SettingsNavItem[] => {
        const tabs =
          entry.id === "engines"
            ? engineTabs
            : entry.pages.flatMap((page) => {
                const def = byKey.get(page);
                return def ? [tabOf(def)] : [];
              });
        const first = tabs[0];
        if (!first) return [];
        const item = { label: t(entry.labelKey), icon: entry.icon };
        // A single page is the entry itself: no tab bar.
        if (tabs.length === 1) return [{ ...item, key: first.key }];
        return [
          {
            ...item,
            key: entry.id,
            tabs,
            ...(entry.id === "engines" ? { onReorderTabs: writeCliNavOrder } : {}),
          },
        ];
      }),
    }));
    // A page registered by nobody's entry still shows, after the known ones.
    const known = new Set(SETTINGS_MENU.flat().map((entry) => entry.id));
    const others = sections
      .filter((def) => !known.has(menuEntryOf(def.key)))
      .sort((a, b) => a.order - b.order)
      .map((def) => ({ key: def.key, label: def.label(), icon: def.icon ?? LayoutGrid }));
    return others.length > 0 ? [...menu, { id: "others", items: others }] : menu;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections, engineTabs, t, i18n.language]);

  /** Page names as the search shows them: "General › Notifications". */
  const titles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const group of groups) {
      for (const item of group.items) {
        for (const tab of item.tabs ?? []) map[tab.key] = `${item.label} › ${tab.label}`;
        if (!item.tabs) map[item.key] = item.label;
      }
    }
    return map;
  }, [groups]);

  const descriptions = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [key, labelKey] of Object.entries(PAGE_DESCRIPTION_KEYS)) {
      map[key] = t(labelKey);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, i18n.language]);

  // `?page=cliConfig` and `?page=engines` name no engine: the first one opens.
  // Unknown pages fall back to General.
  const rawPage = searchParams.get("page") ?? "general";
  const wanted =
    rawPage === "cliConfig" || rawPage === "engines"
      ? (engineTabs[0]?.key ?? "general")
      : (PAGE_ALIASES[rawPage] ?? rawPage);
  const page = sections.some((def) => def.key === wanted) ? wanted : "general";
  return (
    <SettingsShell
      // A new link remounts the shell on its page; keyed by the link and not
      // by the page it resolves to, because the first engine may change when
      // the engine probe lands and that must not move the page under the user.
      key={rawPage}
      onClose={() => navigate("/")}
      defaultPage={page}
      ariaLabel={t("settings.title")}
      groups={groups}
      titles={titles}
      renderPage={renderPage}
      renderHeaderActions={renderHeaderActions}
      ownHeader={ownHeader}
      descriptions={descriptions}
      searchEntries={settingsSearchEntries()}
    />
  );
}

const tabOf = (def: SettingsSectionDef): SettingsNavTab => ({
  key: def.key,
  label: def.label(),
  icon: def.icon,
});
