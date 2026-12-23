import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { CHANGELOG_DATA } from "../../../packages/ipc/src/version/changelog.ts";

// The pictures of the release notes ship inside the app (docs/release-notes.md).
const publicDir = join(import.meta.dirname, "../public");
const images = CHANGELOG_DATA.flatMap((entry) =>
  [entry.content.en, entry.content.it ?? ""].flatMap((text) =>
    [...text.matchAll(/!\[([^\]]*)\]\(([^)]*)\)/g)].map(([, alt, src]) => ({ version: entry.version, alt, src })),
  ),
);

test("every picture is a described local file of its own version", () => {
  for (const { version, alt, src } of images) {
    assert.ok(alt.trim(), `${src}: no description`);
    assert.ok(src.startsWith(`/release-notes/${version}/`), `${src}: not in the folder of ${version}`);
    assert.ok(existsSync(join(publicDir, src)), `${src}: missing file`);
    assert.ok(statSync(join(publicDir, src)).size <= 200 * 1024, `${src}: over 200 KB`);
  }
});

test("no picture ships without being shown", () => {
  const shown = new Set(images.map(({ src }) => src));
  for (const file of readdirSync(join(publicDir, "release-notes"), { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const src = join(file.parentPath, file.name).slice(publicDir.length);
    assert.ok(shown.has(src), `${src}: not used by any release note`);
  }
});
