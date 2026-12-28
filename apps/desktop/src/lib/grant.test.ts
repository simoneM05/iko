import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@thock/ipc/transport", () => ({ invoke: mocks.invoke, isWeb: false }));

import {
  answerGrantRequest,
  currentGrantRequest,
  requestAccess,
  subscribeGrantDialog,
  withGrantRetry,
} from "@thock/ipc/grant";

describe("withGrantRetry", () => {
  let unsubscribe: (() => void) | null = null;
  afterEach(() => {
    unsubscribe?.();
    unsubscribe = null;
    mocks.invoke.mockReset();
  });

  it("resolves the grant for the rejected path verbatim, trailing space included", async () => {
    mocks.invoke.mockImplementation(async (command: string) =>
      command === "grant_scope" ? "/outside" : undefined,
    );
    unsubscribe = subscribeGrantDialog(() => {
      if (currentGrantRequest()) answerGrantRequest(true);
    });
    const op = vi
      .fn()
      .mockRejectedValueOnce("path is outside the registered workspaces: /outside/report ")
      .mockResolvedValueOnce("ok");

    await expect(withGrantRetry(op)).resolves.toBe("ok");
    expect(mocks.invoke).toHaveBeenCalledWith("grant_scope", { path: "/outside/report " });
    expect(mocks.invoke).toHaveBeenCalledWith("grant_root", { path: "/outside" });
  });

  it("rethrows a rejection that names no path", async () => {
    const op = vi.fn().mockRejectedValue("path is outside the registered workspaces:  ");

    await expect(withGrantRetry(op)).rejects.toBe("path is outside the registered workspaces:  ");
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("asks again when the user chooses to, even after a no", async () => {
    mocks.invoke.mockImplementation(async (command: string) => (command === "grant_scope" ? "/above" : undefined));
    let answer = false;
    let asked = 0;
    unsubscribe = subscribeGrantDialog(() => {
      if (!currentGrantRequest()) return;
      asked += 1;
      answerGrantRequest(answer);
    });

    await expect(requestAccess("/above")).resolves.toBe(false);
    answer = true;
    await expect(requestAccess("/above")).resolves.toBe(true);
    expect(asked).toBe(2);
    expect(mocks.invoke).toHaveBeenCalledWith("grant_root", { path: "/above" });
  });
});
