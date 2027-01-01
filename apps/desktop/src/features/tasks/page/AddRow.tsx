import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon, kx } from "@thock/ui/kit/primitives";

/** The last line of a group. Pressed, it becomes a field: Enter adds and stays
 *  for the next one, Esc closes. */
export function AddRow({ group, big, onAdd }: { group: string; big: boolean; onAdd: (text: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const button = useRef<HTMLButtonElement>(null);

  const add = async () => {
    const wanted = text.trim();
    if (!wanted) return;
    // Empty at once, so the next one can be written while this is saved.
    setText("");
    if (!(await onAdd(wanted))) setText((now) => now || wanted);
  };

  if (!open) {
    return (
      <button
        ref={button}
        type="button"
        aria-label={t("views.tasks.addTo", { group })}
        onClick={() => setOpen(true)}
        className={kx(
          "flex w-full items-center rounded-xl text-panel-dim outline-none hover:bg-hover hover:text-fg-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          big ? "h-11 gap-[15px] px-[13px] text-[16px]" : "h-[38px] gap-[13px] px-[15px] text-[14px]",
        )}
      >
        <Icon name="add" />
        {t("views.tasks.add")}
      </button>
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
      className={kx("flex items-center rounded-xl bg-hover", big ? "h-11 gap-3.5 px-3" : "h-[38px] gap-3 px-3.5")}
    >
      <span aria-hidden className="size-[18px] shrink-0 rounded-full border-[1.5px] border-panel-dim opacity-50" />
      <input
        autoFocus
        autoComplete="off"
        value={text}
        maxLength={2000}
        aria-label={t("views.tasks.newIn", { group })}
        placeholder={t("views.tasks.taskPlaceholder")}
        onChange={(event) => setText(event.target.value)}
        onBlur={(event) => {
          // The window lost the focus, not the field.
          if (document.activeElement !== event.currentTarget && !text.trim()) setOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          setText("");
          setOpen(false);
          requestAnimationFrame(() => button.current?.focus());
        }}
        className={kx("min-w-0 flex-1 bg-transparent text-fg-1 outline-none placeholder:text-panel-dim", big ? "text-[16px] leading-[22px]" : "text-[14px] leading-5")}
      />
    </form>
  );
}
