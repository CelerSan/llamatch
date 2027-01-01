import { type Browser, expect, type Locator, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADMIN, ALICE, answers, change, chooseModel, LLM_URL, logIn, MCP_URL, send, SETUP_CODE, test } from "./helpers.ts";

/**
 * MVP acceptance (step 32): a brand new installation, used like a first time, in a real
 * browser. The scenarios run in order and share the installation (see playwright.config.ts).
 */

/** The button « + » of the message input (its name also says when tools were changed). */
const PLUS = /^Ajouter(, outils modifiés)?$/;

/** Opens the "…" menu of an answer (model, persona, figures), checks it, then closes it. */
async function inDetails(page: Page, answer: Locator, check: (details: Locator) => Promise<void>) {
  await answer.getByRole("button", { name: "Plus d'actions" }).click();
  await check(page.getByRole("menu"));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test.describe.configure({ mode: "serial" });

/** Bottom of the sidebar: who is logged in, and the menu of the account. */
const USER_MENU = / @\w+$/;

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
  await page.getByRole("button", { name: USER_MENU }).click();
  await expect(page.getByRole("menuitem", { name: "Administration" })).toBeVisible();
});

test("connexion et déconnexion, en HTTPS avec un cookie sécurisé", async ({ page, context }) => {
  await logIn(page, ADMIN);
  expect(new URL(page.url()).protocol).toBe("https:");
  const session = (await context.cookies()).find((c) => c.name === "llamatch_session");
  expect(session).toMatchObject({ secure: true, httpOnly: true, sameSite: "Strict" });
  await page.getByRole("button", { name: USER_MENU }).click();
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
  // Nothing can answer yet: the welcome screen says what to do, in place of the input (U03).
  await expect(page.getByRole("heading", { name: "Ajoute un fournisseur pour commencer" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);
  await page.getByRole("link", { name: "Ajouter un fournisseur" }).click();
  await expect(page).toHaveURL(/\/admin\/providers$/);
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
  await page.getByRole("link", { name: "Nouvelle conversation" }).first().click();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeEnabled();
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
  await inDetails(page, answers(page).last(), (details) => expect(details).toContainText("fake-echo"));
  await inDetails(page, answers(page).first(), (details) => expect(details).toContainText("fake-thinker"));
});

test("régénération, édition d'une question, arbre de la conversation", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto(adminConversationUrl);
  await expect(answers(page).last()).toContainText("Écho : Bonjour le lama");
  await chooseModel(page, "fake-echo");

  // Regenerate: a second variant of the answer.
  await answers(page).last().getByRole("button", { name: "Régénérer" }).click();
  const variants = answers(page).last().getByRole("group", { name: "Versions" });
  await expect(variants).toContainText("2/2");

  // Edit the question: a new branch with its own answer.
  const question = page.locator("[data-role=user-message]").first();
  await question.getByRole("button", { name: "Modifier" }).click();
  await page.getByRole("textbox", { name: "Modifier le message" }).fill("Bonsoir le lama");
  await page.getByRole("button", { name: "Envoyer", exact: true }).first().click();
  await expect(answers(page).last()).toContainText("Écho : Bonsoir le lama");
  await expect(page.locator("[data-role=user-message]").first().getByRole("group", { name: "Versions" })).toContainText("2/2");

  // The tree shows both questions.
  await page.getByRole("button", { name: /, actions de la conversation$/ }).click();
  await page.getByRole("menuitem", { name: "Voir l'arbre" }).click();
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
  await page.getByRole("menuitem", { name: "Exporter…" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("dialog").getByRole("button", { name: /^JSON/ }).click(),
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
  await alice.page.getByRole("button", { name: USER_MENU }).click();
  await expect(alice.page.getByRole("menuitem", { name: "Paramètres" })).toBeVisible();
  await expect(alice.page.getByRole("menuitem", { name: "Administration" })).toHaveCount(0);
  await alice.page.keyboard.press("Escape");
  // Not even by its address.
  await alice.page.goto("/admin/providers");
  await expect(alice.page.getByRole("heading", { name: "Accès réservé aux administrateurs" })).toBeVisible();
  await alice.page.goto("/");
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
  // The « Outils MCP » switch is in the menu « + » of the composer (redesign).
  await page.getByRole("button", { name: PLUS }).click();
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
  await page.getByRole("button", { name: PLUS }).click();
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

test("la saisie garde sa place à côté d'un artefact (U31, U32)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-artifact");
  await send(page, "crée une page");
  const open = page.getByRole("button", { name: "Ouvrir Page de bienvenue" });
  const panel = page.getByRole("complementary", { name: "Artefact : Page de bienvenue" });
  const field = page.getByRole("main").getByRole("textbox").first();
  const form = page.getByRole("main").locator("form").filter({ has: page.getByRole("textbox") });
  await open.click();

  for (const width of [1280, 1024, 800]) {
    await page.setViewportSize({ width, height: 800 });
    // The sidebar is folded where the room is missing.
    await expect(page.getByRole("button", { name: "Ouvrir la barre latérale" })).toBeVisible({ visible: width < 1232 });
    await expect(panel.getByRole("separator")).toBeVisible();
    // The title of the artifact and its closing button stay on the first line.
    const title = (await panel.getByRole("heading").first().boundingBox())!;
    const cross = (await panel.getByRole("button", { name: "Fermer l\u2019artefact" }).boundingBox())!;
    expect(title.width).toBeGreaterThan(100);
    expect(cross.y).toBeLessThan(title.y + title.height);
    await expect.poll(async () => (await form.boundingBox())!.width).toBeGreaterThanOrEqual(360);
    // The buttons of the input are beside each other, inside it.
    const boxes = await form.getByRole("button").evaluateAll((buttons) =>
      buttons.map((b) => b.getBoundingClientRect()).map(({ left, right }) => ({ left, right })),
    );
    const edge = (await form.boundingBox())!;
    boxes.forEach((box, i) => {
      expect(box.left).toBeGreaterThanOrEqual(i ? boxes[i - 1].right : edge.x);
      expect(box.right).toBeLessThanOrEqual(edge.x + edge.width);
    });
  }
  // The name of the button shortens with the input, in a window that is not a phone.
  const label = form.getByText("Réflexion :", { exact: true });
  await expect(label).toHaveCSS("position", "absolute");

  // A wide phone: the title of the artifact keeps its own line.
  await page.setViewportSize({ width: 480, height: 900 });
  await expect.poll(async () => (await panel.getByRole("heading").first().boundingBox())!.width).toBeGreaterThan(200);

  // No room for both: the artifact covers the conversation, closing it gives the input back.
  await page.setViewportSize({ width: 770, height: 800 });
  await expect(panel.getByRole("separator")).toBeHidden();
  await panel.getByRole("button", { name: "Demander une modification" }).click();
  await expect(panel).toBeHidden();
  await expect(field).toHaveValue(/^@art_/);
  await expect(field).toBeFocused();

  // The sidebar comes back by itself.
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(page.getByRole("button", { name: "Replier la barre latérale" })).toBeVisible();
  await expect(label).toHaveCSS("position", "static");
});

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

test("workspaces : création, réglages, isolation et déplacement (étape 41)", async ({ page }) => {
  await logIn(page, ADMIN);
  await expect(page).toHaveURL(/\/w\/[A-Za-z0-9]{12}$/);
  const personal = new URL(page.url()).pathname;
  const list = page.getByRole("navigation", { name: "Conversations" });
  const switcher = (name: string) => page.getByRole("button", { name: `Workspace : ${name}` });
  await expect(list.getByRole("link").first()).toBeVisible(); // the earlier conversations

  // Created from the menu, then set on its page.
  await switcher("Personnel").click();
  await page.getByRole("menuitem", { name: "Nouveau workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouveau workspace" });
  await dialog.getByLabel("Nom").fill("Code");
  await dialog.getByRole("radio", { name: "Code" }).click();
  await dialog.getByRole("button", { name: "Créer" }).click();
  await expect(page).toHaveURL(/\/w\/[A-Za-z0-9]{12}\/settings$/);
  await page.getByLabel("Instructions partagées").fill("Réponds uniquement en Python");
  await page.getByLabel("Modèle par défaut").selectOption("fake-thinker");
  await page
    .getByRole("region", { name: "Général" })
    .getByRole("button", { name: "Enregistrer", exact: true })
    .click();
  await expect(page.getByText("Workspace enregistré").first()).toBeVisible();
  const visuals = page.getByRole("switch", { name: "Visuels" });
  await visuals.click();
  await expect(visuals).not.toBeChecked();
  await expect(visuals).toBeEnabled(); // saved

  // Its new conversation: default model and switches, in an empty list.
  await page.getByRole("link", { name: "Nouvelle conversation" }).click();
  await expect(page.getByRole("button", { name: /^Modèle : fake-thinker / })).toBeVisible();
  await page.getByRole("button", { name: PLUS }).click();
  await expect(page.getByRole("switch", { name: "Visuels" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Artefacts" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(list.getByRole("link")).toHaveCount(0);
  await chooseModel(page, "fake-echo");
  await send(page, "Additionner deux nombres");
  await expect(answers(page).last()).toContainText("Écho : Additionner deux nombres");
  await expect(page).toHaveURL(/\/w\/[A-Za-z0-9]{12}\/c\/[A-Za-z0-9]{12}$/);
  const inCode = new URL(page.url()).pathname;
  await expect(list.getByRole("link")).toHaveCount(1);
  const title = (await list.getByRole("link").textContent()) ?? "";

  // « Personnel » does not show it.
  await switcher("Code").click();
  await page.getByRole("menuitemradio", { name: "Personnel" }).click();
  await expect(page).toHaveURL(new RegExp(`${personal}$`));
  await expect(list.getByRole("link").first()).toBeVisible();
  await expect(list.getByRole("link", { name: title, exact: true })).toHaveCount(0);

  // Reloading keeps the workspace; the short address still works.
  await page.goto(`/c/${inCode.split("/").pop()}`);
  await expect(page).toHaveURL(new RegExp(`${inCode}$`));
  await expect(switcher("Code")).toBeVisible();
  await page.goto("/");
  await expect(switcher("Code")).toBeVisible();

  // Moved to « Personnel ».
  await list.getByRole("link", { name: title, exact: true }).hover();
  await list.getByRole("button", { name: `Actions pour « ${title} »` }).click();
  await page.getByRole("menuitem", { name: "Déplacer vers un workspace…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Personnel" }).click();
  await expect(list.getByRole("link")).toHaveCount(0);
  await page.goto(personal);
  await expect(list.getByRole("link", { name: title, exact: true })).toBeVisible();
});

test("actions sensibles confirmées, formulaire gardé après un clic à côté (U14, U42)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/settings/personas");
  await page.getByRole("button", { name: "Nouvelle persona" }).click();
  const form = page.getByRole("dialog", { name: "Nouvelle persona" });
  await form.getByLabel("Prompt système").fill("Un long texte.");
  const question = page.getByRole("dialog", { name: "Modifications non enregistrées" });
  await page.mouse.click(5, 5);
  await question.getByRole("button", { name: "Revenir à ma saisie" }).click();
  await expect(form.getByLabel("Prompt système")).toHaveValue("Un long texte.");
  await page.keyboard.press("Escape");
  await question.getByRole("button", { name: "Ne pas enregistrer" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto("/admin/users");
  const role = page.getByLabel(`Rôle de ${ALICE.username}`);
  await role.selectOption("admin");
  const rights = page.getByRole("dialog", { name: `Donner les droits d'administrateur à ${ALICE.username} ?` });
  await expect(rights).toContainText("les clés API");
  await rights.getByRole("button", { name: "Annuler" }).click();
  await expect(rights).toBeHidden();
  await expect(role).toHaveValue("user");
  await page.reload();
  await expect(role).toHaveValue("user");

  // On a phone: nothing of an account is out of the screen (U33).
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const card = page.getByTestId(`user-${ALICE.username}`);
    const more = card.getByRole("button", { name: `Actions pour ${ALICE.username}` });
    await expect(more).toBeVisible();
    for (const part of [role, more]) {
      const box = (await part.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(43.5);
    }
    await more.click();
    await expect(page.getByRole("menuitem")).toHaveText(["Désactiver", "Réinitialiser le mot de passe", "Supprimer"]);
    await page.keyboard.press("Escape");
  }
});

test("serveur injoignable : annoncé, puis la page se remet toute seule (U35)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await chooseModel(page, "fake-echo");
  await send(page, "avant la panne");
  await expect(answers(page).first()).toContainText("avant la panne");
  const address = page.url();
  const banner = page.getByText("Serveur injoignable, nouvelle tentative…");

  await page.goto("/settings/personas");
  await page.route("**/api/**", (route) => route.abort("connectionrefused"));
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(banner).toBeVisible();
  // Nothing is pushed out of the screen.
  const over = () => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(await over()).toBeLessThanOrEqual(0);
  // A conversation opened meanwhile cannot be read…
  await page.getByRole("link", { name: "avant la panne" }).first().click();
  await expect(page.getByText("Le serveur est injoignable.").first()).toBeVisible();

  // …and shows up by itself once the server is back.
  await page.unroute("**/api/**");
  await expect(banner).toBeHidden();
  expect(page.url()).toBe(address);
  await expect(answers(page).first()).toContainText("avant la panne");
});

test("personas : création, choix dans le chat, persona par défaut (étape 42)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/settings/personas");
  await page.getByRole("button", { name: "Nouvelle persona" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle persona" });
  await dialog.getByLabel("Nom", { exact: true }).fill("Prof de maths");
  await dialog.getByLabel("Modèle", { exact: true }).selectOption("fake-echo");
  await dialog.getByLabel("Prompt système").fill("Explique simplement.");
  // A 1×1 PNG, enlarged by the server.
  await dialog.getByLabel("Choisir une image").setInputFiles({
    name: "prof.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Persona créée").first()).toBeVisible();
  await expect(page.getByRole("img", { name: "Prof de maths" })).toHaveJSProperty("naturalWidth", 256);

  // Default persona of a new workspace: it answers without being chosen.
  await page.goto("/");
  await page.getByRole("button", { name: /^Workspace : / }).click();
  await page.getByRole("menuitem", { name: "Nouveau workspace" }).click();
  const workspace = page.getByRole("dialog", { name: "Nouveau workspace" });
  await workspace.getByLabel("Nom").fill("Cours");
  await workspace.getByRole("button", { name: "Créer" }).click();
  await page.getByLabel("Persona par défaut").selectOption("Prof de maths");
  await page
    .getByRole("region", { name: "Général" })
    .getByRole("button", { name: "Enregistrer", exact: true })
    .click();
  await expect(page.getByText("Workspace enregistré").first()).toBeVisible();
  await page.getByRole("link", { name: "Nouvelle conversation" }).click();
  await expect(page.getByRole("button", { name: /^Persona : Prof de maths / })).toBeVisible();
  await send(page, "Bonjour");
  await expect(answers(page).last()).toContainText("Écho : Bonjour");
  await inDetails(page, answers(page).last(), (details) =>
    expect(details.getByTestId("answer-persona")).toContainText("Prof de maths"),
  );

  // Leaving it for a model, then coming back; the choice is kept after a reload.
  await page.getByRole("button", { name: /^Persona : / }).click();
  await page.getByRole("option", { name: /^fake-echo/ }).click();
  await send(page, "Sans persona");
  await expect(answers(page).last()).toContainText("Écho : Sans persona");
  await inDetails(page, answers(page).last(), (details) =>
    expect(details.getByTestId("answer-persona")).toHaveCount(0),
  );
  await page.getByRole("button", { name: /^Modèle : / }).click();
  await page.getByRole("option", { name: "Prof de maths" }).click();
  await send(page, "Avec persona");
  await inDetails(page, answers(page).last(), (details) =>
    expect(details.getByTestId("answer-persona")).toContainText("Prof de maths"),
  );
  await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /^Persona : Prof de maths / })).toBeVisible();
});

test("documents : fichiers, dossier, page web, indexation, recherche et citations (étapes 44 à 48)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/");
  await page.getByRole("button", { name: /^Workspace : / }).click();
  await page.getByRole("menuitem", { name: "Nouveau workspace" }).click();
  const workspace = page.getByRole("dialog", { name: "Nouveau workspace" });
  await workspace.getByLabel("Nom").fill("Bibliothèque");
  await workspace.getByRole("button", { name: "Créer" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  // This image has no local model: the fake LLM computes the embeddings (step 45).
  const settings = page.getByRole("region", { name: "Documents" });
  await settings.getByLabel("Modèle d'embeddings").selectOption("fake-echo");
  await settings.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Réglages des documents enregistrés").first()).toBeVisible();
  await page.getByRole("link", { name: "Documents" }).click();
  await expect(page.getByText("Aucun document pour l'instant.")).toBeVisible();
  const list = page.getByRole("list", { name: "Documents" });

  await page.getByTestId("files-input").setInputFiles([
    { name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Le code du coffre est 7319.") },
    { name: "abime.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 rien") },
  ]);
  await expect(list.getByText("Traité")).toBeVisible();
  await expect(list.getByText(/· 1 passage$/)).toBeVisible();
  await expect(list.getByText("Le PDF est abîmé ou illisible.")).toBeVisible();
  await list.getByRole("button", { name: "Voir le texte de « note.txt »" }).click();
  await expect(page.getByRole("dialog").getByText("Le code du coffre est 7319.")).toBeVisible();
  await page.keyboard.press("Escape");

  // A real folder: only the ticked types, never the hidden files.
  const folder = join(await mkdtemp(join(tmpdir(), "dossier-")), "Projet");
  await mkdir(join(folder, "sous-dossier"), { recursive: true });
  await mkdir(join(folder, ".cache"));
  await writeFile(join(folder, "lisez-moi.md"), "# Projet\n\nBonjour.");
  await writeFile(join(folder, "sous-dossier", "villes.csv"), "ville\nTulle\n");
  await writeFile(join(folder, "script.py"), "print(1)");
  await writeFile(join(folder, "photo.bin"), "x");
  await writeFile(join(folder, ".cache", "secret.txt"), "non");
  await page.getByTestId("folder-input").setInputFiles(folder);
  const chooser = page.getByRole("dialog", { name: "Importer le dossier « Projet »" });
  await expect(chooser.getByRole("checkbox")).toHaveCount(3);
  await chooser.getByRole("button", { name: "Importer 2 fichiers" }).click();
  await expect(page.getByText("2 fichiers ajoutés")).toBeVisible();
  await expect(list.getByText("Projet/sous-dossier/villes.csv")).toBeVisible();
  await expect(list.getByText("Traité")).toHaveCount(3);

  // The right passage comes first, and opens highlighted in its document (step 46).
  await page.getByRole("searchbox").fill("Quel est le code du coffre ?");
  await page.getByRole("button", { name: "Rechercher", exact: true }).click();
  const found = page.getByRole("list", { name: "Passages trouvés" }).getByRole("button").first();
  await expect(found).toContainText("note.txt");
  await found.click();
  await expect(page.getByRole("dialog").locator("mark")).toHaveText("Le code du coffre est 7319.");
  await page.keyboard.press("Escape");

  // This machine's own pages are refused.
  await page.getByRole("button", { name: "Ajouter une page web" }).click();
  await page.getByLabel("Adresse de la page").fill("http://127.0.0.1:9998/v1/models");
  await page.getByRole("dialog").getByRole("button", { name: "Ajouter" }).click();
  await expect(list.getByText(/interdite|refusée|réseau local/i)).toBeVisible();

  // An answer given with the passages, whose numbers open them (step 48).
  await page.getByRole("link", { name: "Nouvelle conversation" }).click();
  await page.getByRole("button", { name: /^Modèle : / }).click();
  await page.getByRole("option", { name: /fake-echo/ }).first().click();
  await send(page, "Quel est le code du coffre ?");
  const answer = page.getByRole("article", { name: "Réponse de l'assistant" }).last();
  await expect(answer.getByRole("button", { name: /^Documents consultés/ })).toBeVisible();
  await expect(answer.getByRole("list", { name: "Documents cités" })).toContainText("note.txt");
  await answer.getByRole("button", { name: /^Passage 1 : note\.txt/ }).first().click();
  await expect(page.getByRole("dialog").locator("mark")).toHaveText("Le code du coffre est 7319.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Switched off for this conversation: the question goes alone.
  await page.getByRole("button", { name: PLUS }).click();
  await page.getByRole("switch", { name: "Documents" }).click();
  await expect(page.getByRole("switch", { name: "Documents" })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await send(page, "Et le code du coffre ?");
  await expect(page.getByText("Écho : Et le code du coffre ?")).toBeVisible();
});

test("outils autorisés par workspace et par persona (étape 60)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.getByRole("button", { name: /^Workspace : / }).click();
  await page.getByRole("menuitem", { name: "Nouveau workspace" }).click();
  const workspace = page.getByRole("dialog", { name: "Nouveau workspace" });
  await workspace.getByLabel("Nom").fill("Un seul outil");
  await workspace.getByRole("button", { name: "Créer" }).click();
  const tools = page.getByRole("region", { name: "Autorisation des outils" });
  await tools.getByLabel("Outils proposés").selectOption("Seulement ceux que je coche");
  // Saved at once: shown checked as soon as the request leaves, not in the click itself.
  await tools.getByRole("checkbox", { name: "echo", exact: true }).click();
  await expect(tools.getByRole("checkbox", { name: "echo", exact: true })).toBeChecked();
  await tools.getByLabel("Autorisation de echo").selectOption("Automatique");
  await expect(tools.getByLabel("Autorisation de echo")).toBeEnabled();

  // Only this tool is offered in its conversations, and it runs without asking.
  await page.getByRole("link", { name: "Nouvelle conversation" }).click();
  await chooseModel(page, "fake-tools");
  await page.getByRole("button", { name: PLUS }).click();
  const list = page.getByRole("list", { name: "Outils attribués" });
  await expect(list.getByText("1/1")).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await send(page, '#outil mcp_test_echo {"text": "permis"}');
  await expect(answers(page).last()).toContainText("écho MCP : permis");
  const home = new URL(page.url()).pathname.replace(/\/c\/.*/, "");

  // A persona that only has the calculator: nothing is allowed by both.
  await page.goto("/settings/personas");
  await page.getByRole("button", { name: "Nouvelle persona" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle persona" });
  await dialog.getByLabel("Nom", { exact: true }).fill("Comptable");
  await dialog.getByLabel("Modèle", { exact: true }).selectOption("fake-tools");
  await dialog.getByLabel("Outils proposés").selectOption("Seulement ceux que je coche");
  await dialog.getByRole("checkbox", { name: "calculator" }).check();
  await dialog.getByLabel("Autorisation de calculator").selectOption("Automatique");
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Persona créée").first()).toBeVisible();
  await page.goto(home);
  await page.getByRole("button", { name: /^(Modèle|Persona) : / }).click();
  await page.getByRole("option", { name: "Comptable" }).click();
  await page.getByRole("button", { name: PLUS }).click();
  await expect(page.getByText("Aucun outil disponible.")).toBeVisible();
  await page.keyboard.press("Escape");

  // Every tool allowed again in the workspace: the persona keeps only its own, without asking.
  await page.goto(`${home}/settings`);
  await tools.getByLabel("Outils proposés").selectOption("Tous les outils");
  await expect(tools.getByLabel("Autorisation de calculator")).toBeEnabled();
  await page.getByRole("link", { name: "Nouvelle conversation" }).click();
  await page.getByRole("button", { name: /^(Modèle|Persona) : / }).click();
  await page.getByRole("option", { name: "Comptable" }).click();
  await send(page, "Combien font 1234 * 5678 ?");
  await expect(answers(page).last()).toContainText("1234 * 5678 = 7006652");
});

test("commandes « / » : création, liste au clavier, un seul message (étape 62)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/settings/commands");
  await page.getByRole("button", { name: "Nouvelle commande" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle commande" });
  await dialog.getByLabel("Nom", { exact: true }).fill("pirate");
  await dialog.getByLabel("Consigne", { exact: true }).fill("Réponds comme un pirate.");
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("/pirate", { exact: true })).toBeVisible();

  await page.goto("/");
  await chooseModel(page, "fake-echo");
  const field = page.getByRole("textbox", { name: "Message" });
  await field.pressSequentially("/pi");
  await expect(page.getByRole("option", { name: /^\/pirate/ })).toBeVisible();
  await field.press("Enter");
  await expect(field).toHaveValue("/pirate ");
  await field.pressSequentially("bonjour");
  await field.press("Enter");
  // The fake model repeats what it receives: the instructions, then the text.
  await expect(answers(page).last()).toContainText("Réponds comme un pirate.");
  await expect(answers(page).last()).toContainText("bonjour");
  const question = page.locator('[data-role="user"]').last();
  await expect(question).not.toContainText("Réponds comme un pirate.");
  await question.getByRole("button", { name: "Consigne de /pirate" }).click();
  await expect(question).toContainText("Réponds comme un pirate.");

  // The next message is an ordinary one; so is an unknown "/word".
  await send(page, "/inconnu merci");
  await expect(answers(page)).toHaveCount(2);
  await expect(answers(page).last()).toContainText("/inconnu merci");
  await expect(answers(page).last()).not.toContainText("Réponds comme un pirate.");
});

test("dictée : micro, transcription insérée sans être envoyée (étape 65)", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.goto("/admin/audio");
  await page.getByLabel("Moteur de transcription").selectOption("api");
  await page.getByLabel("Adresse du serveur de transcription").fill(LLM_URL);
  const form = page.locator("form").filter({ has: page.getByLabel("Moteur de transcription") });
  await form.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Réglages de transcription enregistrés").first()).toBeVisible();

  await page.goto("/");
  await chooseModel(page, "fake-echo");
  await page.getByRole("button", { name: "Dicter" }).click();
  await expect(page.getByText("Je t'écoute")).toBeVisible();
  // The fake microphone beeps twice a second: the meter moves. Read often: once a second, as
  // `poll` does by default, could always fall between two beeps.
  const level = page.getByRole("meter", { name: "Niveau sonore" });
  await expect
    .poll(() => level.getAttribute("aria-valuenow").then(Number), { intervals: [70] })
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Terminer la dictée" }).click();
  const field = page.getByRole("textbox", { name: "Message" });
  await expect(field).toHaveValue(/^Transcription factice \(fr\) de dictation\.webm : \d+ octets\.$/);
  await expect(answers(page)).toHaveCount(0); // not sent
  await field.press("Enter");
  await expect(answers(page).last()).toContainText("Transcription factice");
});

test("recette V1 : workspace, persona, documents, citation, artefact, export et isolation (étape 50)", async ({
  page,
}) => {
  await logIn(page, ADMIN);
  // An embeddings server, tried before it is saved. This image has no local engine: said so.
  await page.goto("/admin/embeddings");
  await expect(page.getByText(/construite sans moteur local/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Télécharger « bge-m3 »" })).toBeDisabled();
  await page.getByRole("button", { name: "Ajouter un serveur" }).click();
  const added = page.getByRole("dialog", { name: "Ajouter un serveur" });
  await added.getByLabel("Nom").fill("Embeddings");
  await added.getByLabel("Adresse").fill("http://127.0.0.1:1/v1");
  await added.getByLabel("Modèle d'embeddings").fill("fake-echo");
  await added.getByRole("button", { name: "Tester et enregistrer" }).click();
  await expect(added.getByRole("alert")).toBeVisible();
  await added.getByLabel("Adresse").fill(LLM_URL);
  await added.getByRole("button", { name: "Tester et enregistrer" }).click();
  await expect(page.getByText("Serveur enregistré").first()).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: /^Workspace : / }).click();
  await page.getByRole("menuitem", { name: "Nouveau workspace" }).click();
  const workspace = page.getByRole("dialog", { name: "Nouveau workspace" });
  await workspace.getByLabel("Nom").fill("Recette V1");
  await workspace.getByRole("button", { name: "Créer" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const home = new URL(page.url()).pathname.replace(/\/settings$/, "");

  // Its persona (made in step 42's scenario) and its documents.
  await page.getByLabel("Persona par défaut").selectOption("Prof de maths");
  await page
    .getByRole("region", { name: "Général" })
    .getByRole("button", { name: "Enregistrer", exact: true })
    .click();
  await expect(page.getByText("Workspace enregistré").first()).toBeVisible();
  const settings = page.getByRole("region", { name: "Documents" });
  await settings.getByLabel("Modèle d'embeddings").selectOption("Serveur Embeddings : fake-echo");
  await settings.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Réglages des documents enregistrés").first()).toBeVisible();
  await page.goto(`${home}/documents`);
  await page.getByTestId("files-input").setInputFiles([
    { name: "voyage.txt", mimeType: "text/plain", buffer: Buffer.from("Le train pour Tulle part à 6 h 42.") },
    { name: "recette.md", mimeType: "text/markdown", buffer: Buffer.from("# Gâteau\n\nCuire 35 minutes.") },
  ]);
  await expect(page.getByRole("list", { name: "Documents" }).getByText("Traité")).toHaveCount(2);

  // The persona answers with the right document, cited; still there after a reload.
  await page.goto(home);
  await expect(page.getByRole("button", { name: /^Persona : Prof de maths / })).toBeVisible();
  await send(page, "À quelle heure part le train pour Tulle ?");
  const cited = answers(page).last().getByRole("list", { name: "Documents cités" });
  await expect(cited).toContainText("voyage.txt");
  await inDetails(page, answers(page).last(), (details) =>
    expect(details.getByTestId("answer-persona")).toContainText("Prof de maths"),
  );
  await expect(page).toHaveURL(/\/c\/[A-Za-z0-9]{12}$/);
  await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeVisible();
  const conversationUrl = new URL(page.url()).pathname;
  await page.reload();
  await expect(cited).toContainText("voyage.txt");

  // An artifact in the same conversation, with another model.
  await page.getByRole("button", { name: /^Persona : / }).click();
  await page.getByRole("option", { name: /^fake-artifact/ }).click();
  await send(page, "crée une page");
  await page.getByRole("button", { name: "Ouvrir Page de bienvenue" }).click();
  await expect(
    page.frameLocator('iframe[title="Aperçu : Page de bienvenue"]').getByRole("button", { name: "Clics : 0" }),
  ).toBeVisible();

  // The Markdown export keeps the source.
  const exported = await page.request.get(`/api/conversations/${conversationUrl.split("/").pop()}/export?format=md`);
  expect(exported.ok()).toBe(true);
  expect(await exported.text()).toMatch(/Sources[\s\S]*voyage\.txt/);

  // Alice sees nothing of it: neither the workspace, nor its documents, nor the conversation.
  const id = home.split("/").pop();
  await page.context().clearCookies();
  await logIn(page, ALICE);
  for (const path of [
    `/api/workspaces/${id}/documents`,
    `/api/workspaces/${id}/documents/settings`,
    `/api/conversations/${conversationUrl.split("/").pop()}`,
  ])
    expect((await page.request.get(path)).status(), path).toBe(404);
});

test("exports et import : page web, PDF, workspace aller et retour (étape 66)", async ({ page, browser }) => {
  await logIn(page, ADMIN);
  const workspaces = async () =>
    (await (await page.request.get("/api/workspaces")).json()) as { id: string; name: string }[];
  const original = (await workspaces()).find((w) => w.name === "Recette V1")!;
  const conversations = async (workspace: string) =>
    ((await (await page.request.get("/api/conversations")).json()) as { id: string; workspace_id: string }[]).filter(
      (c) => c.workspace_id === workspace,
    );
  const [conversation] = await conversations(original.id);

  // The conversation as a web page, its artifact drawn in an image.
  await page.goto(`/w/${original.id}/c/${conversation.id}`);
  const list = page.getByRole("navigation", { name: "Conversations" });
  await list.getByRole("button", { name: /^Actions pour / }).first().click();
  await page.getByRole("menuitem", { name: "Exporter…" }).click();
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("dialog").getByRole("button", { name: /^Page web/ }).click(),
  ]);
  const folder = await mkdtemp(join(tmpdir(), "llamatch-export-"));
  const file = join(folder, saved.suggestedFilename());
  expect(file).toMatch(/\.html$/);
  await saved.saveAs(file);

  // Opened elsewhere: it asks for nothing, and breaks none of its own rules.
  const outside = await browser.newContext({ offline: true });
  const alone = await outside.newPage();
  const requested: string[] = [];
  const problems: string[] = [];
  alone.on("request", (request) => requested.push(request.url()));
  alone.on("console", (message) => problems.push(message.text()));
  await alone.goto(`file://${file}`);
  const picture = alone.getByRole("img", { name: "Page de bienvenue" });
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1800);
  // Something is really drawn: several colours, not a blank image.
  const colours = await picture.evaluate((image: HTMLImageElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const found = new Set<number>();
    for (let i = 0; i < data.length; i += 4) found.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return found.size;
  });
  expect(colours).toBeGreaterThan(10);
  await expect(alone.getByRole("listitem").filter({ hasText: "voyage.txt" })).toBeVisible();
  expect(requested.filter((url) => !/^(file|data):/.test(url))).toEqual([]);
  expect(problems).toEqual([]);
  expect((await alone.pdf()).subarray(0, 5).toString()).toBe("%PDF-");
  await outside.close();

  // The workspace as a ZIP, imported: a copy appears beside the original.
  await page.goto(`/w/${original.id}/settings`);
  const [zip] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Exporter en ZIP" }).click(),
  ]);
  const archive = join(folder, zip.suggestedFilename());
  await zip.saveAs(archive);
  await page.getByRole("button", { name: USER_MENU }).click();
  await page.getByRole("menuitem", { name: "Paramètres" }).click();
  await page.getByRole("link", { name: "Importer" }).click();
  await expect(page.getByRole("button", { name: "Choisir des fichiers" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles(archive);
  const report = page.getByRole("list", { name: "Contenu importé" });
  await expect(report).toContainText("1 conversation");
  await expect(report).toContainText("1 artefact");
  await expect(report).toContainText("2 documents");
  await page.getByRole("link", { name: "Ouvrir le workspace" }).click();
  const copy = (await workspaces()).find((w) => w.name === "Recette V1 (importé)")!;
  await expect(page).toHaveURL(new RegExp(`/w/${copy.id}$`));
  const [copied] = await conversations(copy.id);
  const contents = async (id: string) =>
    (
      (await (await page.request.get(`/api/conversations/${id}/export`)).json()) as {
        messages: { content: string }[];
      }
    ).messages.map((m) => m.content.replace(/art_[a-z0-9]+/g, "art_x"));
  expect(await contents(copied.id)).toEqual(await contents(conversation.id));
  // Its artifact is its own and works; its documents are indexed again.
  await page.goto(`/w/${copy.id}/c/${copied.id}`);
  await page.getByRole("button", { name: "Ouvrir Page de bienvenue" }).click();
  await expect(
    page.frameLocator('iframe[title="Aperçu : Page de bienvenue"]').getByRole("button", { name: "Clics : 0" }),
  ).toBeVisible();
  await page.goto(`/w/${copy.id}/documents`);
  await expect(page.getByRole("list", { name: "Documents" }).getByText("Traité")).toHaveCount(2);

  // A file that is not an export changes nothing.
  const before = (await workspaces()).length;
  await page.goto("/import");
  await expect(page.getByRole("button", { name: "Choisir des fichiers" })).toBeEnabled();
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "faux.zip", mimeType: "application/zip", buffer: Buffer.from("PK\u0003\u0004faux") });
  await expect(page.getByRole("alert")).toContainText("Rien n'a été importé");
  expect((await workspaces()).length).toBe(before);
});

test("recherche dans les messages et épingles (étape 69)", async ({ page }) => {
  await logIn(page, ADMIN);
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api${path}`, { data, headers: { Origin: new URL(page.url()).origin } });
    expect(response.ok()).toBe(true);
    return (await response.json()) as { id: string };
  };
  const workspace = await post("/workspaces", { name: "Recherche e2e" });
  const conversation = await post("/conversations", { title: "Sujet du jour", workspace_id: workspace.id });
  await post("/conversations", { title: "Un autre sujet", workspace_id: workspace.id });
  const list = page.getByRole("navigation", { name: "Conversations" });

  // A long conversation, whose first message is out of sight when it opens.
  await page.goto(`/w/${workspace.id}/c/${conversation.id}`);
  await chooseModel(page, "fake-echo");
  await send(page, "Une panne du réseau électrique");
  await expect(answers(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Arrêter" })).toHaveCount(0);
  await send(page, Array.from({ length: 80 }, (_, i) => `ligne ${i}`).join("\n\n"));
  await expect(answers(page)).toHaveCount(2);
  const question = page.locator('[data-role="user-message"]').first();

  // From another workspace, without the accent.
  await page.goto("/");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("reseau electrique");
  const option = page.getByRole("option").filter({ hasText: "Recherche e2e" });
  await expect(option.locator("mark").filter({ hasText: "réseau" })).toBeVisible();
  await option.click();
  await expect(page).toHaveURL(new RegExp(`/w/${workspace.id}/c/${conversation.id}$`));
  await expect(page.locator("[data-message-id].outline-accent")).toBeInViewport();
  await expect(page.locator("[data-message-id].outline-accent")).toContainText("réseau électrique");
  await expect(question).toBeInViewport();

  // Pinned: first of the list, also after reloading.
  const other = list.getByRole("link", { name: "Un autre sujet" });
  await other.hover();
  await list.getByRole("button", { name: "Actions pour « Un autre sujet »" }).click();
  await page.getByRole("menuitem", { name: "Épingler" }).click();
  await expect(list.getByRole("region", { name: "Épinglées" }).getByRole("link")).toHaveText("Un autre sujet");
  await page.reload();
  await expect(list.getByRole("link").first()).toHaveText("Un autre sujet");
});

test("rien de ce qui est écrit n'est perdu sans prévenir", async ({ page }) => {
  await logIn(page, ADMIN);
  const made = await change(page, "POST", "/workspaces", { name: "Pertes", icon: "folder" });
  expect(made.ok()).toBe(true);
  const home = `/w/${((await made.json()) as { id: string }).id}`;
  const box = page.getByRole("textbox", { name: "Message", exact: true });
  const newChat = page.getByRole("link", { name: "Nouvelle conversation" }).first();
  const asked = page.getByRole("dialog", { name: "Modifications non enregistrées" });

  // The message being written is found again, even when the page is loaded again.
  await page.goto(home);
  await chooseModel(page, "fake-artifact");
  await box.fill("Brouillon à garder");
  await page.getByRole("link", { name: "Documents", exact: true }).first().click();
  await expect(box).toHaveCount(0);
  await newChat.click();
  await expect(box).toHaveValue("Brouillon à garder");
  await page.reload();
  await expect(box).toHaveValue("Brouillon à garder");

  // An edited question keeps its file.
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("contenu"),
  });
  await expect(page.getByText("note.txt", { exact: true })).toBeVisible();
  await send(page, "#svg");
  await expect(answers(page)).toHaveCount(1);
  const question = page.locator("[data-role=user-message]").first();
  await question.getByRole("button", { name: "Modifier" }).click();
  await page.getByRole("textbox", { name: "Modifier le message" }).fill("#svg encore");
  await page.keyboard.press("Enter");
  await expect(question.getByRole("group", { name: "Versions" })).toContainText("2/2");
  await expect(question.getByText("note.txt", { exact: true })).toBeVisible();
  await newChat.click();
  await expect(box).toHaveValue(""); // sent: no draft left
  await page.goBack();

  // Closing an artifact being edited asks first.
  const close = page.getByRole("button", { name: "Fermer l’artefact" });
  await expect(answers(page)).toHaveCount(1);
  if ((await close.count()) === 0) await page.locator("[data-artifact-id] button[aria-pressed]").first().click();
  const panel = page.getByRole("complementary", { name: /^Artefact/ });
  await panel.getByRole("radio", { name: "Code" }).click();
  await panel.getByRole("button", { name: "Modifier" }).click();
  await panel.locator(".cm-content").click();
  await page.keyboard.type("à ne pas perdre");
  await close.click();
  await asked.getByRole("button", { name: "Revenir à ma saisie" }).click();
  await expect(panel.locator(".cm-content")).toContainText("à ne pas perdre");
  // Turning a phone (the layout changes) keeps it too.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Ouvrir le menu" })).toBeVisible();
  await expect(panel.locator(".cm-content")).toContainText("à ne pas perdre");
  await page.setViewportSize(size);
  await expect(page.getByRole("complementary", { name: "Barre latérale" })).toBeVisible();
  await expect(panel.locator(".cm-content")).toContainText("à ne pas perdre");
  await close.click();
  await asked.getByRole("button", { name: "Ne pas enregistrer" }).click();
  await expect(panel).toHaveCount(0);

  // So does leaving the settings of a workspace, by a link or the browser's « back » and « forward ».
  const instructions = page.getByRole("textbox", { name: "Instructions partagées" });
  await page.goto(`${home}/settings`);
  await newChat.click();
  await page.goBack();
  await instructions.fill("Réponds en vers.");
  await page.goForward();
  await asked.getByRole("button", { name: "Revenir à ma saisie" }).click();
  await expect(instructions).toHaveValue("Réponds en vers.");
  await newChat.click();
  await asked.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${home}$`));
  await page.goto(`${home}/settings`);
  await expect(instructions).toHaveValue("Réponds en vers.");

  // Deleting a workspace that is not empty says what goes and wants its name.
  await page.getByRole("button", { name: "Supprimer le workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "Supprimer « Pertes » ?" });
  await expect(dialog.getByRole("listitem")).toHaveText(["1 conversation et tous ses messages"]);
  const remove = dialog.getByRole("button", { name: "Supprimer" });
  await expect(remove).toBeDisabled();
  await dialog.getByRole("textbox").fill("Pertes");
  await remove.click();
  await expect(page).not.toHaveURL(new RegExp(home));
});

test("téléphone : rien ne déborde, tout se touche, et l'interface s'utilise au clavier", async ({ page }) => {
  await logIn(page, ADMIN);
  await page.setViewportSize({ width: 390, height: 844 });
  const home = new URL(page.url()).pathname;
  const addresses = [
    home, new URL(adminConversationUrl, page.url()).pathname, `${home}/documents`, `${home}/settings`,
    "/account", "/settings/personas", "/settings/commands", "/import",
    "/admin/users", "/admin/settings", "/admin/providers", "/admin/models", "/admin/embeddings",
    "/admin/tools", "/admin/mcp", "/admin/audio", "/admin/audit",
  ];
  for (const address of addresses) {
    await page.goto(address);
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeAttached();
    const defects = await page.evaluate(() => {
      const small = [...document.querySelectorAll<HTMLElement>("button:not([role=switch]), select, input:not([type=checkbox], [type=radio], [type=file])")]
        // Numbers of passages sit inside a sentence, like links.
        .filter((e) => !e.closest("p, li.prose") && e.getBoundingClientRect().width > 1)
        .filter((e) => { const box = e.getBoundingClientRect(); return box.width < 43.5 || box.height < 43.5; })
        .map((e) => e.getAttribute("aria-label") ?? e.textContent);
      const root = document.documentElement;
      return { small, wide: root.scrollWidth - root.clientWidth };
    });
    expect(defects, address).toEqual({ small: [], wide: 0 });
  }

  // The drawer, then the settings, without touching the screen.
  await page.goto(home);
  await page.getByRole("button", { name: "Ouvrir le menu" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: USER_MENU }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Paramètres" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { name: "Mon compte", level: 1 })).toBeVisible();
});
