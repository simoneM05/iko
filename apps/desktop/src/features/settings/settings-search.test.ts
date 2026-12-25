import { describe, expect, it } from "vitest";
import i18n from "@thock/i18n";
import {
  matchSettingsSearch,
  registerSettingsSearchEntries,
  settingsSearchEntries,
  type SettingsSearchEntry,
} from "@thock/settings/features/settings/settings-search";

const translate = (key: string) => i18n.t(key);

/** Entry with overridable coordinates; `labelText` is never used here, so the
 *  union stays satisfied without a cast. */
function entry(
  over: Partial<{
    page: string;
    anchor: string;
    labelKey: string;
    sectionKey: string;
    keywords: string[];
  }> = {},
): SettingsSearchEntry {
  return {
    page: over.page ?? "demo",
    anchor: over.anchor ?? "companionWhen",
    labelKey: over.labelKey ?? "companion.when.title",
    sectionKey: over.sectionKey ?? "prefs.menu.companion",
    ...(over.keywords ? { keywords: over.keywords } : {}),
  };
}

describe("matchSettingsSearch", () => {
  it("matches the row label", () => {
    const hits = matchSettingsSearch([entry()], "When it", translate);
    expect(hits).toEqual([
      {
        entry: entry(),
        label: i18n.t("companion.when.title"),
        section: i18n.t("prefs.menu.companion"),
      },
    ]);
  });

  it("matches the card heading, so \"Companion\" finds that card's rows", () => {
    const other = entry({ anchor: "companionSize", labelKey: "companion.size.title" });
    const hits = matchSettingsSearch([entry(), other], "Companion", translate);
    expect(hits.map((hit) => hit.entry.anchor)).toEqual([
      "companionWhen",
      "companionSize",
    ]);
  });

  it("matches aliases case-insensitively without rendering them", () => {
    const hits = matchSettingsSearch(
      [entry({ keywords: ["mascot", "buddy"] })],
      "MASCOT",
      translate,
    );
    expect(hits.map((hit) => hit.label)).toEqual([i18n.t("companion.when.title")]);
    expect(hits[0].label.toLowerCase()).not.toContain("mascot");
  });

  it("keeps declaration order and drops rows that do not match", () => {
    const hits = matchSettingsSearch(
      [
        entry({ anchor: "theme", labelKey: "prefs.look.theme" }),
        entry({ anchor: "companionEnabled", labelKey: "companion.enable" }),
        entry({ anchor: "companionSize", labelKey: "companion.size.title" }),
      ],
      "Size",
      translate,
    );
    expect(hits.map((hit) => hit.entry.anchor)).toEqual(["companionSize"]);
  });

  it("returns nothing for a blank or unmatched query", () => {
    expect(matchSettingsSearch([entry()], "   ", translate)).toEqual([]);
    expect(matchSettingsSearch([entry()], "zzz", translate)).toEqual([]);
  });

  it("strips i18next placeholders from the result label", () => {
    // A result row names the setting, not the count of what is behind it.
    const hits = matchSettingsSearch(
      [entry({ anchor: "history", labelKey: "demo.history" })],
      "Manage",
      (key) => (key === "demo.history" ? "Manage history ({{count}})" : translate(key)),
    );
    expect(hits[0].label).toBe("Manage history");
  });
});

describe("settingsSearchEntries", () => {
  it("registers each (page, anchor) once, so HMR re-runs stay harmless", () => {
    const before = settingsSearchEntries().length;
    const once = entry({ page: "register-test", anchor: "theme" });
    registerSettingsSearchEntries([once]);
    registerSettingsSearchEntries([once]);
    expect(settingsSearchEntries()).toHaveLength(before + 1);
  });
});
