/** What the panel on the left shows: the chats, or one of the app's pages.
 *  "home" is in the sheet, in place of the conversation. */
export type ShellView = "conversation" | "home" | "tasks" | "tracker" | "git" | "artifacts" | "skills" | "mcp";

/** The pages the panel grows to show, and how wide each one gets at most. */
export const PAGE_WIDTH: Partial<Record<ShellView, number>> = { tasks: 1192, tracker: 1192, skills: 960, mcp: 960 };
