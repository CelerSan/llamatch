import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { pickSplash, slotOf, splashPool } from "../src/pages/splash.ts";
import { renderAppAt } from "./render.tsx";

const at = (iso: string) => new Date(iso); // local time (no "Z")

describe("splash texts", () => {
  it("cuts the day into time slots", () => {
    expect([0, 4, 5, 10, 11, 13, 14, 17, 18, 21, 22, 23].map(slotOf)).toEqual([
      "night", "night", "morning", "morning", "noon", "noon",
      "afternoon", "afternoon", "evening", "evening", "night", "night",
    ]);
  });

  it("offers lines that suit the hour and the day", () => {
    const night = splashPool(at("2026-11-18T02:00:00"), "Camille").usual; // a Wednesday
    const noon = splashPool(at("2026-11-18T12:30:00"), "Camille").usual;
    expect(night).toContain("Encore debout, {{name}} ?");
    expect(night).not.toContain("Bon appétit, {{name}} !");
    expect(noon).toContain("Bon appétit, {{name}} !");
    expect(splashPool(at("2026-11-20T15:00:00"), "").usual).toContain(
      "Vendredi ! Le week-end approche.",
    );
    expect(splashPool(at("2026-11-18T15:00:00"), "").usual).not.toContain(
      "Vendredi ! Le week-end approche.",
    );
  });

  it("puts the first name in, and skips lines needing one when there is none", () => {
    for (let i = 0; i < 50; i += 1) {
      const random = () => (i + 0.5) / 50;
      expect(pickSplash(at("2026-11-18T09:00:00"), "Camille", random)).not.toContain("{name}");
      expect(pickSplash(at("2026-11-18T09:00:00"), "", random)).not.toContain("{name}");
    }
    const { usual } = splashPool(at("2026-11-18T09:00:00"), "");
    expect(usual.some((line) => line.includes("{name}"))).toBe(false);
    expect(pickSplash(at("2026-11-18T09:00:00"), "Camille", () => 0.999)).toBeTruthy();
  });

  it("special dates win half of the time", () => {
    const christmas = at("2026-12-25T10:00:00");
    expect(pickSplash(christmas, "Camille", () => 0)).toBe("Joyeux Noël, Camille !");
    expect(splashPool(christmas, "Camille").usual).not.toContain("Joyeux Noël, {{name}} !");
    const values = [0.7, 0]; // 0.7: not the special line; 0: first usual line
    expect(pickSplash(christmas, "Camille", () => values.shift() ?? 0)).toBe(
      "De quoi veux-tu parler aujourd'hui ?",
    );
  });

  it("the welcome screen shows one of them, centred in the page", async () => {
    renderAppAt("/");
    const splash = await screen.findByTestId("splash");
    expect(splash).toHaveRole("heading");
    expect(splash.textContent).toMatch(/\S/);
    expect(splash.textContent).not.toContain("{name}");
    // The drop zone (step 29a) fills the page and lets the welcome block grow to its height.
    const main = splash.closest("main") as HTMLElement;
    expect(main).toHaveClass("flex-1", "justify-center");
    expect(main.parentElement).toHaveClass("flex", "min-h-full", "flex-col");
  });
});
