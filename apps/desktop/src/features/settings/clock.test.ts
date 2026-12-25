import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clockOptions, clockTime } from "@thock/ui/kit/clock";
import { resetUiPrefsCache, setUiPref } from "@thock/ui/kit/ui-prefs";

const at = (hour: number, minute: number) => new Date(2026, 0, 1, hour, minute);

describe("clock preference", () => {
  const forget = () => {
    localStorage.clear();
    resetUiPrefsCache();
  };
  beforeEach(forget);
  afterEach(forget);

  it("leaves the language to decide by default", () => {
    expect(clockOptions()).toEqual({});
  });

  it("writes midnight and noon right in both clocks", () => {
    setUiPref("clock", "24");
    expect(clockTime(at(0, 5), "en")).toBe("00:05");
    expect(clockTime(at(14, 30), "en")).toBe("14:30");
    setUiPref("clock", "12");
    // ICU may put a narrow space before AM / PM.
    const spaced = (text: string) => text.replace(/\s/g, " ");
    expect(spaced(clockTime(at(0, 5), "en"))).toBe("12:05 AM");
    expect(spaced(clockTime(at(12, 0), "en"))).toBe("12:00 PM");
    expect(spaced(clockTime(at(14, 30), "en"))).toBe("2:30 PM");
  });
});
