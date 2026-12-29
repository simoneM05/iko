import { Icon, kx } from "@thock/ui/kit/primitives";

/** The box of a row that is itself the checkbox: only drawn. */
export function PickBox({ picked, className }: { picked: boolean | "mixed"; className?: string }) {
  return (
    <span
      aria-hidden
      className={kx(
        "grid size-4 shrink-0 place-items-center rounded-[4px] border transition-colors duration-(--k-dur-instant)",
        picked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/60",
        className,
      )}
    >
      {picked === "mixed" ? <span className="h-0.5 w-2 rounded-full bg-current" /> : picked && <Icon name="check" size="inline" />}
    </span>
  );
}
