import { useMemo } from "react";
import type { Artifact, Message } from "@thock/ipc";
import { placePages, type Pages } from "./page-places";
import { artifactsOf, useArtifacts } from "./store";

const NO_ITEMS: Artifact[] = [];

/** The pages of a conversation, each in the answer that holds it. `messages`
 *  should change only when rows come or go, not on every piece of text. */
export function usePages(key: string | null, messages: readonly Message[], workspace: string): Pages {
  const items = useArtifacts((s) => s.items);
  const unsaved = useArtifacts((s) => s.unsaved);
  const writing = useArtifacts((s) => (key === null ? undefined : s.drafts[key]?.path ?? s.blocked[key]));
  const opened = useArtifacts((s) => (key === null ? undefined : s.openByKey[key]));
  const mine = useMemo(() => {
    const own = artifactsOf({ items, unsaved }, key);
    const extra = opened && !own.some((item) => item.path === opened) ? items[opened] : undefined;
    return own.length + (extra ? 1 : 0) === 0 ? NO_ITEMS : extra ? [...own, extra] : own;
  }, [items, unsaved, key, opened]);
  return useMemo(() => placePages(messages, mine, workspace, { writing, opened }), [messages, mine, workspace, writing, opened]);
}
