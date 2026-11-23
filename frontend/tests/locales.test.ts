/**
 * Step 33e: the language files (locales/<code>/*.json) are complete and consistent. This is
 * the check a translator runs (`make test`) after adding or correcting a language:
 * - every language has meta.json (its own name) and the same files as French;
 * - the same keys as French (plural forms aside: each language has its own);
 * - the same {{variables}} and the same tags (<code>, <strong>…) as French;
 * - plurals: at least the "_one" and "_other" forms;
 * - welcome lines (splash.json): lists of texts, any length, own special dates.
 * Keys starting with "_" are notes for translators and are not checked.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "locales");
const REFERENCE = "fr";
const PLURAL = /_(zero|one|two|few|many|other)$/;
const FREE = ["splash"]; // lists of any length, own dates

type Json = { [key: string]: unknown };

function languageFolders(): string[] {
  return readdirSync(ROOT)
    .filter((name) => statSync(join(ROOT, name)).isDirectory())
    .sort();
}

function read(language: string, file: string): Json {
  return JSON.parse(readFileSync(join(ROOT, language, file), "utf-8")) as Json;
}

/** { "a.b.c_one": "text" } (lists kept as values). */
function flatten(data: Json, prefix = ""): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith("_")) continue;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(flat, flatten(value as Json, `${prefix}${key}.`));
    } else {
      flat[`${prefix}${key}`] = value;
    }
  }
  return flat;
}

/** Key → union of variables / tags over its plural forms. */
function byBase(flat: Record<string, unknown>, pattern: RegExp) {
  const found = new Map<string, Set<string>>();
  for (const [key, value] of Object.entries(flat)) {
    const base = key.replace(PLURAL, "");
    const set = found.get(base) ?? new Set<string>();
    for (const match of String(value).matchAll(pattern)) set.add(match[1]);
    found.set(base, set);
  }
  return found;
}

const languages = languageFolders();
const files = readdirSync(join(ROOT, REFERENCE)).filter((name) => name.endsWith(".json"));

describe("language files (step 33e)", () => {
  it("French, English, Spanish and German are there, each with its own name", () => {
    expect(languages).toEqual(expect.arrayContaining(["de", "en", "es", "fr"]));
    const names = Object.fromEntries(languages.map((code) => [code, read(code, "meta.json").name]));
    expect(names).toMatchObject({ fr: "Français", en: "English", es: "Español", de: "Deutsch" });
  });

  describe.each(languages.filter((code) => code !== REFERENCE))("%s", (language) => {
    it("has every file of the reference language, all valid JSON", () => {
      for (const file of files) {
        expect(existsSync(join(ROOT, language, file)), `${language}/${file}`).toBe(true);
        expect(() => read(language, file), `${language}/${file}`).not.toThrow();
      }
    });

    it.each(files.filter((file) => !FREE.includes(file.replace(".json", ""))))(
      "%s: same keys, variables and tags as French",
      (file) => {
        const reference = flatten(read(REFERENCE, file));
        const translated = flatten(read(language, file));
        const bases = (flat: Record<string, unknown>) =>
          [...new Set(Object.keys(flat).map((key) => key.replace(PLURAL, "")))].sort();
        expect(bases(translated)).toEqual(bases(reference));
        for (const [key, value] of Object.entries(translated)) {
          expect(typeof value, `${file}: ${key}`).toBe("string");
          expect(String(value).trim(), `${file}: ${key} is empty`).not.toBe("");
        }
        for (const pattern of [/\{\{\s*(\w+)\s*\}\}/g, /<\/?(\w+)>/g]) {
          const expected = byBase(reference, pattern);
          const got = byBase(translated, pattern);
          for (const [base, items] of expected) {
            expect([...(got.get(base) ?? [])].sort(), `${file}: ${base}`).toEqual([...items].sort());
          }
        }
        // Plural keys: at least "one" and "other".
        const plural = Object.keys(reference).filter((key) => PLURAL.test(key));
        for (const base of new Set(plural.map((key) => key.replace(PLURAL, "")))) {
          expect(translated, `${file}: ${base}_one`).toHaveProperty([`${base}_one`]);
          expect(translated, `${file}: ${base}_other`).toHaveProperty([`${base}_other`]);
        }
      },
    );

    it("splash.json: lists of welcome lines using only {{name}}", () => {
      const splash = read(language, "splash.json");
      const lists = flatten(splash);
      expect(Object.keys(lists).some((key) => key.startsWith("slots."))).toBe(true);
      for (const [key, value] of Object.entries(lists)) {
        expect(Array.isArray(value), key).toBe(true);
        for (const line of value as unknown[]) {
          expect(typeof line, key).toBe("string");
          const variables = [...String(line).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
          expect(variables.every((name) => name === "name"), `${key}: ${line}`).toBe(true);
        }
      }
      for (const slot of ["night", "morning", "noon", "afternoon", "evening"]) {
        expect((splash.slots as Json)[slot], slot).toBeInstanceOf(Array);
      }
    });
  });
});
