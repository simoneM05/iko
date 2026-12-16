import CloudUpload from "lucide-react/dist/esm/icons/cloud-upload";
import type { ContextMenuEntry } from "@thock/ui/components/context-menu";
import { isWeb } from "@thock/ipc/platform";
import { canPublishArtifact, useArtifactPublish } from "./artifact-publish";

/** "Publish as artifact…" row shared by the file tree, changes panel and chat
 *  file-link menus; empty for other file types and over web access. */
export function artifactPublishEntries(
  name: string,
  t: (key: string) => string,
  options: { disabled?: boolean; run?: (publish: (path: string) => void) => void } = {},
): ContextMenuEntry[] {
  if (!canPublishArtifact(name, !isWeb)) return [];
  const publish = (path: string) => void useArtifactPublish.getState().request(path);
  return [
    {
      id: "publish-artifact",
      label: t("files.artifact.action"),
      icon: <CloudUpload className="size-4" aria-hidden />,
      disabled: options.disabled,
      onSelect: () => (options.run ? options.run(publish) : publish(name)),
    },
  ];
}
