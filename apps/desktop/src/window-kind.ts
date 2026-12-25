/** Every window of the app boots the same bundle: the native side puts its page
 *  in the hash before the first script runs. */
export type WindowKind = "main" | "companion" | "tasks";

export function windowKind(): WindowKind {
  const { hash } = window.location;
  return hash === "#/companion" ? "companion" : hash === "#/tasks" ? "tasks" : "main";
}
