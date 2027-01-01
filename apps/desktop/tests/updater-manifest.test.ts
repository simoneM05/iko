import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

// The release workflow's manifest generator (#121) lives at the repo root.
import {
  PRERELEASE_MANIFEST,
  STABLE_MANIFEST,
  archOf,
  buildManifest,
  compareVersions,
  main,
  manifestsToWrite,
} from "../../../scripts/release/updater-manifest.mjs";

const REPO = "kitsubi-dev/kitsubi";

function releaseFiles(version: string) {
  return {
    [`Thock_${version}_amd64.deb`]: "sig-deb\n",
    [`Thock_${version}_amd64.AppImage`]: "sig-appimage\n",
    [`Thock_${version}_x64-setup.exe`]: "sig-nsis\n",
    [`Thock-${version}-1.x86_64.rpm`]: "sig-rpm\n",
    [`thock-${version}-1-x86_64.pkg.tar.zst`]: "sig-pacman\n",
    [`thock_${version}_aarch64.dmg`]: null,
  };
}

test("rc numbers compare numerically and a release beats its rcs", () => {
  assert.ok(compareVersions("0.2.0-rc.4", "0.2.0-rc.10") < 0);
  assert.ok(compareVersions("0.2.0-rc.10", "0.2.0") < 0);
  assert.ok(compareVersions("0.2.0", "0.2.0-rc.10") > 0);
  assert.equal(compareVersions("0.2.0-rc.4", "v0.2.0-rc.4"), 0);
  assert.ok(compareVersions("0.2.1-rc.1", "0.2.0") > 0);
  assert.throws(() => compareVersions("latest", "0.2.0"));
});

test("architecture comes from the bundle file name", () => {
  assert.equal(archOf("Thock_0.2.0-rc.5_amd64.deb"), "x86_64");
  assert.equal(archOf("Thock_0.2.0-rc.5_amd64.AppImage"), "x86_64");
  assert.equal(archOf("Thock_0.2.0-rc.5_x64-setup.exe"), "x86_64");
  assert.equal(archOf("Thock_0.2.0_aarch64.AppImage"), "aarch64");
  assert.equal(archOf("Thock_0.2.0.deb"), null);
});

test("manifest has one key per package plus the os-arch fallbacks", () => {
  const version = "0.2.0-rc.5";
  const manifest = buildManifest({
    repo: REPO,
    version,
    notes: "## Fixes\n- something",
    pubDate: "2026-12-18T10:00:00.000Z",
    files: releaseFiles(version),
  });
  assert.equal(manifest.version, version);
  assert.equal(manifest.notes, "## Fixes\n- something");
  assert.equal(manifest.pub_date, "2026-12-18T10:00:00.000Z");
  const base = `https://github.com/${REPO}/releases/download/v${version}`;
  assert.deepEqual(manifest.platforms, {
    "linux-x86_64-deb": { signature: "sig-deb", url: `${base}/Thock_${version}_amd64.deb` },
    "linux-x86_64-rpm": { signature: "sig-rpm", url: `${base}/Thock-${version}-1.x86_64.rpm` },
    "linux-x86_64-pacman": { signature: "sig-pacman", url: `${base}/thock-${version}-1-x86_64.pkg.tar.zst` },
    "linux-x86_64-appimage": { signature: "sig-appimage", url: `${base}/Thock_${version}_amd64.AppImage` },
    "linux-x86_64": { signature: "sig-appimage", url: `${base}/Thock_${version}_amd64.AppImage` },
    "windows-x86_64-nsis": { signature: "sig-nsis", url: `${base}/Thock_${version}_x64-setup.exe` },
    "windows-x86_64": { signature: "sig-nsis", url: `${base}/Thock_${version}_x64-setup.exe` },
  });
});

test("a package without its signature, or a missing package kind, fails the release", () => {
  const version = "0.2.0-rc.5";
  const unsigned = { ...releaseFiles(version), [`Thock_${version}_amd64.deb`]: null };
  assert.throws(() => buildManifest({ repo: REPO, version, notes: "", pubDate: "x", files: unsigned }), /no updater signature/);
  const { [`Thock_${version}_x64-setup.exe`]: _nsis, ...noWindows } = releaseFiles(version);
  assert.throws(() => buildManifest({ repo: REPO, version, notes: "", pubDate: "x", files: noWindows }), /no nsis package/);
  const twice = { ...releaseFiles(version), [`Other_${version}_amd64.deb`]: "sig" };
  assert.throws(() => buildManifest({ repo: REPO, version, notes: "", pubDate: "x", files: twice }), /two deb packages/);
});

