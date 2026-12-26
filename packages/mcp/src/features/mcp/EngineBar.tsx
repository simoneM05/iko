/**
 * Which engine the MCP page is about. Up to five engines sit in a row; with
 * more, four do and the rest is in a menu that also shows what each has on.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import ArrowRight from "@thock/ui/icons/arrow-right";
import Settings from "@thock/ui/icons/settings";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { engineLabel } from "./labels";
import { ColouredMark } from "./ServiceMark";
import type { McpEngineId, McpEngineInventory } from "./types";

const ROW = 5;
const FOCUS = "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

const lit = (engine: McpEngineInventory) => engine.config.entries.filter((entry) => entry.enabled);

/** The engines in the row: the first ones, the chosen one always among them. */
export function barEngines(ids: McpEngineId[], active: McpEngineId | null): McpEngineId[] {
  if (ids.length <= ROW) return ids;
  const bar = ids.slice(0, ROW - 1);
  if (active && !bar.includes(active)) bar[bar.length - 1] = active;
  return bar;
}

export function EngineBar({ engines, active, onSelect }: {
  engines: McpEngineInventory[];
  active: McpEngineId | null;
  onSelect: (id: McpEngineId) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (engines.length === 0) return null;
  const bar = barEngines(engines.map((engine) => engine.id), active);
  const hidden = engines.length - bar.length;
  const on = engines
    .filter((engine) => lit(engine).length > 0)
    .sort((a, b) => Number(b.id === active) - Number(a.id === active) || lit(b).length - lit(a).length);
  const off = engines.filter((engine) => lit(engine).length === 0);
  return (
    <div role="group" aria-label={t("mcp.page.engine")} className="flex h-10 shrink-0 items-center gap-0.5 rounded-[13px] bg-muted p-[3px] dark:bg-card">
      {bar.map((id) => {
        const selected = id === active;
        return (
          <button
            key={id}
            type="button"
            title={engineLabel(id)}
            aria-label={engineLabel(id)}
            aria-pressed={selected}
            onClick={() => onSelect(id)}
            className={cn(
              "flex h-[34px] min-w-9 cursor-pointer items-center justify-center rounded-[10px] px-2.5 text-ui font-medium whitespace-nowrap",
              FOCUS,
              selected ? "bg-background dark:bg-[oklch(0.31_0_0)]" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <EngineIcon engine={id} size={18} />
            <span
              className={cn(
                "overflow-hidden transition-[max-width,opacity,margin] duration-200 ease-out motion-reduce:transition-none",
                selected ? "ml-2 max-w-32 opacity-100" : "max-w-0 opacity-0",
              )}
            >
              {engineLabel(id)}
            </span>
          </button>
        );
      })}
      {hidden > 0 ? (
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger
            aria-label={t("mcp.page.moreEngines", { count: hidden })}
            className={cn("h-[34px] cursor-pointer rounded-[10px] px-2.5 text-small font-medium text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground", FOCUS)}
          >
            +{hidden}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8} className="w-[352px] max-w-[calc(100vw-32px)] rounded-2xl p-1.5">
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
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
