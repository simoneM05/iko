import { afterEach, describe, expect, it, vi } from "vitest";
import { markAppMounted } from "@thock/ipc/crash";

afterEach(() => {
  vi.useRealTimers();
  document.getElementById("boot-splash")?.remove();
  delete document.documentElement.dataset.appMounted;
});

describe("boot splash", () => {
  it("fades over the mounted app, then goes away", () => {
    vi.useFakeTimers();
    const splash = document.createElement("div");
    splash.id = "boot-splash";
    document.body.appendChild(splash);

    markAppMounted();
    expect(document.documentElement.dataset.appMounted).toBe("1");
    expect(splash.classList.contains("boot-splash-out")).toBe(true);
    expect(document.getElementById("boot-splash")).not.toBeNull();

    vi.advanceTimersByTime(300);
    expect(document.getElementById("boot-splash")).toBeNull();
  });

  it("mounting twice does nothing more, and no splash is fine", () => {
    markAppMounted();
    markAppMounted();
    expect(document.documentElement.dataset.appMounted).toBe("1");
  });
});
