import { useTranslation } from "react-i18next";
import Pin from "@thock/ui/icons/pin";
import Plus from "@thock/ui/icons/plus";
import { FOCUS, LIT, LIT_HOVER, OFF, OFF_HOVER, ON_TONE } from "@thock/ui/components/application/settings/page-kit";
import { CLI_DISPLAY_NAMES } from "@thock/ui/components/foundations/icons/engine-brands";
import { EngineIcon } from "@thock/ui/components/foundations/icons/engine-icon";
import { cn } from "@thock/ui/shadcn/utils";
import { BotAvatarView } from "@thock/agents/features/bots/bot-avatar";
import type { BotConfig } from "@thock/ipc";
import { botEngine, botLine, botTone } from "./bot-look";

export const BOT_GRID = "grid grid-cols-2 gap-2.5 min-[560px]:grid-cols-3 min-[1000px]:grid-cols-4";
const FACE = cn("flex h-[226px] w-full cursor-pointer flex-col items-center rounded-[20px] px-3 pt-[22px] pb-4 text-center", FOCUS);

/** An agent as a character: its face, its name, what it can do. */
export function BotTile({ bot, onOpen }: { bot: BotConfig; onOpen: () => void }) {
  const { t } = useTranslation();
  const engine = botEngine(bot);
  const line = botLine(bot);
  return (
    <li
      data-tile={bot.id}
      style={botTone(bot.avatar, bot.id)}
      className={cn("relative rounded-[20px] transition-colors duration-200 motion-reduce:transition-none", bot.hidden ? [OFF, OFF_HOVER] : [LIT, LIT_HOVER])}
    >
      <button type="button" data-testid="bot-tile" aria-haspopup="dialog" onClick={onOpen} className={FACE}>
        <BotAvatarView avatar={bot.avatar} seed={bot.id} size={112} title={bot.name} className={cn(bot.hidden && "opacity-60")} />
        <span className="mt-auto max-w-full truncate text-[16px] leading-[21px] font-semibold" title={bot.name}>{bot.name}</span>
        <span className={cn("mt-0.5 h-[17px] max-w-full truncate text-small leading-[17px]", ON_TONE)} title={line || undefined}>{line}</span>
      </button>
      {engine ? (
        <span className="pointer-events-none absolute top-[13px] left-[13px] opacity-75" title={CLI_DISPLAY_NAMES[engine]}>
          <EngineIcon engine={engine} size={16} />
        </span>
      ) : null}
      {bot.pinned ? <Pin role="img" aria-label={t("pages.agents.pinned")} className="pointer-events-none absolute top-[13px] right-[13px] size-4 opacity-60" /> : null}
    </li>
  );
}

export const NEW_BOT = "new-bot";

export function NewBotTile({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <li data-tile={NEW_BOT} className="rounded-[20px] ring-[1.5px] ring-border transition-shadow duration-200 ring-inset hover:ring-foreground/34">
      <button type="button" aria-haspopup="dialog" onClick={onOpen} className={cn(FACE, "justify-center text-muted-foreground hover:text-foreground")}>
        <Plus className="size-[26px]" aria-hidden />
        <span className="mt-2.5 text-ui font-medium">{t("pages.agents.new")}</span>
      </button>
    </li>
  );
}
