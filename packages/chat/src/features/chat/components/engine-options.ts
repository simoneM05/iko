/** Option filtering for the composer CLI menu (pure function, easy to test):
 *  - disabled engines are not shown;
 *  - engines not installed (local probe available=false) are not shown. */
import type { EngineInfo } from "@thock/ipc";
import { orderByStoredKeys } from "@thock/ipc/cli-nav-order";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";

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


/** A conversation that has started stays with its engine: its messages keep
 *  going there whatever the picker says, so the others are greyed out with the
 *  reason instead of being picked in vain. */
export function lockEngineOptions(
  options: EngineOption[],
  lockedEngine: string | undefined,
  t: (key: string, values?: Record<string, string>) => string,
): EngineOption[] {
  if (!lockedEngine) return options;
  const reason = t("chat.engineLocked", { name: CLI_DISPLAY_NAMES[lockedEngine] ?? lockedEngine });
  return options.map((option) =>
    option.id === lockedEngine ? option : { ...option, disabled: true, disabledReason: reason },
  );
}
