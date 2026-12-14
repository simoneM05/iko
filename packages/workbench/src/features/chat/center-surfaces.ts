/**
 * 清掉中心区的非对话面（差异、文件编辑器、版本更新说明）。
 *
 * 中心区同一时刻只允许一个面在视，但「在视」是各 store 自己的一组布尔量，
 * 互斥全靠调用方维护（页签条的选择器 use-chat-tabs 会完整清场）。侧栏入口、
 * 快捷键、文件树这类入口若只清掉其中一部分，就会出现「会话/页签
 * 已经切过去了，画面还停在上一个面」（见 ChatCenterPane.centerSurfaces 的
 * 可见性判定）。对话是兜底面、没有自己的激活标志：清完场后由调用方激活自己
 * 的面（startNewChat / selectSession / openFile / openTab…）。
 *
 * Registro delle superfici (biglietto #53): ogni dominio che possiede una
 * superficie del centro (git: diff, files: editor, update: note di rilascio)
 * la registra qui quando il suo store viene caricato. Così workbench non
 * importa i domini sopra di lui. Una superficie il cui store non è mai stato
 * caricato non può essere in vista, quindi non serve chiuderla.
 */

const surfaces = new Map<string, () => void>();

/** Registra (o sostituisce, stesso id) la funzione che chiude una superficie. */
export function registerCenterSurface(id: string, dismiss: () => void): () => void {
  surfaces.set(id, dismiss);
  return () => {
    if (surfaces.get(id) === dismiss) surfaces.delete(id);
  };
}

/** Chiude tutte le superfici registrate; `except` lascia aperta quella di chi
 *  sta per prendersi il centro (es. l'editor dei file che apre un file). */
export function dismissCenterSurfaces(options?: { except?: string }): void {
  for (const [id, dismiss] of Array.from(surfaces.entries())) {
    if (id !== options?.except) dismiss();
  }
}
