// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({ githubSignInStart: vi.fn(), githubSignInWait: vi.fn(), githubSignInCancel: vi.fn() }));
vi.mock("@thock/ipc/ipc", () => ({ ipc }));
vi.mock("@thock/ipc/platform", () => ({ openExternal: vi.fn() }));
import { useGithubSignIn } from "./GithubSignIn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let hook: ReturnType<typeof useGithubSignIn>;
const onConnected = vi.fn();
function Probe() {
  hook = useGithubSignIn(onConnected);
  return null;
}
const code = (id: string) => ({ id, userCode: "ABCD-1234", verificationUrl: "https://github.com/login/device" });

beforeEach(() => {
  vi.resetAllMocks();
  ipc.githubSignInCancel.mockResolvedValue(undefined);
  root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
});
afterEach(() => act(() => root.unmount()));

describe("GitHub sign-in", () => {
  it("asks GitHub nothing until the user clicks", () => {
    expect(ipc.githubSignInStart).not.toHaveBeenCalled();
  });
  it("reports the account once approved", async () => {
    ipc.githubSignInStart.mockResolvedValue(code("1"));
    ipc.githubSignInWait.mockResolvedValue({ login: "me" });
    await act(() => hook.start());
    expect(onConnected).toHaveBeenCalledWith("me");
    expect(hook.pending).toBeNull();
  });
  it("cancel stops the backend and ignores a late approval", async () => {
    let approve!: (a: { login: string }) => void;
    ipc.githubSignInStart.mockResolvedValue(code("1"));
    ipc.githubSignInWait.mockReturnValue(new Promise((r) => (approve = r)));
    await act(async () => void hook.start());
    expect(hook.pending?.id).toBe("1");
    act(() => hook.cancel());
    await act(async () => approve({ login: "me" }));
    expect(ipc.githubSignInCancel).toHaveBeenCalledWith("1");
    expect(onConnected).not.toHaveBeenCalled();
    expect(hook.pending).toBeNull();
  });
  it("cancels a code that arrives after leaving the page", async () => {
    let arrive!: (c: ReturnType<typeof code>) => void;
    ipc.githubSignInStart.mockReturnValue(new Promise((r) => (arrive = r)));
    await act(async () => void hook.start());
    act(() => root.unmount());
    await act(async () => arrive(code("late")));
    expect(ipc.githubSignInCancel).toHaveBeenCalledWith("late");
    expect(ipc.githubSignInWait).not.toHaveBeenCalled();
    root = createRoot(document.createElement("div"));
  });
  it("shows a refusal", async () => {
    ipc.githubSignInStart.mockResolvedValue(code("1"));
    ipc.githubSignInWait.mockRejectedValue("github.err.sign_in_denied");
    await act(() => hook.start());
    expect(hook.error).toBe("github.err.sign_in_denied");
  });
});
