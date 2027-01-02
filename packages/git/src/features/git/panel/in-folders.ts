const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
/** The files of a folder stay together. */
export const inFolders = (a: { entry: { path: string } }, b: { entry: { path: string } }) => folderOf(a.entry.path).localeCompare(folderOf(b.entry.path)) || a.entry.path.localeCompare(b.entry.path);
