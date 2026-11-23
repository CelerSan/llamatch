/**
 * Llamatch loading indicator: a soft blob that slowly turns and, step after step, grows a
 * different number of rounded petals.
 *
 * Every outline is "star-shaped" around its centre: it is stored as POINTS radii, one per
 * angle, so going from one outline to the next is a blend of the radii, angle by angle.
 * The whole animation is a pure function of the elapsed time (no hidden state).
 */

export const POINTS = 180;
const TAU = Math.PI * 2;

/** Samples r(angle) at POINTS evenly spaced angles, scaled so the largest radius is 1. */
function outline(radius: (angle: number) => number): number[] {
  const radii = Array.from({ length: POINTS }, (_, i) => radius((i / POINTS) * TAU));
  const max = Math.max(...radii);
  return radii.map((r) => r / max);
}

/** `count` rounded petals; `depth` is how far the hollows sink (0 = circle). */
function petals(count: number, depth: number, phase = 0): number[] {
  return outline((a) => 1 - depth * (1 - Math.cos(count * (a - phase))) * 0.5);
}

/** Superellipse |x|^p + |y|^p = 1: a "squircle" for p = 4. */
function squircle(p: number): number[] {
  return outline((a) => {
    const c = Math.abs(Math.cos(a)) ** p;
    const s = Math.abs(Math.sin(a)) ** p;
    return (c + s) ** (-1 / p);
  });
}

export const BLOBS = {
  trefoil: petals(3, 0.24, Math.PI / 6),
  clover: petals(4, 0.2),
  flower: petals(5, 0.17, Math.PI / 10),
  squircle: squircle(4),
  gear: petals(6, 0.13),
  daisy: petals(8, 0.1),
};

export type BlobName = keyof typeof BLOBS;

/** Order in which the outlines follow each other (then it starts again). */
export const SEQUENCE: BlobName[] = ["trefoil", "clover", "flower", "squircle", "gear", "daisy"];

export const MOTION = {
  stepMs: 900, // one outline per step
  holdMs: 250, // …the last part of which the new outline stays still
  turnMs: 3600, // one slow full turn, continuous
  stepTurn: 40, // extra degrees turned while changing outline
  squeeze: 0.1, // the blob shrinks by up to 10 % while changing outline
};

/** Smooth start and end, fast middle (0 → 0, 1 → 1). */
export function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
}

/** Closed SVG path of radii around (0, 0), in a -1.2…1.2 viewBox. */
export function blobPath(radii: number[]): string {
  let d = "";
  for (let i = 0; i < radii.length; i++) {
    const a = (i / radii.length) * TAU;
    d += `${i ? "L" : "M"}${(radii[i] * Math.cos(a)).toFixed(4)} ${(radii[i] * Math.sin(a)).toFixed(4)}`;
  }
  return `${d}Z`;
}

export type BlobFrame = { d: string; transform: string; shape: BlobName };

/** What to draw `elapsed` milliseconds after the indicator appeared. */
export function blobFrame(elapsed: number): BlobFrame {
  const t = Math.max(0, elapsed);
  const step = Math.floor(t / MOTION.stepMs);
  const inStep = t - step * MOTION.stepMs;
  const from = SEQUENCE[step % SEQUENCE.length];
  const to = SEQUENCE[(step + 1) % SEQUENCE.length];
  const progress = easeInOut(inStep / (MOTION.stepMs - MOTION.holdMs));
  const A = BLOBS[from];
  const B = BLOBS[to];
  const radii = A.map((r, i) => r + (B[i] - r) * progress);
  const rotation =
    ((t % MOTION.turnMs) / MOTION.turnMs) * 360 + (step + progress) * MOTION.stepTurn;
  const scale = 1 - MOTION.squeeze * Math.sin(Math.PI * progress);
  return {
    d: blobPath(radii),
    transform: `rotate(${(rotation % 360).toFixed(2)}) scale(${scale.toFixed(4)})`,
    shape: progress < 0.5 ? from : to,
  };
}
