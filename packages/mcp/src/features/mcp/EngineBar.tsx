/**
 * Which engine the MCP page is about. The menu behind "+N" also shows what
 * each engine has on.
 */
import { useTranslation } from "react-i18next";
import ArrowRight from "@thock/ui/icons/arrow-right";
import Settings from "@thock/ui/icons/settings";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { EngineBar as Bar } from "@thock/ui/components/application/settings/engine-bar";
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { engineLabel } from "./labels";
import { ColouredMark } from "./ServiceMark";
import type { McpEngineId, McpEngineInventory } from "./types";

const lit = (engine: McpEngineInventory) => engine.config.entries.filter((entry) => entry.enabled);

export function EngineBar({ engines, active, onSelect }: {
  engines: McpEngineInventory[];
  active: McpEngineId | null;
  onSelect: (id: McpEngineId) => void;
}) {
  const { t } = useTranslation();
  const on = engines
    .filter((engine) => lit(engine).length > 0)
    .sort((a, b) => Number(b.id === active) - Number(a.id === active) || lit(b).length - lit(a).length);
  const off = engines.filter((engine) => lit(engine).length === 0);
  return (
    <Bar
      ids={engines.map((engine) => engine.id)}
      active={active}
      onSelect={onSelect}
      label={t("mcp.page.engine")}
      moreLabel={(count) => t("mcp.page.moreEngines", { count })}
      menu={() => (
        <>
      {on.length > 0 ? <DropdownMenuLabel className="px-3 pt-2 pb-1.5 text-small font-normal text-muted-foreground">{t("mcp.page.withServices")}</DropdownMenuLabel> : null}
      {on.map((engine) => {
        const services = lit(engine);
        return (
          <DropdownMenuItem key={engine.id} aria-current={engine.id === active} onSelect={() => onSelect(engine.id)} className={cn("h-[46px] gap-3 rounded-[11px] px-3", engine.id === active && "bg-accent")}>
            <EngineIcon engine={engine.id} size={18} />
            <span className="min-w-0 flex-1 truncate font-medium">{engineLabel(engine.id)}</span>
            <span className="flex items-center gap-2" aria-label={t("mcp.page.servicesOn", { count: services.length })}>
              {services.slice(0, 4).map((entry) => (
                <ColouredMark key={entry.id} name={entry.name} entry={entry} size={16} />
              ))}
              {services.length > 4 ? <span className="text-small text-muted-foreground">+{services.length - 4}</span> : null}
            </span>
          </DropdownMenuItem>
        );
      })}
      {off.length > 0 ? <DropdownMenuLabel className="px-3 pt-2 pb-1.5 text-small font-normal text-muted-foreground">{t("mcp.page.withoutServices")}</DropdownMenuLabel> : null}
      <div className="grid grid-cols-2 gap-0.5">
        {off.map((engine) => (
          <DropdownMenuItem key={engine.id} aria-current={engine.id === active} onSelect={() => onSelect(engine.id)} className={cn("h-9 gap-2.5 rounded-[11px] px-3", engine.id === active && "bg-accent")}>
            <EngineIcon engine={engine.id} size={16} />
            <span className="truncate">{engineLabel(engine.id)}</span>
          </DropdownMenuItem>
        ))}
      </div>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => { window.location.hash = "#/settings?page=engines"; }} className="h-[38px] gap-3 rounded-[11px] px-3 text-muted-foreground">
        <Settings aria-hidden />
        <span className="flex-1">{t("mcp.page.manageEngines")}</span>
        <ArrowRight aria-hidden />
      </DropdownMenuItem>
        </>
      )}
    />
  );
}
