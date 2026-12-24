/**
 * The registered project a session belongs to: the workspace whose path is
 * the session's cwd or its nearest ancestor. A conversation started in
 * `~/repo/api` shows under `~/repo` unless `~/repo/api` is a project itself.
 * The session keeps its real cwd (resuming must run the CLI there); only the
 * sidebar grouping uses the owner. Null when no project contains it.
 */
export function ownerWorkspacePath(sessionPath: string, workspacePaths: readonly string[]): string | null {
  const session = normalize(sessionPath);
  let best: string | null = null;
  let bestLength = -1;
  for (const workspace of workspacePaths) {
    const root = normalize(workspace);
    if (root.length <= bestLength) continue;
    if (session === root || session.startsWith(`${root}/`)) {
      best = workspace;
      bestLength = root.length;
    }
  }
  return best;
}

function normalize(path: string): string {
  const slashed = path.replace(/\\/g, "/");
  const trimmed = slashed.replace(/\/+$/, "");
  return trimmed === "" ? slashed : trimmed;
}

/** Where a session shows, for lists outside the sidebar: its project, and the
 *  subfolder it runs in when it is not the project's own folder. */
export function ownerOf<T extends { path?: string }>(sessionPath: string, projects: readonly T[]): { project: T; folder: string } | null {
  const path = ownerWorkspacePath(sessionPath, projects.flatMap((p) => p.path ?? []));
  const project = path === null ? undefined : projects.find((p) => p.path === path);
  return project ? { project, folder: subfolder(sessionPath, path!) } : null;
}

/** `~/repo/api` inside `~/repo` is "api"; "" for the project's own folder. */
export function subfolder(sessionPath: string, projectPath: string): string {
  return normalize(sessionPath).slice(normalize(projectPath).length).replace(/^\/+/, "");
}
