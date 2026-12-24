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
const names = (rows: HTMLElement[]) => rows.map((row) => row.textContent);

describe("PermissionMenu", () => {
  it("offers every mode of Claude Code and reports the CLI's own id", async () => {
    const onChange = vi.fn();
    const rows = await open(["auto", "manual", "acceptEdits", "plan", "dontAsk", "bypass"], onChange);
    expect(names(rows)).toEqual(["Plan only", "Always asks", "Edits files", "Decides itself", "Only what's allowed", "No checks"]);
    expect(rows.some((row) => row.ariaDisabled === "true" || row.getAttribute("aria-disabled"))).toBe(false);
    await act(async () => rows[4].click());
    expect(onChange).toHaveBeenCalledWith("dontAsk");
  });

  it("leaves out Claude's own modes for the other engines and greys out the shared ones", async () => {
    const rows = await open(["auto", "plan", "bypass"]);
    expect(names(rows)).toEqual(["Plan only", "Always asks", "Decides itself", "No checks"]);
    expect(rows[1].getAttribute("aria-disabled")).toBe("true");
  });

  it("an icon alone, except for the mode that checks nothing", async () => {
    await act(async () => root.render(<PermissionMenu value="manual" />));
    const trigger = () => host.querySelector("button")!;
    expect(trigger().textContent).toBe("");
    expect(trigger().getAttribute("aria-label")).toBe("Permission: Always asks");
    await act(async () => root.render(<PermissionMenu value="bypass" />));
    expect(trigger().textContent).toBe("No checks");
  });

  it("explains the row pointed at, beside the list", async () => {
    const rows = await open(["auto", "plan", "bypass"]);
    const tip = () => document.querySelector("[data-glass-side]")?.textContent;
    expect(tip()).toBeUndefined();
    await act(async () => rows[0].focus());
    expect(tip()).toBe("Studies and proposes, touches nothing");
    await act(async () => rows[1].focus());
    expect(tip()).toContain("Not supported by the active CLI");
  });
});
