#!/usr/bin/env python3
"""Guardia dell'architettura a crate del backend Rust (biglietto #53).

Fa due controlli:
1. Riferimenti tra moduli dentro il crate dell'app (`use crate::…`, `super::…`,
   percorsi in linea): ogni modulo appartiene a un crate di destinazione
   (RS_MOD_RULES) e può usare solo i crate che stanno sotto di lui lungo
   RS_ALLOW (chiusura transitiva). Le violazioni già note stanno nella baseline
   (rust-deps-baseline.json): il controllo fallisce solo su quelle NUOVE.
2. Dipendenze `thock-*` dichiarate nei Cargo.toml dei crate già estratti
   (crates/*/Cargo.toml e l'app): devono rispettare la stessa matrice.

Uso:
  python3 -I scripts/arch/check-rust-deps.py            # controllo
  python3 -I scripts/arch/check-rust-deps.py --list     # elenca tutte le violazioni
  python3 -I scripts/arch/check-rust-deps.py --update-baseline
      # riscrive la baseline; rifiuta se una voce cresce (le violazioni possono solo sparire)
Il codice di test (#[cfg(test)]) resta fuori.
"""
import collections
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BASELINE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rust-deps-baseline.json")
APP_DIRS = ["apps/desktop/src-tauri", "src-tauri"]
APP_DIR = next(d for d in APP_DIRS if os.path.isdir(os.path.join(ROOT, d)))
SRC = os.path.join(ROOT, APP_DIR, "src")

# ---------------------------------------------------------------- la matrice
ENG = ["engine-claude", "engine-codex", "engine-dsh", "engine-grok", "engine-kimi", "engine-minimax",
       "engine-opencode", "engine-qoder", "engine-agy", "engine-pi"]
RS_ALLOW = {
    "core": [],
    "db": ["core"],
    "engine-api": ["core"],
    "settings": ["db"],
    "acp": ["engine-api"],
    "history": ["settings", "engine-api"],
    "files": ["settings"],
    "terminal": ["settings"],
    "fork": ["history"],
    **{e: ["acp", "settings"] for e in ENG},
    "mcp": ["settings", "engine-api"],
    "usage": ["history"],
    "git": ["files", "history"],
    "agents": ["files", "mcp"],
}
RS_ALLOW["engine-dsh"] = ["acp", "settings", "fork"]
RS_ALLOW["engine-codex"] = ["acp", "settings", "history"]
RS_ALLOW["engine-host"] = ENG + ["mcp", "fork", "files"]
RS_ALLOW["remote"] = ["engine-host", "git", "agents", "terminal"]
RS_ALLOW["app"] = ["remote", "usage"]
# crate staccati che non fanno parte della matrice (strumenti indipendenti)
STANDALONE: set = set()

# Simboli di engine/mod.rs, settings.rs, open_app che vanno in crate più bassi.
ENGINE_API_SYMS = {"Engine", "EngineEvent", "SendRequest", "BuiltCommand", "TurnCore", "TurnState", "tool_call_message",
    "tool_call_message_with_id", "tool_result_patch", "tool_result_patch_with_id", "tool_call_patch_with_id", "tool_settled",
    "assistant_message", "push_session_id", "VirtualRunGuard", "cleanup_staged_files", "Transport", "safe_prompt_arg",
    "tool_path_arg", "parse_tool_args_value", "parse_todo_args", "parse_todo_result", "TodosPayload", "PromptContribution",
    "PLAN_FEEDBACK_PLACEHOLDER", "ChildEntry", "next_virtual_pid", "MAX_CONCURRENT_RUNS", "ProcessRegistry"}
CORE_SYMS = {"engine": {"hide_console", "kill_process_group", "command_for_binary", "engine_bin", "MAX_LINE_BYTES",
                        "read_line_capped", "spawn_stderr_capture", "LineRead", "engine_home", "codex_home"},
             "settings": {"atomic_write", "atomic_replace"},
             "open_app": {"expand_user_path"}}
