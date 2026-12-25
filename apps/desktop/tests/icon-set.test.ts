import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// One icon set: packages/ui/src/icons, one file each, drawn for 16px
// (scripts/icons/build-icons.mjs). A library brings a second style back, and
// its entry point loads every icon it has in each test file (#88).

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const roots = ["apps/desktop/src", ...readdirSync(join(repo, "packages")).map((p) => `packages/${p}/src`)];
const library = /["'](?:lucide|lucide-react|@fluentui\/[\w-]+|@phosphor-icons\/[\w-]+|@tabler\/icons[\w-]*|react-icons)(?:\/[^"']*)?["']/;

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

test("app and packages take their icons from @thock/ui/icons only", () => {
  const files = roots.flatMap(sources);
  assert.ok(files.length > 100, `expected the app sources, found ${files.length} files`);
  const offenders = files
    .filter((f) => readFileSync(f, "utf8").split("\n").some((l) => /\b(?:from|import)\b/.test(l) && library.test(l)))
    .map((f) => f.slice(repo.length));
  assert.deepEqual(offenders, []);
});

test("every icon file names itself and holds a drawing", () => {
  const dir = join(repo, "packages/ui/src/icons");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const text = readFileSync(join(dir, file), "utf8");
    assert.match(text, new RegExp(`icon\\("${file.slice(0, -3)}", \\{"(?:d|line)":"[Mm]`), file);
  }
});
