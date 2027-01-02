/** A project's colour in the settings. It comes from the project's id, so it
 *  needs no choice and stays the same when the project is renamed. */
const COLORS = ["#4c8dff", "#3fb27f", "#f0703a", "#a58bf0", "#22a7cd", "#e0608a", "#d9a03a", "#5fb14a"];
/** What belongs to no project. */
const PLAIN = "#8e98a6";

export function projectColor(id: string | null): string {
  if (id === null) return PLAIN;
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return COLORS[hash % COLORS.length]!;
}
