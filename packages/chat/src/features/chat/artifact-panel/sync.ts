import { ipc, type Artifact, type ArtifactSync } from "@thock/ipc";
import { newId } from "@thock/ipc/id";
import { isWeb } from "@thock/ipc/platform";
import i18n from "@thock/i18n";
import { useArtifactPublish } from "@thock/files/features/files/artifact-publish";
import { reportActionError } from "@thock/workbench/session";
import { create } from "zustand";
import { useArtifacts } from "./store";

export const usePublishing = create<Record<string, string>>(() => ({}));

export function syncSpec(page: Artifact, confirm: boolean): ArtifactSync | undefined {
  if (isWeb || !page.id || !page.session || !page.made || page.missing || page.placeholder || !page.current) return;
  return { id: page.id, session: page.session, version: page.current, destination: page.publishedUrl, confirm };
}

export function offerSync(page: Artifact) {
  const spec = syncSpec(page, true);
  if (spec) void useArtifactPublish.getState().request(page.path, spec);
}

const failed = (page: Artifact) => reportActionError(i18n.t("files.artifact.syncFailed", { name: page.name }));

export async function stopSync(page: Artifact) {
  if (!page.id || isWeb) return;
  try {
    await ipc.artifactStopSync(page.path, page.id);
    const job = usePublishing.getState()[page.id];
    if (job) await ipc.artifactCancel(job);
    await useArtifacts.getState().refresh(page.path);
  } catch {
    failed(page);
  }
}

// Never hold the file tracking queue while Claude is running. If a second
// turn ends during an upload, keep only its latest completed version.
const pending = new Map<string, Artifact>();
export async function syncAfterTurn(page: Artifact, key: string) {
  const spec = syncSpec(page, false);
  if (!spec || key !== spec.session || !page.sync || page.sync.url !== spec.destination) return;
  const { id } = spec;
  if (usePublishing.getState()[id]) {
    pending.set(id, page);
    return;
  }
  if (page.sync.version === spec.version) return;
  const job = newId();
  usePublishing.setState({ [id]: job });
  try {
    const result = await ipc.artifactPublish(job, page.path, false, spec);
    if (!result.remembered) failed(page);
  } catch (error) {
    if ((error as { code?: string } | null)?.code !== "cancelled") failed(page);
  } finally {
    const store = useArtifacts.getState();
    if (store.items[page.path]?.id === id) await store.refresh(page.path);
    usePublishing.setState(({ [id]: _, ...rest }) => rest, true);
    const next = pending.get(id);
    pending.delete(id);
    const current = useArtifacts.getState().items[page.path];
    if (next && current?.id === id && current.current === next.current && next.current !== spec.version) {
      void syncAfterTurn(current, key);
    }
  }
}