RS_MOD_RULES = [  # (prefisso di modulo, crate) — il primo che combacia vince
    ("engine::job", "core"), ("engine::shell_env", "core"), ("engine::resolve", "core"), ("engine::wsl_transport", "history"),
    ("engine::events", "engine-api"), ("engine::registry", "engine-api"), ("engine::activity", "engine-api"), ("engine::images", "engine-api"), ("engine::plan_review", "engine-api"),
    ("engine::qoder_session", "acp"),
    ("engine::claude", "engine-claude"), ("engine::claude_channel", "engine-claude"), ("engine::codebuddy", "engine-claude"),
    ("engine::codex", "engine-codex"), ("engine::codex_app", "engine-codex"), ("engine::codex_provider_env", "engine-codex"),
    ("engine::codex_read_only", "engine-codex"), ("engine::codex_usage", "engine-codex"),
    ("engine::dsh", "engine-dsh"), ("engine::dsh_images", "engine-dsh"), ("engine::dsh_session", "engine-dsh"), ("engine::fork_dsh", "fork"),
    ("dsh_host", "engine-dsh"),
    ("engine::grok", "engine-grok"), ("engine::grok_acp", "engine-grok"),
    ("engine::kimi", "engine-kimi"), ("engine::kimi_acp", "engine-kimi"),
    ("engine::minimax", "engine-minimax"), ("engine::minimax_acp", "engine-minimax"),
    ("engine::opencode", "engine-opencode"), ("engine::opencode_server", "engine-opencode"), ("engine::opencode_session", "engine-opencode"),
    ("engine::qoder", "engine-qoder"),
    ("engine::agy", "engine-agy"),
    ("engine::pi_family", "engine-pi"), ("engine::pi_family_auth", "engine-pi"), ("engine::pi_family_env", "engine-pi"), ("engine::omp_daemon", "engine-pi"),
    ("engine::fork", "fork"),
    ("engine::reader", "engine-host"), ("engine::models", "engine-host"), ("engine", "engine-host"),
    ("paths", "core"), ("mcp_inject", "core"), ("event_sink", "core"), ("proxy", "core"), ("process", "core"),
    ("db", "db"),
    ("settings", "settings"), ("config", "settings"), ("provider_files", "settings"), ("provider_models", "settings"),
    ("history", "history"),
    ("files", "files"), ("clipboard", "files"), ("preview_protocol", "files"), ("open_app", "files"), ("git_ignore", "files"),
    ("fonts", "files"),  # facciate verso il crate thock-files
    ("git_worktree", "git"), ("git", "git"),
    ("terminal", "app"),  # comandi Tauri sottili: la logica è nel crate thock-terminal
    ("mcp_server", "mcp"), ("mcp", "mcp"),
    ("memory", "agents"), ("bots", "agents"), ("prompts", "agents"), ("slash_commands", "agents"), ("skills_hub", "agents"),
    ("creator_skill", "agents"), ("agent_catalog", "agents"),
    ("usage_limits", "usage"),
    ("metrics", "app"),  # metriche del processo (sysinfo, MetricsState): non è usage, resta nell'app
    ("web::dispatch", "app"), ("web", "remote"),
    ("", "app"),  # lib.rs (stati Tauri per dominio, generate_handler), window_state, app_menu, quit_guard, pet_overlay, pets, cli_lifecycle, app_info
]


# File dell'app che sono solo facciata + comandi Tauri sottili di un crate già
# estratto (la logica sta nel crate): come sorgente contano come "app", perché
# passano lo stato Tauri del loro dominio; come destinazione restano del loro crate.
THIN_WRAPPERS = {
    "history.rs", "engine/fork.rs", "git_worktree.rs",
}


def pkg_of_mod(mod):
    for pre, p in RS_MOD_RULES:
        if pre == "" or mod == pre or mod.startswith(pre + "::"):
            return p


def pkg_of_target(path, mod):
    s = path.split("::")
    if len(s) >= 2 and s[0] in CORE_SYMS and s[1] in CORE_SYMS[s[0]] and mod == s[0]:
        return "core"
    if len(s) >= 2 and s[0] == "engine" and mod == "engine" and s[1] in ENGINE_API_SYMS:
        return "engine-api"
    if path == "AppState" or path.startswith("AppState::"):
        return "app"
    return pkg_of_mod(mod)


