import { type BrowserContext, expect, type Page, test as base } from "@playwright/test";

/** What the scenarios share: the accounts, the addresses, and the usual gestures.
 * Test-only accounts and passwords (rule 12). */

export const BASE_URL = process.env.E2E_BASE_URL ?? "https://localhost:3100";
export const LLM_URL = process.env.E2E_LLM_URL ?? "http://localhost:9998/v1";
export const MCP_URL = process.env.E2E_MCP_URL ?? "http://localhost:9995";
export const SETUP_CODE = process.env.E2E_SETUP_CODE ?? "recette-e2e-code";
export const ADMIN = { username: "admin", name: "Camille", password: "recette-admin-2026" };
export const ALICE = { username: "alice", name: "Alice", password: "recette-alice-2026" };

export async function logIn(
  page: Page,
  account: { username: string; password: string },
  { expectHome = true } = {},
) {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(account.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  // Logged in only once the home page is shown (else the next address would race the login).
  if (expectHome) await expect(page.getByTestId("splash")).toBeVisible();
}

export async function chooseModel(page: Page, model: string) {
  await page.getByRole("button", { name: /^Modèle : / }).click();
  await page.getByRole("option", { name: new RegExp(`^${model}`) }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^Modèle : ${model} `) })).toBeVisible();
}

export async function send(page: Page, text: string) {
  const field = page.getByRole("textbox", { name: "Message" });
  await field.fill(text);
  // Sending is off until the previous answer is completely done (its title being written).
  await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeEnabled();
  await field.press("Enter");
}

export const answers = (page: Page) => page.getByRole("article", { name: "Réponse de l'assistant" });

/** Changes something with the session of the page, as the page itself would. */
export function change(page: Page, method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, data?: unknown) {
  return page.request.fetch(`/api${path}`, { method, data, headers: { Origin: BASE_URL } });
}

/** Every scenario also checks that the browser only asks Llamatch for things (step 71). */
export const test = base.extend<{ nothingElsewhere: void }>({
  nothingElsewhere: [
    async ({ context, browser }, use) => {
      const elsewhere: string[] = [];
      const watch = (watched: BrowserContext) =>
        watched.on("request", (request) => {
          const url = request.url();
          if (!url.startsWith(`${BASE_URL}/`) && !/^(data|blob|file|about):/.test(url)) elsewhere.push(url);
        });
      watch(context);
      const open = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const opened = await open(options);
        watch(opened);
        return opened;
      };
      await use();
      browser.newContext = open;
      expect(elsewhere, "requêtes du navigateur hors de Llamatch").toEqual([]);
    },
    { auto: true },
  ],
});
