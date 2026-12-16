import { forwardRef } from "react";
import { useTranslation } from "react-i18next";
import Search from "lucide-react/dist/esm/icons/search";
import X from "lucide-react/dist/esm/icons/x";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** What its cross and Esc do once it is empty: without it, nothing. */
  onClose?: () => void;
  label: string;
}

/** The panel's search box. Esc empties it (or puts it away) before it can
 *  reach the panel and close it. */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField({ value, onChange, onClose, label }, ref) {
  const { t } = useTranslation();
  const clear = onClose ?? (value === "" ? undefined : () => onChange(""));
  return (
    <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line bg-control px-2 focus-within:border-accent-solid">
      <Search aria-hidden className="size-3.5 shrink-0 text-fg-3" />
      <input
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !clear) return;
          e.preventDefault();
          e.stopPropagation();
          clear();
        }}
        placeholder={label}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent text-ui text-fg-1 outline-none placeholder:text-fg-3"
      />
      {clear && (
        <PlainButton aria-label={t("git.clearSearch")} onClick={clear} className="cursor-pointer text-fg-3 hover:text-fg-1">
          <X aria-hidden className="size-3.5" />
        </PlainButton>
      )}
    </div>
  );
});
