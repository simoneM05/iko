/** The month's budget: a few sums, none, or one typed in. It keeps its width
 *  whatever it shows. */
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import ChevronDown from "@thock/ui/icons/chevron-down";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@thock/ui/shadcn/dropdown-menu";
import { cn } from "@thock/ui/shadcn/utils";
import { normalizeBudget } from "@thock/chat/features/chat/cost-budget";
import { wholeUsd } from "./words";

const SUMS = [5, 20, 50, 100];
const BOX = "h-[27px] w-[136px] rounded-[9px] bg-foreground/10 px-2.5 text-small font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function BudgetMenu({ budget, onChange }: { budget: number | null; onChange: (value: number | null) => void }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const cancelled = useRef(false);
  const money = (sum: number) => wholeUsd(sum, i18n.language);

  if (text !== null) {
    const commit = () => {
      setText(null);
      if (cancelled.current) return;
      const raw = text.trim().replace(",", ".");
      const next = raw ? normalizeBudget(Number(raw)) : null;
      // Not a sum: what was there stays.
      if (raw && next === null) return;
      if (next !== budget) onChange(next);
    };
    return (
      <input
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        inputMode="decimal"
        aria-label={t("pages.usage.budget.field")}
        placeholder="$"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          cancelled.current = event.key === "Escape";
          event.currentTarget.blur();
        }}
        className={cn(BOX, "text-right tabular-nums")}
      />
    );
  }
  const sums = budget === null || SUMS.includes(budget) ? SUMS : [...SUMS, budget].sort((a, b) => a - b);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={t("usage.budget")} className={cn(BOX, "flex cursor-pointer items-center justify-between gap-1.5 hover:bg-foreground/16")}>
        <span className="truncate">{budget === null ? t("pages.usage.budget.none") : t("pages.usage.budget.of", { amount: money(budget) })}</span>
        <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={String(budget ?? "")} onValueChange={(next) => onChange(next ? Number(next) : null)}>
          <DropdownMenuRadioItem value="">{t("pages.usage.budget.none")}</DropdownMenuRadioItem>
          {sums.map((sum) => <DropdownMenuRadioItem key={sum} value={String(sum)}>{money(sum)}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        <DropdownMenuItem
          inset
          onSelect={() => {
            cancelled.current = false;
            // After the menu has given the focus back.
            setTimeout(() => setText(budget === null ? "" : String(budget)), 0);
          }}
        >
          {t("pages.usage.budget.other")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
