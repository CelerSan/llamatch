import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BLOBS,
  blobFrame,
  blobPath,
  easeInOut,
  MOTION,
  POINTS,
  SEQUENCE,
} from "../src/components/ui/blobIndicator.ts";
import Spinner from "../src/components/ui/Spinner.tsx";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** jsdom has no animation clock: a simple one, ticking every 16 ms. */
function stubAnimationFrames() {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 16),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
}

describe("outlines", () => {
  it("every outline is sampled the same way and fits its box", () => {
    expect(SEQUENCE).toEqual(Object.keys(BLOBS));
    for (const [name, radii] of Object.entries(BLOBS)) {
      expect(radii, name).toHaveLength(POINTS);
      expect(Math.max(...radii)).toBeCloseTo(1, 6);
      expect(Math.min(...radii), name).toBeGreaterThan(0.6);
      expect(radii.every(Number.isFinite), name).toBe(true);
    }
  });

  it("all outlines are different", () => {
    const paths = new Set(Object.values(BLOBS).map(blobPath));
    expect(paths.size).toBe(SEQUENCE.length);
  });

  it("draws a closed path inside the -1.2…1.2 box", () => {
    const path = blobPath(BLOBS.squircle);
    expect(path).toMatch(/^M.*Z$/);
    const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
    expect(Math.max(...numbers.map(Math.abs))).toBeLessThanOrEqual(1.0001);
  });
});

describe("animation", () => {
  it("the easing goes smoothly from 0 to 1 and stays in bounds", () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 6);
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(2)).toBe(1);
    for (let t = 0; t < 1; t += 0.05) expect(easeInOut(t + 0.05)).toBeGreaterThanOrEqual(easeInOut(t));
  });

  it("changes outline every step, in order, then starts again", () => {
    const seen: string[] = [];
    for (let now = 0; now < MOTION.stepMs * (SEQUENCE.length + 1); now += 16) {
      const frame = blobFrame(now);
      expect(frame.transform).toMatch(/^rotate\(-?[\d.]+\) scale\([\d.]+\)$/);
      expect(frame.d).toMatch(/^M.*Z$/);
      if (frame.shape !== seen[seen.length - 1]) seen.push(frame.shape);
    }
    expect(seen).toEqual([...SEQUENCE, SEQUENCE[0], SEQUENCE[1]]);
  });

  it("rests on each outline at the end of a step", () => {
    const end = MOTION.stepMs - 1;
    expect(blobFrame(end).d).toBe(blobPath(BLOBS[SEQUENCE[1]]));
    expect(blobFrame(end - MOTION.holdMs + 50).d).toBe(blobFrame(end).d);
  });

  it("morphs smoothly: two close frames have close outlines", () => {
    const numbers = (d: string) => d.match(/-?\d+\.\d+/g)!.map(Number);
    let last = numbers(blobFrame(0).d);
    for (let now = 16; now < MOTION.stepMs * SEQUENCE.length; now += 16) {
      const current = numbers(blobFrame(now).d);
      const jump = Math.max(...current.map((v, i) => Math.abs(v - last[i])));
      expect(jump, `at ${now} ms`).toBeLessThan(0.1);
      last = current;
    }
  });
});

describe("Spinner", () => {
  it("is announced to screen readers, the drawing itself is hidden", () => {
    render(<Spinner />);
    expect(screen.getByRole("status")).toHaveTextContent("Chargement…");
    expect(screen.getByTestId("loading-indicator")).toHaveAttribute("aria-hidden", "true");
  });

  it("can be silent inside a button that already says it", () => {
    render(<Spinner label={null} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("morphs and turns over time", async () => {
    stubAnimationFrames();
    render(<Spinner />);
    const svg = screen.getByTestId("loading-indicator");
    const path = svg.querySelector("path")!;
    const first = path.getAttribute("d");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(path.getAttribute("d")).not.toBe(first);
    expect(svg.querySelector("g")!.getAttribute("transform")).toMatch(/^rotate\(/);
  });

  it("stays still when the system asks for less motion", async () => {
    stubAnimationFrames();
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({ matches: query.includes("reduce"), media: query }) as unknown as MediaQueryList,
    );
    render(<Spinner />);
    const svg = screen.getByTestId("loading-indicator");
    const first = svg.querySelector("path")!.getAttribute("d");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(svg.querySelector("path")!.getAttribute("d")).toBe(first);
    expect(svg.querySelector("g")).not.toHaveAttribute("transform");
  });

  it("contained version: 38/56 of the circle", () => {
    render(<Spinner contained size={56} />);
    expect(screen.getByTestId("loading-indicator")).toHaveAttribute("width", "38");
  });
});
