import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { McpConfigEntry, McpConfigSource, McpCrudForm, McpServerInput } from "@thock/mcp/features/mcp/types";

const api = vi.hoisted(() => ({ getRawEntry: vi.fn() }));

vi.mock("@thock/mcp/features/mcp/api", () => ({ mcpApi: api }));

// Keeps the transport layer's module-scope subscription inert (no Tauri here).
vi.mock("@thock/ipc/transport", () => ({
  isWeb: false,
  listen: async () => () => {},
}));

import "@thock/i18n";
import { McpConfigFormDialog, McpDeleteConfirmDialog } from "@thock/mcp/features/mcp/McpConfigFormDialog";

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// jsdom lacks CSS.escape, which react-aria's listbox calls when a Select
// opens. Transport keys are plain words, so a minimal polyfill suffices.
if (typeof window.CSS === "undefined" || typeof window.CSS.escape !== "function") {
  const css = (window.CSS ?? {}) as { escape?: (value: string) => string };
  css.escape = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
  window.CSS = css as typeof CSS;
}
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function remoteEntry(): McpConfigEntry {
  return {
    id: "codex_user:api",
    engine: "codex",
    name: "api",
    source: "codex_user",
    scope: "user",
    workspaceFile: false,
    path: "/home/u/.codex/config.toml",
    format: "toml",
    enabled: true,
    transport: "http",
    command: null,
    argsCount: 0,
    url: "https://example.test/mcp",
    envKeys: [],
    headerKeys: ["X-Team"],
    writable: true,
    readonlyReason: null,
    version: "v1",
  };
}

