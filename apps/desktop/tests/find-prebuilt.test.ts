import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// scripts/release/find-prebuilt.sh decides which packages a release publishes:
// only those built from the very same files may be reused.
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: repo, encoding: "utf8" }).trim();
const ALL = ["appimage-x86_64", "deb-x86_64", "rpm-x86_64", "pacman-x86_64"];

type Run = { id: number; status: string; conclusion: string | null; tree: string };

/** Runs the script with a fake `gh`; `later` is the state each poll reads. */
function find(runs: Run[], { artifacts = ALL, version = "0.4.0", later = "completed success" } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "find-prebuilt-"));
  try {
    const list = runs.map(({ tree: tree_id, ...run }) => ({ ...run, head_commit: { tree_id } }));
    writeFileSync(path.join(dir, "runs.json"), JSON.stringify({ workflow_runs: list }));
    writeFileSync(path.join(dir, "artifacts"), artifacts.join("\n"));
    writeFileSync(path.join(dir, "output"), "");
    writeFileSync(
      path.join(dir, "gh"),
      `#!/bin/sh\ncase "$2" in\n*/workflows/*) cat "${dir}/runs.json";;\n*/artifacts) cat "${dir}/artifacts";;\n*) echo "${later}";;\nesac\n`,
    );
    chmodSync(path.join(dir, "gh"), 0o755);
    execFileSync("bash", ["scripts/release/find-prebuilt.sh"], {
      cwd: repo,
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_OUTPUT: path.join(dir, "output"),
        VERSION: version,
        POLL_ATTEMPTS: "2",
        POLL_SECONDS: "0",
      },
      stdio: "pipe",
    });
    return readFileSync(path.join(dir, "output"), "utf8").trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const done = { status: "completed", conclusion: "success", tree };

test("reuses the packages built from the same tree, and only those", () => {
  assert.equal(find([{ ...done, id: 2, tree: "other" }, { ...done, id: 1 }]), "run=1");
  assert.equal(find([{ ...done, id: 2, tree: "other" }]), "");
  assert.equal(find([]), "");
});

test("waits for a build still going, and builds again when it fails or never ends", () => {
  const going = { id: 3, status: "in_progress", conclusion: null, tree };
  assert.equal(find([going]), "run=3");
  assert.equal(find([going], { later: "completed failure" }), "");
  assert.equal(find([going], { later: "in_progress " }), "");
  assert.equal(find([going, { ...done, id: 1 }]), "run=1");
  assert.equal(find([{ ...done, id: 4, conclusion: "cancelled" }]), "");
});

test("a run that lost a package is not reused; a pre-release has only the AppImage and the deb", () => {
  const onlyTwo = ["appimage-x86_64", "deb-x86_64"];
  assert.equal(find([{ ...done, id: 1 }], { artifacts: onlyTwo }), "");
  assert.equal(find([{ ...done, id: 1 }], { artifacts: [...onlyTwo, "rpm-x86_64"] }), "");
  assert.equal(find([{ ...done, id: 1 }], { artifacts: onlyTwo, version: "0.4.0-rc.1" }), "run=1");
});
