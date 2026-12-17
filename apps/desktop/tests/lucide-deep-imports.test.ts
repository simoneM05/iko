import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The "lucide-react" entry point re-exports every icon (about 1,700 ES
// modules under dist/esm). Vitest does not hand those files to Node: it
// transforms and evaluates each one, again in every test file. One value
// import in a shared component (a shadcn dialog, say) made over a hundred
// test files load all of them (#88). Icons come one file each, as in the rest
// of the app: `import X from "lucide-react/dist/esm/icons/x"`. Type-only
// imports (`import type { LucideIcon }`) are erased and stay allowed.

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const roots = ["apps/desktop/src", ...readdirSync(join(repo, "packages")).map((p) => `packages/${p}/src`)];

// `import X, { Y } from "lucide-react"`, `import * as I from …`, `export … from …`
// and `import("lucide-react")`. The character class has no quotes, so a match
// never runs across an earlier import statement in files without semicolons.
const valueImport = /\b(?:import\s+(?!type\b)[\w$*\s{},]*?\bfrom|export\s+(?!type\b)[\w$*\s{},]*?\bfrom|import\s*\()\s*["']lucide-react["']/;

function sources(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(join(repo, dir), { recursive: true, withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isFile() && /\.(?:ts|tsx)$/.test(e.name) && !e.parentPath.includes("node_modules"))
    .map((e) => join(e.parentPath, e.name));
}

test("app and packages never import icon values from the lucide-react barrel", () => {
  const files = roots.flatMap(sources);
  assert.ok(files.length > 100, `expected the app sources, found ${files.length} files`);
  const offenders = files.filter((f) => valueImport.test(readFileSync(f, "utf8"))).map((f) => f.slice(repo.length));
  assert.deepEqual(offenders, []);
});

test("the barrel check catches value imports and lets type-only imports through", () => {
  assert.match('import { X } from "lucide-react"', valueImport);
  assert.match('import { CheckIcon, type LucideIcon } from "lucide-react"\n', valueImport);
  assert.match('import * as Icons from "lucide-react";', valueImport);
  assert.match('export { X } from "lucide-react";', valueImport);
  assert.match('const icons = await import("lucide-react");', valueImport);
  assert.doesNotMatch('import type { LucideIcon } from "lucide-react";', valueImport);
  assert.doesNotMatch('import X from "lucide-react/dist/esm/icons/x";', valueImport);
  assert.doesNotMatch('export type { LucideIcon } from "lucide-react";', valueImport);
  assert.doesNotMatch('import * as React from "react"\nimport type { LucideIcon } from "lucide-react"\n', valueImport);
});