def closure(allow):
    out = {}
    for p in allow:
        st, seen = list(allow[p]), set()
        while st:
            q = st.pop()
            if q in seen:
                continue
            seen.add(q)
            st += allow[q]
        out[p] = seen
    return out


CLOSURE = closure(RS_ALLOW)

# ---------------------------------------------------------------- scanner
def strip(src):
    """Toglie commenti e contenuto delle stringhe, preservando le righe."""
    out = []
    i = 0
    n = len(src)
    while i < n:
        c = src[i]
        if src.startswith("//", i):
            j = src.find("\n", i)
            i = n if j < 0 else j
            continue
        if src.startswith("/*", i):
            depth = 1
            j = i + 2
            while j < n and depth:
                if src.startswith("/*", j):
                    depth += 1
                    j += 2
                elif src.startswith("*/", j):
                    depth -= 1
                    j += 2
                else:
                    j += 1
            out.append("\n" * src.count("\n", i, j))
            i = j
            continue
        m = re.match(r'b?r(#*)"', src[i:i + 10])
        if m and (i == 0 or not (src[i - 1].isalnum() or src[i - 1] == "_")):
            close = '"' + m.group(1)
            j = src.find(close, i + len(m.group(0)))
            j = n if j < 0 else j + len(close)
            out.append('""' + "\n" * src.count("\n", i, j))
            i = j
            continue
        if c == '"':
            j = i + 1
            while j < n and src[j] != '"':
                j += 2 if src[j] == "\\" else 1
            j += 1
            out.append('""' + "\n" * src.count("\n", i, j))
            i = j
            continue
        if c == "'":
            m = re.match(r"'(\\.[^']*|[^\\'])'", src[i:i + 12])
            if m:
                out.append("' '")
                i += len(m.group(0))
                continue
        out.append(c)
        i += 1
    return "".join(out)


PATH_OVERRIDE = {
    "engine/omp_acp.rs": "engine::pi_family::omp_acp",
    "engine/pi_family_env_smoke.rs": "engine::pi_family_env::smoke",
    "mcp/crud/scoped_regression.rs": "mcp::crud::regression::scoped",
}


def modpath(rel):
    if rel in PATH_OVERRIDE:
        return PATH_OVERRIDE[rel]
    p = rel[:-3]
    if p == "lib":
        return ""
    if p == "main" or p.startswith("bin/"):
        return "<bin>"
    parts = p.split("/")
    if parts[-1] == "mod":
        parts = parts[:-1]
    return "::".join(parts)


