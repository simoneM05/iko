import { useTranslation } from "react-i18next";
import Check from "@thock/ui/icons/check";
import Minus from "@thock/ui/icons/minus";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { kx } from "@thock/ui/kit/primitives";

export type Included = "all" | "some" | "none";

export function includedState(paths: readonly string[], included: ReadonlySet<string>): Included {
  const count = paths.filter((path) => included.has(path)).length;
  return count === 0 ? "none" : count === paths.length ? "all" : "some";
}

/** Whether the next commit takes a file, or all of them. */
export function IncludeBox({ state, name, onToggle }: { state: Included; name: string; onToggle: () => void }) {
  const { t } = useTranslation();
  const Sign = state === "some" ? Minus : Check;
  return (
    <PlainButton
      role="checkbox"
      aria-checked={state === "some" ? "mixed" : state === "all"}
      aria-label={name}
      title={t(state === "all" ? "gitPanel.exclude" : "gitPanel.include")}
      onClick={onToggle}
      className="grid h-full w-8 shrink-0 cursor-pointer place-items-center"
    >
      <span aria-hidden className={kx("grid size-4 place-items-center rounded-[5px] border", state === "none" ? "border-fg-1/30" : "border-transparent bg-fg-1/85 text-panel-sheet")}>
        {state !== "none" && <Sign className="size-3" />}
      </span>
    </PlainButton>
  );
}
