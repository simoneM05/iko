#!/usr/bin/env node
// Updater manifests for the app's own updates (#121), run by release.yml
// after the versioned GitHub release exists.
//
// Reads the signed packages of one release (the .sig files are written by
// `tauri bundle` with createUpdaterArtifacts, and by `tauri signer sign` for
// the repacked AppImage and the Arch package) and writes the static manifests that
// tauri-plugin-updater reads:
//
//   latest-prerelease.json  every release (rc builds and stable ones)
//   latest-stable.json      only versions without a pre-release suffix
//
// Each one is written only when the new version is newer than the manifest
// already published (--current-dir), so a late or out-of-order run never
// moves a channel backwards. Platform keys are per package, because the
// plugin (2.10+) looks for `<os>-<arch>-<installer>` first and then
// `<os>-<arch>`:
//
//   linux-x86_64-deb       the .deb      (installed through pkexec + dpkg)
//   linux-x86_64-rpm       the .rpm      (pkexec + rpm)
//   linux-x86_64-pacman    the Arch package (pkexec + pacman)
//   linux-x86_64-appimage  the AppImage
//   linux-x86_64           the AppImage  (fallback for other Linux installs)
//   windows-x86_64-nsis    the NSIS setup.exe
//   windows-x86_64         the NSIS setup.exe
//
// Usage:
//   node scripts/release/updater-manifest.mjs --version 0.2.0-rc.5 \
//     --repo kitsubi-dev/kitsubi --artifacts release-artifacts \
//     --notes release-artifacts/release-notes.md \
//     --current-dir updater-current --out-dir updater-out [--skip nsis]
//
// --skip names the package kinds (comma separated) this release leaves out on
// purpose; any other missing kind is an error. Their platforms are not in the
// manifest, so those installs find no update.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const STABLE_MANIFEST = "latest-stable.json";
export const PRERELEASE_MANIFEST = "latest-prerelease.json";

/** Packages that update themselves, with the manifest keys each one fills. */
const PACKAGE_KINDS = [
  { kind: "deb", os: "linux", match: /\.deb$/i, keys: (arch) => [`linux-${arch}-deb`] },
  { kind: "rpm", os: "linux", match: /\.rpm$/i, keys: (arch) => [`linux-${arch}-rpm`] },
  { kind: "pacman", os: "linux", match: /\.pkg\.tar\.zst$/i, keys: (arch) => [`linux-${arch}-pacman`] },
  {
    kind: "appimage",
    os: "linux",
    match: /\.AppImage$/i,
    keys: (arch) => [`linux-${arch}-appimage`, `linux-${arch}`],
  },
  {
    kind: "nsis",
    os: "windows",
    match: /-setup\.exe$/i,
    keys: (arch) => [`windows-${arch}-nsis`, `windows-${arch}`],
  },
];

const ARCH_ALIASES = [
  [/(^|[_.-])(amd64|x86_64|x64)([_.-]|$)/i, "x86_64"],
  [/(^|[_.-])(aarch64|arm64)([_.-]|$)/i, "aarch64"],
];

/** Architecture named in a bundle file name (`Kitsubi_0.2.1_amd64.deb`). */
export function archOf(fileName) {
  for (const [pattern, arch] of ARCH_ALIASES) {
    if (pattern.test(fileName)) return arch;
  }
  return null;
}

/** "0.2.0-rc.5" → { core: [0, 2, 0], pre: ["rc", "5"] }; null if not SemVer-like. */
function parseVersion(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    String(version).trim(),
  );
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split(".") : [],
  };
}

/** SemVer precedence: >0 when a is newer, <0 when older, 0 when equal.
 *  0.2.0-rc.4 < 0.2.0-rc.10 < 0.2.0. Throws on a version it cannot read. */
export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) throw new Error(`not a version: ${!left ? a : b}`);
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] > right.core[i] ? 1 : -1;
  }
  if (!left.pre.length || !right.pre.length) {
    return left.pre.length === right.pre.length ? 0 : left.pre.length ? -1 : 1;
  }
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i += 1) {
    const x = left.pre[i];
    const y = right.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) return Number(x) > Number(y) ? 1 : -1;
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

export function isPrerelease(version) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`not a version: ${version}`);
  return parsed.pre.length > 0;
}

/** Download URL of a release asset. GitHub serves assets under the file name. */
export function assetUrl(repo, version, fileName) {
  return `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(fileName)}`;
}

/**
 * Manifest platforms from the release's files. `files` maps file name →
 * signature text (the .sig contents) or null when the .sig is missing.
 * Every package kind must be there exactly once per architecture, signed;
 * only the kinds in `skip` may be missing.
 */
