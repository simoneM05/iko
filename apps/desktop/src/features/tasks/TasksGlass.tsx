import { GlassPanel, type GlassPanelContent } from "@thock/ui/kit/glass-panel";
import { TaskList } from "./TaskList";
import { TrayOffer } from "./TrayOffer";

/** The Tasks panel of the main window. Off screen there is nothing of it. */
export function TasksGlass({ visible }: GlassPanelContent) {
  if (!visible) return null;
  return (
    <GlassPanel main width={388} className="max-h-[min(640px,100%)] shrink-0">
      <TaskList />
      <TrayOffer />
    </GlassPanel>
  );
}
