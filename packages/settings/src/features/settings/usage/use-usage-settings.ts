import { useCallback, useEffect, useState } from "react";
import { ipc, type AppSettings } from "@thock/ipc";
import { normalizeBudget } from "@thock/chat/features/chat/cost-budget";

export type BillingChoice = "auto" | "subscription" | "api";

/** Settings writes run one after another, each on the newest saved copy. */
let writeChain: Promise<void> = Promise.resolve();
function saveSettings(patch: (current: AppSettings) => Partial<AppSettings>): Promise<void> {
  const write = writeChain.then(async () => {
    const current = await ipc.getAppSettings();
    await ipc.updateAppSettings({ ...current, ...patch(current) });
  });
  writeChain = write.catch(() => {});
  return write;
}

/** The budget and billing choices as saved, with their writers. Read when
 *  the page opens; a failed write rolls the shown value back. */
export function useUsageSettings() {
  const [state, setState] = useState<{
    budget: number | null;
    overrides: Record<string, "subscription" | "api">;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    ipc
      .getAppSettings()
      .then((settings) => {
        if (cancelled) return;
        setState({
          budget: normalizeBudget(settings.monthlyBudgetUsd),
          overrides: { ...(settings.billingOverrides ?? {}) },
        });
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, []);
  const saveBudget = useCallback(
    (budget: number | null) => {
      const before = state;
      setError(null);
      setState((prev) => (prev ? { ...prev, budget } : prev));
      saveSettings(() => ({ monthlyBudgetUsd: budget })).catch((e) => {
        setError(String(e));
        setState(before);
      });
    },
    [state],
  );
  const saveChoice = useCallback(
    (engine: string, choice: BillingChoice) => {
      const before = state;
      const apply = (overrides: Record<string, "subscription" | "api">) => {
        const next = { ...overrides };
        if (choice === "auto") delete next[engine];
        else next[engine] = choice;
        return next;
      };
      setError(null);
      setState((prev) => (prev ? { ...prev, overrides: apply(prev.overrides) } : prev));
      saveSettings((current) => ({ billingOverrides: apply(current.billingOverrides ?? {}) })).catch((e) => {
        setError(String(e));
        setState(before);
      });
    },
    [state],
  );
  return { state, error, saveBudget, saveChoice };
}
