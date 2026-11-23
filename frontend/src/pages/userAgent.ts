import i18n from "../i18n/index.ts";

/** A readable name for a browser's user-agent string (Mon compte > Sessions ouvertes):
 * « Chrome sur Linux », « Safari sur iPhone »… No library: the few common cases, in the order
 * that matters (Edge and Opera also say « Chrome », Chrome also says « Safari »). */
export type ReadableAgent = { label: string; mobile: boolean };

const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/Vivaldi\//, "Vivaldi"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\/|Chromium\//, "Chrome"],
  [/Safari\//, "Safari"],
  [/^curl\//, "curl"],
];

const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Windows/, "Windows"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

export function readableAgent(userAgent: string | null): ReadableAgent {
  if (!userAgent) return { label: i18n.t("account:sessions.unknown_browser"), mobile: false };
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
  const mobile = /Mobi|iPhone/.test(userAgent);
  if (browser && system) return { label: i18n.t("account:sessions.browser_on", { browser, system }), mobile };
  if (browser) return { label: browser, mobile };
  if (system) return { label: i18n.t("account:sessions.browser_generic", { system }), mobile };
  return { label: userAgent, mobile: false };
}