test("a package kind left out on purpose is not in the manifest, the others are still required", () => {
  const version = "0.4.0";
  const { [`Thock_${version}_x64-setup.exe`]: _nsis, ...linuxOnly } = releaseFiles(version);
  const build = (files: Record<string, string | null>, skip: string[]) =>
    buildManifest({ repo: REPO, version, notes: "", pubDate: "x", files, skip });
  assert.deepEqual(Object.keys(build(linuxOnly, ["nsis"]).platforms).sort(), [
    "linux-x86_64",
    "linux-x86_64-appimage",
    "linux-x86_64-deb",
    "linux-x86_64-pacman",
    "linux-x86_64-rpm",
  ]);
  // A pre-release: neither rpm nor pacman takes "-" in a version.
  const { [`Thock-${version}-1.x86_64.rpm`]: _rpm, [`thock-${version}-1-x86_64.pkg.tar.zst`]: _pacman, ...preRelease } = linuxOnly;
  assert.deepEqual(Object.keys(build(preRelease, ["nsis", "rpm", "pacman"]).platforms).sort(), [
    "linux-x86_64",
    "linux-x86_64-appimage",
    "linux-x86_64-deb",
  ]);
  const { [`Thock_${version}_amd64.deb`]: _deb, ...noDeb } = linuxOnly;
  assert.throws(() => build(noDeb, ["nsis"]), /no deb package/);
  assert.throws(() => build(linuxOnly, ["windows"]), /unknown package kind/);
});

test("pre-releases only move the pre-release channel; stable versions move both", () => {
  assert.deepEqual(manifestsToWrite("0.2.0-rc.5", {}), [PRERELEASE_MANIFEST]);
  assert.deepEqual(manifestsToWrite("0.2.0", {}), [PRERELEASE_MANIFEST, STABLE_MANIFEST]);
});

test("a channel never moves backwards", () => {
  const current = { [PRERELEASE_MANIFEST]: "0.2.1-rc.1", [STABLE_MANIFEST]: "0.1.9" };
  // A stable 0.2.0 published after 0.2.1-rc.1 only moves the stable channel.
  assert.deepEqual(manifestsToWrite("0.2.0", current), [STABLE_MANIFEST]);
  // Re-running an older rc changes nothing.
  assert.deepEqual(manifestsToWrite("0.2.0-rc.9", { [PRERELEASE_MANIFEST]: "0.2.0-rc.10" }), []);
  assert.deepEqual(manifestsToWrite("0.2.0-rc.10", { [PRERELEASE_MANIFEST]: "0.2.0-rc.10" }), []);
});

test("the command line writes the manifests from a release folder", () => {
  const root = mkdtempSync(path.join(tmpdir(), "thock-updater-manifest-"));
  try {
    const version = "0.2.0-rc.5";
    const artifacts = path.join(root, "artifacts");
    const current = path.join(root, "current");
    const out = path.join(root, "out");
    mkdirSync(artifacts);
    mkdirSync(current);
    for (const [name, signature] of Object.entries(releaseFiles(version))) {
      writeFileSync(path.join(artifacts, name), "package");
      if (signature) writeFileSync(path.join(artifacts, `${name}.sig`), signature);
    }
    writeFileSync(path.join(artifacts, "release-notes.md"), "Notes\n");
    writeFileSync(path.join(current, PRERELEASE_MANIFEST), JSON.stringify({ version: "0.2.0-rc.4" }));
    const log = console.log;
    console.log = () => {};
    let written: string[];
    try {
      written = main([
        "--version", version,
        "--repo", REPO,
        "--artifacts", artifacts,
        "--notes", path.join(artifacts, "release-notes.md"),
        "--current-dir", current,
        "--out-dir", out,
      ]);
    } finally {
      console.log = log;
    }
    assert.deepEqual(written, [PRERELEASE_MANIFEST]);
    assert.equal(existsSync(path.join(out, STABLE_MANIFEST)), false);
    const manifest = JSON.parse(readFileSync(path.join(out, PRERELEASE_MANIFEST), "utf8"));
    assert.equal(manifest.version, version);
    assert.equal(manifest.notes, "Notes");
    assert.equal(manifest.platforms["linux-x86_64-deb"].signature, "sig-deb");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
