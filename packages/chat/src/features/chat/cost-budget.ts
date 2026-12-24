import { useEffect } from "react";
import { create } from "zustand";
import { ipc } from "@thock/ipc";
import { listenSettingsChanged } from "@thock/ipc/events";

/**
 * The optional monthly budget on real spend (#113), saved as
 * `AppSettings.monthlyBudgetUsd` and set in Settings › Usage and costs. Off by
 * default. Read once when the first counter mounts, then again whenever the
 * settings are saved (`settings://changed`); never on a timer.
 */
interface CostBudgetState {
  /** Dollars; null = no budget. */
  budgetUsd: number | null;
}

export const useCostBudgetStore = create<CostBudgetState>(() => ({ budgetUsd: null }));

export function normalizeBudget(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

let started = false;

async function load(): Promise<void> {
  try {
    const settings = await ipc.getAppSettings();
    useCostBudgetStore.setState({ budgetUsd: normalizeBudget(settings.monthlyBudgetUsd) });
  } catch (error) {
    // No budget is the safe reading: the counter just stays uncoloured.
    console.warn("[usage] reading the monthly budget failed", error);
  }
}

/** Start following the saved budget (once per window). */
export function ensureBudgetLoaded(): void {
  if (started) return;
  started = true;
  void load();
  // Deferred one task: ipc.ts drops its cached settings on the same event,
  // and this read must not get the copy from before the save.
  void listenSettingsChanged(() => setTimeout(() => void load(), 0));
}

/** The monthly budget in dollars, or null when none is set. */
export function useMonthlyBudget(): number | null {
  useEffect(ensureBudgetLoaded, []);
  return useCostBudgetStore((s) => s.budgetUsd);
}

/** Tests only: forget the listener so the next mount reads again. */
export function resetCostBudgetForTests(): void {
  started = false;
  useCostBudgetStore.setState({ budgetUsd: null });
}
