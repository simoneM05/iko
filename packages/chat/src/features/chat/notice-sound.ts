import type { UiPrefs } from "@thock/ui/kit/ui-prefs";

/** One partial of a sound: from one pitch to another, dying out. */
interface Partial {
  from: number;
  to: number;
  /** Seconds from the start of the sound. */
  at: number;
  length: number;
  gain: number;
}

const SOUNDS: Record<UiPrefs["notifySound"], readonly Partial[]> = {
  drop: [{ from: 420, to: 980, at: 0, length: 0.16, gain: 0.22 }],
  bell: [
    { from: 880, to: 880, at: 0, length: 0.9, gain: 0.16 },
    { from: 1318, to: 1318, at: 0, length: 0.6, gain: 0.08 },
    { from: 2637, to: 2637, at: 0, length: 0.25, gain: 0.03 },
  ],
  tap: [
    { from: 300, to: 180, at: 0, length: 0.07, gain: 0.3 },
    { from: 340, to: 200, at: 0.11, length: 0.07, gain: 0.24 },
  ],
};

let context: AudioContext | null = null;

/** Play a notice sound, drawn here so no file and no system sound is needed.
 *  Never throws: a muted or missing audio device only means silence. */
export function playNoticeSound(kind: UiPrefs["notifySound"]): void {
  if (typeof AudioContext === "undefined") return;
  try {
    const audio = (context ??= new AudioContext());
    // Suspended until the first click in the window, and after a sleep.
    if (audio.state === "suspended") void audio.resume().catch(() => {});
    const start = audio.currentTime + 0.02;
    for (const { from, to, at, length, gain } of SOUNDS[kind]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.setValueAtTime(from, start + at);
      tone.frequency.exponentialRampToValueAtTime(to, start + at + length * 0.6);
      volume.gain.setValueAtTime(0.0001, start + at);
      volume.gain.exponentialRampToValueAtTime(gain, start + at + 0.008);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + at + length);
      tone.connect(volume).connect(audio.destination);
      tone.start(start + at);
      tone.stop(start + at + length + 0.02);
    }
  } catch (error) {
    console.warn("[notifications] the sound did not play:", error);
  }
}
