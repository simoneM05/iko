/** Option filtering for the composer CLI menu (pure function, easy to test):
 *  - disabled engines are not shown;
 *  - engines not installed (local probe available=false) are not shown. */
import type { EngineInfo } from "@thock/ipc";
import { orderByStoredKeys } from "@thock/ipc/cli-nav-order";

export interface EngineOption {
  id: string;
  label: string;
  available: boolean;
  disabled: boolean;
  disabledReason: string;
}

export function filterEngineOptions(
  engines: EngineInfo[],
  t: (key: string) => string,
): EngineOption[] {
  return engines.flatMap((e) => {
    if (!e.enabled || !e.available) return [];
    return [
      {
        id: e.id,
        label: t(`settings.engines.${e.id}`),
        available: true,
        disabled: false,
        disabledReason: t("chat.engineNotInstalled"),
      },
    ];
  });
}

/** Picker order follows the settings CLI management rail's drag order (same
 *  localStorage list, keyed "cli:<engineId>"); engines missing from the
 *  stored list keep their registry order at the end. */
export function orderEngineOptions(
  options: EngineOption[],
  cliNavOrder: string[],
): EngineOption[] {
  return orderByStoredKeys(
    options.map((option) => ({ key: `cli:${option.id}`, option })),
    cliNavOrder,
  ).map((entry) => entry.option);
}

