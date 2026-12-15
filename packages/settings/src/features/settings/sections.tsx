import { lazy, Suspense, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import Settings from "lucide-react/dist/esm/icons/settings";
import PawPrint from "lucide-react/dist/esm/icons/paw-print";
import Keyboard from "lucide-react/dist/esm/icons/keyboard";
import Globe from "lucide-react/dist/esm/icons/globe";
import FolderSymlink from "lucide-react/dist/esm/icons/folder-symlink";
import Archive from "lucide-react/dist/esm/icons/archive";
import Info from "lucide-react/dist/esm/icons/info";
import Activity from "lucide-react/dist/esm/icons/activity";
import Bot from "lucide-react/dist/esm/icons/bot";
import FileText from "lucide-react/dist/esm/icons/file-text";
import Smartphone from "lucide-react/dist/esm/icons/smartphone";
import Sparkles from "lucide-react/dist/esm/icons/sparkles";
import Plug from "lucide-react/dist/esm/icons/plug";
import Cable from "lucide-react/dist/esm/icons/cable";
import Receipt from "lucide-react/dist/esm/icons/receipt";
// Computer-control entry: hidden for now, uncomment to restore.
import i18n from "@thock/i18n";
import type { SettingsNavItem } from "../../components/application/settings/settings-shell";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { settingsRegistry } from "@thock/ipc/registry";
import { cx } from "@thock/ui/utils/cx";
import { GeneralSection } from "./GeneralSection";
import { McpServerSection } from "./McpServerSection";
import { PetSection } from "./PetSection";
import { ProxySection } from "./ProxySection";
import { WorkspacesSection } from "./WorkspacesSection";
import { ArchivedSessionsSection } from "./ArchivedSessionsSection";
import { BotsPane } from "./agents-prompts/BotsPane";
import { PromptsPane } from "./agents-prompts/PromptsPane";
import { CliConfigSection } from "./CliConfigSection";
import { AboutSection } from "./AboutSection";
import { PerformanceDiagnosticsSection } from "./PerformanceDiagnostics";
import { WebAccessSection } from "./WebAccessSection";
import { UsageSection } from "./UsageSection";
import { ShortcutsSection } from "../shortcuts/ShortcutsSection";
import { ENGINE_IDS, type EngineId } from "@thock/workbench/features/settings/providers";
import { builtinSearchEntries } from "./builtin-search";
import { registerSettingsSearchEntries } from "./settings-search";

/**
 * Builtin settings sections, registered through the settings registry and
 * grouped into the six sections of docs/ricerca/design/impostazioni.md §3:
 * general, engines and models (`cli`), projects, agents and tools,
 * shortcuts, advanced. Every page keeps its own key, so `?page=` links and
 * the search index stay valid. Module-scope side effect, imported once by SettingsPage; the
 * registry's upsert semantics make HMR re-runs harmless.
 */

/** Nav-rail mark for one CLI engine, rendered on the rail's own icon grid
 *  (16px, same box as the lucide icons in every other row): brand marks are
 *  full-bleed artwork, so a larger box made them read a size bigger than the
 *  lucide rows *and* pushed the CLI labels 4px right of every other label.
 *  The dsh mark is an <img> with an intrinsic px size, so the box has to be
 *  pinned here rather than left to the shell's size class. The rail colors
 *  every icon foreground-icon-secondary (gray); the monochrome brand glyphs
 *  (kimi/grok/codex/pi follow currentColor) read as disabled at that shade,
 *  so bump them to icon-primary. Image and gradient marks (claude/dsh/omp)
 *  carry their own colors and ignore the text color either way. */
const engineNavIcon = (engine: EngineId): SettingsNavItem["icon"] => {
  const EngineNavIcon = ({ className }: { className?: string }) => (
    <EngineIcon engine={engine} size={16} className={cx(className, "text-foreground-icon-primary")} />
  );
  return EngineNavIcon;
};

settingsRegistry.register({
  id: "general",
  key: "general",
  label: () => i18n.t("settings.general"),
  icon: Settings,
  group: "general",
  order: 0,
  component: GeneralSection,
});
// Page-internal search row index (settings-search.ts): registered with the
// pages. Which pages are covered
// is visible at a glance in builtin-search.ts (one block per page).
registerSettingsSearchEntries(builtinSearchEntries);
settingsRegistry.register({
  id: "proxy",
  key: "proxy",
  label: () => i18n.t("settings.proxy"),
  icon: Globe,
  group: "advanced",
  order: 0,
  component: ProxySection,
});
settingsRegistry.register({
  id: "workspaces",
  key: "workspaces",
  label: () => i18n.t("settings.workspaces"),
  icon: FolderSymlink,
  group: "projects",
  order: 0,
  component: WorkspacesSection,
});
settingsRegistry.register({
  id: "archivedSessions",
  key: "archivedSessions",
  label: () => i18n.t("settings.archivedSessions"),
  icon: Archive,
  group: "projects",
  order: 1,
  component: ArchivedSessionsSection,
});
settingsRegistry.register({
  id: "agents",
  key: "agents",
  label: () => i18n.t("settings.agents"),
  icon: Bot,
  group: "agents",
  order: 0,
  component: BotsPane,
});
settingsRegistry.register({
  id: "prompts",
  key: "prompts",
  label: () => i18n.t("settings.prompts"),
  icon: FileText,
  group: "agents",
  order: 1,
  component: PromptsPane,
});
settingsRegistry.register({
  id: "webAccess",
  key: "webAccess",
  label: () => i18n.t("settings.webAccess"),
  icon: Smartphone,
  group: "advanced",
  order: 1,
  component: WebAccessSection,
});
settingsRegistry.register({
  id: "shortcuts",
  key: "shortcuts",
  label: () => i18n.t("shortcuts.sectionTitle"),
  icon: Keyboard,
  group: "shortcuts",
  order: 0,
  component: ShortcutsSection,
});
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

settingsRegistry.register({
  id: "skills",
  key: "skills",
  label: () => i18n.t("settings.skills"),
  icon: Sparkles,
  group: "agents",
  order: 2,
  component: LazySkillsSection,
});
settingsRegistry.register({
  id: "mcp",
  key: "mcp",
  label: () => i18n.t("settings.mcp"),
  icon: Plug,
  group: "agents",
  order: 3,
  component: LazyMcpSection,
});
settingsRegistry.register({
  id: "mcpServer",
  key: "mcpServer",
  label: () => i18n.t("settings.mcpServer"),
  icon: Cable,
  group: "advanced",
  order: 2,
  component: McpServerSection,
});
settingsRegistry.register({
  id: "usage",
  key: "usage",
  label: () => i18n.t("usage.pageTitle"),
  icon: Receipt,
  group: "general",
  order: 2,
  component: UsageSection,
});
settingsRegistry.register({
  id: "pet",
  key: "pet",
  label: () => i18n.t("settings.pet"),
  icon: PawPrint,
  group: "general",
  order: 1,
  component: PetSection,
});
settingsRegistry.register({
  id: "about",
  key: "about",
  label: () => i18n.t("settings.about"),
  icon: Info,
  group: "advanced",
  order: 3,
  component: AboutSection,
});
settingsRegistry.register({
  id: "diagnostics",
  key: "diagnostics",
  label: () => i18n.t("diagnostics.title"),
  icon: Activity,
  group: "advanced",
  order: 4,
  component: PerformanceDiagnosticsSection,
});
ENGINE_IDS.forEach((engine, index) => {
  settingsRegistry.register({
    id: `cli:${engine}`,
    key: `cli:${engine}`,
    label: () => CLI_DISPLAY_NAMES[engine],
    icon: engineNavIcon(engine),
    group: "cli",
    order: index,
    component: () => <CliConfigSection engine={engine} />,
  });
});
