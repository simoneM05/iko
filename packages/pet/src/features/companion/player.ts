import type { Design } from "./models";
import { drawScene } from "./painter";
import {
  BODY_HALF,
  createScene,
  DEATH,
  enterState,
  jump,
  nextFrameIn,
  resizeScene,
  stepScene,
  type CompanionState,
  type Scene,
} from "./physics";

export interface PlayerOptions {
  design: Design;
  state: CompanionState;
  /** Moves by itself; false = only when touched or when something changes. */
  lively: boolean;
  still: boolean;
  visible: boolean;
  /** Pixels per drawing unit. */
  scale: number;
}

export interface PlayerHooks {
  /** In a window of its own the body stays put: dragging it moves the window. */
  onCarry?: () => void;
  /** Clicked without dragging. */
  onPress?: () => void;
  /** After every picture: where the feet and the head are, in canvas pixels. */
  onPlace?: (place: { x: number; feet: number; head: number; width: number; height: number }) => void;
}

/** Further than this and a press becomes a drag. */
const DRAG_THRESHOLD = 4;

/**
 * Runs one companion on one canvas. It asks for a frame only while something
 * moves: hidden, off screen or at rest it holds no timer and no frame request.
 */
export class CompanionPlayer {
  private readonly context: CanvasRenderingContext2D | null;
  private readonly scene: Scene;
  private readonly observer: ResizeObserver;
  private readonly abort = new AbortController();
  private frame = 0;
  private timer = 0;
  private last = 0;
  private pointer: { x: number; y: number } | null = null;
  private held: { x: number; y: number } | null = null;
  private carried: { vx: number } | null = null;
  private press: { id: number; clientX: number; clientY: number; dx: number; dy: number; moved: boolean } | null = null;
  private trail: { x: number; y: number; at: number }[] = [];
  private onDead: (() => void) | null = null;
  private cssWidth = 0;
  private cssHeight = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private options: PlayerOptions,
    private readonly hooks: PlayerHooks = {},
  ) {
    this.context = canvas.getContext("2d");
    this.cssWidth = canvas.clientWidth;
    this.cssHeight = canvas.clientHeight;
    this.scene = createScene(this.cssWidth / options.scale, this.cssHeight / options.scale, options.state);
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(canvas);
    const { signal } = this.abort;
    canvas.addEventListener("pointermove", (event) => this.onMove(event), { signal });
    canvas.addEventListener("pointerdown", (event) => this.onDown(event), { signal });
    canvas.addEventListener("pointerup", (event) => this.onUp(event), { signal });
    canvas.addEventListener("pointercancel", () => this.drop(), { signal });
    canvas.addEventListener("pointerleave", () => {
      if (this.press) return;
      this.pointer = null;
      this.wake();
    }, { signal });
    this.wake();
  }

  update(next: PlayerOptions): void {
    const before = this.options;
    this.options = next;
    if (next.scale !== before.scale) this.fit();
    if (next.state !== before.state) enterState(this.scene, this.input(), next.state);
    this.wake();
    if (this.onDead) this.bury();
  }

  /** The window started or stopped moving under the pointer. */
  carry(vx: number | null): void {
    this.carried = vx === null ? null : { vx };
    this.wake();
  }

  /** A hop on request, e.g. after the look changed. */
  hop(speed = 260): void {
    jump(this.scene, this.input(), speed);
    this.wake();
  }

  /** It goes out, then `done` is called, once. At once when nothing may move. */
  die(done: () => void): void {
    if (this.scene.dying !== null) return;
    this.drop();
    this.onDead = done;
    this.scene.dying = this.options.still || !this.context ? DEATH : 0;
    this.wake();
    this.bury();
  }

  revive(): void {
    if (this.scene.dying === null) return;
    this.scene.dying = null;
    this.onDead = null;
    this.wake();
  }

  /** Tells that it is over: gone out, or out of sight before the end. */
  private bury(): void {
    if ((this.scene.dying ?? 0) < DEATH && this.options.visible) return;
    const done = this.onDead;
    this.onDead = null;
    done?.();
  }

  destroy(): void {
    this.abort.abort();
    this.observer.disconnect();
    this.stop();
  }

  private input() {
    const { design, lively, still } = this.options;
    return {
      design,
      ambient: lively,
      still,
      pointer: this.pointer,
      held: this.held,
      carried: this.carried,
      anchored: this.hooks.onCarry !== undefined,
    };
  }

  private fit(): void {
    this.cssWidth = this.canvas.clientWidth;
    this.cssHeight = this.canvas.clientHeight;
    resizeScene(this.scene, this.cssWidth / this.options.scale, this.cssHeight / this.options.scale);
    this.wake();
  }

  private stop(): void {
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.timer);
    this.frame = 0;
    this.timer = 0;
    this.last = 0;
  }

  /** Something changed: draw again, starting now. */
  private wake(): void {
    if (!this.context || !this.options.visible || this.cssWidth === 0) {
      this.stop();
      if (this.context && !this.options.visible) {
        this.context.setTransform(1, 0, 0, 1, 0, 0);
        this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
      return;
    }
    this.scene.quiet = 0;
    if (this.timer) {
      window.clearTimeout(this.timer);
      this.timer = 0;
    }
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frame = 0;
    const { lively, still } = this.options;
    const seconds = this.last ? (now - this.last) / 1000 : 0.016;
    this.last = now;
    stepScene(this.scene, this.input(), seconds);
    this.draw();
    if (this.onDead) this.bury();
    const wait = this.held ? 16 : nextFrameIn(this.scene, lively, still);
    if (wait === 0) {
      this.last = 0;
    } else if (wait <= 16) {
      this.frame = requestAnimationFrame(this.tick);
    } else {
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        this.frame = requestAnimationFrame(this.tick);
      }, wait - 12);
    }
  };

  private draw(): void {
    const x = this.context;
    if (!x) return;
    const { design, lively, still, scale } = this.options;
    // Drawn finer than the screen and scaled down: smooth edges at any density.
    const density = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
    const width = Math.round(this.cssWidth * density);
    const height = Math.round(this.cssHeight * density);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    x.setTransform(density * scale, 0, 0, density * scale, 0, 0);
    x.clearRect(0, 0, this.scene.width, this.scene.ground + 100);
    drawScene(x, design, this.scene, { ambient: lively, still, pixels: density * scale });
    const feet = this.scene.y - this.scene.lift;
    this.hooks.onPlace?.({
      x: this.scene.x * scale,
      feet: feet * scale,
      head: (feet - design.height) * scale,
      width: this.cssWidth,
      height: this.cssHeight,
    });
  }

  private at(event: PointerEvent): { x: number; y: number } {
    const box = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - box.left) / this.options.scale, y: (event.clientY - box.top) / this.options.scale };
  }

  private over(point: { x: number; y: number }): boolean {
    if (this.scene.dying !== null) return false;
    const feet = this.scene.y - this.scene.lift;
    const half = BODY_HALF * 1.15;
    return Math.abs(point.x - this.scene.x) < half && point.y > feet - this.options.design.height - 6 && point.y < feet + 14;
  }

  private onDown(event: PointerEvent): void {
    const point = this.at(event);
    if (event.button !== 0 || !this.over(point)) return;
    event.preventDefault();
    this.press = {
      id: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      dx: point.x - this.scene.x,
      dy: point.y - this.scene.y,
      moved: false,
    };
    // The window takes the pointer over in a window drag: no capture there.
    if (!this.hooks.onCarry) this.canvas.setPointerCapture(event.pointerId);
  }

  private onMove(event: PointerEvent): void {
    const point = this.at(event);
    this.pointer = point;
    const { press } = this;
    if (press && event.buttons === 0) this.drop();
    else if (press && press.id === event.pointerId) {
      if (!press.moved && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > DRAG_THRESHOLD) {
        press.moved = true;
        if (this.hooks.onCarry) {
          this.press = null;
          this.hooks.onCarry();
          return;
        }
      }
      if (press.moved) {
        this.held = { x: point.x - press.dx, y: point.y - press.dy };
        this.trail = [...this.trail.slice(-5), { ...point, at: event.timeStamp }];
      }
    }
    this.canvas.style.cursor = this.held ? "grabbing" : this.over(point) ? "grab" : "default";
    this.wake();
  }

  private onUp(event: PointerEvent): void {
    const { press } = this;
    if (!press || press.id !== event.pointerId) return;
    const { trail } = this;
    const thrown = press.moved;
    this.drop();
    if (!thrown) {
      jump(this.scene, this.input(), 560);
      this.hooks.onPress?.();
    } else if (!this.options.still) {
      const first = trail[0];
      const final = trail.at(-1);
      if (first && final) {
        const seconds = Math.max(0.016, (final.at - first.at) / 1000);
        this.scene.vx = Math.max(-1500, Math.min(1500, (final.x - first.x) / seconds));
        this.scene.vy = Math.max(-1500, Math.min(1200, (final.y - first.y) / seconds));
      }
    }
    this.wake();
  }

  private drop(): void {
    this.press = null;
    this.held = null;
    this.trail = [];
    this.scene.vx = 0;
    this.wake();
  }
}
