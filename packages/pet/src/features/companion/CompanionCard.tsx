import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import type { OverlayCard } from "./overlay-view";
import type { Decision } from "./permission";

/** Buttons that appear under a moving pointer wait this long before they
 *  answer: the click may have been meant for what was there before. */
export const ARM_MS = 600;
/** After an answer that did not get through the request still waits: the
 *  buttons come back. */
const RETRY_MS = 4_000;

/** The card beside the companion, on the desktop and in the settings preview. */
export function CompanionCard({
  card,
  onOpen,
  onAnswer,
  style,
  boxRef,
}: {
  card: OverlayCard;
  onOpen: () => void;
  onAnswer: (ask: string, decision: Decision) => void;
  style?: CSSProperties;
  boxRef?: RefObject<HTMLDivElement>;
}) {
  const { ask } = card;
  // The request comes first, then whose it is; a report the other way round.
  const [first, second] = ask ? [ask.text, card.title] : [card.title, card.line];
  return (
    <div
      ref={boxRef}
      style={style}
      className="absolute w-max max-w-[300px] rounded-[18px] border border-line bg-raised px-3.5 py-3 text-ui text-fg-1 shadow-popover"
    >
      <button type="button" onClick={onOpen} className="block w-full cursor-pointer text-left">
        <span className="flex items-start gap-2">
          <span
            className={
              ask
                ? "min-w-0 flex-1 font-code text-small break-all whitespace-pre-wrap"
                : "min-w-0 flex-1 truncate font-medium"
            }
          >
            {first}
          </span>
          {card.more && <span className="shrink-0 rounded-full bg-selected px-1.5 text-small text-fg-2">{card.more}</span>}
        </span>
        <span className="line-clamp-2 text-small text-fg-2">{second}</span>
      </button>
      {ask && <Answers key={ask.id} ask={ask} onAnswer={onAnswer} />}
    </div>
  );
}

function Answers({
  ask,
  onAnswer,
}: {
  ask: NonNullable<OverlayCard["ask"]>;
  onAnswer: (ask: string, decision: Decision) => void;
}) {
  const [armed, setArmed] = useState(false);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setArmed(true), ARM_MS);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!sent) return;
    const timer = window.setTimeout(() => setSent(false), RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [sent]);
  const off = !armed || sent;
  return (
    <div className="mt-2.5 flex flex-wrap gap-2">
      {ask.decisions.map((decision) => (
        <button
          key={decision}
          type="button"
          aria-disabled={off}
          onClick={() => {
            if (off) return;
            setSent(true);
            onAnswer(ask.id, decision);
          }}
          className={[
            "h-8 cursor-pointer rounded-[10px] px-3.5 font-medium transition-opacity aria-disabled:cursor-default",
            decision === "allow" ? "bg-primary-solid text-on-primary" : "border border-line hover:bg-hover",
            sent ? "opacity-50" : "",
          ].join(" ")}
        >
          {ask.labels[decision]}
        </button>
      ))}
    </div>
  );
}
