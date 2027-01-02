import type { CommitInfo } from "@thock/ipc";
import Tag from "@thock/ui/icons/tag";
import { Icon, kx } from "@thock/ui/kit/primitives";

/** The branches and the tags at a commit. One that is the same here and on the
 *  remote is written once. */
export function RefNames({ commit, here, skip, color, className }: { commit: CommitInfo; here?: string; /** Of its line in the tree. */ color?: string; skip?: readonly string[]; className?: string }) {
  const local = new Set(commit.refs.filter((ref) => ref.kind === "head" || ref.kind === "branch").map((ref) => ref.name));
  const refs = commit.refs.filter((ref) => !skip?.includes(ref.name) && (ref.kind !== "remote" || !local.has(ref.name.slice(ref.name.indexOf("/") + 1))));
  if (refs.length === 0) return null;
  return (
    <span className={kx("flex min-w-0 items-center gap-1", className)}>
      {refs.map(({ name, kind }) => (
        <span key={`${kind} ${name}`} title={name} style={color && kind !== "tag" ? { color, background: `color-mix(in srgb, ${color} 18%, transparent)` } : undefined} className={kx("flex h-5 min-w-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] leading-none font-medium", name === here ? "bg-fg-1 text-panel-sheet" : kind === "remote" ? "text-fg-3 ring-1 ring-fg-1/15 ring-inset" : "bg-fg-1/10 text-fg-1")}>
          {kind === "tag" ? <Tag aria-hidden className="size-3 shrink-0" /> : <Icon name="branch" className="size-3 shrink-0" />}
          <span className="truncate">{name}</span>
        </span>
      ))}
    </span>
  );
}