export function buildPlatforms({ repo, version, files, skip = [] }) {
  for (const name of skip) {
    if (!PACKAGE_KINDS.some((kind) => kind.kind === name)) throw new Error(`unknown package kind: ${name}`);
  }
  const platforms = {};
  const seen = new Map();
  for (const [fileName, signature] of Object.entries(files)) {
    const kind = PACKAGE_KINDS.find((candidate) => candidate.match.test(fileName));
    if (!kind) continue;
    const arch = archOf(fileName);
    if (!arch) throw new Error(`cannot tell the architecture of ${fileName}`);
    const slot = `${kind.kind}-${arch}`;
    if (seen.has(slot)) {
      throw new Error(`two ${kind.kind} packages for ${arch}: ${seen.get(slot)} and ${fileName}`);
    }
    seen.set(slot, fileName);
    if (!signature || !signature.trim()) {
      throw new Error(`${fileName} has no updater signature (${fileName}.sig)`);
    }
    for (const key of kind.keys(arch)) {
      platforms[key] = { signature: signature.trim(), url: assetUrl(repo, version, fileName) };
    }
  }
  for (const kind of PACKAGE_KINDS) {
    if (skip.includes(kind.kind)) continue;
    if (![...seen.keys()].some((slot) => slot.startsWith(`${kind.kind}-`))) {
      throw new Error(`no ${kind.kind} package among the release files`);
    }
  }
  return platforms;
}

export function buildManifest({ repo, version, notes, pubDate, files, skip }) {
  if (!parseVersion(version)) throw new Error(`not a version: ${version}`);
  return {
    version,
    notes: notes ?? "",
    pub_date: pubDate,
    platforms: buildPlatforms({ repo, version, files, skip }),
  };
}

/**
 * Which channel manifests this release replaces. `current` holds the version
 * already in each published manifest (null when there is none yet).
 */
export function manifestsToWrite(version, current = {}) {
  const channels = isPrerelease(version) ? [PRERELEASE_MANIFEST] : [PRERELEASE_MANIFEST, STABLE_MANIFEST];
  return channels.filter((name) => {
    const published = current[name];
    return !published || compareVersions(version, published) > 0;
  });
}

/** File name → .sig contents (or null) for every package in `dir`. */
export function readReleaseFiles(dir) {
  const names = readdirSync(dir);
  const files = {};
  for (const name of names) {
    if (name.endsWith(".sig") || !PACKAGE_KINDS.some((kind) => kind.match.test(name))) continue;
    const sig = path.join(dir, `${name}.sig`);
    files[name] = existsSync(sig) ? readFileSync(sig, "utf8") : null;
  }
  return files;
}

/** Version of each manifest already published (downloaded into `dir`). */
export function readPublishedVersions(dir) {
  const current = {};
  for (const name of [STABLE_MANIFEST, PRERELEASE_MANIFEST]) {
    const file = dir ? path.join(dir, name) : null;
    if (!file || !existsSync(file)) {
      current[name] = null;
      continue;
    }
    const version = JSON.parse(readFileSync(file, "utf8")).version;
    current[name] = typeof version === "string" ? version : null;
  }
  return current;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`missing value for ${token}`);
    args[token.slice(2)] = value;
    i += 1;
  }
  for (const required of ["version", "repo", "artifacts", "out-dir"]) {
    if (!args[required]) throw new Error(`--${required} is required`);
  }
  return args;
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const manifest = buildManifest({
    repo: args.repo,
    version: args.version,
    notes: args.notes ? readFileSync(args.notes, "utf8").trim() : "",
    pubDate: new Date().toISOString(),
    files: readReleaseFiles(args.artifacts),
    skip: args.skip ? args.skip.split(",") : [],
  });
  const current = readPublishedVersions(args["current-dir"]);
  const names = manifestsToWrite(args.version, current);
  mkdirSync(args["out-dir"], { recursive: true });
  for (const name of names) {
    writeFileSync(path.join(args["out-dir"], name), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  for (const name of [STABLE_MANIFEST, PRERELEASE_MANIFEST]) {
    const action = names.includes(name)
      ? `-> ${args.version}`
      : `kept (${current[name] ?? "none"}${isPrerelease(args.version) && name === STABLE_MANIFEST ? ", pre-release" : ""})`;
    console.log(`${name}: ${action}`);
  }
  console.log(`platforms: ${Object.keys(manifest.platforms).sort().join(", ")}`);
  return names;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(`::error::updater manifest: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
