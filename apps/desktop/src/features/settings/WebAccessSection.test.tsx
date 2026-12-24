import { vi } from "vitest";

const { storage } = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const localStorageMock = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, val: string) => storage.set(key, String(val)),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
    key: (index: number) => Array.from(storage.keys())[index] ?? null,
    get length() {
      return storage.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: localStorageMock,
    writable: true,
    configurable: true,
  });
  if (typeof globalThis.CSS === "undefined") {
    (globalThis as unknown as { CSS: { escape: (s: string) => string } }).CSS = {
      escape: (s: string) => s,
    };
  } else if (!globalThis.CSS.escape) {
    globalThis.CSS.escape = (s: string) => s;
  }
  return { storage };
});

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const webAccessStatus = vi.fn();
const webAccessStart = vi.fn();
const webAccessStop = vi.fn();
const webAccessRotateToken = vi.fn();
const webAccessBindOptions = vi.fn();
const getAppSettings = vi.fn();
const updateAppSettings = vi.fn();

vi.mock("@thock/ipc", () => ({
  ipc: {
    webAccessStatus: () => webAccessStatus(),
    webAccessStart: () => webAccessStart(),
    webAccessStop: () => webAccessStop(),
    webAccessRotateToken: () => webAccessRotateToken(),
    webAccessBindOptions: () => webAccessBindOptions(),
    getAppSettings: () => getAppSettings(),
    updateAppSettings: (settings: unknown) => updateAppSettings(settings),
  },
}));

vi.mock("@thock/ipc/platform", () => ({
  isWeb: false,
}));

import "@thock/i18n";
import { WebAccessSection } from "@thock/settings/features/settings/WebAccessSection";
import {
  WEB_ACCESS_AUTO_START_KEY,
  WEB_ACCESS_SELECTED_IP_KEY,
} from "@thock/settings/features/settings/web-access-keys";

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  storage.clear();
  webAccessStatus.mockReset().mockResolvedValue(null);
  webAccessStart.mockReset();
  webAccessStop.mockReset().mockResolvedValue(undefined);
  webAccessBindOptions.mockReset().mockResolvedValue({
    defaultAddress: "192.168.1.100",
    addresses: [
      { ip: "192.168.1.100", label: "192.168.1.100 (wlan0)" },
      { ip: "100.88.99.11", label: "100.88.99.11 (Tailscale)" },
      { ip: "127.0.0.1", label: "127.0.0.1 (Localhost)" },
    ],
  });
  getAppSettings.mockReset().mockResolvedValue({ webAccessAutoStart: false });
  updateAppSettings.mockReset().mockResolvedValue(undefined);

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Select triggers in render order: listen address first, host IP last. */
function selectTriggers() {
  return Array.from(container.querySelectorAll("button[role='combobox']"));
}