def scan():
    files = {}
    for root, _, fs in os.walk(SRC):
        for f in fs:
            if f.endswith(".rs"):
                full = os.path.join(root, f)
                files[os.path.relpath(full, SRC).replace(os.sep, "/")] = full
    texts = {rel: strip(open(full, encoding="utf-8").read()) for rel, full in files.items()}

    decl = re.compile(r'#\[cfg\(test\)\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;')
    test_mods = {"mcp::lazy::tests", "engine::pi_family_env::smoke", "mcp::crud::regression::scoped"}
    for rel, t in texts.items():
        base = modpath(rel)
        for m in decl.finditer(t):
            test_mods.add((base + "::" if base else "") + m.group(1))

    def file_is_test(rel):
        mp = modpath(rel)
        return (any(mp == tm or mp.startswith(tm + "::") for tm in test_mods)
                or os.path.basename(rel) == "tests.rs" or "/tests/" in rel)

    known = {modpath(r) for r in files if modpath(r) != "<bin>"}
    modopen = re.compile(r'(#\[cfg\(test\)\]\s*(?:#\[[^\]]*\]\s*)*)?(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*\{')
    # facciate verso i crate estratti: `pub use thock_x as nome;`, `use thock_x::a::modulo;`
    # (anche pub(crate)): il nome diventa un modulo noto solo se nel crate è un
    # modulo vero (crate intero o file crates/<crate>/src/.../<nome>.rs|/mod.rs).
    facade = re.compile(r'\b(?:pub(?:\([^)]*\))?\s+)?use\s+(thock_\w+((?:::\w+)*))(?:\s+as\s+(\w+))?\s*;')

    def crate_module_exists(path):
        segs = path.split("::")
        crate_dir = os.path.join(ROOT, "crates", segs[0].replace("_", "-"), "src")
        if len(segs) == 1:
            return os.path.isdir(crate_dir)
        sub = os.path.join(crate_dir, *segs[1:])
        return os.path.isfile(sub + ".rs") or os.path.isfile(os.path.join(sub, "mod.rs"))

    for rel, t in texts.items():
        base = modpath(rel)
        for m in modopen.finditer(t):
            known.add((base + "::" if base else "") + m.group(2))
        for m in facade.finditer(t):
            if not crate_module_exists(m.group(1)):
                continue
            name = m.group(3) or m.group(1).split("::")[-1]
            known.add((base + "::" if base else "") + name)

    use_rx = re.compile(r'\buse\s+((?:crate|super|self)\b[^;]*);', re.S)
    inline_rx = re.compile(r'\b((?:crate|super)(?:\s*::\s*(?:super|\w+))+)')

    def expand(tree):
        tree = re.sub(r"\s+", "", tree)

        def split_top(s):
            parts, d, cur = [], 0, ""
            for ch in s:
                if ch == "{":
                    d += 1
                if ch == "}":
                    d -= 1
                if ch == "," and d == 0:
                    parts.append(cur)
                    cur = ""
                else:
                    cur += ch
            if cur:
                parts.append(cur)
            return parts

        def rec(prefix, s):
            i = s.find("{")
            if i < 0:
                return [prefix + s]
            head = s[:i]
            inner = s[i + 1:s.rfind("}")]
            res = []
            for p in split_top(inner):
                res += rec(prefix + head, p)
            return res

        return rec("", tree)

    def resolve(path, cur):
        segs = [s for s in re.split(r"\s*::\s*", path) if s]
        base = cur.split("::") if cur else []
        if segs[0] == "crate":
            segs = segs[1:]
            base = []
        elif segs[0] == "self":
            segs = segs[1:]
        while segs and segs[0] == "super":
            base = base[:-1]
            segs = segs[1:]
        segs = [s for s in segs if s not in ("self", "*")]
        full = base + segs
        for k in range(len(full), -1, -1):
            cand = "::".join(full[:k])
            if cand in known:
                return cand, full
        return "", full

    records = []
    for rel, t in texts.items():
        fmod = modpath(rel)
        if fmod == "<bin>":
            continue
        ftest = file_is_test(rel)
        opens = {m.end() - 1: (m.group(2), bool(m.group(1))) for m in modopen.finditer(t)}
        stack = []
        depth = 0
        ctx = [None] * (len(t) + 1)
        for i, ch in enumerate(t):
            if ch == "{":
                depth += 1
                if i in opens:
                    name, tst = opens[i]
                    stack.append((depth, name, tst or (stack[-1][2] if stack else ftest) or name.endswith("tests")))
            elif ch == "}":
                if stack and stack[-1][0] == depth:
                    stack.pop()
                depth -= 1
            if stack:
                ctx[i] = (fmod + ("::" if fmod else "") + "::".join(s[1] for s in stack), stack[-1][2])
            else:
                ctx[i] = (fmod, ftest)
        spans = []
        for m in use_rx.finditer(t):
            spans.append((m.start(), m.end()))
            cm, tst = ctx[m.start()]
            if tst:
                continue
            line = t.count("\n", 0, m.start()) + 1
            for p in expand(m.group(1)):
                tgt, full = resolve(p, cm)
                records.append((cm, tgt, rel, line, "::".join(full)))
        for m in inline_rx.finditer(t):
            if any(a <= m.start() < b for a, b in spans):
                continue
            if t[max(0, m.start() - 4):m.start()].strip().endswith("pub("):
                continue
            cm, tst = ctx[m.start()]
            if tst:
                continue
            line = t.count("\n", 0, m.start()) + 1
            tgt, full = resolve(m.group(1), cm)
            records.append((cm, tgt, rel, line, "::".join(full)))
    return records


