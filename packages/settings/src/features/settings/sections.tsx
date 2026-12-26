import { lazy, Suspense, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import i18n from "@thock/i18n";
import type { SettingsNavItem } from "../../components/application/settings/settings-shell";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { settingsRegistry } from "@thock/ipc/registry";
import { isWeb } from "@thock/ipc/transport";
import { GeneralAppSection } from "./GeneralAppSection";
import { ChatWritingSection } from "./ChatWritingSection";
import { AgentsWorkSection } from "./AgentsWorkSection";
import { NotificationsSection } from "./NotificationsSection";
import { AppearanceAppSection } from "./AppearanceAppSection";
import { AppearanceChatSection } from "./AppearanceChatSection";
import { AppearanceComposerSection } from "./AppearanceComposerSection";
import { McpServerSection } from "./McpServerSection";
import { CompanionSection } from "./CompanionSection";
import { ProxySection } from "./ProxySection";
import { WorkspacesSection } from "./WorkspacesSection";
import { GrantedRootsSection } from "./GrantedRootsSection";
import { ArchivedSessionsSection } from "./ArchivedSessionsSection";
import { BotsPane } from "./agents-prompts/BotsPane";
import { PromptsPane } from "./agents-prompts/PromptsPane";
import { CliConfigSection } from "./CliConfigSection";
import { EnginesSection } from "./EnginesSection";
import { AboutSection } from "./AboutSection";
import { PerformanceDiagnosticsSection } from "./PerformanceDiagnostics";
import { WebAccessSection } from "./WebAccessSection";
import { UsageSection } from "./UsageSection";
import { ShortcutsSection } from "../shortcuts/ShortcutsSection";
import { ENGINE_IDS, type EngineId } from "@thock/workbench/features/settings/providers";
import { menuEntryOf } from "./menu";
import { builtinSearchEntries } from "./builtin-search";
import { registerSettingsSearchEntries } from "./settings-search";

/**
 * Builtin settings pages, registered through the settings registry under the
 * menu entry that holds them (./menu). Every page keeps its own key, so
 * `?page=` links and the search index name it directly. Module-scope side
 * effect, imported once by SettingsPage; the registry's upsert semantics make
 * HMR re-runs harmless.
 */

/** Mark of one engine in the search, on the same 16px box as every other icon. The
 *  monochrome marks follow the text colour; image and gradient ones carry
 *  their own. */
const engineNavIcon = (engine: EngineId): SettingsNavItem["icon"] => {
  const EngineNavIcon = ({ className }: { className?: string }) => (
    <EngineIcon engine={engine} size={16} className={className} />
  );
  return EngineNavIcon;
};

/**
 * Capability pages (Skills / MCP) load lazily: opening ordinary settings must
 * not scan skill directories, touch the network or read MCP config files.
 * The fallback is a quiet line — the settings shell already shows the title.
 */
function lazySection(
  loader: () => Promise<{ default: ComponentType }>,
): ComponentType {
  const Lazy = lazy(loader);
  return function LazySettingsSection() {
    const { t } = useTranslation();
    return (
      <Suspense
        fallback={
          <p className="py-8 text-body-2-regular text-text-tertiary">
            {t("common.loading")}
          </p>
        }
      >
        <Lazy />
      </Suspense>
    );
  };
}

const LazySkillsSection = lazySection(() =>
  import("@thock/agents/features/skills/SkillsSection").then((module) => ({
    default: module.SkillsSection,
  })),
);
const LazyMcpSection = lazySection(() =>
  import("@thock/mcp/features/mcp/McpSection").then((module) => ({
    default: module.McpSection,
  })),
);

interface PageDef {
  key: string;
  label: () => string;
  component: ComponentType;
  icon?: SettingsNavItem["icon"];
}

/** Every page, by its `?page=` key. Which menu entry holds it, and in which
 *  order, is in ./menu. */
const PAGES: PageDef[] = [
  { key: "general", label: () => i18n.t("prefs.tabs.app"), component: GeneralAppSection },
  { key: "chat", label: () => i18n.t("prefs.tabs.chat"), component: ChatWritingSection },
  { key: "work", label: () => i18n.t("prefs.tabs.work"), component: AgentsWorkSection },
  { key: "notifications", label: () => i18n.t("prefs.tabs.notifications"), component: NotificationsSection },
  { key: "appearance", label: () => i18n.t("prefs.tabs.app"), component: AppearanceAppSection },
  { key: "appearanceChat", label: () => i18n.t("prefs.tabs.look"), component: AppearanceChatSection },
  { key: "appearanceComposer", label: () => i18n.t("prefs.tabs.composer"), component: AppearanceComposerSection },
  { key: "companion", label: () => i18n.t("prefs.menu.companion"), component: CompanionSection },
  { key: "usage", label: () => i18n.t("prefs.menu.usage"), component: UsageSection },
  { key: "engines", label: () => i18n.t("prefs.menu.engines"), component: EnginesSection },
  { key: "agents", label: () => i18n.t("settings.agents"), component: BotsPane },
  { key: "prompts", label: () => i18n.t("settings.prompts"), component: PromptsPane },
  { key: "skills", label: () => i18n.t("settings.skills"), component: LazySkillsSection },
  { key: "mcp", label: () => i18n.t("settings.mcp"), component: LazyMcpSection },
  { key: "workspaces", label: () => i18n.t("settings.workspaces"), component: WorkspacesSection },
  { key: "archivedSessions", label: () => i18n.t("prefs.tabs.archive"), component: ArchivedSessionsSection },
  // The web bridge never routes the grant commands.
  ...(isWeb
    ? []
    : [{ key: "grantedRoots", label: () => i18n.t("settings.grantedRoots"), component: GrantedRootsSection }]),
  { key: "shortcuts", label: () => i18n.t("shortcuts.sectionTitle"), component: ShortcutsSection },
  { key: "webAccess", label: () => i18n.t("settings.webAccess"), component: WebAccessSection },
  { key: "mcpServer", label: () => i18n.t("prefs.tabs.mcpServer"), component: McpServerSection },
  { key: "proxy", label: () => i18n.t("prefs.tabs.proxy"), component: ProxySection },
  { key: "about", label: () => i18n.t("prefs.tabs.version"), component: AboutSection },
  { key: "diagnostics", label: () => i18n.t("prefs.tabs.diagnostics"), component: PerformanceDiagnosticsSection },
  ...ENGINE_IDS.map((engine) => ({
    key: `cli:${engine}`,
    label: () => CLI_DISPLAY_NAMES[engine],
    icon: engineNavIcon(engine),
    component: () => <CliConfigSection engine={engine} />,
  })),
];

PAGES.forEach((page, order) => {
  settingsRegistry.register({
    id: page.key,
    key: page.key,
    label: page.label,
    icon: page.icon,
    group: menuEntryOf(page.key),
    order,
    component: page.component,
  });
});
// Page-internal search row index (settings-search.ts): registered with the
// pages; which pages are covered is visible in builtin-search.ts.
registerSettingsSearchEntries(builtinSearchEntries);
