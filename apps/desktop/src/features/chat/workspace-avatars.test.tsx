import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ gitWorkspaceOwners: vi.fn(), gitWorkspaceAvatar: vi.fn() }));

vi.mock("@thock/ipc", () => ({
  ipc: {
    gitWorkspaceOwners: mocks.gitWorkspaceOwners,
    gitWorkspaceAvatar: mocks.gitWorkspaceAvatar,
  },
}));

/** What the backend's on-disk cache hands back for a login. */
const cachedAvatar = (login: string, px: number) => `data:image/png;base64,${login}-${px}`;

import {
  requestWorkspaceOwners,
  resetWorkspaceAvatarsForTests,
  useGithubAvatarUrl,
  useWorkspaceAvatarUrl,
} from "@thock/chat/features/chat/workspace-avatars";
import {
  resetGithubAvatarPreferenceForTests,
  useGithubAvatarPreferenceStore,
} from "@thock/chat/features/chat/github-avatar-preference";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ path }: { path: string }) {
  const src = useWorkspaceAvatarUrl(path, 20);
  return <span data-path={path}>{src ?? ""}</span>;
}

describe("workspace avatars", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    resetWorkspaceAvatarsForTests();
    resetGithubAvatarPreferenceForTests();
    // The cases below describe the opted-in behavior; the switched-off
    // default has its own block at the end.
    useGithubAvatarPreferenceStore.setState({ enabled: true });
    mocks.gitWorkspaceOwners.mockReset();
    mocks.gitWorkspaceOwners.mockResolvedValue([]);
    mocks.gitWorkspaceAvatar.mockReset();
    mocks.gitWorkspaceAvatar.mockImplementation(async (login: string, px: number) =>
      cachedAvatar(login, px),
    );
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    container?.remove();
    container = null;
    root = null;
  });

  async function render(node: React.ReactNode) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(node);
    });
    // Passive effects run when the render act settles, so the batch's 0ms
    // flush only lands in a second act (and the avatar load in a third).
    await settle();
    return container;
  }

  async function settle() {
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  function srcFor(path: string): string {
    return container!.querySelector(`[data-path="${path}"]`)?.textContent ?? "";
  }

  it("batches the commit's rows into one lookup and shows the owner avatar", async () => {
    mocks.gitWorkspaceOwners.mockResolvedValue([{ path: "/ws/a", login: "owner-a" }]);

    await render(
      <>
        <Harness path="/ws/a" />
        <Harness path="/ws/b" />
      </>,
    );

    expect(mocks.gitWorkspaceOwners).toHaveBeenCalledTimes(1);
    expect(mocks.gitWorkspaceOwners).toHaveBeenCalledWith(["/ws/a", "/ws/b"]);
    // 20px CSS chip → 2× bitmap, served by the backend cache as a data URL
    // (never a github.com URL in the webview); a repo without a GitHub owner
    // stays empty so the row keeps its folder glyph.
    expect(mocks.gitWorkspaceAvatar).toHaveBeenCalledWith("owner-a", 40);
    expect(srcFor("/ws/a")).toBe(cachedAvatar("owner-a", 40));
    expect(srcFor("/ws/b")).toBe("");
  });

  it("remembers both hits and misses, so a remount does not re-query", async () => {
    mocks.gitWorkspaceOwners.mockResolvedValue([{ path: "/ws/a", login: "owner-a" }]);
    await render(<Harness path="/ws/a" />);

    await act(async () => {
      root!.unmount();
    });
    root = createRoot(container!);
    await act(async () => {
      root!.render(<Harness path="/ws/a" />);
    });
    await settle();

    expect(mocks.gitWorkspaceOwners).toHaveBeenCalledTimes(1);
    expect(srcFor("/ws/a")).toBe(cachedAvatar("owner-a", 40));

    // A known-empty path (resolved to no owner) is cached the same way.
    requestWorkspaceOwners(["/ws/b"]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    requestWorkspaceOwners(["/ws/b"]);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mocks.gitWorkspaceOwners).toHaveBeenCalledTimes(2);
  });

  it("does not cache an IPC failure, so a later mount retries", async () => {
    mocks.gitWorkspaceOwners.mockRejectedValueOnce(new Error("ipc down"));
    await render(<Harness path="/ws/a" />);
    expect(srcFor("/ws/a")).toBe("");

    mocks.gitWorkspaceOwners.mockResolvedValueOnce([{ path: "/ws/a", login: "owner-a" }]);
    await act(async () => {
      root!.unmount();
    });
    root = createRoot(container!);
    await act(async () => {
      root!.render(<Harness path="/ws/a" />);
    });
    await settle();

    expect(mocks.gitWorkspaceOwners).toHaveBeenCalledTimes(2);
    expect(srcFor("/ws/a")).toBe(cachedAvatar("owner-a", 40));
  });

  it("asks the backend once per owner, however many rows share it", async () => {
    mocks.gitWorkspaceOwners.mockResolvedValue([
      { path: "/ws/a", login: "Same-Owner" },
      { path: "/ws/b", login: "same-owner" },
    ]);
    await render(
      <>
        <Harness path="/ws/a" />
        <Harness path="/ws/b" />
      </>,
    );
    expect(mocks.gitWorkspaceAvatar).toHaveBeenCalledTimes(1);
    expect(srcFor("/ws/a")).toBe(srcFor("/ws/b"));
    expect(srcFor("/ws/a")).not.toBe("");
  });

  it("keeps the folder glyph when the avatar is unavailable, and retries after an IPC failure", async () => {
    mocks.gitWorkspaceOwners.mockResolvedValue([{ path: "/ws/a", login: "owner-a" }]);
    mocks.gitWorkspaceAvatar.mockRejectedValueOnce(new Error("ipc down"));
    await render(<Harness path="/ws/a" />);
    expect(srcFor("/ws/a")).toBe("");

    await act(async () => {
      root!.unmount();
    });
    root = createRoot(container!);
    await act(async () => {
      root!.render(<Harness path="/ws/a" />);
    });
    await settle();
    expect(mocks.gitWorkspaceAvatar).toHaveBeenCalledTimes(2);
    expect(srcFor("/ws/a")).toBe(cachedAvatar("owner-a", 40));
  });
  describe("with GitHub avatars switched off (#69)", () => {
    function PersonFace({ login }: { login: string }) {
      const src = useGithubAvatarUrl(login, 20);
      return <span data-path={`person:${login}`}>{src ?? ""}</span>;
    }

    async function setEnabled(enabled: boolean) {
      await act(async () => {
        useGithubAvatarPreferenceStore.setState({ enabled });
      });
      await settle();
    }

    it("is on by default", () => {
      resetGithubAvatarPreferenceForTests();
      expect(useGithubAvatarPreferenceStore.getState().enabled).toBe(true);
    });

    it("never asks the backend for an owner or an avatar, so GitHub is not contacted", async () => {
      resetGithubAvatarPreferenceForTests();
      useGithubAvatarPreferenceStore.setState({ enabled: false });
      mocks.gitWorkspaceOwners.mockResolvedValue([{ path: "/ws/a", login: "owner-a" }]);

      await render(
        <>
          <Harness path="/ws/a" />
          <Harness path="/ws/b" />
          <PersonFace login="octocat" />
        </>,
      );
      requestWorkspaceOwners(["/ws/c"]);
      await settle();

      expect(mocks.gitWorkspaceOwners).not.toHaveBeenCalled();
      expect(mocks.gitWorkspaceAvatar).not.toHaveBeenCalled();
      expect(srcFor("/ws/a")).toBe("");
      expect(srcFor("person:octocat")).toBe("");
    });

    it("turning it on loads the avatars of rows already on screen", async () => {
      resetGithubAvatarPreferenceForTests();
      useGithubAvatarPreferenceStore.setState({ enabled: false });
      mocks.gitWorkspaceOwners.mockResolvedValue([{ path: "/ws/a", login: "owner-a" }]);
      await render(<Harness path="/ws/a" />);
      expect(mocks.gitWorkspaceAvatar).not.toHaveBeenCalled();

      await setEnabled(true);
      await settle();

      expect(mocks.gitWorkspaceOwners).toHaveBeenCalledWith(["/ws/a"]);
      expect(mocks.gitWorkspaceAvatar).toHaveBeenCalledWith("owner-a", 40);
      expect(srcFor("/ws/a")).toBe(cachedAvatar("owner-a", 40));
    });

    it("turning it off hides the avatar at once and asks nothing more", async () => {
      mocks.gitWorkspaceOwners.mockResolvedValue([
        { path: "/ws/a", login: "owner-a" },
        { path: "/ws/b", login: "owner-b" },
      ]);
      await render(<Harness path="/ws/a" />);
      expect(srcFor("/ws/a")).toBe(cachedAvatar("owner-a", 40));

      await setEnabled(false);
      expect(srcFor("/ws/a")).toBe("");

      await act(async () => {
        root!.render(
          <>
            <Harness path="/ws/a" />
            <Harness path="/ws/b" />
          </>,
        );
      });
      await settle();
      expect(mocks.gitWorkspaceOwners).toHaveBeenCalledTimes(1);
      expect(mocks.gitWorkspaceAvatar).toHaveBeenCalledTimes(1);
      expect(srcFor("/ws/b")).toBe("");
    });

    it("an answer that lands after switching off is not remembered as 'no avatar'", async () => {
      mocks.gitWorkspaceOwners.mockResolvedValue([{ path: "/ws/a", login: "owner-a" }]);
      let answer!: (url: string | null) => void;
      mocks.gitWorkspaceAvatar.mockImplementationOnce(
        () => new Promise<string | null>((resolve) => { answer = resolve; }),
      );
      await render(<Harness path="/ws/a" />);
      expect(mocks.gitWorkspaceAvatar).toHaveBeenCalledTimes(1);

      await setEnabled(false);
      // The backend read the switch as off and answered nothing.
      await act(async () => {
        answer(null);
      });
      await setEnabled(true);
      await settle();

      expect(mocks.gitWorkspaceAvatar).toHaveBeenCalledTimes(2);
      expect(srcFor("/ws/a")).toBe(cachedAvatar("owner-a", 40));
    });
  });
});
