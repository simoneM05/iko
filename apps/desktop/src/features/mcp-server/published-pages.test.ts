// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({ published: (_path: string) => {}, stop: vi.fn(), track: vi.fn() }));
vi.mock("@thock/ipc/events", () => ({
  listenArtifactPublished: (cb: typeof bridge.published) => {
    bridge.published = cb;
    return Promise.resolve(bridge.stop);
  },
}));
vi.mock("@thock/chat/features/chat/artifact-panel/store", () => ({
  useArtifacts: { getState: () => ({ items: { "/w/artifacts/a.html": {} }, refresh: bridge.track }) },
}));

import { followPublishedPages } from "./published-pages";

afterEach(() => vi.clearAllMocks());

it("reads again a page of the list that an agent published, and only that", async () => {
  const stop = followPublishedPages();
  bridge.published("/w/artifacts/a.html");
  bridge.published("/w/notes.md");
  expect(bridge.track.mock.calls).toEqual([["/w/artifacts/a.html"]]);
  stop();
  await vi.waitFor(() => expect(bridge.stop).toHaveBeenCalled());
});
