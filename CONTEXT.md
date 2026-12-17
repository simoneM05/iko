# Thock

A desktop app for talking to any AI (CLI agents such as Claude Code and Codex, APIs, local models) from one window, with one history and one view of costs and limits.

## Language

**Project**:
A folder registered in Thock; conversations run inside it.
_Avoid_: workspace (in the UI), repo

**Conversation**:
One exchange with one AI engine, belonging to the nearest registered project of the folder it runs in.
_Avoid_: chat, session (in the UI), thread

**Tab** (it: scheda):
An entry in a pane's tab row that stands for one open conversation or file; choosing it shows that item in its pane.
_Avoid_: buffer, page

**Pane** (it: riquadro):
A visible area of the window with its own row of tabs, showing one of them at a time; several panes side by side make a split view.
_Avoid_: split, window, column

**Active pane** (it: riquadro attivo):
The one pane the user last worked in; new tabs open there, and the window title, side panel and terminal follow its project.
_Avoid_: focused split, current window

**Pinned tab** (it: scheda fissata):
A tab the user has marked so that opening another item never replaces it.
_Avoid_: locked tab, sticky tab

### Relationships

- A **Conversation** or file is shown by at most one **Tab** at a time, across all **Panes**.
- A **Pane** holds one or more **Tabs**; a **Pane** with no **Tabs** does not exist.
- Exactly one **Pane** is the **Active pane** whenever any **Pane** exists.
- Closing a **Tab** never stops its **Conversation**.
