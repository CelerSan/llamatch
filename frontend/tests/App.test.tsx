import { fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderAppAt as renderAt } from "./render.tsx";
import { PERSONAL, server } from "./server.ts";

function needsSetup() {
  let created: unknown = null;
  server.use(
    http.get("*/api/setup/status", () => HttpResponse.json({ needs_setup: created === null })),
    http.get("*/api/auth/me", () =>
      HttpResponse.json({ detail: "Connexion requise." }, { status: 401 }),
    ),
    http.post("*/api/setup", async ({ request }) => {
      created = await request.json();
      return HttpResponse.json(
        {
          id: 1,
          username: "admin",
          display_name: "Admin",
          email: null,
          role: "admin",
          must_change_password: false,
        },
        { status: 201 },
      );
    }),
  );
  return () => created;
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("first-run setup", () => {
  it("redirects every page to /setup when setup is needed", async () => {
    needsSetup();
    renderAt("/some/page");
    expect(await screen.findByText("Créer le compte administrateur")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/setup");
  });

  it("redirects /setup to the home page when setup is already done", async () => {
    renderAt("/setup");
    expect(await screen.findByTestId("splash")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(new RegExp(`^/w/${PERSONAL.id}$`));
  });

  it("creates the admin account then shows the home page", async () => {
    const created = needsSetup();
    renderAt("/");
    await screen.findByText("Créer le compte administrateur");
    fill("Code d'installation", " kq7m-x2pd-9fvh ");
    fill("Identifiant", "admin");
    fill("Nom affiché", "Admin");
    fill("Mot de passe", "a-very-long-pass");
    fill("Confirmation du mot de passe", "a-very-long-pass");
    fireEvent.click(screen.getByRole("button", { name: "Créer le compte" }));

    expect(await screen.findByTestId("splash")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(new RegExp(`^/w/${PERSONAL.id}$`));
    expect(created()).toEqual({
      username: "admin",
      display_name: "Admin",
      password: "a-very-long-pass",
      setup_code: "kq7m-x2pd-9fvh",
    });
  });

  it("asks for the setup code without calling the API (step 33b)", async () => {
    const created = needsSetup();
    renderAt("/setup");
    await screen.findByText("Créer le compte administrateur");
    expect(screen.getByText(/journal du serveur au démarrage/)).toBeInTheDocument();
    fill("Identifiant", "admin");
    fill("Nom affiché", "Admin");
    fill("Mot de passe", "a-very-long-pass");
    fill("Confirmation du mot de passe", "a-very-long-pass");
    fireEvent.click(screen.getByRole("button", { name: "Créer le compte" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("code d'installation");
    expect(created()).toBeNull();
  });

  it("refuses different passwords without calling the API", async () => {
    const created = needsSetup();
    renderAt("/setup");
    await screen.findByText("Créer le compte administrateur");
    fill("Code d'installation", " kq7m-x2pd-9fvh ");
    fill("Identifiant", "admin");
    fill("Nom affiché", "Admin");
    fill("Mot de passe", "a-very-long-pass");
    fill("Confirmation du mot de passe", "another-long-pass");
    fireEvent.click(screen.getByRole("button", { name: "Créer le compte" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("différents");
    expect(created()).toBeNull();
  });

  it("refuses a password that is too short", async () => {
    needsSetup();
    renderAt("/setup");
    await screen.findByText("Créer le compte administrateur");
    fill("Code d'installation", "kq7m-x2pd-9fvh");
    fill("Mot de passe", "short");
    fill("Confirmation du mot de passe", "short");
    fireEvent.click(screen.getByRole("button", { name: "Créer le compte" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("10 caractères");
  });

  it("shows the server error message", async () => {
    needsSetup();
    server.use(
      http.post("*/api/setup", () =>
        HttpResponse.json({ detail: "Cet identifiant est déjà utilisé." }, { status: 422 }),
      ),
    );
    renderAt("/setup");
    await screen.findByText("Créer le compte administrateur");
    fill("Code d'installation", " kq7m-x2pd-9fvh ");
    fill("Identifiant", "admin");
    fill("Nom affiché", "Admin");
    fill("Mot de passe", "a-very-long-pass");
    fill("Confirmation du mot de passe", "a-very-long-pass");
    fireEvent.click(screen.getByRole("button", { name: "Créer le compte" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("déjà utilisé");
  });

  it("shows the login page with a red badge when the backend is unreachable", async () => {
    server.use(
      http.get("*/api/setup/status", () => HttpResponse.error()),
      http.get("*/api/health", () => HttpResponse.error()),
      http.get("*/api/auth/me", () => HttpResponse.error()),
    );
    renderAt("/");
    expect(await screen.findByText("Serveur injoignable")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Connexion à Llamatch" })).toBeInTheDocument();
  });
});
