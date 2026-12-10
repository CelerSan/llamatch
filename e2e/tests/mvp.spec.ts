import { type Browser, expect, type Page, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * MVP acceptance (step 32): a brand new installation, used like a first time, in a real
 * browser. The scenarios run in order and share the installation (see playwright.config.ts).
 * Test-only accounts and passwords (rule 12).
 */

const LLM_URL = process.env.E2E_LLM_URL ?? "http://localhost:9998/v1";
const MCP_URL = process.env.E2E_MCP_URL ?? "http://localhost:9995";
const SETUP_CODE = process.env.E2E_SETUP_CODE ?? "recette-e2e-code";
const ADMIN = { username: "admin", name: "Camille", password: "recette-admin-2026" };
const ALICE = { username: "alice", name: "Alice", password: "recette-alice-2026" };

test.describe.configure({ mode: "serial" });

async function logIn(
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

async function chooseModel(page: Page, model: string) {
  await page.getByRole("button", { name: /^Modèle : / }).click();
  await page.getByRole("option", { name: new RegExp(`^${model}`) }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^Modèle : ${model} `) })).toBeVisible();
}

async function send(page: Page, text: string) {
  const field = page.getByRole("textbox", { name: "Message" });
  await field.fill(text);
  await field.press("Enter");
}

const answers = (page: Page) => page.getByRole("article", { name: "Réponse de l'assistant" });

let adminConversationUrl = "";
let alicePassword = "";

test("premier lancement : création du compte administrateur", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("heading", { name: "Créer le compte administrateur" })).toBeVisible();
  await page.getByLabel("Code d'installation").fill(SETUP_CODE);
  await page.getByLabel("Identifiant").fill(ADMIN.username);
  await page.getByLabel("Nom affiché").fill(ADMIN.name);
  await page.getByLabel("Mot de passe", { exact: true }).fill(ADMIN.password);
  await page.getByLabel("Confirmation du mot de passe").fill(ADMIN.password);
  await page.getByRole("button", { name: /Créer/ }).click();
  await expect(page.getByTestId("splash")).toBeVisible();
  await expect(page.getByRole("link", { name: "Administration" })).toBeVisible();
});

test("connexion et déconnexion, en HTTPS avec un cookie sécurisé", async ({ page, context }) => {
  await logIn(page, ADMIN);
  expect(new URL(page.url()).protocol).toBe("https:");
  const session = (await context.cookies()).find((c) => c.name === "llamatch_session");
  expect(session).toMatchObject({ secure: true, httpOnly: true, sameSite: "Strict" });
  await page.getByRole("button", { name: new RegExp(ADMIN.name) }).last().click();
  await page.getByRole("menuitem", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("heading", { name: "Connexion à Llamatch" })).toBeVisible();
  // A wrong password is refused, in French.
  await page.getByLabel("Identifiant").fill(ADMIN.username);
  await page.getByLabel("Mot de passe", { exact: true }).fill("mauvais-mot-de-passe");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("alert")).toContainText(/incorrect/i);
  await logIn(page, ADMIN);
});

test("ajout d'un fournisseur (le faux LLM) et test de connexion", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/admin/providers");
  await page.getByRole("button", { name: "Ajouter un fournisseur" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Ajouter un fournisseur" });
  await dialog.getByRole("button", { name: /Compatible OpenAI/ }).click();
  const form = page.getByRole("dialog", { name: "Ajouter : Compatible OpenAI" });
  await form.getByLabel("Nom").fill("Faux LLM");
  await form.getByLabel("Adresse de l'API").fill(LLM_URL);
  await form.getByRole("button", { name: "Ajouter et tester" }).click();
  const card = page.getByRole("article", { name: "Faux LLM" });
  await expect(card.getByRole("status")).toContainText("Connecté · 5 modèles");
  await expect(card.getByText("fake-echo")).toBeVisible();
});

test("création d'un utilisateur par l'administrateur", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/admin/users");
  await page.getByLabel("Identifiant").fill(ALICE.username);
  await page.getByLabel("Nom affiché").fill(ALICE.name);
  await page.getByRole("button", { name: "Créer le compte" }).click();
  const temporary = page.getByTestId("temporary-password");
  await expect(temporary).toBeVisible();
  alicePassword = (await temporary.textContent())?.trim() ?? "";
  expect(alicePassword.length).toBeGreaterThanOrEqual(10);
  await page.getByRole("button", { name: "J'ai noté le mot de passe" }).click();
  await expect(page.getByRole("row", { name: new RegExp(`${ALICE.name} @${ALICE.username}`) })).toBeVisible();
});

test("conversation en streaming, avec un titre automatique", async ({ page }) => {
  await logIn(page, ADMIN);
  await chooseModel(page, "fake-echo");
  await send(page, "Bonjour le lama");
  await expect(page).toHaveURL(/\/c\/[A-Za-z0-9]{12}$/); // public id (step 33a)
  await expect(answers(page).last()).toContainText("Écho : Bonjour le lama");
  adminConversationUrl = new URL(page.url()).pathname;
  // The title written by the (fake) model appears in the sidebar.
  const list = page.getByRole("navigation", { name: "Conversations" });
  await expect(list.getByRole("link", { name: "Bonjour le lama" })).toBeVisible();
});

test("arrêt d'une réponse en cours", async ({ page }) => {
  await logIn(page, ADMIN);
  await chooseModel(page, "fake-slow");
  await send(page, "Une longue réponse, s'il te plaît");
  await expect(answers(page).last()).toContainText("morceau 2");
  await page.getByRole("button", { name: "Arrêter la réponse" }).click();
  await expect(answers(page).last().getByText("Réponse interrompue")).toBeVisible();
  await expect(page.getByRole("button", { name: "Envoyer" })).toBeVisible();
});

test("réflexion repliable, puis changement de modèle en cours de conversation", async ({ page }) => {
  await logIn(page, ADMIN);
  await chooseModel(page, "fake-thinker");
  await send(page, "Pourquoi le ciel est bleu ?");
  const answer = answers(page).last();
  const reasoning = answer.getByRole("button", { name: /^Réflexion/ });
  await expect(reasoning).toBeVisible();
  await expect(answer).not.toContainText("Réponse en cours");
  const before = await reasoning.getAttribute("aria-expanded");
  await reasoning.click();
  await expect(reasoning).toHaveAttribute("aria-expanded", before === "true" ? "false" : "true");

  await chooseModel(page, "fake-echo");
  await send(page, "Et maintenant ?");
  await expect(answers(page).last()).toContainText("Écho : Et maintenant ?");
  await expect(answers(page).last()).toContainText("fake-echo");
  await expect(answers(page).first()).toContainText("fake-thinker");
});

test("régénération, édition d'une question, arbre de la conversation", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto(adminConversationUrl);
  await expect(answers(page).last()).toContainText("Écho : Bonjour le lama");
  await chooseModel(page, "fake-echo");

  // Regenerate: a second variant of the answer.
  await answers(page).last().getByRole("button", { name: "Régénérer" }).click();
  const variants = answers(page).last().getByRole("group", { name: "Variantes" });
  await expect(variants).toContainText("2/2");

  // Edit the question: a new branch with its own answer.
  const question = page.locator("[data-role=user-message]").first();
  await question.getByRole("button", { name: "Modifier" }).click();
  await page.getByRole("textbox", { name: "Modifier le message" }).fill("Bonsoir le lama");
  await page.getByRole("button", { name: "Envoyer", exact: true }).first().click();
  await expect(answers(page).last()).toContainText("Écho : Bonsoir le lama");
  await expect(page.locator("[data-role=user-message]").first().getByRole("group", { name: "Variantes" })).toContainText("2/2");

  // The tree shows both questions.
  await page.getByRole("button", { name: "Afficher l'arbre" }).click();
  const tree = page.getByRole("complementary", { name: "Arbre de la conversation" });
  await expect(tree.getByRole("button", { name: "Question : Bonjour le lama" })).toBeVisible();
  await expect(tree.getByRole("button", { name: "Question : Bonsoir le lama" })).toBeVisible();
  await tree.getByRole("button", { name: "Question : Bonjour le lama" }).click();
  await expect(page.locator("[data-role=user-message]").first()).toContainText("Bonjour le lama");
});

test("export JSON de la conversation", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto(adminConversationUrl);
  const list = page.getByRole("navigation", { name: "Conversations" });
  await list.getByRole("button", { name: "Actions pour « Bonjour le lama »" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Exporter en JSON" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^llamatch-bonjour-le-lama.*\.json$/);
  const exported = JSON.parse(await readFile((await download.path())!, "utf-8"));
  expect(exported.llamatch_export_version).toBe(3); // export format version (3 since step 33)
  expect(exported.conversation.title).toBe("Bonjour le lama");
  // Every branch: 2 questions, 3 answers (one regenerated).
  const roles = exported.messages.map((m: { role: string }) => m.role);
  expect(roles.filter((r: string) => r === "user")).toHaveLength(2);
  expect(roles.filter((r: string) => r === "assistant")).toHaveLength(3);
  expect(JSON.stringify(exported)).not.toContain(ADMIN.password);
});

test("thème sombre, gardé avec le compte", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/account");
  // The radio buttons are hidden behind their cards: click the card, as a person would.
  await page.locator("label", { hasText: "Sombre" }).click();
  await expect(page.getByRole("radio", { name: /Sombre/ })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator("label", { hasText: "Système" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
});

async function aliceFirstLogin(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, { username: ALICE.username, password: alicePassword }, { expectHome: false });
  await expect(page.getByRole("heading", { name: "Choisis ton mot de passe" })).toBeVisible();
  await page.getByLabel("Mot de passe temporaire").fill(alicePassword);
  await page.getByLabel(/^Nouveau mot de passe/).fill(ALICE.password);
  await page.getByLabel(/^Confirmation/).fill(ALICE.password);
  await page.getByRole("button", { name: /Enregistrer|Valider|Continuer/ }).first().click();
  await expect(page.getByTestId("splash")).toBeVisible();
  return { context, page };
}

test("isolation de deux utilisateurs dans deux navigateurs", async ({ browser, page }) => {
  // Alice, in her own browser: first login with the temporary password, then her own chat.
  const alice = await aliceFirstLogin(browser);
  await expect(alice.page.getByRole("link", { name: "Administration" })).toHaveCount(0);
  await chooseModel(alice.page, "fake-echo");
  await send(alice.page, "Secret d'Alice");
  await expect(answers(alice.page).last()).toContainText("Écho : Secret d'Alice");
  const aliceUrl = new URL(alice.page.url()).pathname;
  const aliceList = alice.page.getByRole("navigation", { name: "Conversations" });
  await expect(aliceList.getByRole("link")).toHaveCount(1);
  // The administrator's conversation does not exist for her.
  await alice.page.goto(adminConversationUrl);
  await expect(alice.page.getByText(/introuvable/i).first()).toBeVisible();
  await expect(alice.page.getByText("Bonjour le lama")).toHaveCount(0);

  // The administrator, in another browser, does not see Alice's conversation either.
  await logIn(page, ADMIN);
  const list = page.getByRole("navigation", { name: "Conversations" });
  await expect(list.getByRole("link", { name: "Bonjour le lama" })).toBeVisible();
  await expect(list.getByRole("link", { name: /Secret d'Alice/ })).toHaveCount(0);
  await page.goto(aliceUrl);
  await expect(page.getByText(/introuvable/i).first()).toBeVisible();
  await alice.context.close();
});

test("outil sur confirmation : autoriser, puis refuser (étape 32b)", async ({ page }) => {
  await logIn(page, ADMIN);
  // The administrator turns the tools on for fake-tools (off by default).
  await page.goto("/admin/models");
  await page.getByRole("button", { name: /^fake-tools/ }).click();
  const sheet = page.getByRole("complementary", { name: "Fiche de fake-tools" });
  await sheet.getByRole("switch", { name: "Outils (appels de fonctions)" }).click();
  await sheet.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Réglages de fake-tools enregistrés").first()).toBeVisible();

  await page.goto("/");
  await chooseModel(page, "fake-tools");
  // Allowed: the calculator runs, the answer uses its result.
  await send(page, "Combien font 1234 * 5678 ?");
  const first = answers(page).last();
  await expect(first.getByRole("button", { name: /^Outil calculator autorisation demandée/ })).toBeVisible();
  await expect(first).not.toContainText("7006652"); // nothing runs before the decision
  await first.getByRole("button", { name: "Autoriser", exact: true }).click();
  await expect(first).toContainText("1234 * 5678 = 7006652");
  await expect(first.getByRole("button", { name: /^Outil calculator réussi/ })).toBeVisible();

  // Refused: the tool does not run and the model is told so. (Typed while the previous answer
  // ends: the text waits in the field until it can be sent — it is never lost.)
  const field = page.getByRole("textbox", { name: "Message" });
  await field.fill("Et 2 + 2 ?");
  await expect(page.getByRole("button", { name: "Envoyer" })).toBeEnabled();
  await field.press("Enter");
  const second = answers(page).last();
  await expect(second.getByRole("button", { name: /^Outil calculator autorisation demandée/ })).toBeVisible();
  await second.getByRole("button", { name: "Refuser" }).click();
  await expect(second).toContainText("Refusé par l'utilisateur");
  await expect(second.getByRole("button", { name: /^Outil calculator refusé/ })).toBeVisible();
  await expect(second).not.toContainText("2 + 2 = 4");
});

test("outil MCP : serveur ajouté, détecté, puis utilisé dans le chat (étape 32c)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/admin/mcp");
  await page.getByRole("button", { name: "Ajouter" }).click();
  const form = page.getByRole("form", { name: "Nouveau serveur MCP" });
  await form.getByLabel("Nom").fill("test");
  await form.getByLabel("Adresse").fill(MCP_URL); // base address only: detection finds /mcp
  await form.getByRole("button", { name: "Enregistrer" }).click();
  const card = page.getByRole("region", { name: "Serveur test" });
  await card.getByRole("button", { name: "Tester" }).click();
  await expect(card.getByRole("status")).toContainText("Connecté : Streamable HTTP sur /mcp, 5 outils.");
  await expect(card.getByText("echo", { exact: true })).toBeVisible();

  // In a new conversation (fake-tools already has its tools on): the MCP tools attributed to
  // the model are offered by default, then the call.
  await page.goto("/");
  await chooseModel(page, "fake-tools");
  // The « Outils MCP » switch is in the « Outils » panel of the composer (redesign).
  await page.getByRole("button", { name: "Outils", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Outils MCP" })).toBeChecked(); // on by default (32d)
  await page.keyboard.press("Escape");
  await send(page, '#outil mcp_test_echo {"text": "bonjour"}');
  const answer = answers(page).last();
  await expect(answer.getByRole("button", { name: /^Outil mcp_test_echo autorisation demandée/ })).toBeVisible();
  await answer.getByRole("button", { name: "Autoriser", exact: true }).click();
  await expect(answer).toContainText("écho MCP : bonjour");
  await expect(answer.getByRole("button", { name: /^Outil mcp_test_echo réussi/ })).toBeVisible();
});

test("artefacts : panneau, iframe isolée, SVG nettoyé (étape 35)", async ({ page }) => {
  // Every request the page makes: none may go to the internet.
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!new URL(request.url()).hostname.match(/^(localhost|127\.0\.0\.1)$/)) outside.push(request.url());
  });
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");

  // A page with a script: it runs in its frame (the counter counts).
  await send(page, "crée une page");
  await page.getByRole("button", { name: "Ouvrir Page de bienvenue" }).click();
  const panel = page.getByRole("complementary", { name: "Artefact : Page de bienvenue" });
  const frame = panel.getByTitle("Aperçu : Page de bienvenue");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  const bonjour = page.frameLocator('iframe[title="Aperçu : Page de bienvenue"]');
  await bonjour.getByRole("button", { name: "Clics : 0" }).click();
  await expect(bonjour.getByRole("button", { name: "Clics : 1" })).toBeVisible();
  // Its code, coloured, beside.
  await panel.getByRole("radio", { name: "Code" }).click();
  await expect(panel.locator("pre")).toContainText("<h1>Bonjour</h1>");
  await panel.getByRole("button", { name: "Fermer l\u2019artefact" }).click();

  // A page that tries to get out of its frame: every attempt is blocked.
  await send(page, "#piege");
  const card = page.getByRole("group", { name: "Artefact : Piège" });
  await card.getByRole("button", { name: "Afficher ici" }).click();
  const trap = page.frameLocator('iframe[title="Aperçu : Piège"]').locator("#resultats");
  for (const attempt of ["parent.document", "localStorage", "cookies", "fetch Llamatch", "fetch internet"])
    await expect(trap).toContainText(`${attempt} : bloqué`);
  await expect(trap).not.toContainText("LU");
  await expect(trap).not.toContainText("PASSÉ");

  // An image with a script and an event handler: drawn, without them.
  const messages: unknown[] = [];
  await page.exposeFunction("recordMessage", (data: unknown) => messages.push(data));
  await page.evaluate(() =>
    window.addEventListener("message", (e) => {
      if (typeof e.data === "string") (window as unknown as { recordMessage(d: unknown): void }).recordMessage(e.data);
    }),
  );
  await send(page, "#svg");
  await page.getByRole("button", { name: "Ouvrir Logo" }).click();
  const logo = page.frameLocator('iframe[title="Aperçu : Logo"]');
  await expect(logo.locator("svg circle")).toHaveCount(1);
  await expect(logo.locator("svg script")).toHaveCount(0);
  await expect(logo.locator("[onload]")).toHaveCount(0);
  expect(messages).toEqual([]);

  expect(outside).toEqual([]);
});

test("diagrammes, graphiques et tableaux, sans internet (étape 36)", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!new URL(request.url()).hostname.match(/^(localhost|127\.0\.0\.1)$/)) outside.push(request.url());
  });
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");

  async function open(keyword: string, title: string) {
    await send(page, keyword);
    await page.getByRole("button", { name: `Ouvrir ${title}` }).click();
    const panel = page.getByRole("complementary", { name: `Artefact : ${title}` });
    await expect(panel).toBeVisible();
    return { panel, frame: page.frameLocator(`iframe[title="Aperçu : ${title}"]`) };
  }

  // Mermaid: a drawn diagram (SVG with its boxes), in Llamatch's font.
  const flow = await open("#mermaid", "Parcours d'une commande");
  await expect(flow.frame.locator("#view svg")).toBeVisible();
  await expect(flow.frame.locator("#view svg")).toContainText("Cuisine");
  await expect(flow.frame.locator("#artifact-error")).toBeHidden();

  // Chart.js: a canvas actually painted.
  const chart = await open("#chart", "Ventes du trimestre");
  const canvas = chart.frame.locator("#view canvas");
  await expect(canvas).toBeVisible();
  await expect
    .poll(() =>
      canvas.evaluate((c: HTMLCanvasElement) => {
        const data = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        let painted = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++;
        return painted;
      }),
    )
    .toBeGreaterThan(1000);

  // Vega-Lite: an SVG with one point per dish.
  const vega = await open("#vega", "Prix et ventes");
  await expect(vega.frame.locator("#view svg")).toBeVisible();
  await expect(vega.frame.locator("#view svg g.mark-symbol.role-mark path")).toHaveCount(3);

  // An invalid diagram: a readable message instead of the drawing.
  const broken = await open("#mermaid-casse", "Diagramme cassé");
  await expect(broken.frame.locator("#artifact-error")).toBeVisible();
  await expect(broken.frame.locator("#artifact-error")).toContainText("Le diagramme est invalide");

  // A table: sortable by its headings (drawn by Llamatch, not in a frame).
  await send(page, "#table");
  await page.getByRole("button", { name: "Ouvrir Carte et prix" }).click();
  const table = page.getByRole("complementary", { name: "Artefact : Carte et prix" }).getByRole("table");
  await table.getByRole("button", { name: "Trier par « Prix (FCFA) »" }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("Garba");
  await table.getByRole("button", { name: "Trier par « Prix (FCFA) »" }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("Poulet kedjenou");

  // The theme reaches the drawings.
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await page.getByRole("button", { name: "Ouvrir Parcours d'une commande" }).click();
  await expect(page.frameLocator(`iframe[title="Aperçu : Parcours d'une commande"]`).locator("html")).toHaveAttribute(
    "data-mode",
    "dark",
  );
  await page.evaluate(() => delete document.documentElement.dataset.theme);

  expect(outside).toEqual([]);
});

test("visuels dans la réponse : schéma, widget et question envoyée d'un clic (étape 36a)", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!new URL(request.url()).hostname.match(/^(localhost|127\.0\.0\.1)$/)) outside.push(request.url());
  });
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");

  // A diagram drawn in the answer, between its text.
  await send(page, "#visuel");
  const diagram = page.getByRole("figure", { name: "Visuel : cycle de l eau" });
  await expect(diagram).toBeVisible();
  const drawing = page.frameLocator('iframe[title="Aperçu : cycle de l eau"]');
  await expect(drawing.locator("svg")).toContainText("Évaporation");
  await expect(page.getByText("Le soleil fournit l'énergie de tout le cycle.")).toBeVisible();

  // A widget: the sliders change the result.
  await send(page, "#widget");
  const widget = page.frameLocator('iframe[title="Aperçu : recette du jour"]');
  await expect(widget.locator("#recette")).toHaveText("100000 FCFA");
  await widget.locator("#prix").fill("5000");
  await expect(widget.locator("#recette")).toHaveText("250000 FCFA");

  // « En savoir plus »: the question is sent as the user's, once per click.
  const before = await page.getByText("Comment augmenter la recette de mon restaurant ?").count();
  await widget.getByRole("button", { name: "En savoir plus" }).click();
  await expect(page.getByText("Comment augmenter la recette de mon restaurant ?")).toHaveCount(before + 1);
  await expect(page.getByText(/fake-artifact : écris « crée »/).last()).toBeVisible();

  // A script sending questions by itself (no click) sends nothing.
  const messages = await page.locator("article").count();
  await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Aperçu : recette du jour"]');
    const spam = "<script>setInterval(() => parent.postMessage({ type: 'artifact:prompt', text: 'Spam' }, '*'), 200)</script>";
    frame?.contentWindow?.postMessage({ type: "artifact:render", html: spam }, "*");
  });
  await page.waitForTimeout(1000);
  await expect(page.getByText("Spam")).toHaveCount(0);
  expect(await page.locator("article").count()).toBe(messages);

  expect(outside).toEqual([]);
});

test("artefact invalide corrigé automatiquement, une seule fois (étape 36b)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");

  // A valid diagram: checked by the browser, nothing to correct.
  await send(page, "#mermaid");
  await expect(page.getByRole("button", { name: "Ouvrir Parcours d'une commande" })).toHaveCount(1);
  await expect(page.getByText(/Correction automatique/)).toHaveCount(0);

  // Invalid JSON (checked by the server): corrected, version 2 drawn.
  await send(page, "#casse-json");
  await expect(page.getByText(/Correction automatique de « Ventes à corriger » : le JSON est invalide/)).toBeVisible();
  const cards = page.getByRole("button", { name: "Ouvrir Ventes à corriger" });
  await expect(cards).toHaveCount(2);
  await cards.last().click();
  const panel = page.getByRole("complementary", { name: "Artefact : Ventes à corriger" });
  await expect(panel.getByRole("combobox", { name: "Version affichée" })).toHaveValue("2");
  await expect(page.frameLocator('iframe[title="Aperçu : Ventes à corriger"]').locator("#view canvas")).toBeVisible();

  // Invalid Mermaid (checked by Mermaid's parser in the browser): corrected too.
  await send(page, "#casse-mermaid");
  await expect(page.getByText(/Correction automatique de « Flux à corriger »/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("button", { name: "Ouvrir Flux à corriger" })).toHaveCount(2);

  // Switched off: the error stays, said under the card.
  await page.getByRole("button", { name: "Outils" }).click();
  await page.getByRole("switch", { name: "Corriger automatiquement" }).click();
  await page.keyboard.press("Escape");
  await send(page, "#casse-json-toujours");
  await expect(page.getByRole("button", { name: "Ouvrir Graphique toujours cassé" })).toHaveCount(1);
  await expect(page.getByText(/Problème : le JSON est invalide/)).toBeVisible();
});

test("composants React et mini-applications (étape 37)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");

  // A React counter: compiled, drawn with its icon and Tailwind's classes, and interactive.
  await send(page, "#react");
  await page.getByRole("button", { name: "Ouvrir Compteur" }).click();
  const counter = page.frameLocator('iframe[title="Aperçu : Compteur"]');
  await expect(counter.locator("#valeur")).toHaveText("0");
  await expect(counter.locator("button svg")).toBeVisible(); // lucide-react
  await expect(counter.locator("#valeur")).toHaveCSS("font-size", "48px"); // text-5xl (Tailwind)
  await counter.getByRole("button", { name: "Ajouter" }).click();
  await counter.getByRole("button", { name: "Ajouter" }).click();
  await expect(counter.locator("#valeur")).toHaveText("2");

  // An error while running: said under the preview.
  await send(page, "#react-erreur");
  await page.getByRole("button", { name: "Ouvrir Carte qui plante" }).click();
  await expect(page.getByText(/L'aperçu signale une erreur : Erreur pendant l'exécution : .*null/)).toBeVisible();

  // JSX that does not compile: found by the browser, corrected once; the first version says why.
  await send(page, "#react-casse");
  await expect(page.getByText(/Correction automatique de « Compteur à corriger »/)).toBeVisible({ timeout: 15000 });
  const cards = page.getByRole("button", { name: "Ouvrir Compteur à corriger" });
  await expect(cards).toHaveCount(2);
  await cards.first().click();
  const broken = page.frameLocator('iframe[title="Aperçu : Compteur à corriger"]');
  await expect(broken.getByRole("alert")).toContainText("Le composant est invalide");
  await cards.last().click();
  await expect(broken.locator("#valeur")).toHaveText("0");

  // A mini-application of three files, put back together.
  await send(page, "#miniapp");
  await page.getByRole("button", { name: "Ouvrir Tâches du service" }).click();
  const app = page.frameLocator('iframe[title="Aperçu : Tâches du service"]');
  await app.getByLabel("Nouvelle tâche").fill("Préparer le garba");
  await app.getByRole("button", { name: "Ajouter" }).click();
  await expect(app.getByRole("listitem")).toHaveText("Préparer le garba");
  // Enter works too; the form is only announced to the page, never sent anywhere.
  await app.getByLabel("Nouvelle tâche").fill("Servir l'alloco");
  await app.getByLabel("Nouvelle tâche").press("Enter");
  await expect(app.getByRole("listitem")).toHaveText(["Préparer le garba", "Servir l'alloco"]);
  await expect(app.getByRole("heading", { name: "Tâches du service" })).toHaveCSS("font-size", "20px");
});

test("modifier un artefact soi-même ou par le modèle (étape 38)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");
  await send(page, "crée une page");
  await page.getByRole("button", { name: "Ouvrir Page de bienvenue" }).click();
  const panel = page.getByRole("complementary", { name: "Artefact : Page de bienvenue" });
  const preview = page.frameLocator('iframe[title="Aperçu : Page de bienvenue"]');

  // By hand: the editor, then « Enregistrer » makes version 2 (yours), shown at once.
  await panel.getByRole("radio", { name: "Code" }).click();
  await panel.getByRole("button", { name: "Modifier" }).click();
  const editor = panel.getByLabel("Code de « Page de bienvenue »");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("<h1>Ma page</h1>\n<p>Écrite à la main.</p>");
  await panel.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Version 2 enregistrée").first()).toBeVisible();
  await expect(panel.getByRole("combobox", { name: "Version affichée" })).toHaveValue("2");
  await expect(preview.getByRole("heading", { name: "Ma page" })).toBeVisible();

  // The differences with version 1.
  await panel.getByRole("radio", { name: "Différences" }).click();
  await expect(panel.locator('[data-diff="added"]', { hasText: "<h1>Ma page</h1>" })).toBeVisible();
  await expect(panel.locator('[data-diff="removed"]').first()).toBeVisible();

  // By the model: « Demander une modification » names it; a targeted change makes version 3.
  await panel.getByRole("button", { name: "Demander une modification" }).click();
  const field = page.getByRole("textbox", { name: "Message" });
  await expect(field).toHaveValue(/^@art_[a-z0-9]+ $/);
  await field.press("End");
  await field.pressSequentially("#cible");
  await field.press("Enter");
  await expect(page.getByText("Je change seulement le titre.")).toBeVisible();
  await expect(panel.getByRole("combobox", { name: "Version affichée" })).toHaveValue("3");
  await panel.getByRole("radio", { name: "Aperçu" }).click();
  await expect(preview.getByRole("heading", { name: "Ma page — modifié" })).toBeVisible();
  await expect(preview.getByText("Écrite à la main.")).toBeVisible(); // the rest is unchanged

  // A change that does not apply is sent back once, then applied.
  await send(page, "#cible-ratee");
  await expect(page.getByText(/Correction automatique de « Page de bienvenue » : le texte à remplacer n°1/)).toBeVisible();
  await expect(panel.getByRole("combobox", { name: "Version affichée" })).toHaveValue("4");
});


/** The files of a ZIP archive stored without compression (what Llamatch writes, step 39). */
function storedZip(bytes: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    expect(bytes.readUInt16LE(at + 8)).toBe(0); // stored
    const size = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const extra = bytes.readUInt16LE(at + 28);
    const name = bytes.subarray(at + 30, at + 30 + nameLength).toString("utf8");
    const start = at + 30 + nameLength + extra;
    files[name] = bytes.subarray(start, start + size).toString("utf8");
    at = start + size;
  }
  return files;
}

async function downloadFrom(page: Page, panelName: string, format: RegExp) {
  const panel = page.getByRole("complementary", { name: panelName });
  await panel.getByRole("button", { name: "Télécharger" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: format }).click(),
  ]);
  return download;
}

test("télécharger un artefact : image, page autonome, archive (étape 39)", async ({ page, browser }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");

  // A chart as a PNG image: twice its size, not empty.
  await send(page, "#chart");
  await page.getByRole("button", { name: "Ouvrir Ventes du trimestre" }).click();
  const png = await downloadFrom(page, "Artefact : Ventes du trimestre", /Image PNG/);
  expect(png.suggestedFilename()).toBe("ventes-du-trimestre-v1.png");
  const image = await readFile(await png.path());
  expect(image.subarray(1, 4).toString()).toBe("PNG");
  const [width, height] = [image.readUInt32BE(16), image.readUInt32BE(20)];
  expect(height).toBe(2 * (400 - 2 * 16)); // the chart box (400 px less its padding), twice
  expect(width).toBeGreaterThan(1000);
  const viewer = await browser.newPage();
  const colours = await viewer.evaluate(async (source) => {
    const img = new Image();
    img.src = source;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(img, 0, 0);
    const data = context.getImageData(0, 0, img.width, img.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return seen.size;
  }, `data:image/png;base64,${image.toString("base64")}`);
  expect(colours).toBeGreaterThan(5); // bars, axes, labels: not a blank picture

  // The same chart as SVG, and a diagram as PNG (its labels drawn as SVG text).
  const svg = await downloadFrom(page, "Artefact : Ventes du trimestre", /Image SVG/);
  expect((await readFile(await svg.path(), "utf8")).startsWith("<svg")).toBe(true);
  await send(page, "#mermaid");
  await page.getByRole("button", { name: "Ouvrir Parcours d'une commande" }).click();
  const diagram = await downloadFrom(page, "Artefact : Parcours d'une commande", /Image PNG/);
  expect((await readFile(await diagram.path())).readUInt32BE(16)).toBeGreaterThan(100);

  // A React component as a page that works on its own: nothing from elsewhere, no error.
  await send(page, "#react");
  await page.getByRole("button", { name: "Ouvrir Compteur" }).click();
  const html = await downloadFrom(page, "Artefact : Compteur", /Page HTML autonome/);
  expect(html.suggestedFilename()).toBe("compteur-v1.html");
  const text = await readFile(await html.path(), "utf8");
  expect(text).not.toMatch(/\b(?:src|href)\s*=\s*["']?(?:https?:|\/\/)/i);
  expect(text).toContain("<title>Compteur</title>");
  const offline = await browser.newPage();
  const outside: string[] = [];
  const errors: string[] = [];
  offline.on("request", (request) => {
    if (!/^(?:file|data|blob):/.test(request.url())) outside.push(request.url());
  });
  offline.on("pageerror", (error) => errors.push(error.message));
  offline.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  // Saved under its own name: the browser reads a file by its extension.
  const saved = join(tmpdir(), `llamatch-${Date.now()}-${html.suggestedFilename()}`);
  await html.saveAs(saved);
  await offline.goto(`file://${saved}`);
  await expect(offline.locator("#valeur")).toHaveText("0");
  await offline.getByRole("button", { name: "Ajouter" }).click();
  await expect(offline.locator("#valeur")).toHaveText("1");
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);

  // A mini-application as a ZIP of its files, and its source file.
  await send(page, "#miniapp");
  await page.getByRole("button", { name: "Ouvrir Tâches du service" }).click();
  const zip = await downloadFrom(page, "Artefact : Tâches du service", /Archive ZIP/);
  const files = storedZip(await readFile(await zip.path()));
  expect(Object.keys(files).sort()).toEqual(["app.js", "index.html", "style.css"]);
  expect(files["index.html"]).toContain("<!DOCTYPE html>");
  const source = await downloadFrom(page, "Artefact : Tâches du service", /Fichier source \(\.json\)/);
  expect(source.suggestedFilename()).toBe("taches-du-service-v1.json");
});

test("une page à fond clair reste lisible en thème sombre (après l'étape 39a)", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");
  await send(page, "#page-claire");
  await page.getByRole("button", { name: "Ouvrir Page claire" }).click();
  const frame = page.frameLocator('iframe[title="Aperçu : Page claire"]').first();
  const option = frame.getByRole("button", { name: "Yamoussoukro" });
  await expect(option).toBeVisible();
  // Llamatch's light text of the dark theme is not inherited by the white page: dark text.
  const colour = await option.evaluate((b) => getComputedStyle(b).color);
  const [r, g, bl] = colour.match(/\d+/g)!.map(Number);
  expect(0.2126 * r + 0.7152 * g + 0.0722 * bl).toBeLessThan(100);
});

