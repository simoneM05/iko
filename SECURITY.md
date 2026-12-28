# Security Policy

Iko is a desktop client that drives AI coding CLIs and provider APIs on your machine. It can read and write files, run terminals and git, and expose itself to other devices on your local network through web access. Any way for someone else to use those abilities without the user's knowledge and consent is a security issue.

---

## Supported versions

Security fixes land on the `dev` branch. Only the latest release receives them; older versions do not get separate patches.

---

## Reporting a vulnerability

**Do not report security problems in public issues, discussions or PRs.** Report them privately through GitHub instead: [Report a vulnerability](https://github.com/simoneM05/iko/security/advisories/new).

Please include:

- the Iko commit or version and your OS, plus the engine and CLI version if relevant
- the affected area (e.g. Markdown rendering, web access)
- steps to reproduce or a proof of concept
- what an attacker gains and what they need first (a malicious repo, LAN access, …)

Don't include real API keys, tokens or private conversations in the report.

---

## What happens next

1. We acknowledge the report within 7 days.
2. We give an initial assessment (confirmed or not, severity, plan) as soon as we can.
3. The fix lands on `dev` and ships in the next release.
4. After the fix we publish a GitHub Security Advisory, crediting the reporter unless they prefer otherwise.

Please keep the details private until the fix is out.

---

## Scope

### In scope

- **Code execution from content**: AI output, Markdown, file previews, repository contents or session history that run script in the app's webview. Script there can reach Tauri IPC, so this is the most serious class.
- **Files and commands**: path traversal, or command injection through crafted file names, branch names, workspace paths or engine output; reading or writing outside what the user opened.
- **Web access** (the LAN web client): reaching sessions, terminals or files without a valid access token, leaking that token, or the service starting when the user hasn't enabled it.
- **Credential exposure**: API keys, OAuth tokens or provider settings showing up in logs, exports or error messages; reading another program's credentials without the consent prompt.
- **Approval bypass**: Iko running a tool call, command or file change without the approval that the selected permission mode requires.

### Out of scope

- **Bugs in the engines themselves** (Claude Code, Codex, …): report them to their vendors. If Iko makes things worse, for example by passing unsafe flags or turning off a CLI's own protections, that is in scope.
- **What an agent does in a mode that doesn't ask first** (bypass / skip-all-approvals modes), including prompt injection that stays within that mode.
- Attacks that need prior control of the user's account or machine, or edits to the user's own config files.
- Scanner output or missing hardening without a demonstrated impact, and self-XSS.

---

## Staying safe

- Build Iko from this repository, or download it only from [GitHub Releases](https://github.com/simoneM05/iko/releases).
- Turn web access off when you're not using it, and rotate the access token if it was shared.
- In-app updates (Settings › About) download only after you click "Update and restart", and a package is installed only if its signature matches the updater public key built into the app (`plugins.updater.pubkey` in `apps/desktop/src-tauri/tauri.conf.json`). At startup the app makes one request for the release manifest and nothing else.

---

## What Iko writes outside its own folder

"Open Iko when the computer starts" (Settings › General) is off by default. Only that switch writes it, for the current user: `~/.config/autostart/iko.desktop` on Linux, the `Iko` value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` on Windows. Turning it off deletes it. No process runs to read or write it.

"Keep the computer awake" asks the system not to sleep while an agent works (D-Bus on Linux, `SetThreadExecutionState` on Windows) and lets go when the last one ends.

## Your browser in Claude chats

"Your browser" (Settings › Engines › Claude) is off by default. On, plain Claude Code turns start with the CLI's own `--chrome`, and Claude can open pages, click and type in the browser that has the Claude extension, with the sites the user is signed in to. The permission mode of the chat decides what is asked first; "bypass" asks nothing. Restricted and tool-less turns and turns on a provider channel never get it, and a web client cannot turn it on.

Turning it on is the only moment Iko looks at the browsers: whether a Chromium profile has the folder of the Claude extension, never what is in it. If a browser has the extension but not the native messaging manifest `com.anthropic.claude_code_browser_extension.json`, Iko copies there the one the CLI wrote for another browser. It never changes an existing manifest. Turning it off leaves the copy: it only lets the extension reach the `claude` program. On Windows Iko writes nothing.

## The local model server

The "Local AI" engine runs `llama-server` (llama.cpp), a program the user installs and points to; Iko does not download it. It is an external process because running models is what that program does. Iko starts it only when the user sends a message to a local model, on 127.0.0.1 with a free port and a random key made for that process, so web pages and other programs cannot use it. It ends after 10 minutes without use, when another model is needed and when Iko closes. The model can list, read and search text files of the open folder only, and create a new file only after the user's yes; it cannot run commands, change an existing file or reach a hidden file. Chats are kept in `~/.iko/local-sessions`.

## Pages of the web in the Browser panel

On Linux the Browser panel can show a page of the web, for example one published on claude.ai. The page runs in a web view of its own, not in the app's: it has no IPC, none of the app's protocols, and its own cookies and cache in `site-view/` of Iko's folder. Cookies of the sites inside a page (third-party cookies) are accepted, as Chrome does by default: pages published on claude.ai do not load without them, and WebKitGTK can only allow them for every site. It loads only after the user opened that address, stops when the panel closes, and is not opened again at the next start. Only `https:` is shown; camera, microphone, position, notifications and downloads are refused, and a new window opens only on a click, with the site's name as its title. Iko reads nothing of the page but its address and whether it loaded.

## Pre-release self-check

Run from the repo root before every release, and when reviewing changes that add child processes, credential reads, hidden windows, cross-process access or system-level I/O. A hit is not automatically a problem, but for every hit you must be able to say why it is needed, who triggers it and when, and whether it runs in a hidden window. The rules behind these checks are in [AGENTS.md](AGENTS.md) ("Security-sensitive behavior").

```bash
# Credential stores / other programs' credentials
grep -rnE 'cmdkey|CredEnumerateW|CredReadW|find-generic-password|secret-tool|vaultcmd|\.credentials\.json|auth\.json|"auth", "token"' apps/desktop/src-tauri/src crates
# Hidden-window child processes and scripts
grep -rnE 'CREATE_NO_WINDOW|0x0800_0000|powershell|pwsh|EncodedCommand|-ExecutionPolicy' apps/desktop/src-tauri/src crates
# Screenshots / input injection / cross-process access
grep -rnE 'xcap|enigo|SendInput|keybd_event|SetWindowsHookEx|OpenProcess|ReadProcessMemory|EnumWindows' apps/desktop/src-tauri/src crates
# System-wide process enumeration, killing by port, download-and-execute
grep -rnE 'ProcessesToUpdate::All|netstat|lsof|taskkill|irm .*\| *iex|curl .*\| *(ba)?sh|ExecutionPolicy' apps/desktop/src-tauri/src crates
# Run-on-mount / run-on-focus side effects
grep -rnE 'useAutoProbe|addEventListener\("focus"' apps/desktop/src packages --include='*.ts' --include='*.tsx' | grep -v '\.test\.'
# Remote scripts and preview sandbox
grep -rnE "script-src[^;]*https:|allow-same-origin" apps/desktop/src-tauri/tauri.conf.json apps/desktop/src packages --include='*.json' --include='*.ts' --include='*.tsx'
```

Thank you for helping keep Iko and its users safe.
