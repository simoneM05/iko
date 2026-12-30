/** Start of the error an engine adapter gives a turn that needs a sign-in
 *  (`AUTH_REQUIRED` in codex_app.rs); the CLI's own words follow. */
const MARKER = "AuthRequired: ";

/** The CLI's words when this error asks for a sign-in, else null. */
export function signInRefusal(error: string | null): string | null {
  return error?.startsWith(MARKER) ? error.slice(MARKER.length) : null;
}
