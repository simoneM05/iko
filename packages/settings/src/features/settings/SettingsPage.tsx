import { useEffect, useMemo } from "react";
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
import { openPanelPage } from "@thock/workbench/panel-page";
import { CliHeaderActions } from "./CliHeaderActions";
import { orderByStoredKeys, useCliNavOrder } from "@thock/ipc/cli-nav-order";
import { settingsSearchEntries } from "./settings-search";
import { menuEntryOf, PAGE_ALIASES, PANEL_PAGES, SETTINGS_MENU } from "./menu";
// Side-effect import: registers all builtin sections into settingsRegistry
// (and their page-internal search rows, see ./sections).
import "./sections";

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

  /** The full page of each engine: the usable ones first in the user's own
   *  order, then the ones turned off, then the ones not installed. */
  const enginePages = useMemo<SettingsNavTab[]>(() => {
    const defs = sections.filter((def) => def.key.startsWith("cli:")).sort((a, b) => a.order - b.order);
    const ordered = orderByStoredKeys(defs, cliNavOrder);
    if (engines.length === 0) return ordered.map(tabOf);
    const byId = new Map(engines.map((engine) => [`cli:${engine.id}`, engine]));
    const rank = (def: SettingsSectionDef) => {
      const engine = byId.get(def.key);
      return !engine?.available ? 2 : engine.enabled ? 0 : 1;
    };
    return ordered.sort((a, b) => rank(a) - rank(b)).map(tabOf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections, cliNavOrder, engines, i18n.language]);

  const groups = useMemo<SettingsNavGroup[]>(() => {
    const byKey = new Map(sections.map((def) => [def.key, def]));
    const menu = SETTINGS_MENU.map((entries, index) => ({
      id: `menu-${index}`,
      items: entries.flatMap((entry): SettingsNavItem[] => {
        const tabs = entry.pages.flatMap((page) => {
          const def = byKey.get(page);
          return def ? [tabOf(def)] : [];
        });
        const first = tabs[0];
        if (!first) return [];
        const item = {
          label: t(entry.labelKey),
          icon: entry.icon,
          ...(entry.id === "engines" ? { subpages: enginePages } : {}),
        };
        // A single page is the entry itself: no tab bar.
        if (tabs.length === 1) return [{ ...item, key: first.key }];
        return [{ ...item, key: entry.id, tabs }];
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
  }, [sections, enginePages, t, i18n.language]);

  /** Page names as the search shows them: "General › Notifications". */
  const titles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const group of groups) {
      for (const item of group.items) {
        for (const tab of [...(item.tabs ?? []), ...(item.subpages ?? [])]) map[tab.key] = `${item.label} › ${tab.label}`;
        if (!item.tabs) map[item.key] = item.label;
      }
    }
    return map;
  }, [groups]);

  const rawPage = searchParams.get("page") ?? "general";
  // Skills and MCP left the settings: their old address closes them and asks
  // the left panel for the page.
  const panelPage = PANEL_PAGES.find((id) => id === rawPage);
  const panelEngine = searchParams.get("engine");
  useEffect(() => {
    if (!panelPage) return;
    navigate("/", { replace: true });
    openPanelPage(panelPage, panelEngine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelPage, panelEngine]);
  if (panelPage) return null;

  // Unknown pages fall back to General.
  const wanted = PAGE_ALIASES[rawPage] ?? rawPage;
  const page = sections.some((def) => def.key === wanted) ? wanted : "general";
  return (
    <SettingsShell
      // A new link remounts the shell on its page.
      key={rawPage}
      onClose={() => navigate("/")}
      defaultPage={page}
      ariaLabel={t("settings.title")}
      groups={groups}
      titles={titles}
      renderPage={renderPage}
      renderHeaderActions={renderHeaderActions}
      searchEntries={settingsSearchEntries()}
    />
  );
}

const tabOf = (def: SettingsSectionDef): SettingsNavTab => ({
  key: def.key,
  label: def.label(),
  icon: def.icon,
});
