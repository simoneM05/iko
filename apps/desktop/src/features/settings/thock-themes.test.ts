import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  allThemes,
  findTheme,
  registerThemes,
  THOCK_TOKEN_NAMES,
  validateThockTheme,
} from "@thock/themes/thock-themes";

// I JSON dei temi vivono nel pacchetto @thock/themes.
const THEMES_DIR = join(__dirname, "../../../../../packages/themes/src/themes");
const files = readdirSync(THEMES_DIR).filter((name) => name.endsWith(".json"));
const read = (name: string) => JSON.parse(readFileSync(join(THEMES_DIR, name), "utf8")) as unknown;

describe("temi JSON in src/themes", () => {
  it.each(files)("%s rispetta lo schema (tutti i token, del tipo giusto)", (name) => {
    expect(validateThockTheme(read(name))).toEqual([]);
  });

  it("ci sono i 7 temi del design più Classico chiaro e scuro, tutti caricati", () => {
    expect(files).toHaveLength(9);
    expect(allThemes()).toHaveLength(9);
    expect(findTheme("classico", "dark")?.native).toBe(true);
    expect(findTheme("classico", "light")?.native).toBe(true);
    expect(findTheme("grafite", "dark")?.name).toBe("Grafite");
    // Un tema esiste solo per lo schema per cui è disegnato.
    expect(findTheme("grafite", "light")).toBeUndefined();
  });

  it("id e schema sono unici", () => {
    const keys = allThemes().map((theme) => `${theme.id}/${theme.scheme}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("ogni pacchetto di caratteri citato da un tema è importato in src/index.css", () => {
    const css = readFileSync(join(__dirname, "../../index.css"), "utf8");
    const packages = new Set(allThemes().flatMap((theme) => theme.fonts));
    for (const pkg of packages) expect(css, pkg).toContain(`@import "${pkg}`);
  });
});

describe("validateThockTheme", () => {
  const valid = read("grafite.json") as { tokens: Record<string, string> };

  it("segnala un token mancante, uno del tipo sbagliato e uno sconosciuto", () => {
    const { bg: _bg, ...rest } = valid.tokens;
    const broken = {
      ...valid,
      tokens: { ...rest, radius: "rosso", "label-case": "maiuscolo", extra: "#fff" },
    };
    expect(validateThockTheme(broken)).toEqual(
      expect.arrayContaining([
        "tokens.bg: manca",
        expect.stringMatching(/^tokens\.radius: /),
        expect.stringMatching(/^tokens\.label-case: /),
        "tokens.extra: token sconosciuto",
      ]),
    );
  });

  it("rifiuta valori che potrebbero uscire dalla dichiarazione CSS", () => {
    const broken = { ...valid, tokens: { ...valid.tokens, shadow: "none; } body { display: none" } };
    expect(validateThockTheme(broken)).toEqual([
      expect.stringMatching(/^tokens\.shadow: contiene caratteri non ammessi/),
    ]);
  });

  it("rifiuta schema e caratteri non validi", () => {
    expect(validateThockTheme({ ...valid, scheme: "grigio" })).toContain(
      'scheme: deve essere "dark" o "light"',
    );
    expect(validateThockTheme({ ...valid, fonts: ["https://fonts.googleapis.com"] })).toContain(
      "fonts: deve essere un elenco di pacchetti @fontsource",
    );
  });

  it("lo schema copre tutti i token della tavola del design", () => {
    expect(THOCK_TOKEN_NAMES).toHaveLength(40);
  });
});

describe("registerThemes (aggancio per temi esterni)", () => {
  it("aggiunge un tema valido e scarta quelli rotti", () => {
    const custom = { ...(read("carta.json") as object), id: "mio", name: "Mio" };
    const problems = registerThemes([custom, { id: "rotto" }]);
    expect(problems.length).toBeGreaterThan(0);
    expect(findTheme("mio", "light")?.name).toBe("Mio");
    expect(findTheme("rotto", "light")).toBeUndefined();
  });
});
