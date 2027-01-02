import { readFolder } from "@thock/git/features/git/panel/reading";
import { dismissCenterSurfaces } from "@thock/workbench/features/chat/center-surfaces";

/** What was done in a folder, in the panel over the conversation where Git is
 *  read too; asked for again, it closes. */
export function openChanges(path: string): void {
  dismissCenterSurfaces({ except: "git-reading" });
  readFolder(path);
}
