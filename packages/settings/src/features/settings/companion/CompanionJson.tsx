import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCopied } from "@thock/ipc/hooks/use-copied";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { kx } from "@thock/ui/kit/primitives";
import type { CompanionEntry } from "@thock/pet/features/companion/companion-store";
import {
  checkCompanion,
  companionText,
  fieldAtLine,
  replaceValue,
  type Companion,
  type FieldLine,
} from "@thock/pet/features/companion/format";
import { companionErrorText, companionName, withoutModelName } from "./companion-text";

/** Same box for the text and its colours: they must lie on each other. */
const CODE = "m-0 py-3 pr-4 pl-[50px] font-code text-[12.5px]/[20px] [tab-size:2]";
const EXAMPLE_COLORS = ["#5aa9ff", "#9b7bff", "#ff6b2c", "#5fd4c4"];

const FIELD = /^(\s*)("[^"]*")(\s*:\s*)(.*)$/;

function valueColor(value: string): string {
  if (value.startsWith('"')) return "text-emerald-700 dark:text-emerald-300";
  if (/^(true|false)/.test(value)) return "text-indigo-700 dark:text-indigo-300";
  if (/^[-\d]/.test(value)) return "text-amber-700 dark:text-amber-300";
  return "text-fg-2";
}

function Line({ text }: { text: string }) {
  const field = FIELD.exec(text);
  if (!field) return <span className="text-fg-2">{text}</span>;
  const [, indent, key, colon, value] = field as unknown as [string, string, string, string, string];
  const color = /"(#[0-9a-f]{6})"/i.exec(value)?.[1];
  return (
    <>
      {indent}
      <span className="text-fg-1">{key}</span>
      <span className="text-fg-2">{colon}</span>
      <span className={valueColor(value)}>{value}</span>
      {color && (
        <span className="ml-2.5 inline-block size-3 rounded-[4px] align-[-1.5px] ring-1 ring-line-strong" style={{ background: color }} />
      )}
    </>
  );
}

/** What can be written on the line of the caret, one click each. */
function useHints(field: FieldLine | null): { text: string; options: { label: string; value: string }[] } | null {
  const { t } = useTranslation();
  if (!field) return null;
  const { rule, value } = field;
  switch (rule.kind) {
    case "name":
      return null;
    case "choice":
      return { text: t("companion.hints.choice"), options: rule.options.map((name) => ({ label: name, value: JSON.stringify(name) })) };
    case "boolean":
      return { text: t("companion.hints.choice"), options: ["true", "false"].map((name) => ({ label: name, value: name })) };
    case "color":
      return { text: t("companion.hints.color"), options: EXAMPLE_COLORS.map((hex) => ({ label: hex, value: JSON.stringify(hex) })) };
    case "number": {
      const now = Number.parseFloat(value);
      const step = (by: number) =>
        String(Number(Math.max(rule.min, Math.min(rule.max, (Number.isNaN(now) ? 1 : now) + by)).toFixed(2)));
      return {
        text: t("companion.hints.number", { min: rule.min, max: rule.max }),
        options: [
          { label: "−", value: step(-rule.step) },
          { label: "+", value: step(rule.step) },
        ],
      };
    }
  }
}

/** The companion's file as text: every valid change is applied at once, a
 *  mistake is named with its line and changes nothing. */
export function CompanionJson({ entry, onEdit }: { entry: CompanionEntry; onEdit: (companion: Companion) => void }) {
  const { t } = useTranslation();
  const { companion } = entry;
  const written = () => companionText({ ...companion, name: companionName(entry, t) });
  const [text, setText] = useState(written);
  const [line, setLine] = useState(-1);
  const { copied, copy } = useCopied();
  const area = useRef<HTMLTextAreaElement>(null);
  const colors = useRef<HTMLPreElement>(null);
  /** The companion this text stands for; another one was changed elsewhere
   *  (dice, reset, colours) and is written anew. */
  const [source, setSource] = useState(companion);
  if (source !== companion) {
    setSource(companion);
    setText(written());
  }

  const change = (next: string) => {
    setText(next);
    const result = checkCompanion(next);
    if (!result.ok) return;
    const edited = withoutModelName(entry, result.companion, t);
    setSource(edited);
    onEdit(edited);
  };
  const result = useMemo(() => checkCompanion(text), [text]);
  const error = result.ok ? null : result.error;

  // A hint was clicked: back to the text, right after the new value.
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caret.current === null || !area.current) return;
    const { scrollTop } = area.current;
    area.current.focus();
    area.current.setSelectionRange(caret.current, caret.current);
    area.current.scrollTop = scrollTop;
    caret.current = null;
  }, [text]);

  const field = line >= 0 ? fieldAtLine(text, line) : null;
  const hints = useHints(field);
  const follow = () => {
    if (!area.current || !colors.current) return;
    colors.current.scrollTop = area.current.scrollTop;
    colors.current.scrollLeft = area.current.scrollLeft;
  };

  return (
    <>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <pre ref={colors} aria-hidden className={kx(CODE, "absolute inset-0 overflow-hidden whitespace-pre")}>
          {text.split("\n").map((content, index) => (
            <span
              key={index}
              className={kx(
                "relative -mr-4 -ml-[50px] block h-5 pr-4 pl-[50px]",
                index === error?.line ? "bg-error-bg" : index === line && "bg-hover",
              )}
            >
              <span className={kx("absolute left-0 w-[34px] text-right", index === error?.line ? "text-error" : "text-fg-3")}>
                {index + 1}
              </span>
              <Line text={content} />
            </span>
          ))}
        </pre>
        <textarea
          ref={area}
          aria-label="JSON"
          aria-invalid={error !== null}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={text}
          onChange={(event) => change(event.target.value)}
          onSelect={(event) => {
            const { value, selectionStart } = event.currentTarget;
            setLine(value.slice(0, selectionStart).split("\n").length - 1);
          }}
          onScroll={follow}
          className={kx(
            CODE,
            "absolute inset-0 size-full resize-none overflow-auto border-0 bg-transparent whitespace-pre text-transparent caret-fg-1 outline-none selection:bg-accent-solid/30",
          )}
        />
      </div>
      {hints && field && (
        <div className="flex max-h-28 shrink-0 flex-wrap items-center gap-1.5 overflow-y-auto border-t border-line-subtle px-3.5 py-2.5 text-ui">
          <span className="mr-1 text-fg-2">{hints.text}</span>
          {hints.options.map(({ label, value }) => (
            <PlainButton
              key={label}
              onClick={() => {
                const next = replaceValue(text, line, value);
                if (!next || next.text === text) return;
                caret.current = next.caret;
                change(next.text);
              }}
              className={kx(
                "h-7 rounded-[9px] px-2.5",
                value === field.value ? "bg-primary-solid font-medium text-on-primary" : "bg-selected text-fg-1 hover:bg-hover",
              )}
            >
              {label}
            </PlainButton>
          ))}
        </div>
      )}
      <footer className="flex min-h-[46px] shrink-0 items-center gap-2 border-t border-line-subtle py-1.5 pr-2 pl-4 text-ui">
        <span role="status" className={kx("min-w-0 flex-1", error ? "text-error" : "text-fg-2")}>
          {error
            ? t("companion.line", { n: error.line + 1, message: companionErrorText(error, t) })
            : t("companion.allGood")}
        </span>
        <PlainButton onClick={() => copy(text)} className="h-8 shrink-0 rounded-lg px-2.5 text-fg-1 hover:bg-hover">
          {copied ? t("companion.copied") : t("companion.copy")}
        </PlainButton>
      </footer>
    </>
  );
}
