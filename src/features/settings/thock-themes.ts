// GENERATO da temi.py (design Thock) con scripts/thock-themes/gen.py: rigenera invece di modificare a mano.

export type ThockScheme = "light" | "dark";

export interface ThockThemeSwatch {
  bg: string;
  side: string;
  surface: string;
  raised: string;
  bubble: string;
  accent: string;
  text: string;
  soft: string;
  muted: string;
  warn: string;
  line: string;
}

export interface ThockTheme {
  id: string;
  name: string;
  /** Lo schema per cui il tema è disegnato: compare solo tra i temi di quello schema. */
  scheme: ThockScheme;
  /** Carattere dell'interfaccia, mostrato sotto la miniatura. */
  fontUi: string;
  /** Colori per la miniatura nelle impostazioni. */
  swatch: ThockThemeSwatch;
}

export const THOCK_THEMES: readonly ThockTheme[] = [
  {
    "id": "grafite",
    "name": "Grafite",
    "scheme": "dark",
    "fontUi": "Inter Tight",
    "swatch": {
      "bg": "#0b0c0e",
      "side": "#101114",
      "surface": "#15161a",
      "raised": "#1b1d22",
      "bubble": "#22252c",
      "accent": "#ff6b2c",
      "text": "#e6e4df",
      "soft": "#c9cbd1",
      "muted": "#8b8f98",
      "warn": "#ffb547",
      "line": "#23262d"
    }
  },
  {
    "id": "industriale",
    "name": "Industriale",
    "scheme": "light",
    "fontUi": "Inter",
    "swatch": {
      "bg": "#edebe6",
      "side": "#edebe6",
      "surface": "#f7f6f3",
      "raised": "#ffffff",
      "bubble": "#e2dfd8",
      "accent": "#e8501d",
      "text": "#1a1a1a",
      "soft": "#33312e",
      "muted": "#6e6b66",
      "warn": "#a8360f",
      "line": "#cfccc5"
    }
  },
  {
    "id": "rack",
    "name": "Rack",
    "scheme": "dark",
    "fontUi": "IBM Plex Sans",
    "swatch": {
      "bg": "#0e1012",
      "side": "#14171a",
      "surface": "#181b1e",
      "raised": "#1f2327",
      "bubble": "#262b31",
      "accent": "#38bdf8",
      "text": "#e3e6e8",
      "soft": "#c3c8cd",
      "muted": "#8d949c",
      "warn": "#ffb020",
      "line": "#2b3036"
    }
  },
  {
    "id": "colorway",
    "name": "Colorway",
    "scheme": "dark",
    "fontUi": "Manrope",
    "swatch": {
      "bg": "#1b1a1c",
      "side": "#1b1a1c",
      "surface": "#232124",
      "raised": "#2b282c",
      "bubble": "#353136",
      "accent": "#e8b4b0",
      "text": "#f1e9e4",
      "soft": "#d9d0cb",
      "muted": "#a69c9a",
      "warn": "#f0b35a",
      "line": "#383438"
    }
  },
  {
    "id": "carta",
    "name": "Carta",
    "scheme": "light",
    "fontUi": "Inter",
    "swatch": {
      "bg": "#fbfaf8",
      "side": "#f6f4f0",
      "surface": "#fbfaf8",
      "raised": "#ffffff",
      "bubble": "#efede8",
      "accent": "#1d1d1b",
      "text": "#1d1d1b",
      "soft": "#3d3c39",
      "muted": "#6f6d68",
      "warn": "#9a5b06",
      "line": "#e4e1db"
    }
  },
  {
    "id": "notte",
    "name": "Notte",
    "scheme": "dark",
    "fontUi": "Geist",
    "swatch": {
      "bg": "#111111",
      "side": "#111111",
      "surface": "#111111",
      "raised": "#191919",
      "bubble": "#1c1c1c",
      "accent": "#ededeb",
      "text": "#ededeb",
      "soft": "#c8c8c5",
      "muted": "#8f8f8b",
      "warn": "#d9a54a",
      "line": "#262626"
    }
  },
  {
    "id": "nebbia",
    "name": "Nebbia",
    "scheme": "light",
    "fontUi": "Inter",
    "swatch": {
      "bg": "#eff1f4",
      "side": "#eff1f4",
      "surface": "#ffffff",
      "raised": "#ffffff",
      "bubble": "#eef1f6",
      "accent": "#3b6ef5",
      "text": "#1c1e21",
      "soft": "#3a3f46",
      "muted": "#656a72",
      "warn": "#a65705",
      "line": "#e3e6ea"
    }
  }
];
