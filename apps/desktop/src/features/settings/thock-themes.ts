/**
 * Temi Thock: ogni tema è un file JSON in src/themes/ (forma: ThockTheme).
 *
 * Catena: JSON del tema → variabili --thock-<token> su <html> (theme.ts,
 * applyAppearance) → token semantici della base (styles/thock-mapping.css) →
 * utility Tailwind (@theme inline in styles/theme.css). Nessun CSS per tema.
 *
 * Aggiungere un tema = un file JSON nuovo in src/themes/ + l'import dei suoi
 * caratteri in src/index.css (un test controlla che ci sia).
 */

export type ThockScheme = "light" | "dark";

/** Che valore ammette un token: serve al validatore. */
type TokenKind = "color" | "length" | "shadow" | "font" | "case" | "number";

/**
 * Lo schema dei token: ogni tema deve averli tutti, ognuno del tipo giusto.
 * L'ordine e i significati vengono dalla tavola "Sistema dei temi" del design.
 */
export const THOCK_TOKEN_SPEC = {
  // Superfici
  bg: "color", // sfondo della finestra
  side: "color", // barra laterale
  surface: "color", // area della conversazione
  raised: "color", // compositore, campi, schede
  bubble: "color", // messaggio dell'utente
  sel: "color", // riga selezionata
  "sel-fg": "color", // testo sulla riga selezionata
  "code-bg": "color", // blocchi di codice e output
  // Testo
  text: "color", // testo principale
  soft: "color", // testo secondario
  muted: "color", // etichette, orari, aiuti
  // Colore
  accent: "color", // azione principale, selezione
  "on-accent": "color", // testo sopra l'accento
  warn: "color", // in attesa di te, soglie
  "warn-bg": "color", // sfondo della richiesta di permesso
  "warn-line": "color", // bordo della richiesta di permesso
  ok: "color", // in corso, riuscito
  track: "color", // binario delle barre dei limiti
  // Linee e forma
  line: "color", // bordo dei pannelli
  "line-w": "length", // spessore del bordo dei pannelli
  divider: "color", // divisori interni
  "side-edge": "color", // bordo tra barra e conversazione
  radius: "length", // raggio di pulsanti e campi
  "panel-radius": "length", // raggio dei pannelli
  shadow: "shadow", // ombra dei pannelli
  glow: "shadow", // alone dei pallini di stato
  // Densità
  gap: "length", // spazio tra i pannelli
  "row-h": "length", // altezza di una riga della barra
  "read-size": "length", // corpo del testo della conversazione
  // Caratteri
  "font-ui": "font",
  "font-head": "font",
  "font-read": "font",
  "font-mono": "font",
  "label-case": "case", // etichette di sezione
  "label-track": "length", // spaziatura delle etichette
  // Icone
  "icon-size": "length",
  "icon-stroke": "number",
  // Tasti
  "kbd-bg": "color",
  "kbd-fg": "color",
  "kbd-edge": "shadow",
} as const satisfies Record<string, TokenKind>;

export type ThockTokenName = keyof typeof THOCK_TOKEN_SPEC;
export const THOCK_TOKEN_NAMES = Object.keys(THOCK_TOKEN_SPEC) as ThockTokenName[];

export interface ThockTheme {
  /** Identificatore stabile, salvato nelle impostazioni (themeDark/themeLight). */
  id: string;
  /** Nome mostrato (nome proprio, non tradotto). */
  name: string;
  /** Lo schema per cui il tema è disegnato: compare solo tra i temi di quello schema. */
  scheme: ThockScheme;
  description: string;
  /** Pacchetti @fontsource dei caratteri usati, importati in src/index.css. */
  fonts: string[];
  /**
   * true = i token descrivono il foglio di stile della base (theme.css) e non
   * vengono applicati: è "Classico", che resta identico a prima. I valori
   * servono alla miniatura e come riferimento per chi scrive un tema.
   */
  native?: boolean;
  tokens: Record<ThockTokenName, string>;
}

