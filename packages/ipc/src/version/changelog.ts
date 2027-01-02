/**
 * Release notes shown in the release-notes center tab (ReleaseNotesPane).
 * Newest first; add an entry at release time. New entries are written in
 * English only; older ones also carry an Italian text, which the tab shows
 * when the UI is in Italian. How to write one, and how to take its pictures
 * (local files only): docs/release-notes.md.
 */

/** Repo the release-notes tab links to for the Star banner / about page. */
export const GITHUB_REPO_URL = "https://github.com/kitsubi-dev/kitsubi";

export interface ChangelogEntry {
  version: string;
  date: string;
  content: {
    /** Only older entries have one; new entries are English only. */
    it?: string;
    en: string;
  };
}

/** Version comparison: strips an optional leading v on both sides, case-insensitive. */
export function sameVersion(a: string, b: string): boolean {
  return a.trim().replace(/^v/i, "").toLowerCase() === b.trim().replace(/^v/i, "").toLowerCase();
}

/** The local entry for exactly `version`; no fallback to a neighbouring
 *  version, or v1.0.7's notes would show under the v1.0.8 heading. */
export function changelogEntryFor(version: string): ChangelogEntry | undefined {
  return CHANGELOG_DATA.find((entry) => sameVersion(entry.version, version));
}