async function pickOption(trigger: Element | undefined, text: string) {
  expect(trigger).toBeTruthy();
  await act(async () => {
    trigger?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  const option = Array.from(document.querySelectorAll("[role='option']")).find((opt) =>
    opt.textContent?.includes(text),
  );
  expect(option).toBeTruthy();
  await act(async () => {
    option?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

async function render() {
  await act(async () => {
    root.render(<WebAccessSection />);
  });
}

describe("WebAccessSection", () => {
  it("renders stopped state and auto-start toggle when not running", async () => {
    await render();

    expect(container.textContent).toContain("Stopped");
    expect(container.textContent).toContain("Start web access");
    expect(container.textContent).toContain("Auto-start on launch");

    const autoStartSwitch = container.querySelector<HTMLInputElement>(
      `[role="switch"]`,
    );
    expect(autoStartSwitch).toBeTruthy();
    expect(autoStartSwitch?.getAttribute("aria-checked")).toBe("false");
  });

  it("toggles auto-start and persists to storage and app settings", async () => {
    await render();

    const autoStartSwitch = container.querySelector<HTMLInputElement>(
      `[role="switch"]`,
    );
    expect(autoStartSwitch).toBeTruthy();

    await act(async () => {
      autoStartSwitch?.click();
    });

    expect(storage.get(WEB_ACCESS_AUTO_START_KEY)).toBe("1");
    expect(updateAppSettings).toHaveBeenCalledWith(
      expect.objectContaining({ webAccessAutoStart: true }),
    );
  });

  it("renders IP selector and updates display URL when running with multiple IPs", async () => {
    webAccessStatus.mockResolvedValue({
      url: "http://192.168.1.100:7316/?token=mock-token",
      port: 7316,
      token: "mock-token",
      lanIp: "192.168.1.100",
      availableIps: [
        { ip: "192.168.1.100", label: "192.168.1.100 (Wi-Fi)" },
        { ip: "100.88.99.11", label: "100.88.99.11 (Tailscale)" },
        { ip: "127.0.0.1", label: "127.0.0.1 (Localhost)" },
      ],
    });

    await render();

    expect(container.textContent).toContain("Running");
    expect(container.textContent).toContain("Stop");
    expect(container.textContent).toContain("Host IP / Interface");
    expect(container.textContent).toContain("http://192.168.1.100:7316/?token=mock-token");

    expect(selectTriggers()).toHaveLength(2);
  });

  it("changes display URL when selecting a different IP from the dropdown", async () => {
    webAccessStatus.mockResolvedValue({
      url: "http://192.168.1.100:7316/?token=mock-token",
      port: 7316,
      token: "mock-token",
      lanIp: "192.168.1.100",
      availableIps: [
        { ip: "192.168.1.100", label: "192.168.1.100 (Wi-Fi)" },
        { ip: "100.88.99.11", label: "100.88.99.11 (Tailscale)" },
      ],
    });

    await render();

    await pickOption(selectTriggers().at(-1), "Tailscale");

    expect(container.textContent).toContain("http://100.88.99.11:7316/?token=mock-token");
    expect(storage.get(WEB_ACCESS_SELECTED_IP_KEY)).toBe("100.88.99.11");
  });

  it("remembers previously selected IP from localStorage", async () => {
    storage.set(WEB_ACCESS_SELECTED_IP_KEY, "100.88.99.11");

    webAccessStatus.mockResolvedValue({
      url: "http://192.168.1.100:7316/?token=mock-token",
      port: 7316,
      token: "mock-token",
      lanIp: "192.168.1.100",
      availableIps: [
        { ip: "192.168.1.100", label: "192.168.1.100 (Wi-Fi)" },
        { ip: "100.88.99.11", label: "100.88.99.11 (Tailscale)" },
      ],
    });

    await render();

    expect(container.textContent).toContain("http://100.88.99.11:7316/?token=mock-token");
  });

  it("stops running when clicking the stop button", async () => {
    webAccessStatus.mockResolvedValue({
      url: "http://192.168.1.100:7316/?token=mock-token",
      port: 7316,
      token: "mock-token",
      lanIp: "192.168.1.100",
      availableIps: [{ ip: "192.168.1.100", label: "192.168.1.100" }],
    });

    await render();

    const stopButton = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Stop",
    );
    expect(stopButton).toBeTruthy();

    await act(async () => {
      stopButton?.click();
    });

    expect(webAccessStop).toHaveBeenCalled();
    expect(container.textContent).toContain("Stopped");
  });

  it("renders port and token inputs and updates settings on change", async () => {
    getAppSettings.mockResolvedValue({
      webAccessAutoStart: false,
      webAccessPort: 14200,
      webAccessToken: "test-token-12345",
    });

    await render();

    expect(container.textContent).toContain("Service Port");
    expect(container.textContent).toContain("Access Token");

    const portInput = container.querySelector<HTMLInputElement>(
      `input[aria-label="Service Port"]`,
    );
    expect(portInput?.value).toBe("14200");

    const tokenInput = container.querySelector<HTMLInputElement>(
      `input[aria-label="Access Token"]`,
    );
    expect(tokenInput?.value).toBe("test-token-12345");
  });

  it("allows rotating token and shows restart notice when running", async () => {
    webAccessRotateToken.mockResolvedValue("new-token-67890");
    webAccessStatus.mockResolvedValue({
      url: "http://192.168.1.100:7316/?token=mock-token",
      port: 7316,
      token: "mock-token",
      lanIp: "192.168.1.100",
      availableIps: [{ ip: "192.168.1.100", label: "192.168.1.100" }],
    });

    await render();

    const rotateBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Regenerate"),
    );
    expect(rotateBtn).toBeTruthy();

    await act(async () => {
      rotateBtn?.click();
    });

    expect(webAccessRotateToken).toHaveBeenCalled();
    expect(container.textContent).toContain("Settings saved. Restart service to apply the new port, token or listen address");
    expect(container.textContent).toContain("Restart Service");
  });

  // React controlled inputs ignore direct value assignment; drive them with
  // the native setter + input event, and blur via focusout (React's onBlur).
  function setInputValue(input: HTMLInputElement, value: string) {
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    nativeSetter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("treats port 0 as auto assign, never clamps it to port 1", async () => {
    await render();

    const portInput = container.querySelector<HTMLInputElement>(
      `input[aria-label="Service Port"]`,
    );
    expect(portInput).toBeTruthy();

    await act(async () => {
      setInputValue(portInput!, "0");
    });
    await act(async () => {
      portInput!.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });

    expect(updateAppSettings).toHaveBeenCalledWith(
      expect.objectContaining({ webAccessPort: null }),
    );
    expect(updateAppSettings).not.toHaveBeenCalledWith(
      expect.objectContaining({ webAccessPort: 1 }),
    );
    expect(portInput!.value).toBe("");
  });

  it("rejects a custom token shorter than 16 characters", async () => {
    await render();

    const tokenInput = container.querySelector<HTMLInputElement>(
      `input[aria-label="Access Token"]`,
    );
    expect(tokenInput).toBeTruthy();

    await act(async () => {
      setInputValue(tokenInput!, "abc");
    });
    await act(async () => {
      tokenInput!.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });

    expect(updateAppSettings).not.toHaveBeenCalledWith(
      expect.objectContaining({ webAccessToken: "abc" }),
    );
    expect(container.textContent).toContain("Access token too short");
  });

  describe("listen address", () => {
    it("defaults to the automatic private address, without the all-interfaces warning", async () => {
      getAppSettings.mockResolvedValue({ webAccessAutoStart: false, webAccessBindAddress: null });
      await render();

      expect(container.textContent).toContain("Listen on");
      expect(selectTriggers()[0]?.textContent).toContain("Automatic (192.168.1.100)");
      expect(container.textContent).not.toContain("Listening on all interfaces");
    });

    it("saves a chosen address, and automatic as null", async () => {
      await render();

      await pickOption(selectTriggers()[0], "100.88.99.11 (Tailscale)");
      expect(updateAppSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ webAccessBindAddress: "100.88.99.11" }),
      );

      await pickOption(selectTriggers()[0], "Automatic");
      expect(updateAppSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ webAccessBindAddress: null }),
      );
    });

    it("offers all interfaces only as an explicit choice, with a visible warning", async () => {
      await render();
      expect(container.textContent).not.toContain("Listening on all interfaces");

      await pickOption(selectTriggers()[0], "All interfaces (0.0.0.0)");
      expect(updateAppSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ webAccessBindAddress: "0.0.0.0" }),
      );
      expect(container.querySelector("[role='alert']")?.textContent).toContain(
        "Listening on all interfaces",
      );
    });

    it("keeps a migrated 0.0.0.0 setting working and shows the warning", async () => {
      getAppSettings.mockResolvedValue({
        webAccessAutoStart: true,
        webAccessToken: "existing-token-123456",
        webAccessBindAddress: "0.0.0.0",
      });
      webAccessStatus.mockResolvedValue({
        url: "http://192.168.1.100:7316/?token=existing-token-123456",
        port: 7316,
        token: "existing-token-123456",
        lanIp: "192.168.1.100",
        bindAddress: "0.0.0.0",
        bindChoice: "0.0.0.0",
        availableIps: [{ ip: "192.168.1.100", label: "192.168.1.100 (wlan0)" }],
      });
      await render();

      expect(container.textContent).toContain("Running");
      expect(selectTriggers()[0]?.textContent).toContain("All interfaces (0.0.0.0)");
      expect(container.textContent).toContain("Listening on all interfaces");
      expect(container.textContent).not.toContain("Restart Service");
    });

    it("bound to one address: the URL uses it and the host picker is hidden", async () => {
      getAppSettings.mockResolvedValue({ webAccessBindAddress: "192.168.1.100" });
      webAccessStatus.mockResolvedValue({
        url: "http://192.168.1.100:7316/?token=mock-token",
        port: 7316,
        token: "mock-token",
        lanIp: "192.168.1.100",
        bindAddress: "192.168.1.100",
        bindChoice: "192.168.1.100",
        availableIps: [
          { ip: "192.168.1.100", label: "192.168.1.100 (wlan0)" },
          { ip: "100.88.99.11", label: "100.88.99.11 (Tailscale)" },
        ],
      });
      storage.set(WEB_ACCESS_SELECTED_IP_KEY, "100.88.99.11");
      await render();

      expect(selectTriggers()).toHaveLength(1);
      expect(container.textContent).not.toContain("Host IP / Interface");
      expect(container.textContent).toContain("http://192.168.1.100:7316/?token=mock-token");
    });

    it("asks for a restart when the running bridge was started with another choice", async () => {
      webAccessStatus.mockResolvedValue({
        url: "http://192.168.1.100:7316/?token=mock-token",
        port: 7316,
        token: "mock-token",
        lanIp: "192.168.1.100",
        bindAddress: "192.168.1.100",
        bindChoice: null,
        availableIps: [{ ip: "192.168.1.100", label: "192.168.1.100 (wlan0)" }],
      });
      await render();
      expect(container.textContent).not.toContain("Restart Service");

      await pickOption(selectTriggers()[0], "All interfaces");
      expect(container.textContent).toContain("Restart Service");
    });

    it("keeps a saved address that is no longer on this computer visible", async () => {
      getAppSettings.mockResolvedValue({ webAccessBindAddress: "10.9.8.7" });
      await render();

      expect(selectTriggers()[0]?.textContent).toContain("10.9.8.7 (not found on this computer)");
    });
  });
});
