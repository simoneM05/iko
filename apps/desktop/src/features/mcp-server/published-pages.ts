import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { listenArtifactPublished } from "@thock/ipc/events";
import { subscribeTauriEvent } from "@thock/ipc/hooks/use-tauri-event";

/** A page that was just published, by an agent or from a file's menu, gets its
 *  "Open on claude.ai" at once. One that is not in the list yet reads it on its own. */
export function followPublishedPages(): () => void {
  return subscribeTauriEvent(() =>
    listenArtifactPublished((path) => {
      const { items, refresh } = useArtifacts.getState();
      if (items[path]) void refresh(path);
    }),
  );
}