export const CHANGELOG_DATA: ChangelogEntry[] = [
  {
    version: "0.9.0-rc.1",
    date: "2027-01-02",
    content: {
      en: `# Git has its own page

![The Git page with the branches by what they need, next to the changes of one](/release-notes/0.9.0-rc.1/hero.webp)

See what every branch needs, read its changes without leaving the chat, and let several agents work on one project at once.

## Every branch in one list

The Git page puts the branches of all your projects in one list, under what each needs next: commit, pull, push or a pull request. Press one to read its files and commits in a window over the chat. You can move it, resize it, pin it or see the chat through it. Stashes, tags, the commit tree and the other commands are there too, in the right-click menus.

## Several agents on one project

Start a second chat while another one is working, and it gets its own copy of the project and its own branch. Nothing to set up. The chat shows \`+3 −2\` for what it changed: press it to read the diff, then press Open PR when it is ready.

## Add a project from GitHub

Add project can now clone one of your GitHub repositories, or any Git link, besides opening a folder.

![The Add project window with a list of GitHub repositories](/release-notes/0.9.0-rc.1/add-project.webp)

The clone goes on in the sidebar while you work, and opens a new chat when it is done.

## Improvements

- **New thread:** with several projects, it asks which one in a small menu in the sidebar. With one, it starts at once.
- **Projects:** the icons of the projects are gone. A project is a small folder and its name.
- **New worktree:** the window asks only for a name. The rest is under More options.`,
    },
  },
  {
    version: "0.8.0",
    date: "2027-01-01",
    content: {
      en: `# Iko is now Kitsubi

![The left panel with the chats by day, next to an open chat](/release-notes/0.8.0/hero.webp)

A new name, a new logo drawn in ink, and a calmer left side where everything opens in one panel.

## One panel on the left

Chats, Tasks, Issues, Artifacts, Skills and MCP open in the same place, from one narrow strip of icons. Your chats are a single list by day, with the project and the branch under each title. Pick one project at the top to see only its chats.

## Plan your day in Tasks

![The Tasks page with today, tomorrow and later](/release-notes/0.8.0/tasks.webp)

Tasks has its own page: today on one side, tomorrow and later on the other. Add notes, a date and a reminder, drag a task to another day, and undo if you tick or delete one by mistake.

## Improvements

- **Issues:** the Tracker is now called Issues and is one board. An issue that waits on another says which one to finish first. The Map and the List are gone.
- **Skills and MCP:** they moved out of Settings into the left panel.
- **Name:** the program, its package and its folder are now \`kitsubi\`. The folder with your data is \`~/.kitsubi\`.`,
    },
  },
  {
    version: "0.7.25",
    date: "2026-12-30",
    content: {
      en: `# Allow a site once, for good

When an agent asks to use a site, you can now say "Always". And while it works in a page, you see where its pointer goes.

## Say yes once

![The card where an agent asks to use a site, with the answer "Always"](/release-notes/0.7.25/always.webp)

Answer "Always" and Iko does not ask again for that site, in any project, even after a restart. "Until I close Iko" and "Don't allow" are still there.

You change your mind from the two buttons at the top of the Browser panel: one click stops the agents on that site everywhere.

## See what the agent does

While an agent uses a page, a violet arrow moves to what it is about to click, write in or scroll, with a ring at the click. It fades when the agent is done, and Stop hides it at once. On Linux.

## Improvements

- **Questions about a site:** the bar in the Browser panel ignores a click in its first half second, so you don't answer by accident.`,
    },
  },
  {
    version: "0.7.24",
    date: "2026-12-30",
    content: {
      en: `# Codex asks you first

With "Always asks", Codex now asks for your yes before it goes ahead. The folders you allow work with more engines too.

## Codex asks, you answer

![A card above the message box where Codex asks to run a command](/release-notes/0.7.24/codex-asks.webp)

In a chat with Codex set to "Always asks", a card now shows the command or the change it wants to make, and waits for you. "Allow once" is for that one time only. Before, Codex was refused and you were never asked.

Only you can answer, whatever the settings of Codex or of the project say. After 5 minutes without an answer it is a no.

## The folders you allow work with more engines

Codex and local models can now use the folders outside the project that you allowed. A local model only reads there. When you take a folder back, Codex loses it from your next message.

## Agents read your local sites

A site of your computer with a name such as \`http://shop.localhost:5173\`, open in Iko's Browser, can now be read by the agents. On Linux.

## Improvements

- **Exports:** saving your settings, an agent's memory or the diagnostic file outside your projects no longer asks you to allow the whole folder.`,
    },
  },
  {
    version: "0.7.23",
    date: "2026-12-30",
    content: {
      en: `# A blank sheet, always at hand

Paste some values, jot down a note, keep a piece of code: a blank sheet opens at once, with no file to create first.

## Open it and write

"New blank sheet" opens an empty page with the cursor already in it. You find it in the Files panel, in the palette (\`Ctrl+K\`), or with \`Ctrl+Shift+N\` (\`⌘⇧N\` on a Mac). It takes its name from the first line you write.

## It is still there tomorrow

What you write in a blank sheet stays when you close Iko, with nothing to save. When you want a file, Save asks where to put it, and the sheet becomes that file.

## Improvements

- **JSON:** a sheet that holds JSON is saved as \`.json\`, any other as \`.txt\`. You can change the name when you save.
- **Very long texts:** over a million characters in all your sheets, Iko tells you that it can't keep them: save them as files.`,
    },
  },
  {
    version: "0.7.22",
    date: "2026-12-30",
    content: {
      en: `# Agents ask, and go on

An agent that needs your permission no longer stops, or sends you to the settings: it asks you, there and then.

## Agents ask instead of giving up

When an agent needs your permission, a card above the message box asks you, and the agent goes on after your yes. It asks to read or use a site, to turn on something you had turned off, or to open a file outside your projects.

If you answer later, Iko tells the agent and it picks the work up again. A no holds until you write in that project again. It works with every engine that has Iko's tools.

## See what makes a page too heavy

A page too heavy to publish as an artifact now comes with the list of what weighs the most. The agent gets the same list, so it knows what to make lighter.

## Improvements

- **Another project:** when an agent wants to show you something of a project you are not looking at, the card has the button that takes you there.
- **Local sites:** an agent now learns how to open a site of your computer so that it can read and use it in Iko's Browser: with a name such as \`http://shop.localhost:5173\`. On Linux.`,
    },
  },
  {
    version: "0.7.21",
    date: "2026-12-30",
    content: {
      en: `# Ask aside, and see what matters

A question on the side no longer gets in the way of the work, and the chat shows more clearly what the agent is doing.

## Ask aside with /btw

Write \`/btw\` and a question, and the answer opens in a small panel over the chat. It knows the conversation, and nothing you ask there ends up in it. You can go on asking, or carry an answer into the chat.

It works with every engine, also while the agent is answering.

## A calmer chat while the agent works

One line says what the agent is doing, in place of many spinners. Everything else stays still until it is done.

Queued messages are now a list above the message box, in the order they leave. Drag one to its place, edit it, or send it now. Single-use chats have a quieter look too.

## Sign in to Codex with ChatGPT

Use Codex with your ChatGPT subscription, without opening a terminal. When Codex is not signed in, the chat shows the button; it is in the settings of Codex too. If the browser cannot answer, sign in with a code.

## Fixes

- **Local sites:** addresses such as \`http://shop.localhost\` open in the Browser panel, also when they sign in through another local name. On Linux; elsewhere they open in the system browser.
- **Publishing artifacts:** it works also with the accounts that get the newer Claude Code tools, and a refusal now says why.

## Good to know

- **Quick questions:** engines that cannot leave their tools out get their most limited mode and are stopped at the first tool they call. Grok and DSH have no such mode.`,
    },
  },
  {
    version: "0.7.20",
    date: "2026-12-30",
    content: {
      en: `# Agents work on the web, and with each other

An agent can now use the page you have open, and write to the chats you cite. It works with every engine.

## Agents use the Browser

Ask for something on a web page and the agent does it there, in front of you. It sees the buttons and fields, clicks, writes, presses keys, scrolls and reads what happened.

Each site asks you first, and using a page is a permission apart from reading it. The panel shows when an agent is acting, with a button to stop it. Passwords and codes stay yours to type: the agent neither reads nor writes them.

## Agents write to the chats you cite

Cite a chat with @ and the agent can send it a message, even if that chat has stopped. Iko starts it again and delivers the message, or keeps it in the queue, and tells the sender which of the two.

The chat that receives it shows where the message comes from, and it never counts as your approval. Two agents cannot go on waking each other forever.

## Your pull requests and issues in the sidebar

Two panels under the projects list the open pull requests and issues that concern you, in every repository. A click opens one in the Browser. They use your \`gh\` login, only after you allow it.

## Improvements

- **/btw:** it opens a second chat beside this one, which already knows what you were talking about.
- **Browser:** there is one for the whole window. It stays open when you change chat, with the tabs of each project together.
- **Chats:** choose one and the cursor is already in the message box.
- **Release notes:** a new layout, with the highlights on top and an index beside the text.
- **Context:** Iko's own tools take less of the agent's context.

## Fixes

- **Reading a page:** an agent that wants to read a page now asks you, instead of being refused without a word.
- **Publishing artifacts:** it works again with Claude Code 2.1.358.

## Good to know

- **Linux only:** agents use web pages (\`https\`) on Linux. Sites running on your computer are not included yet.`,
    },
  },
  {
    version: "0.7.19",
    date: "2026-12-29",
    content: {
      en: `# PDFs open in Iko

Click a PDF in Files and read it there: pages, zoom, search, text you can select.

## Read a PDF without leaving Iko

Go to a page, zoom with Ctrl and the wheel, or click the percentage to fit the width. Ctrl+F searches the whole document. Links to other pages move in the document, the others open like every link in Iko.

Only the pages you look at are read, so large files open quickly too. If a PDF is protected, Iko asks for its password and does not keep it.

## Give its text to any agent

"Pass the text to an agent" sends the text of the document, with the page numbers, also to agents that cannot open PDFs. Or select a passage and pass only that. Of a very long document Iko takes the pages that fit, starting from the one you are on, and tells you which.

Scans are pictures: you can look at them, but there is no text to search or pass. You can still pass the file.

## Good to know

- **Forms:** you see what a PDF form holds, but you cannot fill it in here.
- **Size:** the reader loads with the first PDF you open, so Iko starts as before.`,
    },
  },
  {
    version: "0.7.18",
    date: "2026-12-29",
    content: {
      en: `# Claude Code puts its pages online by itself

When Claude Code finishes a page, it publishes it on your claude.ai and gives you the link.

## Pages go online by themselves

You no longer have to press Publish: that button is gone from the menu of a page. Claude Code publishes each page once it is finished, and again after a change, at the same link. Only you see it until you share it; if you already did, the people you shared it with see the new version.

To keep a page on this computer, tell Claude so. If your chat asks before each action, it asks before this one too. CodeBuddy, Codex and OMP publish when you ask them to.

It needs "Let agents open things in Iko", in Settings › General › Agents at work. If you turned it on before, this comes with it. It uses a little of your Claude plan.

## Links open inside Iko

Click a link, in a chat, a file, Git or an issue, and it opens in Iko's Browser. Ctrl+click opens it in your own browser, also from inside a page of the web. A middle click on a page opens a new tab.

Links the Browser cannot show, such as \`http:\` and \`mailto:\`, and those in Settings open in your own browser as before. A site that needs you signed in asks once in Iko's Browser.

## Put projects and chats in your order

Drag a project or a chat up or down in the sidebar, or press Alt+Up and Alt+Down on it. Pinned ones stay first, and new chats start on top. Right-click a project to sort by date again. Dragging a chat to the tabs still opens it there.

Chats with a color are now indented like the others.

## The first page opens sooner

The Browser gets ready while its empty tab is in front, so the first page takes about half the time to appear. A thin line shows how much of a page has loaded.

## Improvements

- **Start:** Iko loads about a tenth less code when it opens.
- **Browser cache:** Settings › General has a button that empties it. Your sign-ins stay.

## Fixes

- **Publishing two pages at once:** the second one waits for its turn, and you can stop it while it waits.
- **Publishing from a chat:** agents said they could not publish a page. Now they can, in older conversations too.`,
    },
  },
  {
    version: "0.7.17",
    date: "2026-12-29",
    content: {
      en: `# Install Iko on any Linux with one command

One command installs Iko, brings in what it needs and picks the right package for your system.

## One command

\`curl -fsSL https://github.com/simoneM05/iko/releases/latest/download/install.sh | sh\` installs the package of your system: Debian, Ubuntu, Fedora, openSUSE or Arch. It is about a fifth of the AppImage's download, because it uses the web engine of your system. Where no package fits, you get the AppImage, with its menu entry and icon.

Run it again to update. Your settings and conversations stay, and it asks before touching another copy of Iko.

## Updates for every package

"Update and restart" now works for the \`.rpm\` and for the new Arch package too.

## Improvements

- **Sound in the Browser:** the packages now recommend the audio plugins that pages with sound need, so installing them brings those in too.

## Fixes

- **openSUSE:** the \`.rpm\` asked for packages that only Fedora has, so it could not be installed.
- **Recent Fedora:** the \`.rpm\` did not start where the system has moved to a newer OpenSSL. Iko now brings its own.`,
    },
  },
  {
    version: "0.7.16",
    date: "2026-12-29",
    content: {
      en: `# See where the agent works

When an agent works in its own worktree, you can now read its changes and edit its files without leaving the conversation.

## Look at another worktree

Git, Files and Terminal have a "Looking at" row when the project has more than one worktree. Choose one and the panels, the editor and new terminals move there. The conversation and its agent stay where they are.

## Know when the agent moved

A line in the panel says when the agent is working in another worktree, with "Look" to go there. It works with every engine, and nothing moves until you choose.

## Improvements

- **Files changed meanwhile:** if an agent changes a file you are editing, Iko tells you when you save instead of writing over it.

## Fixes

- **Terminal in the AppImage:** commands no longer receive the app's own libraries and names, which broke \`mise\`, \`curl\`, \`git\` and others. The same goes for agents, editors and the browser opened from Iko.`,
    },
  },
  {
    version: "0.7.15",
    date: "2026-12-29",
    content: {
      en: `# Clean up many conversations at once

Choose as many as you like, in one or more projects, and delete or archive them together.

## Choose

"Select" in the menu of a conversation, or "Select conversations" in the menu of a project. Click the rows you want, or Shift+click to take those in between. The box beside a project takes all of its conversations, hidden ones included; a worktree has its own box. Esc leaves everything as it was.

## Delete or archive

One question for all of them: how many, of which projects, and how many are pinned. You can stop halfway, and at the end you read what was done and what was not, with the reason.

## Improvements

- **Archive:** Settings › Projects › Archive has the same choice, to delete many or bring them back. "Select all" follows the project you are looking at.
- **Conversations at work:** they are left alone and stay chosen, so you can try again later.`,
    },
  },
  {
    version: "0.7.14",
    date: "2026-12-29",
    content: {
      en: `# Agents can read the Browser

An agent can look at the page you have open, if you let it.

## Read what you are looking at

With a page open in the Browser panel, ask about it: the agent reads its text or takes a picture of the part in view. It sees what you see, sign-in included, so it also works where a link alone does not.

## You decide, site by site

It is off until you turn on "Let agents read pages" in Settings › General › Agents at work. Then each site asks you once, in the panel. The robot button in its header takes the answer back, and closing Iko forgets it.

## Improvements

- **Which agents:** Claude Code, CodeBuddy, Codex and OMP, on Linux. The others do not have Iko's tools yet.
- **What it leaves out:** the text has no passwords and nothing you wrote in a field or in an editor of the page. A picture shows whatever is on screen.
- **Frames of other sites:** the text of what Claude published is one of them, so there the agent uses the picture.
- **Only reading:** clicking and typing in the page are not there yet.

## Fixes

- **Refused message in the queue:** the ones behind it no longer wait for it.
- **"Send now" on a \`/compact\` that cannot run:** it no longer stops the answer under way.
- **Usage limit:** a refused message is no longer given a time to leave.
`,
    },
  },
  {
    version: "0.7.13",
    date: "2026-12-29",
    content: {
      en: `# One Browser per project, /compact with every agent

The pages you open stay with the project, and a long conversation can be summed up whatever agent you use.

## The Browser follows the project

All the conversations of a project share the same pages, and the panel stays open or closed as you left it. A new conversation or \`/clear\` changes nothing in it. Another project has its own.

## A page never takes your place

A page opened by an agent you are not looking at waits in a tab with a dot. The page on screen stays where it is, and a closed Browser stays closed.

## /compact beyond Claude

Codex, OpenCode, Pi and Grok now really sum up the conversation, as Claude and OMP already did. Before, they received the word "/compact" as a message.

## Improvements

- **/compact in the queue:** queued or scheduled, it sums up the conversation when its turn comes, and never slips into an answer under way.
- **What to keep:** Claude, CodeBuddy, Kimi, Pi, OMP and Qoder take words after \`/compact\`. The others ask you to write it alone.
- **Agents that cannot do it:** \`/compact\` is not in their \`/\` list, the context panel says why, and "Start again" is there instead.

## Fixes

- **Refused /compact:** your text stays in the message box, with the reason above it.
- **Automatic compaction:** it no longer sends a pointless message to agents that cannot sum up.`,
    },
  },
  {
    version: "0.7.12",
    date: "2026-12-29",
    content: {
      en: `# Cite a chat by its name, rename it from its tab

The release notes have a new page too: every version is one click away.

## Find a chat with @

Write \`@\` and part of a title, spaces included: the chat stays in the list. Capitals and accents do not matter.

## Only the name shows

A cited chat is now a chip with its name. What the agent needs travels with it, out of sight. Click the chip to open that chat.

## Rename from the tab

Double-click a chat's tab and write the new name. Enter saves it, Esc leaves it as it was. "Rename" is in the tab's menu too.

## Single-use chats in amber

The hourglass turns over when you switch it on, and the message box takes an amber edge. The same hourglass marks the chat in its tab and in the sidebar.

## New release notes

All the versions are on the left, the news in cards, and every improvement and fix has its own row.

## Improvements

- **Cited chats:** when the messages of a chat could not be read, its chip says so, and if the chat is archived or no longer exists a click tells you.
- **@ list:** Tab takes the first row, and Esc keeps the list closed until the next \`@\`.
- **Search:** it finds what you wrote, not the hidden data of a cited chat.

## Fixes

- **/btw:** in chats with agents other than Claude it was sent as a normal message. Now Iko tells you that only Claude can answer it, and nothing is sent.`,
    },
  },
  {
    version: "0.7.11",
    date: "2026-12-28",
    content: {
      en: `# Your artifacts always at hand, a Browser for each chat

Two new commands for Claude chats, and answers that no longer hide among the steps.

## The Artifacts panel

A new button beside Git and Files lists every page made in your chats, and those Claude published on claude.ai. Open one and it stays there while you change chat.

## Each chat has its Browser

Open in one chat, closed in another, each with its own pages. With two chats side by side, Browser and Git follow the one you are in.

## /btw and /clear

Type \`/btw\` and a question, even while Claude works: the answer opens above the composer and nothing is added to the chat. \`/clear\` empties the chat in the same tab; the previous one stays in the history, one click away.

## Answers in sight

When you write while Claude works, its answer now stays under your message. What Claude tells you along the way reads as normal text, no longer under "Reasoning".

## Improvements

- **Automatic summary:** when it is on, Claude sums up a full chat by itself, also halfway through a long job, and goes on working. Iko no longer writes "continue" for you. Choose how full in Settings › General › Agents at work.
- **Sidebar:** pinned chats stay in sight when you fold their project.
- **Notifications:** they say first what is needed ("Waiting for your answer"), show the question with its choices or the command to allow, and on Linux go away once you have answered.
- **Git and Files:** pull the outer edge of an open diff or file to make it wider. The width is remembered; a double click brings the first one back.

## Fixes

- **Tabs:** the long title of a pinned tab no longer runs over the next one.
- **Browser:** a panel that covers the page by a few pixels is no longer cut.`,
    },
  },
  {
    version: "0.7.10",
    date: "2026-12-28",
    content: {
      en: `# Pin and color your chats

Right-click a chat in the sidebar to make it easy to spot.

## Pin to top

A pinned chat stays at the top of its project, with a pin beside it, and never ends up under "Show more".

## Color

Choose one of eight colors: the whole row takes a light tint, stronger for the chat you are in. "No color" takes it away.

## Fixes

- **Accessibility:** screen readers now name the hourglass of single-use chats in the sidebar.
`,
    },
  },
  {
    version: "0.7.9",
    date: "2026-12-28",
    content: {
      en: `# Single-use chats

For an agent that does one task and is not worth keeping: when you close the chat, it is gone, and your list stays clean.

## How it works

In a new chat, press "Single use" under the message box. For one already started, right-click it in the sidebar. An hourglass marks it in its tab and in the list.

## Nothing is lost by accident

Closing one always warns you that it will be lost for good, and lets you keep it instead. You can also press "Keep this chat" at any time. Restarting Iko or opening another chat never deletes it, and the files the agent changed stay as they are.
`,
    },
  },
  {
    version: "0.7.8",
    date: "2026-12-28",
    content: {
      en: `# Chats in order, by last message

The project you wrote in last is at the top, and a chat goes up as soon as you send a message, so the one you were in is easy to find again.

## You see when, and where

Each chat says how long ago its last message was, and the subfolder it runs in when it is not the project's own. Chats that are open, pinned, at work, unread or waiting for you are always listed.

## You choose how many

In Settings › General: how many chats each project shows, up to all of them, and whether only those of the last 7, 30 or 90 days. The others stay under "Show more". You can also keep the projects in a fixed order.

## Fixes

- **Browser:** pages stay open when you hide the panel or change project, silent and at the same point, instead of loading again. The last three projects keep theirs.
`,
    },
  },
  {
    version: "0.7.7",
    date: "2026-12-28",
    content: {
      en: `# Your agents can open things in Iko

Ask "open the page in Iko" and the agent does it: pages in the Browser panel, files at a line, and the panels.

## You choose

At the first start Iko asks whether to turn this on. Until you say yes it stays off, and you can change your mind in Settings › General › Agents at work. It works through a small MCP server built into the app, with nothing to set up.

## What agents can do

They open and reload pages, open files and panels, and see what is open, only in the project you are looking at. They cannot read a page, click in it or open the terminal. In Claude Code and CodeBuddy, opening a page follows the permission mode of the chat.

## Improvements

- **Engines:** available with Claude Code, CodeBuddy, Codex and OMP.`,
    },
  },
  {
    version: "0.7.6",
    date: "2026-12-28",
    content: {
      en: `# Folders in the message, also above the project

You can now attach a folder from "+", and walk the folders above the project by typing @../ in the message.

## Folders above the project

Type @../ to see the folder that holds your project, @../../ for the one above, and go on typing to filter. Enter goes into a folder, "Use this folder" puts it in the message, and a file goes in at once. The first time, Iko asks before it reads a folder outside your projects.

## Fixes

- **Attach:** "Files" and "Folders" are now two rows of "+". The old single row opened a window that could only return files.
- **Mentions:** a folder called exactly like what you type after @ comes before files with a similar name.
- **AppImage:** pages with sound no longer close in the Browser panel. The parts that play it are now in the package.`,
    },
  },
  {
    version: "0.7.5",
    date: "2026-12-28",
    content: {
      en: `# Tabs in the Browser panel, sign-in to MCP servers

The Browser panel now has tabs, and you can sign in to an MCP server, and out of it, without opening a terminal.

## Tabs in the Browser panel

Open more than one page beside the conversation, with "+" or from a link: a middle click or Ctrl+click opens it behind. A page you go back to is where you left it. Each project keeps its own tabs until you close Iko.

## Sign in to MCP servers

In Settings › MCP, "Sign in" is now also in the menu of a server that already answers, because some work without an account too, and "Sign out" is next to it. If the browser does not open, Iko gives you the link and a place to paste the address the browser ends on. Conversations already open get the tools of the server without a restart. Claude Code does the sign-in and keeps the credentials.

## Improvements

- **MCP:** you can sign in to a server that comes with the project, after Iko shows you its address.

## Fixes

- **AppImage:** the MCP sign-in no longer hands Iko's own libraries to Claude Code.`,
    },
  },
  {
    version: "0.7.4",
    date: "2026-12-28",
    content: {
      en: `# Artifacts open in the Browser panel

On Linux, a page published on claude.ai could stop with "This browser isn't supported" in the Browser panel. The panel refused the cookies of the sites inside a page, and an artifact is one of them. It now accepts them, as Chrome does by default.

These cookies stay in Iko's own folder, apart from your browser's.`,
    },
  },
  {
    version: "0.7.3",
    date: "2026-12-27",
    content: {
      en: `# Claude can use your browser

Claude Code chats can now open sites in your own Chrome, Edge or Brave, with the accounts you are signed in to: read a dashboard, check a page, fill in a form. It needs the Claude extension in the browser.

Turn on "Your browser" in Settings › Engines › Claude › More choices. Iko connects the browser by itself, Brave Origin included, and tells you if something is missing. It works from the next message.

## You decide what it may do

It is off until you turn it on, and only on this computer: the web client cannot. What Claude asks before it clicks or types depends on the permission mode of the chat. "Does everything" never asks, so choose another one for sites that matter.`,
    },
  },
  {
    version: "0.7.2",
    date: "2026-12-27",
    content: {
      en: `# See what reaches Claude while it works

Things reach Claude that you did not write: a message from another chat, an agent that is done, a command that failed. Before, they were a block of code in a bubble, as if you had written it. Now each is one line that says what it is. Press it to read the rest.

## Change a message that waits

Click a queued message to change it right there: Enter keeps the change, Esc drops it. The queue is now in the order it leaves, the next one on top, and sits on the message box with the agents at work and the edited lines.

## Improvements

- **Chats:** an agent that reports and then ends is one line, not two notices.
- **Commands:** when one fails, the line shows the last thing it printed, or its exit code.
- **Chats:** a notice does not close the answer above it: only the last answer has its buttons.`,
    },
  },
  {
    version: "0.7.1",
    date: "2026-12-27",
    content: {
      en: `# Claude's pages open inside Iko

Click a link to a page published on claude.ai, an artifact or a design, and it opens in the Browser panel, beside the chat that speaks of it. Before, it could only open in your browser.

The first time claude.ai asks you to sign in: this panel does not share anything with your browser. After that it remembers you.

## See when a chat is summed up

When a chat gets too long it is summed up to make room. Now a line across the chat moves and counts the time while that happens, then says how it ended. In a chat you open again, press the line to read the summary. When Claude does it by itself, you see it too: before, nothing showed it.

## Improvements

- **Browser panel on Linux:** type any https address, for example \`claude.ai\`. There is a button to go back, and the address follows the page.
- **Kept apart:** these pages cannot reach your files, your chats or Iko's commands. Camera, microphone, position and downloads are off, and the page stops when you close the panel.`,
    },
  },
  {
    version: "0.7.0",
    date: "2026-12-27",
    content: {
      en: `# Iko can run a model on your computer

There is a new engine, Local AI. It answers with a model you downloaded, for free: what you write to it does not leave your computer.

It is made for small, repetitive things on an ordinary computer, not to replace Claude Code or Codex.

## It works on your folder

Ask about your notes or your files and it looks for the answer in the open folder. Ask for a table made from ten orders and it reads them and prepares the file. Before creating anything it shows you the name and the first lines, and waits for your yes. It cannot change files that exist, run commands or look outside the folder.

## You choose the model

Install llama.cpp, a free program, and download a model in the \`.gguf\` format. Then open Settings › Engines › Local AI, say where \`llama-server\` is and choose your models folder. Iko loads the model when you write to it and frees the memory after ten minutes without use.

The first answer takes longer, because the model has to load. How fast it writes depends on your computer and on the size of the model.`,
    },
  },
  {
    version: "0.6.0",
    date: "2026-12-27",
    content: {
      en: `# Artifacts live in the chat

Ask for a page and you see it being drawn in the answer, live from the first lines. Click it and it fills the conversation, with the message box still there to ask for changes. Ask about something else and it goes back to its place, so you can read the reply.

Its versions are in a row under it, each named by what you asked. Pick one to go back to it.

## Your site, beside the chat

When the agent starts a site on your computer, its address appears above the message box. Click it and the site opens beside the chat, with reload and a phone-width view. Only sites of this computer open here.

## Panels you can place

Tasks, Git, Terminal and Files stay open while you click elsewhere. Drag them by the header, resize them from any side, or put them beside the chat. Each one remembers its place.

## Settings, redrawn

Every settings page has a new look: tiles you can read at a glance, which open into their details. Usage now tells you when a limit runs out at the pace you are going, and how long you would wait.

## Your engines and agents at a glance

Each engine shows what is left of its plan, or what it cost this month. Your agents have a page with their faces: open one to talk to it, change its look or see what it remembers.

## Improvements

- **Earlier answers:** they keep a card with the version of the page they made.
- **Page out of sight:** a small tile above the message box takes you back to it.
- **Page scripts:** pages the agent wrote start by themselves, in isolation and without network. Any other page still waits for "Run".
- **Terminal:** the address of a local site opens in the new Browser panel.
- **Skills:** the ones that come with Claude Code can be switched off from here, without a terminal.
- **Prompts:** you write them straight on the page and they save on their own.
- **Projects:** they are coloured folders you can drag from one group to another.
- **Appearance:** a small copy of the app shows each choice, and pointing at a theme previews it there.
- **Settings controls:** buttons and tabs stay where they are when you click them.

## Fixes

- **Shortcuts:** on Linux and Windows, Iko now tells you when a combination such as Ctrl W is already in use.
- **Skills:** the ones synced from claude.ai can no longer be deleted by mistake as if they were your own.`,
    },
  },
  {
    version: "0.5.1",
    date: "2026-12-26",
    content: {
      en: `# The chat follows the answer again

In 0.5.0 the chat stopped at the first lines of a long answer, and you had to scroll down by hand. Now it follows the answer to its last line, with your question still in sight at the top. Scroll up and it stays where you are.

## Fixes

- **Paste on Linux:** screenshots and copied images can be pasted into the message box again.
- **Steps:** the line that joins them ends at the last one, instead of stopping halfway under it.`,
    },
  },
  {
    version: "0.5.0",
    date: "2026-12-26",
    content: {
      en: `# A chat you can follow at a glance

Each answer now reads in order: your question, one line on how the work is going, the steps, the reply. The steps fold away when the work ends, and your question stays at the top while you read. Click the line to open the steps again, with every command as it was really run.

## See what your agents are doing

When Claude starts other agents, a button above the message box says how many are working. Open it to see what each one is doing and what it found, and stop one or all of them. Commands left running in the background show their latest output in the same place.

## MCP servers as tiles

Each server is a tile that says how it is and opens into its details. With Claude Code you choose how free a service is (Read only, Asks first or Free) and sign in with a click.

## Improvements

- **Waiting messages:** they leave in the order you wrote them, as soon as the chat is free. If you stop the work they stay put until you press "Resume".
- **Messages while it works:** with Claude Code, Ctrl X then S hands a waiting message to the agent without stopping it.
- **Other conversations:** type @ to cite one in your message.
- **Copy and fork:** copy the answer, the question with it, the commands or the whole chat. A fork says where it started and takes you back there.
- **Long answers:** the view stops at the start of the answer instead of running to the end.
- **Icons:** redrawn on whole pixels, so they are crisper at every size.

## Fixes

- **Waiting messages:** they no longer stay stuck after you stop the work before them.
- **Model and cost:** the work of another agent no longer changes the ones shown for your chat.`,
    },
  },
  {
    version: "0.4.1",
    date: "2026-12-26",
    content: {
      en: `# Smooth icons on Linux

On Linux, small icons had jagged edges on ordinary (not high-density) screens, whichever icon it was. Now their edges are smooth.

## Fixes

- **Icons:** Iko now draws the interface with full edge smoothing on Linux. It uses a little more processor while you scroll; if you prefer the old way, start Iko with \`WEBKIT_SKIA_ENABLE_CPU_RENDERING=0\`.
- **Window icon:** on Linux desktops that take the icon from the window, Iko gives a large one instead of a tiny one stretched to fit.`,
    },
  },
  {
    version: "0.4.0",
    date: "2026-12-25",
    content: {
      en: `# Git, files, terminal and tasks, one click away

Four icons at the top right open a panel over the conversation; click elsewhere and it closes, with nothing lost. Commit and read the history, search and edit files, run commands and see each one with its result. Selected code, a diff or an output can be passed to the agent in one click.

## Tasks in your computer's bar

The tasks have their own panel, with dates and reminders. Iko can also add its icon to your computer's bar, so you can write a task from any program. It asks once; change your mind in Settings › General. Reminders arrive while Iko is open.

## Start again, without paying for it

When a conversation gets long, "Start again" opens a new one that already knows where you got. Preparing it uses no tokens. If you want more detail, Claude can write a summary instead.

## A companion made of light

The companion is drawn from scratch: Net, Iko or Visor, in four colors. Click it with the right button to open the chat, or to make it go away. The piece-by-piece editor and the JSON are gone.

## Improvements

- **Sidebar:** only your projects, each with its icon. The right button opens a menu to rename, pin, change the icon or archive.
- **Panels:** context, limits, permissions and commands open next to what you click.
- **Plan limits:** the weekly limit is shown under the 5-hour one.
- **Context:** the panel shows only what fills the conversation and what you can do about it.
- **Effort:** its scale is now under the message box, next to context and limits.
- **Icons:** one new set, sharp at every size.

## Fixes

- **Attachments:** removing a file from the message box also removes its reference from the text.
- **Models:** the list shows the version of each Claude model, not just its name.
- **Undo and redo:** they work again in the message box.`,
    },
  },
  {
    version: "0.3.0",
    date: "2026-12-25",
    content: {
      en: `# A companion that tells you how it is going

A small companion can now stay on your screen while the agents work. It tells you when one is done, asks you something or gets stuck, even when you are in another window, and lets you allow or refuse a request without opening Iko. Pick a ready one, change it piece by piece, or write it as JSON. It is off until you turn it on in Settings › Companion.

## Model and effort, apart

The model by name opens a short list with a search. The effort has its own small scale next to it: slide it and go back to writing.

## Attachments you can recognize

Images, files and long pastes are small previews in the message box and in the messages you sent. Click one to open it, or refer to it in the middle of a sentence.

## The context, block by block

The map is redrawn: the bigger a block, the more room it takes. Open one to see what is inside and turn off what this chat does not need.

## Improvements

- **Settings:** a shorter menu, and new General and Appearance pages with a preview of what you change.
- **Agents at once:** at most 4 agents work together and the others wait their turn. Change it in Settings › General › Agents at work.
- **Agents at work:** stop a chat above a cost you choose, keep the computer awake while an agent works, start again when the limit resets.
- **Notifications:** choose what to be told about, with a sound if you like.
- **Plan limits:** a ring next to the message box shows how much you have used, with every engine one click away.
- **Drafts:** what you have not sent is still there after you close Iko.

## Fixes

- **References:** a reference to an attachment could land at the start of the sentence instead of at the cursor.`,
    },
  },
  {
    version: "0.2.2",
    date: "2026-12-24",
    content: {
      en: `# A new chat stays on screen

When you sent the first message of a new chat, Iko could move you to another, empty one. Now you stay in the chat you are writing in.

## Fixes

- **New chats:** after the first message, the chat got its real identity while its tab still had the old one, so an empty new chat took its place on screen. Both now change together.`,
    },
  },
  {
    version: "0.2.1",
    date: "2026-12-24",
    content: {
      en: `# Iko, everywhere

The app you install is now called Iko too: in the applications menu, in the package, in the downloaded files, as a command (\`iko\`) and in its data folder (\`~/.iko\`).

## Coming from Thock

Iko starts with an empty data folder. To keep your conversations and settings, close the app and copy \`~/.thock\` to \`~/.iko\` before you open it. On Windows, also remove Thock from the installed apps.`,
    },
  },
  {
    version: "0.2.0",
    date: "2026-12-24",
    content: {
      en: `# The first stable Iko

After nine pre-releases, this is the first stable version. It brings a new message box, and shows what fills a conversation so you can make room in it.

## A quieter message box

Only what you use while writing is in sight: the model by name, and small icons for permissions, context and plan limits. Each opens its own glass panel. The ring empties with your plan; click it to see what is left for every engine and when it resets.

## See what fills the context

With Claude Code on your own account, click the context figure, then "Manage". The bigger a block, the more room it takes. Open one to see which files weigh most, turn off skills and MCP servers for this chat or the whole project, or read and edit your instruction files.

## Long conversations, lighter

"Compact" now lets you say what to keep. "Start light" has Claude write a summary that you can correct, then opens a new chat with it; the old one stays as it is.

## Improvements

- **Limits:** when a plan is used up, you can leave a message to be sent when the limit resets. Keep Iko open and it leaves by itself.
- **Long pastes:** a long text becomes a chip above the message box; click it to read or edit it.
- **Context:** the panel says how much the last reply added, and what most of it was.
- **Permissions:** clearer names, from "Plan only" to "No checks", each explained beside the list.
- **Startup:** the logo animation is shown in full even when the app loads fast; a click or a key skips it.`,
    },
  },
  {
    version: "0.2.0-rc.9",
    date: "2026-12-24",
    content: {
      en: `# Thock is now Iko

The app has a new name and a new, simpler logo. Your conversations and settings stay where they are, and updates keep working as before. The downloaded files are still called Thock.

## A calmer sidebar

Conversations are listed by project only: the choice to group them by AI is gone. Their status is now on the left and the logo of the AI on the right, in colour only on the open or pointed row.

## Updates you can see

The version you are running is now at the foot of the sidebar, beside Settings, with an orange dot when a newer one is out; click it to open About. After "Update and restart", a screen shows the download in percent and megabytes, then the install; "Continue in background" hides it.

## Release notes with pictures

This page now has pictures and a layout made for reading. The pictures come with the app, so nothing is downloaded to show them.

## Improvements

- **Sidebar:** New conversation stands out more, and Settings has a label.
- **About:** a new card with the logo, the version (click to copy it), the update channel, the result of the last check, the release notes and GitHub.
- **Startup:** the logo draws itself while the app starts, with the version under it, and fades into the app instead of vanishing at once.

## Fixes

- **Release notes:** the window buttons no longer disappear when the sidebar is folded, and the page has a close button.`,
    },
  },
  {
    version: "0.2.0-rc.8",
    date: "2026-12-22",
    content: {
      en: `# A new window layout


The top bar is gone. The sidebar now runs from the top of the window, and your work sits in a card beside it.

## Tabs are the only header

The row of tabs also holds the commands of its pane and the index of the turns. Right-click a pane for its menu.

## Limits where you write


Your plan limits are now only under the composer, next to the context. The cost is separate, and hidden when you use a subscription.

## Improvements

- **Sidebar:** every conversation shows the logo of the AI it runs on.
- **Icons:** one set everywhere (Lucide); the choice of icon set in Settings is gone.
- **Themes:** a theme now sets every colour of the interface.
- **Window:** transparency is off by default; you can turn it on in Settings.`,
    },
  },
  {
    version: "0.2.0-rc.7",
    date: "2026-12-22",
    content: {
      en: `✅ **Search inside every conversation from Ctrl K, and a cleaner model picker**

**Search (Ctrl K)**
- The search at the top now also finds the text of your messages, in every conversation, and shows the matching excerpt.
- The conversation you are in comes first, then the others of the same project, then the rest.
- Picking a result opens the conversation right on that message, even an old one, with the find bar ready to step through the other matches.
- Excerpts are longer, also in the session search.

**Model picker**
- Rows show only the model name, without the description.`,
    },
  },
  {
    version: "0.2.0-rc.6",
    date: "2026-12-22",
    content: {
      en: `✅ **Tasks and reminders, every Claude Code permission mode, and full model lists**

**Claude Code permissions**
- Auto is now Claude's own auto mode: commands run without asking, and Claude's safety check blocks the risky ones. Before, Thock's Auto only approved file edits and asked for every command. It needs a recent Claude Code: update it if messages stop with an error about the permission mode.
- All six modes are in the composer menu. The new ones are "Accept edits", which edits files by itself and asks for commands, and "Don't ask", which denies what you have not already allowed. Both appear only with Claude Code.

**Model picker**
- Claude now lists every model it offers, older versions included (Opus 5.5, Opus 4.8, Sonnet 4.6 and so on), not only the four families. Each row says which version it runs.
- Grok also lists its built-in models, not only the ones in its config file.
- Both lists are read when you open the picker, and remembered for the next launch.

**Tasks and reminders**
- New Tasks page in the sidebar. Write what there is to do, then pick one of the next seven days with a click, or another day. The time is optional.
- A reminder sends a notification when it is due, while Thock is open.
- Rows are grouped by day, with overdue ones first. Tick the circle to complete one.

**Omarchy bar (Linux, optional)**
- A plugin adds a button to the Omarchy bar that creates tasks and lists the open ones, with reminders even when Thock is closed. It is installed by hand from \`integrations/omarchy/thock-tasks\` in the repository.`,
    },
  },
  {
    version: "0.2.0-rc.5",
    date: "2026-12-18",
    content: {
      en: `🗂️ **Tabs in every pane, limits at a glance, and updates from inside the app**

**Updates**
- Thock can now update itself: Settings › About › "Check for updates", then "Update and restart". At startup it checks once and only shows a notice. Nothing is downloaded until you click.
- Choose "Stable only" or "Pre-releases too" in the same place. Every update is signed and checked before it is installed. The \`.deb\` asks for your admin password, and the AppImage and Windows installer update in place.
- This version still has to be installed by hand. From the next one on, the button does it.

**Panes and tabs**
- Each pane has its own row of tabs, for conversations and files. New tabs open in the active pane, and the title, side panel and terminal follow it.
- A plain click replaces the shown tab, unless it is pinned or has unsaved changes. Ctrl+click opens a new tab, and Ctrl+Alt+click opens it beside.
- Drag tabs and sidebar rows to an edge to split, or to the centre to move them.
- Shortcuts:
  - Ctrl+Tab switches to a recent tab;
  - Ctrl+PageUp/Down moves to the previous or next tab;
  - Ctrl+\\ splits the pane;
  - Ctrl+Alt+arrows move between panes;
  - Alt or Ctrl+1…9 jumps to a tab.
- The layout comes back after a restart.

**Limits and costs**
- A single icon in the top bar shows the highest plan limit across all engines. Hover over it to list every engine's limits.
- Under the composer, the cost of the conversation:
  - money actually spent (API keys);
  - the equivalent cost on a subscription;
  - tokens for local engines.
- An optional monthly budget turns the cost yellow at 80% and red at 100%. It never blocks sending.

**Artifacts**
- The code shows while Claude is still writing the file.
- Pages built by a command, such as \`node build.mjs\`, now open in place of their template.

**Faster start**
- The window no longer waits for your login shell. The PATH it reports is passed to every program Thock starts.`,
    },
  },
  {
    version: "0.2.0-rc.4",
    date: "2026-12-17",
    content: {
      en: `✨ **Sharper text, a translucent window and bigger trackers**

**Window and text**
- Text on Linux is sharper: no more dark, coloured edges around letters.
- Window transparency (Linux): turn it on or off and choose how see-through the frame is, in Settings › General › Appearance. Without a compositor the window stays opaque on its own.
- The window buttons follow your desktop's layout: which ones, which side and in what order.

**Tracker**
- Repositories with more than 300 open issues: "Load more" reads the next ones, and "Search on GitHub" finds an issue that is not loaded yet.
- "Show GitHub avatars" (Settings › General › Behavior): on by default. Turn it off and Thock no longer contacts GitHub for project and people pictures.

**Release notes** are now in English.`,
    },
  },
  {
    version: "0.2.0-rc.3",
    date: "2026-12-17",
    content: {
      en: `📦 **First version to install on Linux and Windows**

**Install**
- Linux: AppImage (any distribution, Fedora included) and .deb package (Ubuntu, Debian).
- Windows: .exe installer. It is not signed yet, so Windows may show a warning before starting it.

**Fixes**
- Claude Code plan limits: the 5-hour and 7-day bars show the real usage. Before, the percentage was missing and the 7-day bar did not appear.
- DeepSeek Harness starts again after Thock was closed abruptly (a crash or a forced quit). Thock ends the \`dsh\` server left running from the previous time, only when it started it itself. The same goes for the OpenCode server.`,
    },
  },
  {
    version: "0.2.0-rc.2",
    date: "2026-12-16",
    content: {
      it: `🗂️ **Tracker rifatto, artifact e cronologia Git**

**Tracker**
- Elenco a righe compatte, Bacheca e Mappa: la Mappa dice da dove partire e cosa si sblocca dopo.
- Un solo menu Filtri per stato, tipo, area e persona, con i filtri attivi sempre visibili e rimovibili.
- Le issue si aprono dentro Thock e si modificano dove le leggi: titolo, descrizione, stato, tipo, etichette, persone, issue madre e dipendenze, più i commenti. Caselle da spuntare con un clic, testo già formattato mentre scrivi e «Chiudi issue».
- Repository privati e di organizzazioni con il login della GitHub CLI, solo se lo permetti. Thock non salva mai il token. Sostituisce «Collega GitHub».
- «Nuova issue»: creala da Thock con etichette, persone, issue madre e dipendenze.
- Nella Mappa trascina una issue su un'altra per collegarle: la card segue il puntatore, poi scegli il tipo di collegamento.
- Tasto destro su ogni issue: aprila, lavoraci, copia il link, chiudila o riaprila.
- «Lavora su questa»: scegli se partire da un piano o farla subito e se includere i commenti. Il messaggio è pronto nel campo di scrittura, lo invii tu.
- Vista, raggruppamento e filtri ricordati per ogni progetto.

**Artifact**
- Quando Claude crea una pagina HTML, si apre a destra della conversazione e si aggiorna a ogni modifica. La barra laterale si chiude per lasciare spazio.
- Ogni versione resta nel menu del pannello: puoi rivederla e ripristinarla.
- La sezione Artifact mostra tutte le pagine; un clic riapre la conversazione giusta con la pagina accanto.
- Gli script di una pagina partono solo quando premi «Avvia».
- «Pubblica come artifact» manda un file HTML o Markdown su claude.ai, sempre dopo la tua conferma.

**Claude Code**
- Il processo resta pronto tra un messaggio e l'altro: le risposte successive partono prima.
- I connettori di claude.ai si accendono e spengono dalle impostazioni.
- Chiudendo una sessione si chiudono anche i comandi lasciati in esecuzione.

**Interfaccia**
- Nuova barra in alto: titolo, ricerca al centro e pulsanti per Modifiche, Terminale e File.
- Modifiche e File si aprono a destra, il terminale sotto la conversazione. Trascina i bordi per cambiare le misure.
- Modifiche: un solo elenco con le caselle per scegliere i file, e clic su un file per vedere cosa cambia senza uscire dall'elenco. «Commit e push» in un passo solo.
- Cronologia dei commit, con il grafico dei rami: messaggio completo, autore, date, etichette, file e differenze di ognuno. Da un commit puoi aprire un nuovo ramo.
- Stash: metti da parte tutte le modifiche o solo alcune, e le riprendi quando vuoi.
- Una barra con ramo, controllo del remoto, pull e push è sempre in vista nel pannello.
- La barra laterale chiusa tiene le stesse icone nello stesso punto, e la conversazione si adatta allo spazio che resta.
- L'indice della conversazione mostra la domanda corrente, non solo il numero.
- «Nuova conversazione» porta sempre il cursore nel campo di scrittura, e nella ricerca le conversazioni avviate in una sottocartella dicono quale.
- Pulsanti uniformi in tutte le schermate.
- Ogni progetto può avere la sua icona: menu contestuale › Cambia icona….
- Linux: barra del titolo integrata nella finestra e testo più nitido.
- Icona dell'app leggibile anche nelle misure piccole.`,
      en: `🗂️ **New Tracker, artifacts and Git history**

**Tracker**
- Compact List, Board and Map: the Map shows where to start and what opens next.
- One Filters menu for status, type, area and person, with active filters always visible and removable.
- Issues open inside Thock and are edited where you read them: title, description, status, type, labels, people, parent issue and dependencies, plus comments. Tick boxes with one click, text formatted while you write, and "Close issue".
- Private and organization repositories through the GitHub CLI's login, only if you allow it. Thock never saves the token. Replaces "Connect GitHub".
- "New issue": create one from Thock with labels, people, parent issue and dependencies.
- In the Map, drag an issue onto another to link them: the card follows the pointer, then you choose the kind of link.
- Right click on any issue: open it, work on it, copy its link, close or reopen it.
- "Work on this": choose whether to start from a plan or do it right away, and whether to include the comments. The message is ready in the composer, you send it.
- View, grouping and filters remembered for each project.

**Artifacts**
- When Claude creates an HTML page, it opens at the right of the conversation and updates at each edit. The sidebar folds to make room.
- Every version stays in the panel's menu: you can look at it again and restore it.
- The Artifacts section shows every page; a click reopens the right conversation with the page beside it.
- A page's scripts start only when you press "Run".
- "Publish as Artifact" sends an HTML or Markdown file to claude.ai, always after you confirm.

**Claude Code**
- The process stays ready between messages, so the next replies start sooner.
- claude.ai connectors can be turned on and off in the settings.
- Closing a session also ends the commands it left running.

**Interface**
- New top bar: title, search in the middle and buttons for Changes, Terminal and Files.
- Changes and Files open on the right, the terminal under the conversation. Drag the edges to resize them.
- Changes: one list with checkboxes to choose the files, and a click on a file shows what changed without leaving the list. "Commit and push" in one step.
- Commit history, with the branch graph: full message, author, dates, tags, files and diffs of each. You can start a new branch from a commit.
- Stash: put all your changes aside, or only some, and take them back when you want.
- A bar with the branch, fetch, pull and push is always in view in the panel.
- The closed sidebar keeps the same icons at the same point, and the conversation adapts to the space left.
- The conversation index shows the current question, not only its number.
- "New conversation" always puts the cursor in the composer, and in search, conversations started in a subfolder say which one.
- Consistent buttons on every screen.
- Each project can have its own icon: context menu › Change icon….
- Linux: title bar built into the window, and sharper text.
- App icon readable at small sizes too.`,
    },
  },
  {
    version: "0.2.0-rc.1",
    date: "2026-12-15",
    content: {
      it: `🧪 **Prima release candidate**

**Interfaccia**
- Nuovo aspetto basato su shadcn/ui e ReUI, con colori neutri, in chiaro e in scuro.
- Barra laterale a gruppi: Lavoro (In corso, Tracker, Artifact), conversazioni per progetto o per AI, limiti del piano e Strumenti (Skill, server MCP).
- Barra chiusa: resta una colonna di icone. Nuova Home con conversazioni recenti, spesa di oggi, limiti e progetti.
- Animazioni brevi su barra laterale, pannelli, schede e viste; si spengono con "riduci movimento".
- Finestra stretta e modalità compatta; tutto si usa da tastiera, con scorciatoie personalizzabili.

**Funzioni**
- Limiti del piano di Claude Code e Codex (5 ore e settimana) vicino al campo di scrittura e nella barra laterale.
- Ogni turno viene registrato: Impostazioni › Uso e costi mostra la spesa per giorno, AI, modello e conversazione, con stima ("~") quando l'AI non dà il costo.
- Tracker con le issue GitHub aperte del progetto (API pubblica, nessuna credenziale).
- In corso: conversazioni al lavoro o in attesa e progetti con modifiche non salvate.
- Impostazioni › Testo: carattere dell'interfaccia e del codice, scelto fra quelli inclusi o installati sul computer, e dimensione del testo.
- Set di icone a scelta: Lucide, Phosphor o Tabler.`,
      en: `🧪 **First release candidate**

**Interface**
- New look built on shadcn/ui and ReUI, with neutral colours in light and dark.
- Grouped sidebar: Work (In progress, Tracker, Artifacts), conversations by project or by AI, plan limits, and Tools (Skills, MCP servers).
- A closed sidebar leaves an icon rail. New Home with recent conversations, today's spend, limits and projects.
- Short animations on the sidebar, panes, tabs and views; they turn off with "reduce motion".
- Narrow-window and compact layouts; everything works from the keyboard, with rebindable shortcuts.

**Features**
- Claude Code and Codex plan limits (5-hour and weekly) next to the composer and in the sidebar.
- Every turn is recorded: Settings › Usage and costs shows spending by day, AI, model and conversation, estimated ("~") when the AI reports no cost.
- Tracker with the project's open GitHub issues (public API, no credentials).
- In progress: conversations working or waiting, and projects with uncommitted changes.
- Settings › Text: interface and code font, from the bundled ones or those installed on the computer, and text size.
- Choice of icon set: Lucide, Phosphor or Tabler.`,
    },
  },
  {
    version: "0.1.0",
    date: "2026-12-13",
    content: {
      it: `✨ **Prima versione**
- La prima versione di Thock.`,
      en: `✨ **First release**
- The first release of Thock.`,
    },
  },
];