test("cartes structurées : quiz, recette, graphique (étape 39a)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");

  // A quiz: one question at a time, then the score.
  await send(page, "#quiz");
  const quiz = page.getByRole("region", { name: "Quiz : Capitales d'Afrique de l'Ouest" });
  await expect(quiz.getByText("Question 1 sur 3")).toBeVisible();
  await quiz.getByRole("button", { name: "Yamoussoukro" }).click();
  await expect(quiz.getByText("Bonne réponse !")).toBeVisible();
  await quiz.getByRole("button", { name: "Question suivante" }).click();
  await quiz.getByRole("button", { name: "Saint-Louis" }).click();
  await quiz.getByRole("button", { name: "Question suivante" }).click();
  await quiz.getByRole("button", { name: "Accra" }).click();
  await quiz.getByRole("button", { name: "Voir le score" }).click();
  await expect(quiz.getByText("Score : 2 / 3")).toBeVisible();

  // A recipe for 6 instead of 4: the quantities follow.
  await send(page, "#recette");
  const recipe = page.getByRole("region", { name: "Recette : Alloco" });
  await expect(recipe.getByText("500 ml")).toBeVisible();
  await recipe.getByRole("button", { name: "Une portion de plus" }).click();
  await recipe.getByRole("button", { name: "Une portion de plus" }).click();
  await expect(recipe.getByText("6 portions")).toBeVisible();
  await expect(recipe.getByText("750 ml")).toBeVisible();
  await recipe.getByRole("button", { name: "Minuteur 8 min" }).click();
  await expect(recipe.getByRole("timer")).toBeVisible();

  // A chart drawn with the local Chart.js.
  await send(page, "#graphique");
  const chart = page.getByRole("region", { name: "Graphique : Ventes du semestre" });
  const canvas = chart.getByRole("img", { name: "Graphique : Ventes du semestre" });
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width)).toBeGreaterThan(0);

  // After a reload, the cards are still there (kept with the message).
  await page.reload();
  await expect(page.getByRole("region", { name: "Recette : Alloco" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Quiz : Capitales d'Afrique de l'Ouest" })).toBeVisible();
});

test.describe("in English (step 33e)", () => {
  // A browser in English, Llamatch set to « automatic » (the default): everything in English,
  // messages of the server included.
  test.use({ locale: "en-US" });

  test("login page, error message and home page follow the browser", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Log in to Llamatch" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.getByLabel("Username").fill(ADMIN.username);
    await page.getByLabel("Password", { exact: true }).fill("wrong-password");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Wrong username or password.");
    await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByTestId("splash")).toBeVisible();
    await expect(page.getByRole("link", { name: "New conversation" }).first()).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
      "placeholder",
      "Write your message…",
    );
  });
});

