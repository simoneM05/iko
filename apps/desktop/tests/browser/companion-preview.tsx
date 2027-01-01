import { drawScene } from "@thock/pet/features/companion/painter";
import { companionId, designOf, MODEL_IDS, TINT_IDS } from "@thock/pet/features/companion/models";
import { createScene, enterState, stepScene, type CompanionState } from "@thock/pet/features/companion/physics";

// Every companion in every colour and state, a fixed moment of each. Query:
// `scale` = pixels per unit (0.72 is the small size), `light` = a light desktop.
const query = new URLSearchParams(location.search);
const scale = Number(query.get("scale") ?? 1);
const STATES: CompanionState[] = ["working", "asking", "done", "error", "resting"];
document.body.style.background = query.has("light") ? "#e9ebef" : "#14161b";
const root = document.getElementById("root")!;
root.style.cssText = "display:flex;flex-wrap:wrap";

function show(id: string, state: CompanionState) {
  const [width, height] = [230, 250];
  const density = Math.max(2, devicePixelRatio);
  const canvas = document.createElement("canvas");
  canvas.width = width * scale * density;
  canvas.height = height * scale * density;
  canvas.style.cssText = `width:${width * scale}px;height:${height * scale}px`;
  root.append(canvas);
  const context = canvas.getContext("2d")!;
  const design = designOf(id);
  const scene = createScene(width, height, state);
  const input = { design, ambient: true, still: false, pointer: null, held: null, random: () => 0.5 };
  enterState(scene, input, state);
  for (let i = 0; i < 150; i++) stepScene(scene, input, 0.016);
  context.scale(scale * density, scale * density);
  drawScene(context, design, scene, { ambient: true, still: false, pixels: scale * density });
}

const started = performance.now();
for (const state of STATES) show("net-orange", state);
for (const model of MODEL_IDS) for (const tint of TINT_IDS) show(companionId(model, tint), "working");
for (const model of ["kitsubi-white", "visor-orange"]) for (const state of STATES.slice(1)) show(model, state);
console.log(`drawn in ${Math.round(performance.now() - started)}ms`);
document.body.dataset.ready = "true";
