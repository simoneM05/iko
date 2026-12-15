import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ModalShell } from "@thock/ui/components/dialogs";
import { Button, Icon, kx } from "@thock/ui/kit/primitives";
import { Checkbox } from "@thock/ui/components/base/checkbox/checkbox";
import type { Workspace } from "@thock/ipc";
import { useCliNavOrder } from "@thock/ipc/cli-nav-order";
import { filterEngineOptions, orderEngineOptions } from "./components/engine-options";
import { useChatStore } from "./store";

type Props = { onClose: () => void } & (
  | { workspace: Workspace; unavailable?: never }
  | { workspace?: never; unavailable: { workspacePath: string; engine: string; onOpened?: () => void } }
);

export function WorkspaceEngineDialog({ workspace, unavailable, onClose }: Props) {
  const { t } = useTranslation();
  const engines = useChatStore((s) => s.engines);
  const configured = useChatStore((s) => workspace ? s.workspaceDefaultEngines[workspace.id] ?? "" : "");
  const [selected, setSelected] = useState(configured);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [makeDefault, setMakeDefault] = useState(false);
  const path = workspace?.path ?? unavailable?.workspacePath ?? "";
  const options = orderEngineOptions(filterEngineOptions(engines, t), useCliNavOrder());
  const valid = (workspace != null && selected === "") || options.some((option) => option.id === selected);
  const label = (id: string) => t(`settings.engines.${id}`, { defaultValue: id });

  async function confirm() {
    if (!valid || saving) return;
    const store = useChatStore.getState();
    if (!workspace && !filterEngineOptions(store.engines, t).some((option) => option.id === selected)) return;
    // Picking for one chat saves nothing unless the user also makes it the default.
    const target = workspace ?? (makeDefault ? store.workspaces.find((w) => w.path === path) : undefined);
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
    if (workspace) onClose();
    else useChatStore.getState().startNewChat(path, selected, unavailable?.onOpened);
  }

  // One radio card per engine: the selectable ones (options), the configured
  // default when it is gone, and enabled engines that are not installed —
  // the last two shown but disabled, so the user sees why they are missing.
  const cards: EngineCard[] = [
    ...(workspace ? [{ id: "", name: t("chat.workspaceFollowEngine"), icon: "refresh" as const, state: "follow" as const }] : []),
    ...(configured && !options.some((option) => option.id === configured)
      ? [{ id: configured, name: label(configured), icon: "agent" as const, state: "unavailable" as const }]
      : []),
    ...options.map((option) => ({ id: option.id, name: option.label, icon: "agent" as const, state: "installed" as const })),
    ...engines
      .filter((e) => e.enabled && !e.available && e.id !== configured)
      .map((e) => ({ id: e.id, name: label(e.id), icon: "agent" as const, state: "missing" as const })),
  ];

  return (
    <ModalShell
      label={t("chat.workspaceDefaultEngine")}
      onClose={() => { if (!saving) onClose(); }}
      size="lg"
      title={t("chat.workspaceDefaultEngine")}
      description={
        unavailable
          ? t("chat.workspaceEngineUnavailable", { engine: label(unavailable.engine) })
          : t("chat.workspaceEngineHint")
      }
      footer={
        <>
          <Button variant="secondary" size="lg" disabled={saving} onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" size="lg" disabled={!valid || saving} onClick={() => void confirm()}>
            {workspace ? t("common.save") : t("chat.workspaceEngineStart")}
          </Button>
        </>
      }
    >
      <div role="radiogroup" aria-label={t("chat.workspaceDefaultEngine")} className="flex flex-col gap-2">
        {cards.map((card) => {
          const checked = selected === card.id;
          const unusable = card.state === "missing" || card.state === "unavailable";
          const disabled = saving || unusable;
          return (
            <label
              key={card.id || "follow"}
              className={kx(
                "flex min-h-14 items-center gap-3 rounded-lg border px-3 py-2 transition-colors duration-(--k-dur-instant) has-focus-visible:outline-2 has-focus-visible:outline-accent-solid",
                checked ? "border-accent-solid bg-accent-soft" : "border-line",
                unusable ? "cursor-default opacity-60" : "cursor-pointer",
                !checked && !disabled && "hover:bg-hover",
              )}
            >
              <Icon name={card.icon} className="text-fg-2" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-ui font-semibold text-fg-1">{card.name}</span>
                {card.state === "installed" && (
                  <span className="inline-flex items-center gap-1.5 text-small text-fg-2">
                    <span aria-hidden className="size-1.5 rounded-full bg-done" />
                    {t("chat.workspaceEngineInstalled")}
                  </span>
                )}
                {card.state === "missing" && <span className="text-small text-fg-3">{t("chat.engineNotInstalled")}</span>}
                {card.state === "unavailable" && <span className="text-small text-fg-3">{t("chat.workspaceEngineGone")}</span>}
              </span>
              <input
                type="radio"
                name="workspace-engine"
                value={card.id}
                checked={checked}
                disabled={disabled}
                onChange={() => setSelected(card.id)}
                className="size-4 shrink-0 accent-[var(--k-accent)] outline-none"
              />
            </label>
          );
        })}
      </div>
      {unavailable && (
        <div className="mt-4">
          <Checkbox size="sm" isSelected={makeDefault} onChange={setMakeDefault} isDisabled={saving}>
            {t("chat.workspaceEngineMakeDefault")}
          </Checkbox>
        </div>
      )}
      {options.length === 0 && <p className="mt-3 text-ui text-fg-2">{t("chat.workspaceNoEngine")}</p>}
      {error && <p role="alert" className="mt-3 text-ui text-error">{t("chat.workspaceEngineSaveFailed")}</p>}
    </ModalShell>
  );
}

interface EngineCard {
  /** Engine id; "" is "follow the current selection" (workspace mode). */
  id: string;
  name: string;
  icon: "agent" | "refresh";
  /** missing: enabled but not installed; unavailable: the configured
   *  default is disabled or gone. Both are shown but not selectable. */
  state: "follow" | "installed" | "missing" | "unavailable";
}
