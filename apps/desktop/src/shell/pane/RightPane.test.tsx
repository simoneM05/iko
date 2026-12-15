// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@thock/i18n";
import { panelTabRegistry } from "@thock/ipc/registry";
import { useTerminalStore } from "@thock/terminal/features/terminal/store";
import type { PaneId } from "../layout-state";

const log = vi.hoisted(() => [] as string[]);
vi.mock("@thock/terminal/features/terminal/TerminalView", () => ({
  TerminalView: ({ cwd }: { cwd: string }) => {
    useEffect(() => {
      log.push(`shell ${cwd}`);
      return () => void log.push(`shell gone ${cwd}`);
    }, [cwd]);
    return null;
  },
}));
import { RightPane } from "./RightPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
const show = (pane: PaneId | null, workspacePath = "/a") =>
  act(async () => root.render(<RightPane pane={pane} shown={pane !== null} workspacePath={workspacePath} width={480} />));

beforeEach(() => {
  log.length = 0;
  useTerminalStore.setState({ tabsByWorkspace: {}, activeByWorkspace: {} });
  for (const id of ["files", "changes"]) {
    panelTabRegistry.register({
      id,
      label: () => id,
      component: ({ visible }) => {
        useEffect(() => void log.push(`mount ${id}`), []);
        return <p>{`${id} ${visible ? "on" : "off"}`}</p>;
      },
    });
  }
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("mounts a content when first opened, then keeps it", async () => {
  await show("changes");
  expect(log).toEqual(["mount changes"]);
  await show("files");
  await show("changes");
  await show(null);
  await show("changes");
  expect(log).toEqual(["mount changes", "mount files"]);
  expect(host.textContent).toContain("changes on");
  expect(host.textContent).toContain("files off");
});

it("keeps the shell through a switch, and starts none while hidden", async () => {
  await show("terminal");
  expect(log).toEqual(["shell /a"]);
  await show("files");
  await show("terminal");
  expect(log.filter((l) => l.startsWith("shell"))).toEqual(["shell /a"]);
  await show("files", "/b");
  expect(useTerminalStore.getState().tabsByWorkspace["/b"]).toBeUndefined();
  expect(log).not.toContain("shell /b");
  await show("terminal", "/b");
  expect(log).toContain("shell /b");
});
