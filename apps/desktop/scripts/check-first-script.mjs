#!/usr/bin/env node
// What the app reads before it shows anything must not grow unseen: one static
// import is enough to bring a whole editor into it. Run after the build, with
// the limit in kB: `pnpm check:startup`.
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const limit = Number(process.argv[2]);
const assets = join(dirname(fileURLToPath(import.meta.url)), "../dist/assets");
const html = readFileSync(join(assets, "../index.html"), "utf8");
const entry = /src="\/assets\/([^"]+\.js)"/.exec(html)?.[1];
// main.tsx loads the app itself with import(), always.
const app = entry && /import\(["'`]\.\/(bootstrap-[^"'`]+\.js)["'`]\)/.exec(readFileSync(join(assets, entry), "utf8"))?.[1];
if (!limit || !entry || !app) {
  console.error(limit ? "The scripts of the start are not in dist: did main.tsx change?" : "Usage: check-first-script.mjs <limit in kB>");
  process.exit(1);
}
const found = new Map();
const read = (file) => {
  if (found.has(file)) return;
  const path = join(assets, file);
  found.set(file, statSync(path).size / 1000);
  // Static imports only: import("./x.js") has a bracket.
  for (const [, next] of readFileSync(path, "utf8").matchAll(/(?:\bfrom|\bimport)\s*"\.\/([^"]+\.js)"/g)) read(next);
};
read(entry);
read(app);
const total = [...found.values()].reduce((sum, size) => sum + size, 0);
for (const [file, size] of [...found].sort((a, b) => b[1] - a[1]).slice(0, 5)) console.log(`${size.toFixed(0).padStart(6)} kB  ${file}`);
console.log(`${total.toFixed(0).padStart(6)} kB  in ${found.size} files, limit ${limit} kB`);
if (total > limit) {
  console.error("Too much is loaded at startup: import heavy parts with import() where they are used, or raise the limit in package.json and say why.");
  process.exit(1);
}
