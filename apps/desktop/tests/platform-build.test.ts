import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

// App files live in apps/desktop; workflows stay at the repo root.
const read = (path: string) =>
  readFileSync(new URL(path.startsWith(".github/") ? `../../../${path}` : `../${path}`, import.meta.url), "utf8");

test("the Linux program is compiled on the oldest system it must start on", () => {
  const base = read("../../scripts/release/linux-base/Dockerfile");
  assert.match(base, /^FROM ubuntu:22\.04$/m);
  assert.match(base, /\blibgbm-dev\b/);
  const workflow = read(".github/workflows/release.yml");
  const linuxJob = workflow.split("  build_linux:")[1].split("  build_windows:")[0];
  const compile = linuxJob.split("- name: Build application")[1].split("- name:")[0];
  assert.match(compile, /run: bash scripts\/release\/build-linux\.sh/);
  assert.ok(linuxJob.indexOf("build-linux.sh") < linuxJob.indexOf("- name: Bundle AppImage"));
  // Any other compile would put a program for newer systems in the shared cache.
  assert.doesNotMatch(workflow.split("  refresh_cache:")[1], /tauri build/);
  assert.match(read("../../scripts/release/build-linux.sh"), /^OLDEST_GLIBC=2\.35$/m);
});

// Fedora 45 and Arch no longer have libssl.so.3: a program that asks for it
// does not start there.
test("the Linux program carries its own OpenSSL, and the build stops if it does not", () => {
  const script = read("../../scripts/release/build-linux.sh");
  const guard = script.indexOf("grep -E 'libssl|libcrypto'");
  assert.ok(script.indexOf("OPENSSL_STATIC=1") > 0 && guard > script.indexOf("tauri build --no-bundle"));
  assert.doesNotMatch(read("../../scripts/release/arch/PKGBUILD"), /\bopenssl\b/);
});

test("Windows MSVC embeds the manifest for library tests as well as the application", () => {
  const build = read("src-tauri/build.rs");
  assert.match(build, /CARGO_CFG_TARGET_OS/);
  assert.match(build, /CARGO_CFG_TARGET_ENV/);
  assert.match(build, /new_without_app_manifest\(\)/);
  assert.match(build, /cargo:rustc-link-arg=\/MANIFEST:EMBED/);
  assert.match(build, /cargo:rustc-link-arg=\/MANIFESTINPUT:/);
  assert.match(build, /cargo:rerun-if-changed=/);
  assert.doesNotMatch(build, /rustc-link-arg-(?:bins|tests)=/);
  const manifest = read("src-tauri/windows-app-manifest.xml");
  assert.match(manifest, /name="Microsoft.Windows.Common-Controls"/);
  assert.match(manifest, /version="6\.0\.0\.0"/);
  assert.match(manifest, /processorArchitecture="\*"/);
  assert.match(manifest, /publicKeyToken="6595b64144ccf1df"/);
});

test("Windows keeps explicit Rust coverage: release runs the lib suite, the artifact workflow compiles every target", () => {
  // windows-latest could not load the test EXEs built with the (now removed)
  // computer-use dependencies (0xc0000139), so
  // build-windows-artifact.yml is deliberately compile-only — it must still
  // compile the integration targets, and it must not hide failures with
  // continue-on-error. release.yml keeps executing the lib tests on Windows.
  // Keep this split in sync with both workflow comments.
  const release = read(".github/workflows/release.yml");
  assert.match(release, /run: cargo test --manifest-path apps\/desktop\/src-tauri\/Cargo\.toml --lib/);
  assert.doesNotMatch(release, /continue-on-error: true/);
  const artifact = read(".github/workflows/build-windows-artifact.yml");
  assert.match(artifact, /run: cargo test --manifest-path apps\/desktop\/src-tauri\/Cargo\.toml --tests --no-run/);
  assert.doesNotMatch(artifact, /continue-on-error: true/);
});

