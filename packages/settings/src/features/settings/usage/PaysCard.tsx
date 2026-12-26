/** How each engine is paid for. "Automatic" lets the engine's own stream
 *  decide; a choice applies to new turns only. */
import { useTranslation } from "react-i18next";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { OFF, Segments } from "@thock/ui/components/application/settings/page-kit";
import { cn } from "@thock/ui/shadcn/utils";
import type { Billing, UsageRow } from "@thock/ipc/usage";
import type { BillingChoice } from "./use-usage-settings";
import { engineName } from "./words";

/** What the month's answers of an engine were, when they agree. */
function recorded(rows: readonly UsageRow[], engine: string): Billing | null {
  const kinds = new Set(rows.filter((row) => (row.engine ?? row.key) === engine).map((row) => row.billing));
  return kinds.size === 1 ? [...kinds][0]! : null;
}
const LINE = { spend: "lineSpend", equivalent: "lineEquivalent", local: "lineLocal" } as const;

export function PaysCard({ engines, overrides, rows, onChange }: {
  engines: string[];
  overrides: Record<string, "subscription" | "api">;
  rows: readonly UsageRow[];
  onChange: (engine: string, choice: BillingChoice) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <ul className={cn("list-none rounded-[18px] px-[18px] py-1.5", OFF)}>
        {engines.map((engine) => {
          const choice = overrides[engine];
          const kind = choice === "api" ? "spend" : choice === "subscription" ? "equivalent" : recorded(rows, engine);
          return (
            <li key={engine} data-usage-pays={engine} className="flex flex-wrap items-center gap-x-4 gap-y-3 border-line py-3.5 not-first:border-t">
              <EngineIcon engine={engine} size={22} className="shrink-0" />
              <div className="min-w-0 flex-1 max-sm:basis-[70%]">
                <p className="text-ui font-medium">{engineName(engine)}</p>
                <p className="text-small text-muted-foreground max-sm:min-h-9">{t(`pages.usage.pays.${kind ? LINE[kind] : "lineAuto"}`)}</p>
              </div>
              <Segments<BillingChoice>
                small
                label={t("pages.usage.pays.of", { name: engineName(engine) })}
                value={choice ?? "auto"}
                options={(["auto", "subscription", "api"] as const).map((value) => ({ value, label: t(`pages.usage.pays.${value}`) }))}
                onChange={(next) => onChange(engine, next)}
              />
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-small text-muted-foreground">{t("pages.usage.pays.note")}</p>
    </>
  );
}
