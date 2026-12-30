import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc, type CodexAccount } from "@thock/ipc";
import type { CodexLoginPrompt } from "@thock/ipc/events";
import i18n from "@thock/i18n";
import { PSEUDO_LOCAL } from "@thock/workbench/features/settings/providers";
import { AuthRequiredCard } from "@thock/chat/features/chat/components/AuthRequiredCard";
import { useCodexSignIn } from "@thock/chat/features/chat/codex-sign-in";
import { signInRefusal } from "@thock/chat/features/chat/sign-in-refusal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bridge = vi.hoisted(() => ({
  prompt: undefined as undefined | ((prompt: CodexLoginPrompt) => void),
  unlisten: vi.fn(),
  openExternal: vi.fn(),
}));
vi.mock("@thock/ipc/events", async (original) => ({
  ...(await original<object>()),
  listenCodexLogin: async (cb: typeof bridge.prompt) => {
    bridge.prompt = cb;
    return bridge.unlisten;
  },
}));
vi.mock("@thock/ipc/platform", async (original) => ({
  ...(await original<object>()),
  isWeb: false,
  openExternal: bridge.openExternal,
}));

const nobody: CodexAccount = { kind: null, plan: null, needsOpenai: true };
const plus: CodexAccount = { kind: "chatgpt", plan: "plus", needsOpenai: true };
const t = (key: string, options?: Record<string, unknown>) => i18n.t(`shell.auth.codex.${key}`, options);

describe("Codex sign-in from the chat", () => {
  let container: HTMLDivElement;
  let root: Root;
  let finish: { ok: (account: CodexAccount | null) => void; fail: (reason: string) => void };
  let where = "";
  const onResend = vi.fn();
  const account = vi.spyOn(ipc, "codexAccount");
  const login = vi.spyOn(ipc, "codexLogin");
  const cancel = vi.spyOn(ipc, "codexLoginCancel");
  const config = vi.spyOn(ipc, "getCliConfig");
  const setProvider = vi.spyOn(ipc, "setCurrentProvider");

  const Where = () => {
    const { pathname, search } = useLocation();
    where = pathname + search;
    return null;
  };
  const text = () => container.textContent ?? "";
  const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === label);
  const click = (label: string) => act(async () => button(label)!.click());
  const jobId = () => login.mock.lastCall![0];
  const prompt = (over: Partial<CodexLoginPrompt> = {}) =>
    act(async () => bridge.prompt!({ jobId: jobId(), url: "https://auth.example/authorize", code: null, ...over }));
  const render = () => act(async () => root.render(
    <MemoryRouter><Where /><AuthRequiredCard engine="codex" text="401 Unauthorized" onResend={onResend} /></MemoryRouter>,
  ));

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    vi.clearAllMocks();
    account.mockResolvedValue(nobody);
    login.mockImplementation(() => new Promise((ok, fail) => { finish = { ok, fail }; }));
    cancel.mockResolvedValue(undefined);
    config.mockResolvedValue({} as never);
    setProvider.mockResolvedValue(undefined);
    useCodexSignIn.setState({ phase: { name: "idle" }, account: undefined, checking: false });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("offers the subscription first and starts nothing by itself", async () => {
    await render();
    expect(text()).toContain(t("body"));
    expect(container.querySelector("button")!.textContent).toBe(t("chatgpt"));
    expect(text()).toContain(t("chatgptLine"));
    expect(login).not.toHaveBeenCalled();
  });

  it("signs in through the browser, then sends the message again", async () => {
    await render();
    await click(t("chatgpt"));
    expect(login).toHaveBeenCalledExactlyOnceWith(expect.any(String), false);
    await prompt();
    expect(bridge.openExternal).toHaveBeenCalledExactlyOnceWith("https://auth.example/authorize");
    expect(text()).toContain(t("waiting"));
    await act(async () => finish.ok(plus));
    expect(text()).toContain(t("withPlan", { plan: "Plus" }));
    expect(text()).not.toContain(t("body"));
    expect(text()).not.toContain("401");
    expect(bridge.unlisten).toHaveBeenCalledOnce();
    expect(setProvider).not.toHaveBeenCalled();
    await click(t("resend"));
    expect(onResend).toHaveBeenCalledOnce();
  });

  it("leaves a channel for the account just signed in", async () => {
    config.mockResolvedValue({ codex: { current: "my-key", providers: {} } } as never);
    await render();
    await click(t("chatgpt"));
    await act(async () => finish.ok(plus));
    expect(setProvider).toHaveBeenCalledExactlyOnceWith("codex", PSEUDO_LOCAL);
  });

  it("shows the code to type when the browser is elsewhere", async () => {
    await render();
    await click(t("chatgpt"));
    const first = jobId();
    await prompt();
    await click(t("useCode"));
    expect(login).toHaveBeenLastCalledWith(expect.any(String), true);
    expect(jobId()).not.toBe(first);
    await prompt({ code: "ABCD-1234" });
    expect(text()).toContain("ABCD-1234");
    expect(button(t("useCode"))).toBeUndefined();
  });

  it("ignores another sign-in's page and one called off", async () => {
    await render();
    await click(t("chatgpt"));
    await prompt({ jobId: "other" });
    expect(bridge.openExternal).not.toHaveBeenCalled();
    const mine = jobId();
    await click(t("cancel"));
    expect(cancel).toHaveBeenCalledExactlyOnceWith(mine);
    await prompt();
    await act(async () => finish.ok(plus));
    expect(bridge.openExternal).not.toHaveBeenCalled();
    expect(button(t("chatgpt"))).toBeTruthy();
    expect(button(t("resend"))).toBeUndefined();
  });

  it("says why it failed and tries again the same way", async () => {
    await render();
    await click(t("chatgpt"));
    await prompt();
    await click(t("useCode"));
    await act(async () => finish.fail("codes are off for this workspace"));
    expect(text()).toContain(`${t("failed")} codes are off for this workspace`);
    await click(t("retry"));
    expect(login).toHaveBeenLastCalledWith(expect.any(String), true);
  });

  it("says when the subscription is not what is in use", async () => {
    account.mockResolvedValue({ ...nobody, kind: "apiKey" });
    await render();
    expect(text()).toContain(t("withKey"));
    expect(button(t("toSubscription"))).toBeTruthy();
  });

  it("offers no ChatGPT sign-in for a provider that has none", async () => {
    account.mockResolvedValue({ ...nobody, needsOpenai: false });
    await render();
    expect(text()).toContain(t("ownProvider"));
    expect(container.querySelector("button")).toBeNull();
  });

  it("still lets sign in when Codex cannot say who is in", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    account.mockRejectedValue("no app-server");
    await render();
    expect(button(t("chatgpt"))).toBeTruthy();
  });

  it("leads to the settings for an API key", async () => {
    await render();
    await click(t("key"));
    expect(where).toBe("/settings?page=cli:codex");
  });
});

it("tells a missing sign-in from any other error", () => {
  expect(signInRefusal("AuthRequired: 401 Unauthorized")).toBe("401 Unauthorized");
  expect(signInRefusal("stream disconnected")).toBeNull();
  expect(signInRefusal(null)).toBeNull();
});
