#!/usr/bin/env python3
"""Controlli prima del commit, scelti in base a ciò che è cambiato (#88).

Uso:
    python3 scripts/precommit.py             # o: pnpm pre-commit
    python3 scripts/precommit.py --dry-run   # stampa solo cosa lancerebbe
    python3 scripts/precommit.py --all       # tutto, qualunque cosa sia cambiata
    python3 scripts/precommit.py --base main # ramo di confronto per i crate Rust

Durante il lavoro si lanciano solo i test delle parti toccate; questo comando
è la suite completa che gira una volta, prima del commit. Guarda i file
cambiati rispetto a HEAD (in stage, non in stage e nuovi) e sceglie:

- solo documentazione: niente test;
- interfaccia (apps/desktop fuori da src-tauri, packages/, lockfile pnpm):
  matrice TS, test Node, controllo dei tipi e tutta la suite Vitest;
- Rust (crates/, src-tauri, Cargo.*): matrice Rust e scripts/test-changed.py,
  cioè solo i crate toccati e chi ne dipende (#56);
- workflow in .github/ e file di src-tauri: anche i test Node, che li leggono;
- un file che non rientra in nessuna voce: tutto, per sicurezza.

Si ferma al primo controllo che fallisce. Gira a priorità bassa (nice 10,
ereditato dai processi figli) e Vitest usa pochi processi: al massimo 4, meno
se la memoria libera è poca. THOCK_TEST_WORKERS=<n> fissa il numero a mano.

Come hook di Git (facoltativo, una volta per clone; vale anche per i worktree):
    git config core.hooksPath scripts/git-hooks
Per un singolo commit si salta con `git commit --no-verify`; per toglierlo:
    git config --unset core.hooksPath
"""
import os
import shutil
import subprocess
import sys
import time

DOC_SUFFIXES = (".md", ".mdx", ".txt")
DOC_DIRS = ("docs/",)
# Script di questo comando: nessun test li copre, non scelgono altri controlli.
TOOLING = ("scripts/precommit.py", "scripts/git-hooks/", ".gitignore", ".editorconfig")
FRONTEND_DIRS = ("packages/", "apps/desktop/")
FRONTEND_FILES = {
    "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc",
    ".dependency-cruiser.cjs", ".dependency-cruiser-known-violations.json",
}
RUST_DIRS = ("crates/", "apps/desktop/src-tauri/", ".cargo/", "scripts/arch/")
RUST_FILES = {
    "Cargo.toml", "Cargo.lock", "rust-toolchain.toml", ".config/nextest.toml",
    "scripts/test-changed.py",
}
# Letti dai test Node in apps/desktop/tests (workflow, build.rs, tauri.conf.json).
NODE_TEST_DIRS = (".github/", "apps/desktop/src-tauri/")


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def changed_files():
    try:
        git("rev-parse", "--verify", "HEAD")
        tracked = git("diff", "--name-only", "--no-renames", "HEAD")
    except subprocess.CalledProcessError:  # primo commit del repository
        tracked = git("diff", "--name-only", "--no-renames", "--cached")
    untracked = git("ls-files", "--others", "--exclude-standard")
    return sorted((set(tracked.split("\n")) | set(untracked.split("\n"))) - {""})


def classify(files):
    """Ritorna (aree, file non riconosciuti)."""
    areas, unknown = set(), []
    for f in files:
        hit = False
        if f.startswith(NODE_TEST_DIRS):
            areas.add("node")
            hit = True
        if f.startswith(RUST_DIRS) or f in RUST_FILES:
            areas.add("rust")
            hit = True
        elif f.startswith(FRONTEND_DIRS) or f in FRONTEND_FILES:
            areas.add("frontend")
            hit = True
        if hit:
            continue
        if f.endswith(DOC_SUFFIXES) or f.startswith(DOC_DIRS) or os.path.basename(f).startswith("LICENSE"):
            continue
        if f.startswith(TOOLING):
            continue
        unknown.append(f)
    if unknown:
        areas |= {"frontend", "rust", "node"}
    return areas, unknown


def mem_available_gib():
    try:
        with open("/proc/meminfo") as fh:
            for line in fh:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) / (1024 * 1024)
    except OSError:
        pass
    return None


def vitest_workers():
    fixed = os.environ.get("THOCK_TEST_WORKERS")
    if fixed:
        return max(1, int(fixed))
    workers = min(4, max(1, (os.cpu_count() or 2) - 2))
    free = mem_available_gib()
    if free is not None:
        # Un processo Vitest con jsdom e i moduli dell'app: stima prudente.
        workers = max(1, min(workers, int(free // 1.5)))
    return workers


def plan(areas, base):
    pnpm = shutil.which("pnpm") or "pnpm"
    py = sys.executable
    steps = []
    if "frontend" in areas:
        steps.append(("Matrice dipendenze TS", [pnpm, "run", "check:deps:ts"], None))
    if "rust" in areas:
        steps.append(("Matrice dipendenze Rust", [py, "-I", "scripts/arch/check-rust-deps.py"], None))
    if areas & {"frontend", "node"}:
        steps.append(("Test Node (apps/desktop/tests)", [pnpm, "run", "test:node"], None))
    if "frontend" in areas:
        steps.append(("Controllo dei tipi", [pnpm, "--filter", "@thock/desktop", "exec", "tsc", "--noEmit"], None))
        steps.append((
            "Suite Vitest completa",
            [pnpm, "--filter", "@thock/desktop", "exec", "vitest", "run", f"--maxWorkers={vitest_workers()}"],
            None,
        ))
    if "rust" in areas:
        env = dict(os.environ)
        env["PATH"] = os.path.join(os.getcwd(), ".tools", "bin") + os.pathsep + env.get("PATH", "")
        steps.append(("Test Rust dei crate toccati", [py, "scripts/test-changed.py", base], env))
    return steps


def main():
    args = sys.argv[1:]
    dry = "--dry-run" in args
    everything = "--all" in args
    base = "dev"
    if "--base" in args:
        base = args[args.index("--base") + 1]

    os.chdir(git("rev-parse", "--show-toplevel").strip())
    if hasattr(os, "nice"):
        os.nice(10)

    if everything:
        areas, files, unknown = {"frontend", "rust", "node"}, [], []
    else:
        files = changed_files()
        if not files:
            print("Nessun file cambiato rispetto a HEAD: niente da controllare.")
            return 0
        areas, unknown = classify(files)
    if unknown:
        print("File che non rientrano in nessuna voce, controllo tutto:")
        for f in unknown:
            print(f"  {f}")
    if not areas:
        print(f"Cambiati solo documentazione o script del pre-commit ({len(files)} file): niente test.")
        return 0

    steps = plan(areas, base)
    print(f"Aree: {', '.join(sorted(areas))}. Controlli: {len(steps)}.")
    for name, cmd, _ in steps:
        print(f"  - {name}: {' '.join(os.path.basename(c) if i == 0 else c for i, c in enumerate(cmd))}")
    if dry:
        return 0

    done = []
    for name, cmd, env in steps:
        print(f"\n== {name}", flush=True)
        start = time.monotonic()
        code = subprocess.call(cmd, env=env)
        took = time.monotonic() - start
        done.append((name, took, code))
        if code != 0:
            break

    print("\n== Riepilogo")
    for name, took, code in done:
        print(f"  {'ok  ' if code == 0 else 'FAIL'} {took:7.1f} s  {name}")
    skipped = [name for name, _, _ in steps[len(done):]]
    for name in skipped:
        print(f"  --         {'':>5}    {name} (non lanciato: un controllo prima è fallito)")
    failed = done and done[-1][2] != 0
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
