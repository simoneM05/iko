import { motion } from "motion/react";
import { useTranslation } from "react-i18next";
import { kSlow } from "@thock/ui/kit/motion";
import { Button, Icon, IconButton } from "@thock/ui/kit/primitives";
import { useCloning, type Cloning } from "./cloning";

/** A repository on its way to this computer: its name, how far it is. */
export function CloningRow({ one, onRetry }: { one: Cloning; onRetry: () => void }) {
  const { t } = useTranslation();
  const drop = useCloning((s) => s.drop);
  const { name } = one.source;
  return (
    <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={kSlow} role={one.error ? "alert" : "status"} className="relative mt-1 flex h-9 shrink-0 items-center gap-2 overflow-hidden rounded-[10px] bg-fg-1/[0.055] pr-1 pl-2 text-ui">
      <Icon name={one.error ? "error" : "install"} className="size-[13px] shrink-0 text-panel-dim" />
      <span className="min-w-0 flex-1 truncate" title={one.error}>{t(one.error ? "shell.cloneFailed" : "shell.cloning", { name })}</span>
      {one.error ? <Button size="sm" variant="ghost" onClick={onRetry}>{t("shell.cloneRetry")}</Button> : <span className="shrink-0 text-[length:var(--k-text-row)] text-panel-dim tabular-nums">{one.percent}%</span>}
      <IconButton icon="close" size="sm" label={t("common.cancel")} onClick={() => drop(one.id)} />
      {!one.error && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-fg-1/50 transition-transform duration-300" style={{ transform: `scaleX(${one.percent / 100})` }} />}
    </motion.div>
  );
}