test("cartes comparatif, e-mail et étapes à cocher (étape 39b)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(new URL(page.url()).origin) && !request.url().startsWith("data:"))
      outside.push(request.url());
  });

  await send(page, "#comparatif");
  const comparison = page.getByRole("region", { name: "Comparatif : Trois façons de cuire le poisson" });
  await expect(comparison.getByRole("columnheader", { name: "En papillote" })).toBeVisible();
  await expect(comparison.getByRole("rowheader", { name: "Matière grasse" })).toBeVisible();

  await send(page, "#email");
  const email = page.getByRole("region", { name: "E-mail : Report de la réunion" });
  await expect(email.getByText("Report de la réunion du 12 & 13")).toBeVisible();
  await email.getByRole("tab", { name: "Amical" }).click();
  await expect(email.getByText("On décale la réunion ?")).toBeVisible();
  await expect(email.getByRole("link", { name: "Ouvrir dans ma messagerie" })).toHaveAttribute(
    "href",
    /^mailto:\?subject=On%20d%C3%A9cale%20la%20r%C3%A9union%20%3F&body=Salut%20!/,
  );

  await send(page, "#etapes");
  const steps = page.getByRole("region", { name: "Étapes : Installer Llamatch" });
  const saved = page.waitForResponse((r) => r.url().includes("/checks") && r.status() === 204);
  await steps.getByRole("checkbox", { name: /Récupérer le projet/ }).check();
  await saved;
  await page.reload();
  const again = page.getByRole("region", { name: "Étapes : Installer Llamatch" });
  await expect(again.getByRole("checkbox", { name: /Récupérer le projet/ })).toBeChecked();
  await expect(again.getByRole("checkbox", { name: /Installer Docker/ })).not.toBeChecked();
  expect(outside).toEqual([]);
});
