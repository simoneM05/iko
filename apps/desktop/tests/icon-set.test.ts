import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { contours, offGrid, softness } from "../../../scripts/icons/snap.mjs";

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

// Between two pixels a 1px line is two grey ones: on a screen of density 1 the
// icon looks soft, however good the antialiasing is.
type Point = { on: boolean; x: number; y: number };
type Art = { d?: string; small?: string; line?: string; smallLine?: string };
const icons = join(repo, "packages/ui/src/icons");
const drawings = readdirSync(icons).filter((f) => f.endsWith(".ts")).map((f) => {
  const art = /icon\("[^"]+", (\{.*\})\)/.exec(readFileSync(join(icons, f), "utf8"));
  assert.ok(art, f);
  return { name: f.slice(0, -3), art: JSON.parse(art[1]) as Art };
});

test("the straight edges of the filled icons sit on whole pixels", () => {
  assert.ok(drawings.length > 200);
  const loose = drawings.filter(({ art }) => [art.d, art.small].some((d) => d && offGrid(d, 2.5) > 0)).map(({ name }) => name);
  assert.deepEqual(loose, []);
});

test("chevrons, plus and minus are solid lines, at 16px and at 12px", () => {
  const limit: Record<string, number> = { plus: 0.1, minus: 0.1 };
  for (const name of ["plus", "minus", "chevron-down", "chevron-left", "chevron-right", "chevron-up", "chevrons-down", "chevrons-up"]) {
    const { d, small } = drawings.find((icon) => icon.name === name)!.art;
    for (const [path, size] of [[d, 16], [small, 12]] as const) {
      // A 45° line cannot go below 0.32; between two diagonals it is at 0.35.
      if (path) assert.ok(softness(contours(path), size) < (limit[name] ?? 0.335), `${name} at ${size}px`);
    }
  }
});

test("the stroked icons have their lines on the pixels", () => {
  const loose: string[] = [];
  const whole = (v: number) => Math.abs(v - Math.round(v)) < 0.06;
  for (const { name, art } of drawings) {
    for (const points of [art.line, art.smallLine].flatMap((line) => line ? contours(line, false) : []) as Point[][]) {
      points.forEach((b, i) => {
        const a = points[i - 1];
        if (!a?.on || !b.on || Math.hypot(a.x - b.x, a.y - b.y) < 2) return;
        const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
        const good = dx < 0.03 ? whole(a.x - 0.5) : dy < 0.03 ? whole(a.y - 0.5)
          : Math.abs(dx - dy) > 0.03 || whole((b.x - a.x) * (b.y - a.y) > 0 ? a.y - a.x : a.y + a.x);
        if (!good) loose.push(name);
      });
    }
  }
  assert.deepEqual([...new Set(loose)], []);
  // At exactly 1 Skia takes the hairline path and paints it up to a quarter lighter.
  const width = /strokeWidth=\{([\d.]+)\}/.exec(readFileSync(join(icons, "icon.tsx"), "utf8"));
  assert.ok(Number(width?.[1]) > 1);
});
