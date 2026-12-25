import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Cloud from "lucide-react/dist/esm/icons/cloud";
import Code from "lucide-react/dist/esm/icons/code";
import Component from "lucide-react/dist/esm/icons/component";
import Crown from "lucide-react/dist/esm/icons/crown";
import Dices from "lucide-react/dist/esm/icons/dices";
import Droplet from "lucide-react/dist/esm/icons/droplet";
import Ear from "lucide-react/dist/esm/icons/ear";
import Eye from "lucide-react/dist/esm/icons/eye";
import Feather from "lucide-react/dist/esm/icons/feather";
import Footprints from "lucide-react/dist/esm/icons/footprints";
import Lightbulb from "lucide-react/dist/esm/icons/lightbulb";
import Moon from "lucide-react/dist/esm/icons/moon";
import MoveHorizontal from "lucide-react/dist/esm/icons/move-horizontal";
import MoveVertical from "lucide-react/dist/esm/icons/move-vertical";
import Orbit from "lucide-react/dist/esm/icons/orbit";
import Palette from "lucide-react/dist/esm/icons/palette";
import ScanFace from "lucide-react/dist/esm/icons/scan-face";
import Smile from "lucide-react/dist/esm/icons/smile";
import Sparkle from "lucide-react/dist/esm/icons/sparkle";
import Sun from "lucide-react/dist/esm/icons/sun";
import ChevronsUp from "lucide-react/dist/esm/icons/chevrons-up";
import Undo2 from "lucide-react/dist/esm/icons/undo-2";
import { CustomColorPicker } from "@thock/ui/components/application/theme/custom-color-picker";
import { PlainButton } from "@thock/ui/components/base/buttons/plain-button";
import { ToolButton } from "@thock/ui/components/base/buttons/tool-button";
import { Switch } from "@thock/ui/components/base/switch/switch";
import { PillTab, PillTabList } from "@thock/ui/components/base/tabs/pill-tab";
import { kx } from "@thock/ui/kit/primitives";
import { Slider, SliderThumb, SliderTrack } from "@thock/ui/shadcn/slider";
import { CompanionPiece } from "@thock/pet/features/companion/CompanionCanvas";
import {
  originalOf,
  resetCompanion,
  type CompanionEntry,
} from "@thock/pet/features/companion/companion-store";
import { expandCompanion, type Design } from "@thock/pet/features/companion/expand";
import {
  companionOf,
  companionText,
  MAX_NAME,
  pieceOf,
  randomCompanion,
  RULES,
  withPiece,
  type Companion,
  type PieceName,
} from "@thock/pet/features/companion/format";
import {
  isModelId,
  modelById,
  MODELS,
  modelsWith,
  type Palette as Colors,
  type Slot,
} from "@thock/pet/features/companion/models";
import { CompanionJson } from "./CompanionJson";
import { PaletteRow } from "./CompanionStage";
import { companionName } from "./companion-text";

type RowIcon = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
type PanelTab = "shape" | "parts" | "colors" | "character";
const TABS: readonly PanelTab[] = ["shape", "parts", "colors", "character"];

const ALL_PALETTES = MODELS.flatMap((model) => model.palettes);

interface EditProps {
  companion: Companion;
  design: Design;
  onEdit: (companion: Companion) => void;
}

function Row({ icon: Icon, label, value, children }: { icon: RowIcon; label: string; value?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex min-h-5 items-center gap-2.5 text-ui">
        <Icon className="size-4 shrink-0 text-fg-2" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-fg-1">{label}</span>
        {value !== undefined && <span className="shrink-0 text-fg-2 tabular-nums">{value}</span>}
      </div>
      {children}
    </div>
  );
}

/** The pieces of one kind, drawn in the companion's own colours. */
function Pieces({ slot, icon, label, companion, design, onEdit }: EditProps & { slot: Slot; icon: RowIcon; label: string }) {
  const { t } = useTranslation();
  const chosen = pieceOf(companion, slot);
  const optional = slot !== "body" && slot !== "face" && slot !== "buddy";
  const options: PieceName[] = optional ? ["none", ...modelsWith(slot)] : modelsWith(slot);
  return (
    <Row icon={icon} label={label}>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const name = t(`companion.models.${option}`);
          const on = option === chosen;
          return (
            <PlainButton
              key={option}
              aria-label={name}
              title={name}
              aria-pressed={on}
              onClick={() => onEdit(withPiece(companion, slot, option))}
              className={kx(
                "grid size-10 place-items-center rounded-[11px] bg-selected text-fg-3",
                on ? "ring-2 ring-fg-1" : "hover:bg-hover",
              )}
            >
              {isModelId(option) ? (
                <CompanionPiece slot={slot} model={option} design={design} className="size-9" />
              ) : (
                <span aria-hidden className="h-px w-4 -rotate-45 bg-current" />
              )}
            </PlainButton>
          );
        })}
      </div>
    </Row>
  );
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

