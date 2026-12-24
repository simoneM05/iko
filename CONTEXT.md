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

**Needs attention** (it: da guardare):
The sidebar's top section: conversations that are waiting for the user, unread, or still running, and that no pane is showing. It disappears when empty.
_Avoid_: recent, inbox, in progress (for the whole set)

**Billing** (it: tipo di pagamento):
How one turn is paid for: **Spend**, **Equivalent** or **Local**. Decided per turn and stored with it; the three are never added together.
_Avoid_: plan, cost type

**Spend** (it: spesa):
Real money: a turn billed per token through an API key.
_Avoid_: cost (alone), bill

**Equivalent** (it: equivalente):
What a subscription turn would have cost through the API; shown in dollars marked "equiv.", never added to **Spend**.
_Avoid_: subscription cost, virtual cost

**Local** (it: locale):
A turn of a model running on this machine; counted in tokens only.
_Avoid_: free, offline

**Budget** (it: budget):
An optional amount in dollars, set by the user, that only **Spend** counts toward: monthly in total, daily in total, or monthly for one engine. It warns, and when the user turns it on it asks for confirmation before a **Spend** turn is sent; it never prevents sending and never stops a reply already running.
_Avoid_: cap, spending limit, plan limits

### Relationships

- A **Conversation** or file is shown by at most one **Tab** at a time, across all **Panes**.
- A **Pane** holds one or more **Tabs**; a **Pane** with no **Tabs** does not exist.
- Exactly one **Pane** is the **Active pane** whenever any **Pane** exists.
- Closing a **Tab** never stops its **Conversation**.
- A **Conversation** leaves **Needs attention** as soon as a **Pane** shows it; it still appears in its project group as well.
- Only **Tabs** are pinned; a **Conversation** itself has no pinned state.
- Every turn has exactly one **Billing**; a **Conversation** usually has one, and shows **Spend** first when it has more.
- Plan limits (percent of a subscription window) are not part of any **Billing**: they belong to the limits icon.
