#!/usr/bin/env python3
"""Legge (senza eseguirlo) temi.py del design con ast e genera i temi Thock.

Uso: python3 -I scripts/thock-themes/gen.py <temi.py> src/styles/thock-themes.css src/features/settings/thock-themes.ts
"""
import ast, json, sys

SRC, CSS_OUT, TS_OUT = sys.argv[1:4]
tree = ast.parse(open(SRC).read())
vals = {}
for node in tree.body:
    if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id in ("THEMES", "ICON_TOK"):
        vals[node.targets[0].id] = ast.literal_eval(node.value)
THEMES, ICON_TOK = vals["THEMES"], vals["ICON_TOK"]

# Nomi di Google Fonts -> famiglie dei pacchetti @fontsource installati.
FONT_MAP = {
    "'Inter Tight'": "'Inter Tight Variable'",
    "'Space Grotesk'": "'Space Grotesk Variable'",
    "'IBM Plex Sans'": "'IBM Plex Sans Variable'",
    "'IBM Plex Mono'": "'IBM Plex Mono'",
    "'JetBrains Mono'": "'JetBrains Mono Variable'",
    "'Fira Code'": "'Fira Code Variable'",
    "'Geist Mono'": "'Geist Mono Variable'",
    "'Roboto Mono'": "'Roboto Mono Variable'",
    "Manrope": "'Manrope Variable'",
    "Newsreader": "'Newsreader Variable'",
    "Geist": "'Geist Variable'",
    "Inter": "'Inter Variable'",
}

def map_font(stack):
    parts = [p.strip() for p in stack.split(",")]
    out = []
    for p in parts:
        out.append(FONT_MAP.get(p, p))
    return ", ".join(out)

css = ["/* GENERATO da temi.py (design Thock): non modificare a mano i valori dei temi,",
       " * rigenera con scripts/thock-themes/gen.py. La mappatura sui token semantici della base sta in thock-mapping.css. */", ""]
ts_items = []
for tid, name, mode, desc, fonts, tok in THEMES:
    tok = dict(tok)
    tok["--icon-size"], tok["--icon-stroke"] = ICON_TOK[tid]
    css.append(f'/* {name} ({mode}): {desc} */')
    css.append(f':root[data-thock-theme="{tid}"] {{')
    for k, v in tok.items():
        if k.startswith("--font-"):
            v = map_font(v)
        css.append(f"  --thock-{k[2:]}: {v};")
    css.append("}")
    css.append("")
    ts_items.append({
        "id": tid, "name": name, "scheme": "dark" if mode == "scuro" else "light",
        "fontUi": map_font(tok["--font-ui"]).split(",")[0].strip("'").replace(" Variable", ""),
        "swatch": {k: tok["--" + k] for k in ("bg", "side", "surface", "raised", "bubble", "accent", "text", "soft", "muted", "warn", "line")},
    })
open(CSS_OUT, "w").write("\n".join(css))

ts = ['// GENERATO da temi.py (design Thock) con scripts/thock-themes/gen.py: rigenera invece di modificare a mano.',
      '',
      'export type ThockScheme = "light" | "dark";',
      '',
      'export interface ThockThemeSwatch {',
      *[f'  {k}: string;' for k in ts_items[0]["swatch"]],
      '}',
      '',
      'export interface ThockTheme {',
      '  id: string;',
      '  name: string;',
      '  /** Lo schema per cui il tema è disegnato: compare solo tra i temi di quello schema. */',
      '  scheme: ThockScheme;',
      '  /** Carattere dell\'interfaccia, mostrato sotto la miniatura. */',
      '  fontUi: string;',
      '  /** Colori per la miniatura nelle impostazioni. */',
      '  swatch: ThockThemeSwatch;',
      '}',
      '',
      'export const THOCK_THEMES: readonly ThockTheme[] = ' + json.dumps(ts_items, indent=2, ensure_ascii=False) + ';',
      '']
open(TS_OUT, "w").write("\n".join(ts))
print("ok", len(THEMES))
