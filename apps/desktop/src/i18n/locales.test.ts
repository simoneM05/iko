// @vitest-environment node
import { describe, expect, it as test } from "vitest";
import { en } from "@thock/i18n/messages/en";
import { it } from "@thock/i18n/messages/it";

type Tree = { [key: string]: string | Tree };

/** Every leaf as `path → text`, so two locales compare key by key. */
function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

/** i18next interpolations and angle-bracket markup, sorted: the translation
 *  may move them, never rename, drop or duplicate them. */
function placeholders(text: string): string[] {
  return (text.match(/\{\{[^}]*\}\}|<\/?[A-Za-z][^<>]*>/g) ?? []).sort();
}

describe("locales", () => {
  const enLeaves = flatten(en as unknown as Tree);
  const itLeaves = flatten(it as unknown as Tree);

  test("Italian and English have exactly the same keys", () => {
    expect([...itLeaves.keys()].sort()).toEqual([...enLeaves.keys()].sort());
  });

  test("every Italian text keeps the English placeholders and markup", () => {
    const mismatches = [...enLeaves]
      .filter(([key, text]) => {
        const other = itLeaves.get(key);
        return other !== undefined
          && JSON.stringify(placeholders(other)) !== JSON.stringify(placeholders(text));
      })
      .map(([key]) => key);
    expect(mismatches).toEqual([]);
  });
});
