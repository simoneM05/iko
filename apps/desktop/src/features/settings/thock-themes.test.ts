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

// La mappatura deve raggiungere tutti e tre i sistemi di token che i
// componenti leggono: quelli vecchi di theme.css, quelli shadcn/ui e quelli
// del kit. Un token dimenticato lascia una parte dell'interfaccia sul grigio
// della base qualunque tema si scelga (era così per shadcn e kit).
describe("thock-mapping.css copre ogni sistema di token", () => {
  const mapping = readFileSync(join(THEMES_DIR, "../thock-mapping.css"), "utf8");
  const kitTokens = readFileSync(
    join(__dirname, "../../../../../packages/ui/src/kit/tokens.css"),
    "utf8",
  );
  /** Le proprietà dichiarate nel primo blocco con quel selettore. */
  const declared = (css: string, selector: string): string[] => {
    const start = css.indexOf(`${selector} {`);
    if (start < 0) return [];
    const body = css.slice(start, css.indexOf("}", start));
    return [...body.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((match) => match[1]);
  };
  const themed = new Set(declared(mapping, ":root[data-thock-theme]"));

  it("ogni token shadcn/ui della base è pilotato dal tema", () => {
    // Fuori di proposito: il rosso dell'errore e i colori dei grafici non
    // hanno un token nei temi e devono restare leggibili su ogni sfondo.
    const exempt = /^--(destructive|chart-\d)$/;
    const shadcn = declared(kitTokens, ":root").filter((name) => !exempt.test(name));
    expect(shadcn.length).toBeGreaterThan(20);
    expect(shadcn.filter((name) => !themed.has(name))).toEqual([]);
  });

  it("i token del kit con un valore fisso (non alias di shadcn) sono pilotati dal tema", () => {
    for (const name of ["--k-bg-frame", "--k-line-card", "--k-font-ui", "--k-font-code"]) {
      expect(themed.has(name), name).toBe(true);
    }
    // .k-sidebar ridefinisce i grigi del testo sull'elemento: serve una regola
    // sullo stesso elemento, l'eredità da <html> non basta.
    const sidebar = declared(mapping, ":root[data-thock-theme] .k-sidebar");
    expect(sidebar).toEqual(expect.arrayContaining(["--k-fg-2", "--k-fg-3"]));
  });

  it("legge solo token che lo schema dei temi definisce", () => {
    const used = [...mapping.matchAll(/var\(--thock-([a-z-]+)/g)].map((match) => match[1]);
    const known = new Set<string>([...THOCK_TOKEN_NAMES, "reply-font"]);
    expect(used.filter((name) => !known.has(name))).toEqual([]);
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
