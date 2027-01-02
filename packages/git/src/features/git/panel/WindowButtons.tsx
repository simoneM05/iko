import { useTranslation } from "react-i18next";
import { IconButton } from "@thock/ui/kit/primitives";
import { toggleClear, toggleList, togglePinned, useWindow } from "./window-state";

/** The start of a header over files: the list on the left, or all the diffs. */
export function ListButton() {
  const { t } = useTranslation();
  const list = useWindow((s) => s.list);
  return <IconButton icon={list ? "sidebarClose" : "sidebarOpen"} size="sm" className="-ml-1.5" aria-expanded={list} label={t(list ? "gitPanel.hideList" : "gitPanel.showList")} onClick={toggleList} />;
}

/** The end of every header of the window. */
export function CloseWindow({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { pinned, clear } = useWindow();
  return (
    <>
      <IconButton icon="seeThrough" size="sm" active={clear} aria-pressed={clear} label={t(clear ? "gitPanel.solid" : "gitPanel.seeThrough")} onClick={toggleClear} />
      <IconButton icon="pin" size="sm" active={pinned} aria-pressed={pinned} label={t(pinned ? "gitPanel.unpin" : "gitPanel.pin")} onClick={togglePinned} />
      <IconButton icon="close" size="sm" label={t("gitPanel.closeDiff")} onClick={onClose} />
    </>
  );
}