def violations():
    out = collections.Counter()
    where = collections.defaultdict(list)
    for fm, tm, rel, line, path in scan():
        a = "app" if rel in THIN_WRAPPERS else pkg_of_mod(fm)
        b = pkg_of_target(path, tm)
        if a == b or b in CLOSURE[a]:
            continue
        key = f"{a} -> {b} | {APP_DIR}/src/{rel} | {path}"
        out[key] += 1
        where[key].append(line)
    return out, where


# ---------------------------------------------------------------- Cargo.toml
def cargo_violations():
    errs = []
    manifests = []
    crates_dir = os.path.join(ROOT, "crates")
    if os.path.isdir(crates_dir):
        for name in sorted(os.listdir(crates_dir)):
            m = os.path.join(crates_dir, name, "Cargo.toml")
            if os.path.isfile(m):
                manifests.append((name, m))
    manifests.append(("thock-app", os.path.join(ROOT, APP_DIR, "Cargo.toml")))
    dep_rx = re.compile(r'^\s*(thock-[\w-]+)\s*=', re.M)
    for name, m in manifests:
        pkg = "app" if name == "thock-app" else name[len("thock-"):]
        if pkg in STANDALONE:
            continue
        if pkg not in RS_ALLOW:
            errs.append(f"{name}: crate non previsto dalla matrice (aggiungerlo a RS_ALLOW)")
            continue
        text = open(m, encoding="utf-8").read()
        # solo le sezioni [dependencies] / [target.*.dependencies] (non dev/build)
        for sec in re.split(r'^\[', text, flags=re.M):
            head = sec.split("]", 1)[0]
            if not (head == "dependencies" or (head.startswith("target.") and head.endswith(".dependencies"))):
                continue
            for d in dep_rx.findall(sec):
                dp = d[len("thock-"):]
                if dp in STANDALONE:
                    continue
                if dp not in RS_ALLOW:
                    errs.append(f"{name} -> {d}: crate non previsto dalla matrice")
                elif dp != pkg and dp not in CLOSURE[pkg]:
                    errs.append(f"{name} -> {d}: vietato (thock-{pkg} può usare solo: {', '.join(sorted(CLOSURE[pkg])) or 'niente'})")
    return errs


def main():
    cur, where = violations()
    base = {}
    if os.path.exists(BASELINE):
        base = json.load(open(BASELINE, encoding="utf-8"))
    if "--list" in sys.argv:
        for k in sorted(cur):
            print(f"{cur[k]:3d}  {k}  (righe {', '.join(map(str, where[k]))})")
        print(f"totale: {sum(cur.values())} riferimenti, {len(cur)} voci")
        return 0
    if "--update-baseline" in sys.argv:
        grown = [k for k in cur if cur[k] > base.get(k, 0)]
        if base and grown:
            print("La baseline può solo scendere. Voci nuove o cresciute:")
            for k in grown:
                print(f"  {k}: {base.get(k, 0)} -> {cur[k]}")
            return 1
        json.dump(dict(sorted(cur.items())), open(BASELINE, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        open(BASELINE, "a", encoding="utf-8").write("\n")
        print(f"baseline: {sum(base.values())} -> {sum(cur.values())} riferimenti")
        return 0
    bad = 0
    for k in sorted(cur):
        if cur[k] > base.get(k, 0):
            print(f"NUOVA violazione: {k}  (righe {', '.join(map(str, where[k]))}; ammesse {base.get(k, 0)})")
            bad += 1
    for e in cargo_violations():
        print(f"Cargo.toml: {e}")
        bad += 1
    stale = sum(1 for k in base if cur.get(k, 0) < base[k])
    print(f"Rust: {sum(cur.values())} riferimenti in violazione nota (baseline {sum(base.values())})"
          + (f"; {stale} voci sono scese: aggiornare con --update-baseline" if stale else ""))
    if bad:
        print(f"{bad} violazioni nuove della matrice dei crate")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
