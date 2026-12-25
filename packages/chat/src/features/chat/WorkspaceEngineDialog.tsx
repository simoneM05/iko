import { RadioGroup, RadioGroupItem } from "@thock/ui/shadcn/radio-group";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ModalShell } from "@thock/ui/components/dialogs";
import { Button, Icon, kx } from "@thock/ui/kit/primitives";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import { useCliNavOrder } from "@thock/ipc/cli-nav-order";
import { filterEngineOptions, orderEngineOptions } from "./components/engine-options";
import { useChatStore } from "./store";

/** The project's default AI is off or gone: picks one for this conversation. */
export function WorkspaceEngineDialog({ unavailable, onClose }: {
  unavailable: { workspacePath: string; engine: string; onOpened?: () => void };
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const engines = useChatStore((s) => s.engines);
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [makeDefault, setMakeDefault] = useState(false);
  const path = unavailable.workspacePath;
  const options = orderEngineOptions(filterEngineOptions(engines, t), useCliNavOrder());
  const valid = options.some((option) => option.id === selected);
  const label = (id: string) => t(`settings.engines.${id}`, { defaultValue: id });

  async function confirm() {
    if (!valid || saving) return;
    const store = useChatStore.getState();
    if (!filterEngineOptions(store.engines, t).some((option) => option.id === selected)) return;
    // Picking for one chat saves nothing unless the user also makes it the default.
    const target = makeDefault ? store.workspaces.find((w) => w.path === path) : undefined;
    if (target) {
      setSaving(true);
      setError(false);
      try {
        await store.setWorkspaceDefaultEngine(target.id, selected);
      } catch {
        setError(true);
        return;
      } finally {
        setSaving(false);
      }
    }
    useChatStore.getState().startNewChat(path, selected, unavailable.onOpened);
  }

  // One radio card per engine: the selectable ones, then the enabled ones that
  // are not installed, disabled so the user sees why they are missing.
  const cards: EngineCard[] = [
    ...options.map((option) => ({ id: option.id, name: option.label, state: "installed" as const })),
    ...engines
      .filter((e) => e.enabled && !e.available)
      .map((e) => ({ id: e.id, name: label(e.id), state: "missing" as const })),
  ];

  return (
    <ModalShell
      label={t("chat.workspaceDefaultEngine")}
      onClose={() => { if (!saving) onClose(); }}
      size="lg"
      title={t("chat.workspaceDefaultEngine")}
      description={t("chat.workspaceEngineUnavailable", { engine: label(unavailable.engine) })}
      footer={
        <>
          <Button variant="secondary" size="lg" disabled={saving} onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" size="lg" disabled={!valid || saving} onClick={() => void confirm()}>
            {t("chat.workspaceEngineStart")}
          </Button>
        </>
      }
    >
      <RadioGroup value={selected} onValueChange={setSelected} aria-label={t("chat.workspaceDefaultEngine")} className="gap-2">
        {cards.map((card) => {
          const checked = selected === card.id;
          const unusable = card.state === "missing";
          const disabled = saving || unusable;
          return (
            <label
              key={card.id}
              className={kx(
                "flex min-h-14 items-center gap-3 rounded-lg border px-3 py-2 transition-colors duration-(--k-dur-instant)",
                checked ? "border-accent-solid bg-accent-soft" : "border-line",
                unusable ? "cursor-default opacity-60" : "cursor-pointer",
                !checked && !disabled && "hover:bg-hover",
              )}
            >
              <Icon name="agent" className="text-fg-2" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-ui font-semibold text-fg-1">{card.name}</span>
                {card.state === "installed" && (
                  <span className="inline-flex items-center gap-1.5 text-small text-fg-2">
                    <span aria-hidden className="size-1.5 rounded-full bg-done" />
                    {t("chat.workspaceEngineInstalled")}
                  </span>
                )}
                {card.state === "missing" && <span className="text-small text-fg-3">{t("chat.engineNotInstalled")}</span>}
              </span>
              <RadioGroupItem value={card.id} disabled={disabled} />
            </label>
          );
        })}
      </RadioGroup>
      <div className="mt-4">
        <Checkbox size="sm" isSelected={makeDefault} onChange={setMakeDefault} isDisabled={saving}>
          {t("chat.workspaceEngineMakeDefault")}
        </Checkbox>
      </div>
      {options.length === 0 && <p className="mt-3 text-ui text-fg-2">{t("chat.workspaceNoEngine")}</p>}
      {error && <p role="alert" className="mt-3 text-ui text-error">{t("chat.workspaceEngineSaveFailed")}</p>}
    </ModalShell>
  );
}

interface EngineCard {
  /** Engine id. */
  id: string;
  name: string;
  /** missing: enabled but not installed, shown and not selectable. */
  state: "installed" | "missing";
}
