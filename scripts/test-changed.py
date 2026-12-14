#!/usr/bin/env python3
"""Testa solo i crate Rust toccati e quelli che dipendono da loro.

Uso:
    python3 scripts/test-changed.py            # rispetto a dev
    python3 scripts/test-changed.py main       # rispetto a un altro ramo
    python3 scripts/test-changed.py --dry-run  # stampa solo i crate
    python3 scripts/test-changed.py --no-app   # salta app, engine-host, remote

Confronta il ramo corrente (più le modifiche non salvate) con il punto in cui
si è staccato dal ramo base, trova i crate del workspace a cui appartengono i
file cambiati, aggiunge tutti i crate che dipendono da loro (anche
indirettamente) e lancia `cargo nextest run` solo su quelli.
Se cambiano file che valgono per tutti (Cargo.lock, Cargo.toml radice,
.cargo/, .config/nextest.toml) testa l'intero workspace.

Con --no-app esclude i crate che compilano per forza Tauri/WebKit (l'app,
thock-engine-host, thock-remote): gli altri hanno Tauri come feature
opzionale e, testati da soli, non lo compilano.
"""
import json
import os
import subprocess
import sys

GLOBAL_FILES = {"Cargo.lock", "Cargo.toml", "rust-toolchain.toml", ".config/nextest.toml"}
GLOBAL_DIRS = (".cargo/",)
# Crate che dipendono da Tauri senza feature opzionale.
TAURI_CRATES = ("thock", "thock-engine-host", "thock-remote")


def run(cmd):
    return subprocess.run(cmd, check=True, capture_output=True, text=True).stdout


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--dry-run" in sys.argv
    no_app = "--no-app" in sys.argv
    base = args[0] if args else "dev"

    root = run(["git", "rev-parse", "--show-toplevel"]).strip()
    os.chdir(root)
    fork_point = run(["git", "merge-base", base, "HEAD"]).strip()
    changed = set(run(["git", "diff", "--name-only", fork_point]).split())
    # file nuovi non ancora aggiunti, solo dentro crate e app
    # (.cargo/config.toml locale non conta)
    changed |= {
        f for f in run(["git", "ls-files", "--others", "--exclude-standard"]).split()
        if f.startswith(("crates/", "apps/"))
    }

    nextest = ["cargo", "nextest", "run", "--lib", "--bins", "--tests", "--no-fail-fast"]

    excluded = [arg for name in TAURI_CRATES for arg in ("--exclude", name)] if no_app else []

    if any(f in GLOBAL_FILES or f.startswith(GLOBAL_DIRS) for f in changed):
        print("Cambiati file che valgono per tutto il workspace: testo tutto.")
        if not dry:
            sys.exit(subprocess.call(nextest + ["--workspace"] + excluded))
        return

    meta = json.loads(run(["cargo", "metadata", "--format-version", "1", "--no-deps"]))
    members = {}
    for pkg in meta["packages"]:
        d = os.path.relpath(os.path.dirname(pkg["manifest_path"]), root) + "/"
        members[pkg["name"]] = {"dir": d, "deps": {x["name"] for x in pkg["dependencies"]}}

    touched = set()
    for f in changed:
        owner = max(
            (n for n, m in members.items() if f.startswith(m["dir"])),
            key=lambda n: len(members[n]["dir"]),
            default=None,
        )
        if owner:
            touched.add(owner)

    # chi dipende da chi, solo dentro il workspace
    dependents = {n: set() for n in members}
    for n, m in members.items():
        for d in m["deps"] & members.keys():
            dependents[d].add(n)
    todo, selected = list(touched), set(touched)
    while todo:
        for up in dependents[todo.pop()]:
            if up not in selected:
                selected.add(up)
                todo.append(up)

    if no_app:
        selected -= set(TAURI_CRATES)
    if not selected:
        print(f"Nessun crate Rust cambiato rispetto a {base}: niente da testare.")
        return
    print(f"Cambiati: {', '.join(sorted(touched))}")
    print(f"Da testare ({len(selected)} su {len(members)}): {', '.join(sorted(selected))}")
    if not dry:
        # --workspace + filtro, non -p: con -p cambiano le feature unificate
        # (tauri/test, tokio/test-util, ...) e Tauri si ricompila da capo.
        # Con --no-app le feature restano senza Tauri: niente WebKit.
        filt = " | ".join(f"package(={n})" for n in sorted(selected))
        cmd = nextest + ["--workspace"] + excluded + ["-E", filt]
        sys.exit(subprocess.call(cmd))


if __name__ == "__main__":
    main()