// Packaged builds apply their CSP plus a build step that tags every inline
// <style>/<script> in index.html with a __TAURI_*_NONCE__ token (tauri-codegen
// inject_nonce_token) and appends the nonce to the matching directive at
// runtime (tauri replace_csp_nonce). A nonce cancels 'unsafe-inline' in the
// same directive, so a single inline <style> in index.html makes the webview
// refuse every stylesheet created at runtime — plugin styles.css bundles and
// ctx.theme.injectCss included — with no JS error to surface. v1.0.9 shipped
// the boot splash inline and silently lost all plugin styling in packaged
// builds only (dev is unaffected: the dev HTML never gets the token). Keep
// boot assets external and 'unsafe-inline' in style-src.
test("index.html keeps boot assets external so Tauri's CSP nonce can't disable runtime-injected plugin CSS", () => {
  // Comments may name the tags they forbid; only real elements count.
  const html = read("index.html").replace(/<!--[\s\S]*?-->/g, "");
  assert.doesNotMatch(html, /<style[\s>]/, "inline <style> would nonce style-src and block every plugin stylesheet");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, "inline <script> would nonce script-src");
  assert.match(html, /<link rel="stylesheet" href="\/boot\.css"\s*\/?>/, "boot.css must be linked");
  assert.match(read("public/boot.css"), /#boot-splash\b/);
  assert.match(read("src-tauri/tauri.conf.json"), /style-src 'self' 'unsafe-inline'/, "plugin runtime CSS relies on style-src 'unsafe-inline'");
});

// tauri-bundler 2.10.3 fetches NSIS with one unretried GET; release run
// 42564996572 died with `http status: 504` after the app had compiled. Both
// workflows must seed the cache tauri-bundler validates (%LOCALAPPDATA%\tauri
// \NSIS) before bundling, and the script must pin the same artifacts/hashes as
// the bundler. Keep the constants in sync with @tauri-apps/cli upgrades.
test("Windows bundling seeds the NSIS cache instead of relying on tauri-bundler's single download", () => {
  const script = read("scripts/prefetch-tauri-nsis.ps1");
  assert.match(script, /releases\/download\/nsis-3\.13\/nsis-3\.13\.zip/);
  assert.match(script, /DB14F8AF2EA346B786C6AE19343F61AAF5E09B8E/);
  assert.match(script, /nsis_tauri_utils-v0\.5\.3\/nsis_tauri_utils\.dll/);
  assert.match(script, /75197FEE3C6A814FE035788D1C34EAD39349B860/);
  assert.match(script, /Join-Path \$env:LOCALAPPDATA 'tauri'/);
  assert.match(script, /Plugins\\x86-unicode\\additional\\nsis_tauri_utils\.dll/);

  for (const file of [".github/workflows/release.yml", ".github/workflows/build-windows-artifact.yml"]) {
    const workflow = read(file);
    const prefetch = workflow.indexOf("scripts/prefetch-tauri-nsis.ps1");
    const bundle = workflow.indexOf("--bundles nsis");
    assert.ok(prefetch > 0, `${file} must run scripts/prefetch-tauri-nsis.ps1`);
    assert.ok(bundle > prefetch, `${file} must seed NSIS before the bundling step`);
  }
});

// WebKitGTK up to 2.52 draws sub-pixel (LCD) text onto tiles with an alpha
// channel and the compositor later blends them, leaving dark coloured fringes
// (WebKit bug 263645). Thock's Linux window is transparent and scroll areas are
// their own layers, so re-enabling sub-pixel text there (0.2.0-rc.2/rc.3 did,
// via html.linux-chrome) made the whole UI look grainy. Text stays grayscale.
test("text keeps grayscale smoothing: no stylesheet or class re-enables sub-pixel text", () => {
  const roots = ["src", "../../packages"].map((dir) => new URL(`../${dir}/`, import.meta.url));
  const offenders: string[] = [];
  const walk = (dir: URL) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      if (entry.isDirectory()) walk(new URL(`${entry.name}/`, dir));
      else if (/\.(css|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        const source = readFileSync(new URL(entry.name, dir), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
        if (/-webkit-font-smoothing:\s*(auto|subpixel-antialiased)|\bsubpixel-antialiased\b/.test(source)) {
          offenders.push(new URL(entry.name, dir).pathname);
        }
      }
    }
  };
  roots.forEach(walk);
  assert.deepEqual(offenders, []);
  assert.match(read("src/styles/globals.css"), /-webkit-font-smoothing:\s*antialiased/);
});

