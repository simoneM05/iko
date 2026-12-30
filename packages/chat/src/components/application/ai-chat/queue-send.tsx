import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon, kx } from "@thock/ui/kit/primitives";
import type { IconName } from "@thock/ui/kit/icons";
import { useUiPrefs } from "@thock/ui/kit/ui-prefs";
import { Dropdown, DropdownTrigger } from "@thock/ui/components/base/dropdown/dropdown";
import { GlassPopover, GlassRow } from "@thock/ui/components/base/dropdown/glass-menu";
import type { SendWhileRunning } from "../../../features/chat/store";

const WAYS = {
  queue: { icon: "queued", label: "chat.queueAdd", hint: "chat.queueAddHint" },
  steer: { icon: "steer", label: "chat.queueSteer", hint: "chat.queueSteerHint" },
  stop: { icon: "stopAndSend", label: "chat.queueStopSend", hint: "chat.queueStopSendHint" },
} as const satisfies Record<SendWhileRunning, { icon: IconName; label: string; hint: string }>;

const HALF =
  "flex h-8 cursor-pointer items-center text-[12.5px] leading-5 font-medium whitespace-nowrap text-foreground outline-none transition-colors duration-(--k-dur-fast) hover:bg-(--k-tray-hover) focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset data-[state=open]:bg-(--k-tray-hover)";

/** What Enter does with a message written while the agent works, and the other
 *  ways to send it. */
export function QueueSend({ steers, onSend }: { steers: boolean; onSend: (how: SendWhileRunning) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const usual: SendWhileRunning = useUiPrefs().whileRunning === "interrupt" ? "stop" : "queue";
  const ways: SendWhileRunning[] = steers ? ["queue", "steer", "stop"] : ["queue", "stop"];
  return (
    <span className="k-enter flex shrink-0 items-center overflow-hidden rounded-full shadow-[inset_0_0_0_1px_var(--k-glass-line)]">
      <button type="button" data-queue-send onClick={() => onSend(usual)} title={t(WAYS[usual].hint)} className={kx(HALF, "gap-1.5 rounded-l-full pr-2 pl-3")}>
        <Icon name={WAYS[usual].icon} size="inline" />
        {t(WAYS[usual].label)}
      </button>
      <Dropdown isOpen={open} onOpenChange={setOpen}>
        <DropdownTrigger aria-label={t("chat.queueWays")} className={kx(HALF, "rounded-r-full pr-2 pl-1")}>
          <Icon name="collapse" size="inline" />
        </DropdownTrigger>
        <GlassPopover aria-label={t("chat.queueWays")} width={312}>
          {ways.map((how) => (
            <GlassRow
              key={how}
              data-way={how}
              onClick={() => {
                setOpen(false);
                onSend(how);
              }}
              className="items-start"
            >
              <Icon name={WAYS[how].icon} className="mt-0.5" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span>{t(WAYS[how].label)}</span>
                <span className="text-[12.5px] leading-4.5 text-muted-foreground">{t(WAYS[how].hint)}</span>
              </span>
              {how === usual && <span className="text-[12.5px] text-muted-foreground">{t("chat.queueUsual")}</span>}
            </GlassRow>
          ))}
        </GlassPopover>
      </Dropdown>
    </span>
  );
}
