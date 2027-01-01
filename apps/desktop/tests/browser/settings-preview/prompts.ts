/** Settings › Prompt: files kept in memory, so writing, renaming, moving and
 *  deleting work. A title "errore" makes the save fail. */
interface File { name: string; path: string; description?: string; argumentHint?: string; content: string; scope: "global" | "workspace" }
const dirOf = (scope: string, root: string) => (scope === "global" ? "/home/ada/.kitsubi/prompts" : `${root}/.kitsubi/prompts`);
const file = (root: string | null, name: string, content: string, description?: string, argumentHint?: string): File => ({
  name, path: `${dirOf(root ? "workspace" : "global", root ?? "")}/${name}.md`, content, description, argumentHint, scope: root ? "workspace" : "global",
});
const shop = "/home/ada/progetti/negozio";
let files: File[] = [
  file(null, "rivedi-questa-modifica", "Rileggi le modifiche che ho fatto e dimmi solo quello che può rompersi. Niente complimenti, niente riassunti. Per ogni problema scrivi dove si trova e come lo correggeresti.", "Cerca gli errori, non lo stile", "il file da rileggere"),
  file(null, "spiegamelo-semplice", "Spiegami questa parte come se non avessi mai programmato."),
  file(shop, "pagina-nuova-del-negozio", "Crea la pagina seguendo quelle che ci sono già."),
  file(shop, "prima-di-pubblicare", "Controlla che tutto si costruisca, che le prove passino e che le novità siano scritte."),
  file("/home/ada/progetti/sito-web", "nuovo-articolo", "Scrivi la bozza di un articolo."),
];
const find = (path: unknown) => {
  const found = files.find((item) => item.path === path);
  if (!found) throw "Prompt not found.";
  return found;
};
const put = (old: File | null, next: File) => {
  if (next.name === "errore") throw "Disco pieno";
  if (/[\\/]/.test(next.name)) throw "Prompt name cannot include path separators.";
  if (next.path !== old?.path && files.some((item) => item.path === next.path)) throw "Prompt with that name already exists.";
  files = [...files.filter((item) => item !== old), next].sort((a, b) => a.name.localeCompare(b.name));
  return next;
};
export const answers = {
  prompts_list: ({ path }: { path: string }) => [
    ...files.filter((item) => item.scope === "workspace" && item.path.startsWith(`${path}/`)),
    ...files.filter((item) => item.scope === "global"),
  ],
  prompts_dirs: ({ path }: { path: string }) => ({ workspace: dirOf("workspace", path), global: dirOf("global", path) }),
  prompts_create: ({ path, scope, name, description, argumentHint, content }: File) =>
    put(null, { name, description, argumentHint, content, scope, path: `${dirOf(scope, path)}/${name}.md` }),
  prompts_update: ({ promptPath, updates }: { promptPath: string; updates: Partial<File> }) => {
    const old = find(promptPath);
    const next = { ...old, ...updates };
    return put(old, { ...next, path: old.path.replace(/[^/]+$/, `${next.name}.md`) });
  },
  prompts_move: ({ path, promptPath, scope }: { path: string; promptPath: string; scope: "global" | "workspace" }) => {
    const old = find(promptPath);
    return put(old, { ...old, scope, path: `${dirOf(scope, path)}/${old.name}.md` });
  },
  prompts_delete: ({ promptPath }: { promptPath: string }) => {
    files = files.filter((item) => item !== find(promptPath));
    return true;
  },
};
