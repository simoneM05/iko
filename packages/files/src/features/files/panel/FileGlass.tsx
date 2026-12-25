import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { CenteredSpinner } from "@thock/ui/components/base/empty-state";
import { GlassPanel } from "@thock/ui/kit/glass-panel";
import { Button, IconButton } from "@thock/ui/kit/primitives";
import { passToAgent } from "@thock/workbench/handoff";
import type { EditorControls } from "../EditorPane";
import { workspaceRelativePrefix } from "../file-search";
import { fileName, parentPath, useFilesStore } from "../store";

const EditorPane = lazy(() => import("../EditorPane"));

function Header({ path, root, editor, onMoved }: {
  path: string;
  root: string;
  editor: EditorControls | null;
  onMoved: () => void;
}) {
  const { t } = useTranslation();
  const folder = parentPath(path);
  return (
    <header className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-4">
      <span className="max-w-[60%] shrink-0 truncate font-medium" title={path}>{fileName(path)}</span>
      <span className="ml-1.5 min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">
        {workspaceRelativePrefix(root, folder) ?? folder}
      </span>
      {editor?.dirty && (
        <Button variant="primary" className="mr-1" disabled={editor.saving} onClick={editor.save}>
          {t("filesPanel.save")}
        </Button>
      )}
      {editor?.preview && (
        <IconButton
          icon="preview"
          label={t("filesPanel.preview")}
          active={editor.preview.on}
          aria-pressed={editor.preview.on}
          onClick={editor.preview.toggle}
        />
      )}
      <IconButton
        icon="mention"
        label={t("handoff.pass")}
        onClick={(event) => passToAgent({ kind: "file", path }, event.currentTarget)}
      />
      <IconButton
        icon="popOut"
        label={t("filesPanel.openInTab")}
        onClick={() => {
          useFilesStore.getState().moveGlassToTab();
          onMoved();
        }}
      />
      <IconButton icon="close" label={t("common.close")} onClick={() => useFilesStore.getState().releaseGlass()} />
    </header>
  );
}

/** The open file, on the left of the list: the editor of the tabs under a
 *  header of its own. */
export function FileGlass({ path, root, onMoved }: { path: string; root: string; onMoved: () => void }) {
  const header = (editor: EditorControls | null) => <Header path={path} root={root} editor={editor} onMoved={onMoved} />;
  return (
    <GlassPanel width={612} className="h-[732px]" aria-label={fileName(path)}>
      <Suspense fallback={<>{header(null)}<CenteredSpinner /></>}>
        <EditorPane key={path} path={path} header={header} />
      </Suspense>
    </GlassPanel>
  );
}
