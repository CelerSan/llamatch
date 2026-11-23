import { describe, expect, it } from "vitest";
import { readableAgent } from "../src/pages/userAgent.ts";

describe("readable user-agent (Mon compte > Sessions ouvertes)", () => {
  it.each([
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0", "Edge sur Windows", false],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", "Safari sur macOS", false],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36", "Chrome sur Android", true],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0", "Firefox sur Linux", false],
    ["curl/8.5.0", "curl", false],
  ])("%s → %s", (agent, label, mobile) => {
    expect(readableAgent(agent)).toEqual({ label, mobile });
  });

  it("keeps an unknown string as it is, and says when there is none", () => {
    expect(readableAgent("Chrome (autre appareil)").label).toBe("Chrome (autre appareil)");
    expect(readableAgent(null).label).toBe("Navigateur inconnu");
  });
});
