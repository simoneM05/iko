// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import { PermissionMenu } from "@thock/chat/components/application/ai-chat/permission-menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  await i18n.changeLanguage("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const open = async (supported: string[], onChange = vi.fn()) => {
  await act(async () => root.render(<PermissionMenu supported={supported} onChange={onChange} />));
  await act(async () => host.querySelector("button")!.click());
  return [...document.body.querySelectorAll<HTMLElement>('[role="radio"]')];
};
const names = (rows: HTMLElement[]) => rows.map((row) => row.querySelector("span span")!.textContent);

describe("PermissionMenu", () => {
  it("offers every mode of Claude Code and reports the CLI's own id", async () => {
    const onChange = vi.fn();
    const rows = await open(["auto", "manual", "acceptEdits", "plan", "dontAsk", "bypass"], onChange);
    expect(names(rows)).toEqual(["Auto", "Manual", "Accept edits", "Plan mode", "Don't ask", "Bypass all"]);
    expect(rows.some((row) => row.ariaDisabled === "true" || row.getAttribute("aria-disabled"))).toBe(false);
    await act(async () => rows[4].click());
    expect(onChange).toHaveBeenCalledWith("dontAsk");
  });

  it("leaves out Claude's own modes for the other engines and greys out the shared ones", async () => {
    const rows = await open(["auto", "plan", "bypass"]);
    expect(names(rows)).toEqual(["Auto", "Manual", "Plan mode", "Bypass all"]);
    expect(rows[1].getAttribute("aria-disabled")).toBe("true");
  });
});