const COLOR = /^(#[0-9a-f]{3,8}|transparent|(rgb|rgba|hsl|hsla|oklch)\([^;{}]+\))$/i;
const LENGTH = /^-?(\d+|\d*\.\d+)(px|em|rem)?$/;
const NUMBER = /^(\d+|\d*\.\d+)$/;
const CASES = ["none", "uppercase", "lowercase", "capitalize"];
/** Niente che possa uscire dalla dichiarazione CSS. */
const SAFE = /^[^;{}<>]+$/;

function tokenProblem(kind: TokenKind, value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return "deve essere una stringa non vuota";
  if (!SAFE.test(value)) return "contiene caratteri non ammessi (; { } < >)";
  switch (kind) {
    case "color":
      return COLOR.test(value) ? null : "non è un colore (#hex, rgb(), hsl(), oklch(), transparent)";
    case "length":
      return LENGTH.test(value) ? null : "non è una lunghezza (px, em, rem o 0)";
    case "number":
      return NUMBER.test(value) ? null : "non è un numero";
    case "case":
      return CASES.includes(value) ? null : `deve essere uno tra ${CASES.join(", ")}`;
    case "shadow":
    case "font":
      return null;
  }
}

/** Elenco dei problemi di un tema letto da JSON; vuoto se il tema è valido. */
export function validateThockTheme(input: unknown): string[] {
  if (typeof input !== "object" || input === null) return ["il tema non è un oggetto"];
  const theme = input as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of ["id", "name", "description"]) {
    if (typeof theme[key] !== "string" || (theme[key] as string).trim() === "")
      problems.push(`${key}: deve essere una stringa non vuota`);
  }
  if (typeof theme.id === "string" && !/^[a-z0-9-]+$/.test(theme.id))
    problems.push("id: solo lettere minuscole, cifre e trattini");
  if (theme.scheme !== "dark" && theme.scheme !== "light")
    problems.push('scheme: deve essere "dark" o "light"');
  if (theme.native !== undefined && typeof theme.native !== "boolean")
    problems.push("native: deve essere true o false");
  if (
    !Array.isArray(theme.fonts) ||
    !theme.fonts.every((pkg) => typeof pkg === "string" && /^@fontsource(-variable)?\/[a-z0-9-]+$/.test(pkg))
  )
    problems.push("fonts: deve essere un elenco di pacchetti @fontsource");
  const tokens = theme.tokens;
  if (typeof tokens !== "object" || tokens === null) {
    problems.push("tokens: manca");
    return problems;
  }
  const values = tokens as Record<string, unknown>;
  for (const name of THOCK_TOKEN_NAMES) {
    if (!(name in values)) {
      problems.push(`tokens.${name}: manca`);
      continue;
    }
    const problem = tokenProblem(THOCK_TOKEN_SPEC[name], values[name]);
    if (problem) problems.push(`tokens.${name}: ${problem}`);
  }
  for (const name of Object.keys(values)) {
    if (!(name in THOCK_TOKEN_SPEC)) problems.push(`tokens.${name}: token sconosciuto`);
  }
  return problems;
}

/** Ordine in cui i temi compaiono: Classico primo, poi quello del design. */
const ORDER = ["classico", "grafite", "rack", "colorway", "notte", "industriale", "carta", "nebbia"];

function sortThemes(themes: ThockTheme[]): ThockTheme[] {
  const rank = (id: string) => {
    const index = ORDER.indexOf(id);
    return index === -1 ? ORDER.length : index;
  };
  return [...themes].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
}

/** I temi inclusi nell'app: tutti i JSON di src/themes/, letti in fase di build
 *  (così il pre-paint di bootstrap.tsx li ha subito, senza attese). */
function loadBuiltinThemes(): ThockTheme[] {
  const modules = import.meta.glob<ThockTheme>("../../themes/*.json", {
    eager: true,
    import: "default",
  });
  const themes: ThockTheme[] = [];
  for (const [path, theme] of Object.entries(modules)) {
    const problems = validateThockTheme(theme);
    if (problems.length > 0) {
      // Un tema rotto non deve rompere l'app: lo si salta (il test lo segnala).
      console.error(`Tema ${path} non valido:`, problems);
      continue;
    }
    themes.push(theme);
  }
  return sortThemes(themes);
}

let registry: ThockTheme[] = loadBuiltinThemes();

/** Tutti i temi disponibili, Classico compreso (uno per schema). */
export function allThemes(): readonly ThockTheme[] {
  return registry;
}

/**
 * Punto d'aggancio per temi che non stanno nell'app (in futuro una cartella
 * dell'utente, ~/.thock/themes/, letta dal lato Rust): si validano e si
 * aggiungono qui. Un tema con lo stesso id e schema di uno incluso lo
 * sostituisce. Restituisce i problemi dei temi scartati.
 * Non ancora usato: i temi esterni non hanno ancora i caratteri né il pre-paint
 * (andrebbero messi in cache come quelli inclusi).
 */
export function registerThemes(themes: unknown[]): string[] {
  const problems: string[] = [];
  const accepted: ThockTheme[] = [];
  for (const theme of themes) {
    const found = validateThockTheme(theme);
    if (found.length > 0) problems.push(...found);
    else accepted.push(theme as ThockTheme);
  }
  const replaced = (theme: ThockTheme) =>
    accepted.some((other) => other.id === theme.id && other.scheme === theme.scheme);
  registry = sortThemes([...registry.filter((theme) => !replaced(theme)), ...accepted]);
  return problems;
}

/** Il tema con quell'id disegnato per quello schema, se esiste. */
export function findTheme(id: string | undefined, scheme: ThockScheme): ThockTheme | undefined {
  return registry.find((theme) => theme.id === id && theme.scheme === scheme);
}