// Windows is off by default (nobody uses it yet, and it was the slowest job).
// Its jobs stay in the workflow: ticking the input must be enough to have it
// back, and asking for it must make it required again.
test("Windows packages are optional and required once asked for", () => {
  const workflow = read(".github/workflows/release.yml");
  assert.match(workflow, /\n      windows:\n[^]*?type: boolean\n        default: (?:true|false)\n/);
  const jobs = workflow.split("  build_windows:")[1].split("  release:")[0];
  assert.equal(jobs.match(/^    if: \$\{\{ inputs\.windows \}\}$/gm)?.length, 2, "build and tests follow the input");
  const release = workflow.split("  release:")[1];
  assert.match(
    release,
    /!inputs\.windows \|\| \(needs\.build_windows\.result == 'success' && needs\.test_windows\.result == 'success'\)/,
  );
  assert.match(release, /SKIP_KINDS: \$\{\{ !inputs\.windows && 'nsis' \|\| '' \}\}/);
});

test("a push to a release branch builds packages but never publishes", () => {
  const workflow = read(".github/workflows/release.yml");
  assert.match(workflow, /push:\n    branches: \["release\/\*\*"\]/);
  const release = workflow.split("  release:")[1];
  assert.match(release.split("steps:")[0], /&& github\.event_name == 'workflow_dispatch'/);
});

// In-app updates (#121): every package the manifests point at must carry an
// updater signature made from the final bytes, and the manifests may only be
// published once the versioned release (and so every URL in them) exists.
test("release signs the updater packages and publishes the channel manifests last", () => {
  const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
  assert.equal(conf.bundle.createUpdaterArtifacts, true);
  assert.match(conf.plugins.updater.pubkey, /^[A-Za-z0-9+/=]{40,}$/);
  assert.equal(conf.plugins.updater.endpoints, undefined, "endpoints are chosen per channel at runtime");

  const workflow = read(".github/workflows/release.yml");
  const linux = workflow.split("  build_linux:")[1].split("  build_windows:")[0];
  const prune = linux.indexOf("prune-appimage-wayland-libs.mjs");
  const resign = linux.indexOf("tauri signer sign");
  assert.ok(prune > 0 && resign > prune, "the AppImage is signed again after it is repacked");
  assert.match(linux, /\*\.AppImage\.sig/);
  assert.match(linux, /\*\.deb\.sig/);
  assert.match(linux, /\*\.rpm\.sig/);
  assert.match(linux, /\*\.pkg\.tar\.zst\.sig/);
  for (const step of ["Bundle AppImage", "Bundle deb", "Bundle RPM", "Bundle Arch package"]) {
    const body = linux.split(`- name: ${step}`)[1].split("- name:")[0];
    assert.match(body, /TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}/, step);
  }
  const windows = workflow.split("  build_windows:")[1].split("  release:")[0];
  assert.match(windows, /TAURI_SIGNING_PRIVATE_KEY_PASSWORD: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY_PASSWORD \}\}/);
  assert.match(windows, /\*\.exe\.sig/);

  const release = workflow.split("  release:")[1];
  const created = release.indexOf('gh release create "v${VERSION}"');
  const manifest = release.indexOf("scripts/release/updater-manifest.mjs");
  const upload = release.indexOf("gh release upload updater");
  assert.ok(created > 0 && manifest > created && upload > manifest);
  assert.match(release, /permissions:\s*\n\s*contents: write/);
  assert.match(workflow, /^permissions:\s*\n\s*contents: read/m, "build jobs only read");
});

// #176: the installer is only as good as the systems it was tried on.
test("packages are installed on clean systems before they are published, with the installer next to them", () => {
  const workflow = read(".github/workflows/release.yml");
  const install = workflow.split("  test_install:")[1].split("  build_windows:")[0];
  for (const kind of ["deb", "rpm", "pacman", "appimage"]) {
    assert.match(install, new RegExp(`package: ${kind} }`), `${kind} is tried on a system`);
  }
  const release = workflow.split("\n  release:")[1];
  assert.match(release, /- test_install\n/);
  assert.match(release, /contains\(fromJSON\('\["success", "skipped"\]'\), needs\.test_install\.result\)/);
  assert.match(release, /ASSETS=\(scripts\/install\.sh release-artifacts\/SHA256SUMS\)/);
  // Names of one distribution's packages keep the rpm out of the others:
  // the libraries it needs are found by tauri-bundler.
  const { rpm } = JSON.parse(read("src-tauri/tauri.conf.json")).bundle.linux;
  assert.equal(rpm.depends, undefined);
});
