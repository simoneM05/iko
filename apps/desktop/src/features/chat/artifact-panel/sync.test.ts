import { beforeEach, expect, it, vi } from "vitest";
import { ipc, type Artifact } from "@thock/ipc";
import { useArtifacts } from "@thock/chat/features/chat/artifact-panel/store";
import { stopSync, syncAfterTurn } from "@thock/chat/features/chat/artifact-panel/sync";

vi.mock("@thock/ipc/platform", async (load) => ({
  ...(await load<typeof import("@thock/ipc/platform")>()),
  isWeb: false,
}));

const url = "https://claude.ai/artifact/test";
const path = "/ws/page.html";
const key = "claude/chat";
const page: Artifact = {
  path, id: "id", title: "Test", name: "page.html", made: true, session: key, workspace: "/ws",
  createdAt: 1, updatedAt: 2, versions: [], current: 2, missing: false, placeholder: false, hasScripts: false,
  publishedUrl: url, sync: { url, version: 1 },
};
const result = { url, remembered: true, updated: true, title: null };
const publish = vi.spyOn(ipc, "artifactPublish");
const put = (item: Artifact) => useArtifacts.setState({ items: { [path]: item } });
beforeEach(() => {
  put(page);
  publish.mockReset().mockResolvedValue(result);
  vi.spyOn(ipc, "artifactTrack").mockImplementation(async () => useArtifacts.getState().items[path]);
});

it("skips other chats, missing or incomplete files, different links and identical versions", async () => {
  await syncAfterTurn(page, "claude/other");
  for (const change of [{ missing: true }, { placeholder: true }, { made: false }, { current: 1 },
    { current: null }, { sync: null }, { publishedUrl: "https://claude.ai/artifact/different" }]) {
    await syncAfterTurn({ ...page, ...change }, key);
  }
  expect(publish).not.toHaveBeenCalled();
});

it("keeps only the latest finished edit during an upload", async () => {
  const wait = Promise.withResolvers<typeof result>();
  publish.mockReturnValueOnce(wait.promise);
  const first = syncAfterTurn(page, key);
  for (const current of [3, 4]) {
    put({ ...page, current });
    await syncAfterTurn({ ...page, current }, key);
  }
  expect(publish).toHaveBeenCalledTimes(1);
  wait.resolve(result);
  await first;
  expect(publish.mock.calls.map((call) => call[3]?.version)).toEqual([2, 4]);
});

it("revoking cancels an upload and prevents the queued edit", async () => {
  const wait = Promise.withResolvers<typeof result>();
  publish.mockReturnValueOnce(wait.promise);
  vi.spyOn(ipc, "artifactStopSync").mockImplementation(async () => put({ ...page, sync: null, current: 3 }));
  const cancel = vi.spyOn(ipc, "artifactCancel").mockResolvedValue(undefined);
  const first = syncAfterTurn(page, key);
  await syncAfterTurn({ ...page, current: 3 }, key);
  await stopSync(page);
  expect(cancel).toHaveBeenCalledWith(publish.mock.calls[0][0]);
  wait.reject({ code: "cancelled" });
  await first;
  expect(publish).toHaveBeenCalledTimes(1);
});
