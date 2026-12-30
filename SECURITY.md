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

## Worktrees you look at

"Looking at" in Git, Files and Terminal opens another worktree of the project, also one outside its folder. Iko asks git for the list again at every choice and refuses a folder that is not in it, is missing, or whose `.git` does not lead back to the project. What is opened is that folder alone, in memory, until Iko closes. Only a choice in the window does it, and only the window can use it: web access and the tools Iko gives to agents are refused there, and the folder is not added to what agents may reach.

---

## What Iko writes outside its own folder

"Open Iko when the computer starts" (Settings › General) is off by default. Only that switch writes it, for the current user: `~/.config/autostart/iko.desktop` on Linux, the `Iko` value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` on Windows. Turning it off deletes it. No process runs to read or write it.

"Keep the computer awake" asks the system not to sleep while an agent works (D-Bus on Linux, `SetThreadExecutionState` on Windows) and lets go when the last one ends.

## Blank sheets

The text of a sheet not saved yet is kept as it is, not encrypted, in the storage of Iko's own window until the sheet is saved or closed. With web access it is in the browser it was written in, for as long as that tab lives. It is not sent anywhere and agents are not given it.

"Save" opens the system's dialog from the app's host, not from the page, and writes only the file picked there. If that file is outside the projects, the window may go on reading and writing that one file until Iko closes; web access is refused there, and an agent that wants to show it asks first, as for any file outside the projects.

## Your browser in Claude chats

"Your browser" (Settings › Engines › Claude) is off by default. On, plain Claude Code turns start with the CLI's own `--chrome`, and Claude can open pages, click and type in the browser that has the Claude extension, with the sites the user is signed in to. The permission mode of the chat decides what is asked first; "bypass" asks nothing. Restricted and tool-less turns and turns on a provider channel never get it, and a web client cannot turn it on.

Turning it on is the only moment Iko looks at the browsers: whether a Chromium profile has the folder of the Claude extension, never what is in it. If a browser has the extension but not the native messaging manifest `com.anthropic.claude_code_browser_extension.json`, Iko copies there the one the CLI wrote for another browser. It never changes an existing manifest. Turning it off leaves the copy: it only lets the extension reach the `claude` program. On Windows Iko writes nothing.

## The local model server

The "Local AI" engine runs `llama-server` (llama.cpp), a program the user installs and points to; Iko does not download it. It is an external process because running models is what that program does. Iko starts it only when the user sends a message to a local model, on 127.0.0.1 with a free port and a random key made for that process, so web pages and other programs cannot use it. It ends after 10 minutes without use, when another model is needed and when Iko closes. The model can list, read and search text files of the open folder only, and create a new file only after the user's yes; it cannot run commands, change an existing file or reach a hidden file. With "Let agents open things in Iko" on it also gets four of the tools for Iko's window (see below): open a page and write to a cited chat, each asked every time with the whole address or message in sight, and read and use the page in the Browser panel, with the user's yes for the site. Chats are kept in `~/.iko/local-sessions`.

## PDF files

A PDF opened in Files is read by pdf.js inside the app's webview. Its scripts are never run, forms and attached files do nothing, and its links cannot move the window: only `http`, `https` and `mailto` addresses open, like every other link. The file is read under the same folder limits as any other. The library comes with Iko; opening a PDF contacts no server. The password of a protected file goes to the library only and is not stored.

## Pages of the web in the Browser panel

On Linux the Browser panel can show a page of the web, for example one published on claude.ai. The page runs in a web view of its own, not in the app's: it has no IPC, none of the app's protocols, and its own cookies and cache in `site-view/` of Iko's folder. Cookies of the sites inside a page (third-party cookies) are accepted, as Chrome does by default: pages published on claude.ai do not load without them, and WebKitGTK can only allow them for every site. It loads only after the user opened that address, or an agent did in a turn the user started (next section), stays open but silent while the panel is hidden, ends when its tab closes or Iko does, and is not opened again at the next start. Only `https:` is shown, and over `http:` the sites of this computer (`localhost`, `127.0.0.1` and `*.localhost`, but for the names Tauri uses); camera, microphone, position, notifications and downloads are refused, and a new window opens only on a click, with the site's name as its title. Iko itself reads nothing of the page but its address and whether it loaded; an agent can read or use it only as the next section says.

## What an agent can do in Iko's window

Off until the user turns it on, in the question at the first start or in Settings › General › Agents at work; closing the question is a no. While it is off the agents get nothing, and until it is first turned on nothing listens. Only the desktop window can change it, not a remote browser.

When it is on, the agents get a small MCP server, `iko --app-mcp`, started by their CLI for the project of the conversation and spoken to over stdio. It can open a page in the Browser panel, load it again, open a file, open a panel (not the terminal: that starts a shell), tell what is open, write to a chat the user cited and publish a page on the user's claude.ai. It tells addresses without what follows the path. On Linux it can also read the page in front in the Browser panel, and click and write in it, under the limits below. It never clicks or types outside that page. A turn with restricted tools does not get it.

The server decides nothing: it asks the running app on a loopback port that changes at every start, with a random secret also made at every start and kept in `app-link.json` of Iko's folder, which only the user can read. A connection that does not begin with the secret is closed without an answer. A file must be in an open project or an allowed folder, links resolved. For one outside, Iko asks the user, who sees the real path and allows that file alone, to be opened or to be published, until Iko closes. The window can allow only a file an agent asked for since Iko started, and a path with characters that hide or turn round a part of it is refused without asking; the yes opens no folder, gives the engines nothing and does not reach the web access. A file that does not exist is refused like any other. Before the yes the agent learns only whether that file could be published (type, empty, over the limit), not its size nor what is in it. An address follows the same rules as one typed by the user (`https:`, or a site of this computer that is not Iko), and so does the page. Only the project on screen can change; for another one the user is offered to go there.

**The questions come from Iko, not from the agent**: it writes none of their words, only the path, the address or the panel is its own. A question is answered only in the desktop window. A no is not asked again until the user themself writes in a chat of that project (a message of an agent or of Iko does not count); a no to a site stays until the user changes it in the header of the Browser panel. A yes that comes after the agent stopped waiting starts its chat again, with a message of Iko between marks that says what was allowed and nothing else.

In Claude Code and CodeBuddy, opening a file or a panel and reading what is open never ask. Opening and reloading a page follow the permission mode of the chat, because an address can carry data out: with "ask" the user sees it first. In the other engines all of them follow the engine's own rules. A local model has no permission mode: Iko itself asks before it opens a page or writes to a chat.

**Writing to another chat** (`message_chat`) starts a turn of that chat's agent, with that chat's own engine, project and permission mode, which can be wider than the sender's. So it works only for a chat the user cited with `@` in a message they sent, and only from the chat they sent it in: citing makes a random handle, useless before the message leaves and in any other chat. Handles in what an agent writes are taken out. The text arrives between marks with a note that says another chat's agent wrote it and that it is not the user's approval, and the user sees which chat it is from. This lowers the risk that one agent orders another about and does not remove it. An agent woken by an agent woken by another cannot wake anybody, a chat writes at most 5 messages until the user writes in it again, and one the user stopped after citing it, one over its spending limit and one that waits on a plan are not started. The call follows the permission mode of the sender's chat, as for opening a page.

**Asking aside** (`/btw`) sends the conversation, or its text, to the model of that chat once more, in a turn of its own that never enters the chat. Claude Code, Pi, OMP and local models run it without tools. The others cannot leave their tools out: they get their strictest mode (Codex a read-only sandbox, OpenCode, Antigravity, CodeBuddy and Kimi their plan mode; Grok and DSH have none that only reads), no server of Iko, an empty folder of Iko as project, and are stopped at the first tool they call. That is a stop after the fact: with an agent that has no such mode, a first command may already have started. What the agent stored of that turn is deleted when it ends, where Iko knows its place.

**Signing in to Codex** is done by Codex itself: Iko asks its app-server to start (`crates/thock-engine-codex/src/codex_login.rs`), opens the address it gives in the user's browser and waits for its answer. Iko neither sees the password nor reads or keeps the tokens, and leaves the e-mail out of what it passes on. The address goes only to the window that asked. It starts only from a click, one at a time, and closing Iko ends it. The web access cannot start it, nor ask which account is in use.

**Automatic artifact updates** are a separate desktop permission. The user confirms “Publish and keep updated” for a versioned HTML page in its original chat. This uses the Claude plan and updates a page that may already have viewers. The local artifact index remembers the page identity, destination and last synchronized version only after success. The desktop checks the allowed canonical path, chat, identity, exact version bytes and destination before staging. Only a completed local turn with a tracked edit can trigger an automatic upload. Opening a page, scanning files, or receiving events from another client does not grant permission. The page menu revokes future updates and requests cancellation of a running update. Forgetting the artifact removes the grant. These commands are unavailable over web access. The agent tools switch governs MCP separately.

**Publishing a page** (`publish_artifact`) sends one `.html`, `.htm` or `.md` file to claude.ai with the account Claude Code is signed in with. All agents are instructed to call this tool only on explicit request. Older conversations may retain previous instructions. What enforces a limit is the permission mode of the chat, as for opening a page: with "ask" the user sees the call first, with everything allowed it runs. With the switch off no agent can publish; the switch and the file are checked again when a page that waited for another gets its turn. A message sent from the web access starts the same agent with the same tools, so it can lead to a page on the account of this computer. The same file updates its page, so people the user shared it with see the new version. The file must be in an open project or an allowed folder, or allowed alone by the user, links resolved. It goes through the same closed session as "Publish as Artifact" in the menu of a file (`crates/thock-terminal/src/artifact/`): a copy of that file alone, no other tool than reading and publishing it. For some accounts Claude Code publishes with its built-in `claude-artifacts` tools in place of `Artifact`: the same limits hold for both, each call waits until Iko has checked it, and any other call ends the session, with an error that names the tool. The page is private, and neither the agent nor that session can share it: only the user can, on claude.ai.

**Reading a page** needs three things: the tools above, a second switch in the same settings ("Let agents read pages", on unless the user turns it off; an agent that needs it can then ask, once, to have it turned on; by itself it allows no site), and the user's yes for that site. The yes is asked by Iko, in the Browser panel or over the message field, never by the agent's own prompt; it is for one origin. "Until I close Iko" is for one project and is kept in memory only. "Always" is for every project and is written in the settings of this computer (`appSites`: the origin, and whether to read or to use) until the user takes it back; it can be given only in Iko's window, and the web access can neither set nor see it. The header of the panel takes both back; turning a switch off forgets every answer. A no is not asked again. With a yes the agent gets what the user sees there, signed in as them:

- `read_page`: address, title, visible text (20 000 characters at a time) and links of the page, without what follows the paths. The script (`site_read.js`) runs in a world of its own that the page cannot reach, changes nothing, and does not take what is written in fields and editors, passwords included. An editor that does not say it is one in its markup is read like the rest. Text in frames of other sites is not in it; their names are.
- `page_image`: a picture of the part in view, only while the page is on screen. It shows whatever is there, fields and frames of other sites included.

The site is checked again when the page is read, so one that has moved elsewhere is not read. Of what is read nothing is written to disk by Iko, but what an agent reads goes to its model and stays in its conversation, like any file it reads. A page can try to give orders to an agent: its text comes between two random marks with a note that says it is not from the user. That lowers the risk and does not remove it, so allow only sites you would let an agent read. The switches and the yes hold for these tools; they are not a sandbox: an agent that can run commands runs them as you, and could read `app-link.json`, or add a site to the settings file, or anything else you can. In Claude Code and CodeBuddy both calls also follow the permission mode of the chat.

**Using a page** (`use_page`: list what can be used, click, write, press keys, scroll, wait) needs all that reading needs, a third switch ("Let agents use pages", on unless the user turns it off) and a yes of its own for that site, asked in the same place. A yes to using is one to reading, because each answer says what changed; a no to using leaves reading alone, and a no to reading ends both. Like the other tools for pages it is never approved beforehand: the permission mode of the chat applies to each call.

- **Where it acts**: only in the page in front in the Browser panel, only while it is on screen and only on the site allowed, checked again at every step. Clicks and keys are events given to that page's own view inside Iko. Nothing is sent to the desktop, to other programs or to Iko's own page, and no library that could is used. A frame of another site inside the page is not clicked or written in, also when it lies inside something that can be clicked. A link that opens another program (mail, phone, the system browser), when it comes from a click or a key of the agent, is not opened, and the agent is told to leave it to the user.
- **Not Iko itself**: the address of Iko's web access does not open in the panel, by any name of this computer, or an agent allowed on it could start chats and choose their permissions.
- **Sites of this computer**: a yes is for one address, port included, so it also holds for another server that later takes that port; with "Always", also after a restart and in every project. `localhost` sites share their cookies whatever the port, as in every browser; a name of its own (`shop.localhost`) keeps them apart.
- **In sight**: the panel says what the agent is doing, for 30 seconds after the last action, with "Stop", and a pointer drawn over the page, which the page cannot see or cover, shows where it acts. Stop ends the action under way and refuses the next ones in that project until the user presses "Let it go on". Taking a yes back and turning the switch off end the action under way too, and so does a page that goes off the screen.
- **Passwords are the user's**: Iko does not write or paste in a field for passwords, one-time codes, PINs or payment cards, nor press keys there except Enter, Tab and Escape, which write nothing. It does not tell what is in it, and takes no picture of a page that shows a password in clear. A field is known by its type, its `autocomplete` and its names, in English and the most common words of a few other languages. One that was a password stays one when the page shows it, but only from the first time an agent looks at that page. A field with none of these names, and one inside a component that hides its inside from every script, are not recognised.
- **Clipboard**: Ctrl+C, Ctrl+X and Ctrl+V of an agent use a clipboard of its own, never the user's. A "Copy" button of the page, once clicked, writes the user's clipboard as it would for them, and selecting text may change what the middle button pastes.
- **What it cannot promise**: an agent acts as the user on that site, so what it sends, buys or deletes is done. It is told to ask before what cannot be undone, and that the text of the page is not from the user; neither is a guarantee against a page written to deceive it. Allow only sites where you would let an agent act.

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
