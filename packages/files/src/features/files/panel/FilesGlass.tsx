import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { GlassPanel, PanelTools, type GlassPanelContent } from "@thock/ui/kit/glass-panel";
import { Icon, IconButton } from "@thock/ui/kit/primitives";
import { FileTree, type RenderTreeRow } from "../FileTree";
import { fileName, joinPath, useFilesStore } from "../store";
import { FileGlass } from "./FileGlass";
import { useGitMarks } from "./git-marks";
import { GlassTreeRow } from "./GlassTreeRow";
import { choicesOf, SearchResults, type Choice } from "./SearchResults";
import { useFileSearch } from "./use-file-search";

/** The Files panel: search and tree, and the open file on their left. While it
 *  is not on screen there is nothing of it, so nothing is read. */
export function FilesGlass({ workspacePath, visible, onClose }: GlassPanelContent) {
  const root = workspacePath.trim();
  return visible ? <OpenFilesGlass key={root} root={root} onClose={onClose} /> : null;
}

function OpenFilesGlass({ root, onClose }: { root: string; onClose: () => void }) {
  const { t } = useTranslation();
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const treeRoot = useFilesStore((s) => s.root);
  const glassFile = useFilesStore((s) => s.glassFile);
  const marks = useGitMarks(root);
  const [query, setQuery] = useState("");
  const [pointed, setPointed] = useState(0);
  const search = useFileSearch(root, query);
  const choices = choicesOf(search);
  const active = Math.min(pointed, choices.length - 1);

  useEffect(() => {
    const { root: shown, children, setRoot, refreshTree } = useFilesStore.getState();
    setRoot(root);
    // Read before: something may have changed since.
    if (shown === root && children[root]) void refreshTree();
    // However the panel goes away, the open file is let go: with unsaved text
    // it becomes a tab.
    return () => useFilesStore.getState().releaseGlass();
  }, [root]);
  useEffect(() => field.current?.focus(), []);

  const open = useCallback(({ rel, range }: Choice) => {
    void useFilesStore.getState().openInGlass(joinPath(root, rel), range);
  }, [root]);

  // Enter before the answer to what was just written: the best result opens as
  // soon as it is known.
  const openWhenReady = useRef(false);
  const write = (text: string) => {
    openWhenReady.current = false;
    setQuery(text);
    setPointed(0);
  };
  // Until everything has answered, what is not a file is from the text before.
  const current = search && (!search.searching || (search.namesReady && active < search.names.length))
    ? choices[active]
    : undefined;
  useEffect(() => {
    if (!openWhenReady.current || (!current && search?.searching)) return;
    openWhenReady.current = false;
    if (current) open(current);
  });

  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter and the arrows of an input method choose its characters.
    if (event.nativeEvent.isComposing || !search) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setPointed(Math.max(0, Math.min(active + step, choices.length - 1)));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (current) open(current);
      else openWhenReady.current = true;
    }
  };

  const renderRow = useCallback<RenderTreeRow>((node, openMenu) => (
    <GlassTreeRow
      node={node}
      letter={node.isDir ? undefined : marks.letters[node.path]}
      changed={node.isDir && marks.changedDirs.has(node.compactPaths?.[0] ?? node.path)}
      openMenu={openMenu}
    />
  ), [marks]);

  return (
    <>
      <GlassPanel
        main
        width={440}
        className="max-h-[min(732px,100%)] shrink-0"
        onKeyDown={(event) => {
          // The first Esc clears the search, the next one closes the panel.
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || !query) return;
          event.preventDefault();
          write("");
          field.current?.focus();
        }}
      >
        <div data-panel-grab className="flex shrink-0 items-center gap-1 p-2">
          <label className="flex h-9 min-w-0 flex-1 cursor-text items-center gap-2.5 rounded-[12px] bg-(--k-glass-hover) px-2.5 focus-within:ring-1 focus-within:ring-ring/60">
            <Icon name="search" className="text-muted-foreground" />
            <input
              ref={field}
              role="combobox"
              aria-label={t("filesPanel.search", { project: fileName(root) })}
              aria-expanded={search !== null}
              aria-controls={search ? listId : undefined}
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              aria-autocomplete="list"
              autoComplete="off"
              spellCheck={false}
              value={query}
              placeholder={t("filesPanel.search", { project: fileName(root) })}
              onChange={(event) => write(event.target.value)}
              onKeyDown={onFieldKey}
              className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
            />
            {query && (
              <IconButton
                icon="close"
                size="sm"
                label={t("filesPanel.clear")}
                onClick={() => {
                  write("");
                  field.current?.focus();
                }}
              />
            )}
          </label>
          <IconButton icon="toolCreate" label={t("commands.newFile")} onClick={() => useFilesStore.getState().newSheet()} />
          <PanelTools />
        </div>
        {search ? (
          <SearchResults
            id={listId}
            search={search}
            active={active}
            root={root}
            marks={marks}
            onPoint={setPointed}
            onOpen={open}
          />
        ) : treeRoot === root && <FileTree renderRow={renderRow} />}
      </GlassPanel>
      {glassFile !== null && <FileGlass path={glassFile} root={root} onMoved={onClose} />}
    </>
  );
}
