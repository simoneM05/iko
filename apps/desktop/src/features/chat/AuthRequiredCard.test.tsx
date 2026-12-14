import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import {
  AuthRequiredCard,
  EngineLoginContext,
  isAuthRequiredText,
  type EngineLoginLauncher,
} from "@thock/chat/features/chat/components/AuthRequiredCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("isAuthRequiredText", () => {
  it.each([
    "Not logged in · Please run /login",
    "Invalid API key · Please run /login",
    "  not logged in  ",
  ])("recognizes %j", (text) => {
    expect(isAuthRequiredText(text)).toBe(true);
  });

  it.each([
    "",
    "ok",
    "To sign in to the dashboard, click Login in the top bar.",
    // A real answer that merely talks about /login stays an answer.
    `${"Here is how the login route works. ".repeat(10)}Please run /login to test it.`,
  ])("leaves %j as a normal reply", (text) => {
    expect(isAuthRequiredText(text)).toBe(false);
  });
});

describe("AuthRequiredCard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  async function render(launcher: EngineLoginLauncher | null, engine = "claude") {
    await act(async () =>
      root.render(
        <EngineLoginContext.Provider value={launcher}>
          <AuthRequiredCard engine={engine} text="Not logged in · Please run /login" />
        </EngineLoginContext.Provider>,
      ),
    );
    return container.querySelector("button");
  }

  it("keeps the CLI's own words visible", async () => {
    await render(null);
    expect(container.textContent).toContain("Not logged in · Please run /login");
    expect(container.querySelector("[role=alert]")).not.toBeNull();
  });

  it("has no button without a launcher or for an engine it cannot sign in", async () => {
    expect(await render(null)).toBeNull();
    const launcher = { canLogin: () => false, login: vi.fn() };
    expect(await render(launcher, "gemini")).toBeNull();
  });

  it("starts the engine login and reports the outcome", async () => {
    const login = vi.fn(async () => true);
    const button = await render({ canLogin: (e) => e === "claude", login });
    await act(async () => button!.click());
    expect(login).toHaveBeenCalledExactlyOnceWith("claude");
    expect(container.textContent).toContain(i18n.t("shell.auth.started"));
    expect(container.textContent).not.toContain(i18n.t("shell.auth.failed"));
  });

  it("says so when the terminal could not be opened", async () => {
    const button = await render({ canLogin: () => true, login: vi.fn(async () => false) });
    await act(async () => button!.click());
    expect(container.textContent).toContain(i18n.t("shell.auth.failed"));
  });
});