function Amount({
  path,
  icon,
  label,
  value,
  format = String,
  onChange,
}: {
  /** Field of the file: its limits are the slider's. */
  path: string;
  icon: RowIcon;
  label: string;
  value: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const rule = RULES.get(path);
  if (rule?.kind !== "number") return null;
  const { min, max, step } = rule;
  // The place a body gives to the eyes may be past what the slider offers.
  const shown = Math.max(min, Math.min(max, value));
  return (
    <Row icon={icon} label={label} value={format(value)}>
      <Slider
        value={[shown]}
        min={min}
        max={max}
        step={step}
        onValueChange={([next]) => {
          if (next !== undefined) onChange(next);
        }}
        className="h-5 cursor-pointer"
      >
        <SliderTrack className="h-1.5 bg-selected">
          <span className="absolute inset-y-0 left-0 bg-fg-1" style={{ width: `${((shown - min) / (max - min)) * 100}%` }} />
        </SliderTrack>
        <SliderThumb aria-label={label} className="size-4 rounded-full" />
      </Slider>
    </Row>
  );
}

function ColorRow({ icon, label, value, onChange }: { icon: RowIcon; label: string; value: string; onChange: (hex: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Row
      icon={icon}
      label={label}
      value={
        <PlainButton
          aria-label={label}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-8 items-center gap-2 rounded-lg px-1.5 font-code text-small hover:bg-hover"
        >
          {value}
          <span className="size-5 rounded-md ring-1 ring-line-strong" style={{ background: value }} />
        </PlainButton>
      }
    >
      {open && <CustomColorPicker value={value} onChange={onChange} />}
    </Row>
  );
}

function ShapeRows({ companion, design, onEdit }: EditProps) {
  const { t } = useTranslation();
  const { shape, face } = companion;
  const edit = { companion, design, onEdit };
  return (
    <>
      <Pieces slot="body" icon={Component} label={t("companion.panel.body")} {...edit} />
      <Amount
        path="shape.width"
        icon={MoveHorizontal}
        label={t("companion.panel.width")}
        value={shape.width}
        format={percent}
        onChange={(width) => onEdit({ ...companion, shape: { ...shape, width } })}
      />
      <Amount
        path="shape.height"
        icon={MoveVertical}
        label={t("companion.panel.height")}
        value={shape.height}
        format={percent}
        onChange={(height) => onEdit({ ...companion, shape: { ...shape, height } })}
      />
      <Pieces slot="face" icon={ScanFace} label={t("companion.panel.face")} {...edit} />
      <Amount
        path="face.eyes"
        icon={Eye}
        label={t("companion.panel.eyes")}
        value={face.eyes}
        format={percent}
        onChange={(eyes) => onEdit({ ...companion, face: { ...face, eyes } })}
      />
      <Amount
        path="face.spacing"
        icon={MoveHorizontal}
        label={t("companion.panel.spacing")}
        value={design.eyes.x}
        onChange={(spacing) => onEdit({ ...companion, face: { ...face, spacing } })}
      />
      <Amount
        path="face.position"
        icon={MoveVertical}
        label={t("companion.panel.position")}
        value={-design.eyes.y}
        onChange={(position) => onEdit({ ...companion, face: { ...face, position } })}
      />
    </>
  );
}

const PARTS: readonly { slot: Slot; icon: RowIcon }[] = [
  { slot: "head", icon: Crown },
  { slot: "mouth", icon: Smile },
  { slot: "sides", icon: Ear },
  { slot: "base", icon: Footprints },
  { slot: "details", icon: Sparkle },
  { slot: "buddy", icon: Orbit },
];

const COLORS: readonly { key: keyof Colors; icon: RowIcon }[] = [
  { key: "body", icon: Droplet },
  { key: "dark", icon: Moon },
  { key: "light", icon: Sun },
  { key: "glow", icon: Lightbulb },
];

function PanelRows({ tab, ...edit }: EditProps & { tab: PanelTab }) {
  const { t } = useTranslation();
  const { companion, onEdit } = edit;
  const { character, colors } = companion;
  if (tab === "shape") return <ShapeRows {...edit} />;
  if (tab === "parts") {
    return (
      <>
        {PARTS.map(({ slot, icon }) => (
          <Pieces key={slot} slot={slot} icon={icon} label={t(`companion.panel.${slot}`)} {...edit} />
        ))}
      </>
    );
  }
  if (tab === "colors") {
    return (
      <>
        <Row icon={Palette} label={t("companion.colors.ready")}>
          <PaletteRow small palettes={ALL_PALETTES} companion={companion} label={t("companion.colors.ready")} onEdit={onEdit} />
        </Row>
        {COLORS.map(({ key, icon }) => (
          <ColorRow
            key={key}
            icon={icon}
            label={t(`companion.colors.${key}`)}
            value={colors[key]}
            onChange={(hex) => onEdit({ ...companion, colors: { ...colors, [key]: hex } })}
          />
        ))}
      </>
    );
  }
  return (
    <>
      <Amount
        path="character.jump"
        icon={ChevronsUp}
        label={t("companion.panel.jump")}
        value={character.jump}
        format={percent}
        onChange={(jump) => onEdit({ ...companion, character: { ...character, jump } })}
      />
      <Amount
        path="character.softness"
        icon={Feather}
        label={t("companion.panel.softness")}
        value={character.softness}
        format={percent}
        onChange={(softness) => onEdit({ ...companion, character: { ...character, softness } })}
      />
      <Row
        icon={Cloud}
        label={t("companion.panel.floats")}
        value={
          <Switch
            size="sm"
            aria-label={t("companion.panel.floats")}
            isSelected={character.floats}
            onChange={(floats) => onEdit({ ...companion, character: { ...character, floats } })}
          />
        }
      />
    </>
  );
}

/** Customize tab: every part of the file by hand, or the file itself. */
export function CompanionPanel({
  entry,
  onEdit,
  className,
}: {
  entry: CompanionEntry;
  onEdit: (companion: Companion) => void;
  className: string;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<PanelTab>("shape");
  const [json, setJson] = useState(false);
  const { companion, model } = entry;
  const design = useMemo(() => expandCompanion(companion), [companion]);
  const name = companionName(entry, t);
  const changed = useMemo(() => {
    const original = model ? originalOf(model) : companionOf(modelById(companion.shape.body), companion.name);
    return companionText(companion) !== companionText(original);
  }, [companion, model]);

  return (
    <section aria-label={name} className={kx("flex flex-col overflow-hidden rounded-[18px] border border-line bg-raised", className)}>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line-subtle pr-2 pl-4">
        {model ? (
          <h2 className="min-w-0 flex-1 truncate text-ui font-medium text-fg-1">{name}</h2>
        ) : (
          <input
            aria-label={t("companion.panel.name")}
            value={companion.name}
            placeholder={name}
            maxLength={MAX_NAME}
            onChange={(event) => onEdit({ ...companion, name: event.target.value })}
            className="-ml-2 h-8 min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 text-ui font-medium text-fg-1 outline-none hover:border-line focus-visible:border-line-strong"
          />
        )}
        <ToolButton
          className="size-8"
          title={t("companion.random")}
          aria-label={t("companion.random")}
          onClick={() => onEdit(randomCompanion(companion))}
        >
          <Dices aria-hidden />
        </ToolButton>
        <ToolButton
          className="size-8"
          title={t("companion.reset")}
          aria-label={t("companion.reset")}
          disabled={!changed}
          onClick={() => resetCompanion(entry.id)}
        >
          <Undo2 aria-hidden />
        </ToolButton>
        <ToolButton
          className="size-8"
          title="JSON"
          aria-label="JSON"
          aria-pressed={json}
          active={json}
          onClick={() => setJson(!json)}
        >
          <Code aria-hidden />
        </ToolButton>
      </header>
      {json ? (
        <CompanionJson entry={entry} onEdit={onEdit} />
      ) : (
        <>
          <PillTabList aria-label={t("companion.customize")} className="flex shrink-0 px-3 pt-2.5">
            {TABS.map((id) => (
              <PillTab key={id} isSelected={tab === id} onSelect={() => setTab(id)} className="h-8 flex-1 rounded-full">
                {t(`companion.panel.${id}`)}
              </PillTab>
            ))}
          </PillTabList>
          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pt-4 pb-5">
            <PanelRows tab={tab} companion={companion} design={design} onEdit={onEdit} />
          </div>
        </>
      )}
    </section>
  );
}