describe("McpConfigFormDialog", () => {
  let host: HTMLDivElement;
  let root: Root;
  let onSubmit: Mock<(input: McpServerInput) => Promise<void>>;
  let onClose: Mock<() => void>;

  beforeEach(() => {
    api.getRawEntry.mockReset();
    onSubmit = vi.fn<(input: McpServerInput) => Promise<void>>().mockResolvedValue();
    onClose = vi.fn<() => void>();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.innerHTML = "";
  });

  const render = async (
    mode: { kind: "create"; source: McpConfigSource } | { kind: "edit"; entry: McpConfigEntry },
    options: McpCrudForm = { transports: ["stdio", "http"], enabledOnCreate: true, workingDirectory: true },
  ) => {
    await act(async () => {
      root.render(
        <McpConfigFormDialog
          mode={mode.kind === "create"
            ? { ...mode, options, workspace: null, path: "/isolated/config" }
            : { ...mode, options, workspace: null }}
          onSubmit={onSubmit}
          onClose={onClose}
        />,
      );
    });
  };

  const textInputs = () =>
    Array.from(document.body.querySelectorAll<HTMLInputElement>('input[type="text"]'));
  const textareas = () =>
    Array.from(document.body.querySelectorAll<HTMLTextAreaElement>("textarea"));
  const button = (label: string) => {
    const found = Array.from(document.body.querySelectorAll("button")).find(
      (node) => node.textContent?.trim() === label,
    );
    if (!found) throw new Error(`no button "${label}"`);
    return found;
  };

  const type = async (
    node: HTMLInputElement | HTMLTextAreaElement,
    value: string,
  ) => {
    const proto =
      node instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const press = async (element: Element) => {
    await act(async () => {
      for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
        element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
    });
  };
  const options = () =>
    Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'));

  it("reads and shows the raw values of the given config file only after confirmation", async () => {
    const entry = remoteEntry();
    const path = "/isolated/actual/config.toml";
    api.getRawEntry.mockRejectedValueOnce({ code: "consent_required", message: path });
    api.getRawEntry.mockResolvedValueOnce({
      name: entry.name, transport: "http", command: "", args: [], cwd: "", env: [],
      url: entry.url, headers: [{ key: "Authorization", value: "example" }], enabled: true,
    });

    await render({ kind: "edit", entry });
    expect(api.getRawEntry).toHaveBeenCalledExactlyOnceWith(entry, null, null);
    expect(document.body.textContent).toContain(path);
    expect(textareas()).toHaveLength(0);
    await act(async () => button("Read configuration").click());
    expect(api.getRawEntry).toHaveBeenLastCalledWith(entry, null, path);
    expect(textareas()[0].value).toBe("Authorization=example");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("new stdio: an empty form cannot be submitted; args split by line, env vars split on the first =", async () => {
    await render({ kind: "create", source: "codex_user" });
    expect((button("Create") as HTMLButtonElement).disabled).toBe(true);

    const [name, command] = textInputs();
    const [args, env] = textareas();
    await type(name, "  fs  ");
    await type(command, "npx");
    await type(args, "-y\n\n  @mcp/server-fs  \n");
    await type(env, "TOKEN=a=b \nEMPTY\n=ignored");
    expect((button("Create") as HTMLButtonElement).disabled).toBe(false);

    await act(async () => button("Create").click());

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      name: "fs",
      transport: "stdio",
      command: "npx",
      // A blank line in the middle is an empty arg; a trailing extra Enter is not an arg.
      args: ["-y", "", "  @mcp/server-fs  "],
      cwd: "",
      env: [
        { key: "TOKEN", value: "a=b " },
        { key: "EMPTY", value: "" },
      ],
      url: "",
      headers: [],
      enabled: true,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("editing a remote server: the name is locked and the echoed old command is not submitted back", async () => {
    // Older files may hold both command and url; the submit must keep only the url side.
    api.getRawEntry.mockResolvedValue({
      name: "api",
      transport: "http",
      command: "stale-cmd",
      args: ["--old"],
      cwd: "/tmp",
      env: [{ key: "OLD", value: "1" }],
      url: "https://example.test/mcp",
      headers: [{ key: "X-Team", value: "core" }],
      enabled: true,
    } satisfies McpServerInput);
    await render({ kind: "edit", entry: remoteEntry() });

    expect(api.getRawEntry).toHaveBeenCalledWith(remoteEntry(), null, null);
    const [name, url] = textInputs();
    expect(name.value).toBe("api");
    expect(name.disabled).toBe(true);
    expect(url.value).toBe("https://example.test/mcp");
    expect(textareas()[0].value).toBe("X-Team=core");

    await act(async () => button("Save changes").click());

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "api",
        transport: "http",
        command: "",
        args: [],
        cwd: "",
        env: [],
        url: "https://example.test/mcp",
        headers: [{ key: "X-Team", value: "core" }],
      }),
    );
  });

  it("submit failure: shows the backend error and keeps the dialog open for fixing", async () => {
    onSubmit.mockRejectedValue(new Error("The config file was modified externally, refresh and try again"));
    await render({ kind: "create", source: "codex_user" });
    const [name, command] = textInputs();
    await type(name, "alpha");
    await type(command, "uvx");

    await act(async () => button("Create").click());

    expect(document.body.textContent).toContain("The config file was modified externally, refresh and try again");
    expect(onClose).not.toHaveBeenCalled();
    expect((button("Create") as HTMLButtonElement).disabled).toBe(false);
  });

  it("raw config read failure: shows the error and renders no savable empty form", async () => {
    api.getRawEntry.mockRejectedValue(new Error("MCP server \"api\" does not exist in the config file"));
    await render({ kind: "edit", entry: remoteEntry() });

    expect(document.body.textContent).toContain("MCP server \"api\" does not exist in the config file");
    expect(textInputs()).toHaveLength(0);
    expect((button("Save changes") as HTMLButtonElement).disabled).toBe(true);
  });

  it("saving as-is keeps empty args, leading/trailing spaces and multi-line env vars", async () => {
    const raw = {
      name: "api", transport: "stdio", command: "npx", cwd: "", url: "",
      args: ["", " value ", ""],
      env: [{ key: "PRIVATE_KEY", value: "first\r\nsecond " }],
      headers: [], enabled: true,
    } satisfies McpServerInput;
    api.getRawEntry.mockResolvedValue(raw);
    await render({ kind: "edit", entry: remoteEntry() });
    expect(textareas()[1].readOnly).toBe(true);
    expect(textareas().every((element) => element.labels?.length === 1)).toBe(true);
    await act(async () => button("Save changes").click());
    expect(onSubmit).toHaveBeenCalledWith(raw);
  });

  it("shows the reason when required fields are missing", async () => {
    await render({ kind: "create", source: "codex_user" });
    await type(textInputs()[0], "api");
    expect(document.body.textContent).toContain("Command must not be empty");
    expect(button("Create").disabled).toBe(true);
  });

  it("Claude create follows the native enable rules and offers the SSE transport", async () => {
    await render({ kind: "create", source: "claude_user" }, {
      transports: ["stdio", "http", "sse"], enabledOnCreate: false, workingDirectory: false,
    });
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
    await press(button("Command (stdio)"));
    expect(options().map((option) => option.textContent?.trim())).toEqual([
      "Command (stdio)", "Streamable HTTP", "SSE",
    ]);
    expect(document.body.textContent).toContain("The CLI defaults and workspace approvals");
  });

  it("switches transport from the dropdown and can untick 'enable after create'", async () => {
    await render({ kind: "create", source: "codex_user" });
    await type(textInputs()[0], "remote");
    await press(button("Command (stdio)"));
    await press(options().find((option) => option.textContent?.trim() === "Streamable HTTP")!);
    const [, url] = textInputs();
    await type(url, "https://example.test/mcp");
    await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button("Create").click());
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      name: "remote", transport: "http", url: "https://example.test/mcp", command: "", enabled: false,
    }));
  });

  it("shows backend reason codes as localized text", async () => {
    onSubmit.mockRejectedValue(Object.assign(new Error("duplicate_name"), { code: "conflict" }));
    await render({ kind: "create", source: "codex_user" });
    await type(textInputs()[0], "alpha");
    await type(textInputs()[1], "uvx");
    await act(async () => button("Create").click());
    expect(document.body.textContent).toContain("This source already has a server with this name. Choose another name.");
    expect(document.body.textContent).not.toContain("duplicate_name");

    api.getRawEntry.mockRejectedValue({ code: "format", message: "unsupported_field:args" });
    await act(async () => root.unmount());
    root = createRoot(host);
    await render({ kind: "edit", entry: remoteEntry() });
    expect(document.body.textContent).toContain("args in this config cannot be edited in the form. Edit the config file directly.");
  });

  it("OpenCode remote entries echo the URL and can be saved", async () => {
    const raw = { name: "api", transport: "http", command: "", args: [], cwd: "", env: [],
      url: "https://example.test/mcp", headers: [], enabled: false } satisfies McpServerInput;
    api.getRawEntry.mockResolvedValue(raw);
    await render({ kind: "edit", entry: { ...remoteEntry(), source: "opencode_user", engine: "opencode", transport: "remote" } }, {
      transports: ["stdio", "http"], enabledOnCreate: true, workingDirectory: false,
    });
    expect(textInputs().some((input) => input.value === raw.url)).toBe(true);
    await act(async () => button("Save changes").click());
    expect(onSubmit).toHaveBeenCalledWith(raw);
  });

  it("shows a delete version conflict inside the confirm dialog and requests a refresh on close", async () => {
    const onConfirm = vi.fn().mockRejectedValue(Object.assign(new Error("stale"), { code: "conflict" }));
    await act(async () => {
      root.render(<McpDeleteConfirmDialog entry={remoteEntry()} onConfirm={onConfirm} onClose={onClose} />);
    });
    await act(async () => button("Delete").click());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("The configuration has changed");
    expect(button("Delete").disabled).toBe(true);
    await act(async () => button("Cancel").click());
    expect(onClose).toHaveBeenCalledWith(true);
  });
});
