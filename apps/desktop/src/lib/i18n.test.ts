import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeLanguagePreference, resolveLanguage, systemLanguage } from "@thock/i18n";

afterEach(() => {
  localStorage.removeItem("thock.language");
  vi.restoreAllMocks();
  vi.resetModules();
});

it("keeps Italian and English as independent languages", async () => {
  const { default: i18n } = await import("@thock/i18n");
  for (const [language, confirm] of [["en", "Confirm"], ["it", "Conferma"]]) {
    await i18n.changeLanguage(language);
    expect(i18n.t("common.confirm")).toBe(confirm);
    expect(i18n.t("settings.langEn")).toBe("English");
    expect(i18n.t("settings.langIt")).toBe("Italiano");
    expect(document.documentElement.lang).toBe(language);
  }
});

it("ships no Chinese or Korean resources", async () => {
  const { default: i18n } = await import("@thock/i18n");
  expect(Object.keys(i18n.options.resources ?? {}).sort()).toEqual(["en", "it"]);
});

it("loads saved Italian before the first render, without a plugin", async () => {
  localStorage.setItem("thock.language", "it");
  const { default: i18n } = await import("@thock/i18n");
  expect(i18n.language).toBe("it");
  expect(i18n.t("common.confirm")).toBe("Conferma");
  expect(document.documentElement.lang).toBe("it");
});

it("follows the system when the saved language is retired or unknown", async () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["it-IT", "en-US"]);
  for (const saved of ["zh", "ko", "unknown", "system"]) {
    localStorage.setItem("thock.language", saved);
    vi.resetModules();
    const { default: i18n } = await import("@thock/i18n");
    expect(i18n.language).toBe("it");
  }
});

describe("language preference", () => {
  it("migrates retired and unknown values to the system language", () => {
    expect(normalizeLanguagePreference("it")).toBe("it");
    expect(normalizeLanguagePreference("en")).toBe("en");
    for (const value of ["zh", "ko", "", "system", undefined, null, 42]) {
      expect(normalizeLanguagePreference(value)).toBe("system");
    }
  });

  it("picks Italian for any it-* system locale, English otherwise", () => {
    expect(systemLanguage(["it-IT"])).toBe("it");
    expect(systemLanguage(["it"])).toBe("it");
    expect(systemLanguage(["it-CH", "de-CH"])).toBe("it");
    expect(systemLanguage(["en-US"])).toBe("en");
    expect(systemLanguage(["zh-CN"])).toBe("en");
    expect(systemLanguage(["de-DE", "it-IT"])).toBe("en");
    expect(systemLanguage([])).toBe("en");
  });

  it("resolves an explicit choice regardless of the system", () => {
    expect(resolveLanguage("en", ["it-IT"])).toBe("en");
    expect(resolveLanguage("it", ["en-US"])).toBe("it");
    expect(resolveLanguage("system", ["it-IT"])).toBe("it");
    expect(resolveLanguage("zh", ["fr-FR"])).toBe("en");
  });
});
