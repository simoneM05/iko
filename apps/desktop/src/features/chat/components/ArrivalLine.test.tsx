// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@thock/i18n";
import type { Arrival } from "@thock/chat/features/chat/arrivals";
import { ARRIVAL_ROLE } from "@thock/chat/features/chat/arrivals";
import { ArrivalLine } from "@thock/chat/features/chat/components/ArrivalLine";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(async () => {
  await i18n.changeLanguage("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const show = (args: Arrival, text: string, props: { taskName?: string; searched?: boolean; onOpenChat?: () => void } = {}) =>
  act(async () => root.render(
    <ArrivalLine message={{ role: ARRIVAL_ROLE, seq: 1, ts: null, text, args }} time="10:42" workspacePath="/ws" {...props} />,
  ));
const body = () => document.getElementById(head()!.getAttribute("aria-controls")!)?.textContent ?? "";
const head = () => container.querySelector<HTMLButtonElement>("button");

describe("ArrivalLine", () => {
  it("a permission the user gave is one line, not the words for the agent", async () => {
    await show({ kind: "kitsubi", name: "Kitsubi" }, "The user has now allowed you to read https://example.com. Go on from there.");
    expect(container.textContent).toContain("You allowed it: the agent goes on");
    expect(container.textContent).not.toContain("Another chat wrote this");
  });

  it("says who writes, and opens on what they wrote", async () => {
    await show({ kind: "chat", name: "Prices" }, "They changed.");
    expect(container.textContent).toContain("From the chat “Prices”");
    expect(container.textContent).toContain("They changed.");
    expect(container.textContent).toContain("10:42");
    expect(body()).not.toContain("They changed.");
    expect(head()!.getAttribute("aria-expanded")).toBe("false");
    await act(async () => head()!.click());
    expect(head()!.getAttribute("aria-expanded")).toBe("true");
    expect(body()).toContain("They changed.");
    expect(container.textContent).toContain("Another chat wrote this, not you.");
    await act(async () => head()!.click());
    expect(head()!.getAttribute("aria-expanded")).toBe("false");
  });

  it("goes to the chat that wrote it, when it is known", async () => {
    const onOpenChat = vi.fn();
    await show({ kind: "chat", name: "Prices" }, "They changed.", { onOpenChat, searched: true });
    const open = [...container.querySelectorAll("button")].find((button) => button.textContent === "Open the chat")!;
    await act(async () => open.click());
    expect(onOpenChat).toHaveBeenCalledOnce();
  });

  it("has nothing to open when the line says it all", async () => {
    await show({ kind: "agent", name: "Tests", status: "completed" }, "");
    expect(head()).toBeNull();
    expect(container.textContent).toContain("“Tests”");
    await show({ kind: "agent", name: "Tests", status: "completed" }, "All good.");
    expect(head()).toBeNull();
    await show({ kind: "agent", name: "Tests", status: "completed" }, "All good.\nThree files.");
    expect(head()).not.toBeNull();
  });

  it("says why a command failed: its last line, or its exit code", async () => {
    await show({ kind: "command", name: "pnpm build", status: "failed", code: 3 }, "building\nno such file");
    expect(container.querySelector("[data-status=failed]")).not.toBeNull();
    expect(container.textContent).toContain("no such file");
    await act(async () => head()!.click());
    expect(container.querySelector("pre")!.textContent).toBe("building\nno such file");
    await show({ kind: "command", name: "pnpm build", status: "failed", code: 3 }, "");
    expect(container.textContent).toContain("exit 3");
  });

  it("takes the name of the task when the notice has none, and never shows an empty one", async () => {
    await show({ kind: "agent", status: "completed" }, "Done", { taskName: "Returns" });
    expect(container.textContent).toContain("“Returns”");
    await show({ kind: "agent", status: "completed" }, "Done");
    expect(container.textContent).not.toContain("“”");
    expect(container.textContent).not.toContain("chat.arrived");
  });

  it("opens where a search stops", async () => {
    await show({ kind: "chat", name: "Prices" }, "First line.\nThe word.", { searched: true });
    expect(head()!.getAttribute("aria-expanded")).toBe("true");
    await act(async () => head()!.click());
    expect(head()!.getAttribute("aria-expanded")).toBe("false");
  });
});
