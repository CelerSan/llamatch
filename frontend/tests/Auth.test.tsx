import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderAppAt } from "./render.tsx";
import { ADMIN, server } from "./server.ts";

const UNAUTHORIZED = () => HttpResponse.json({ detail: "Connexion requise." }, { status: 401 });

/** Backend without session; POST /login accepts "admin" / "good-password". */
function loggedOut() {
  let loggedIn = false;
  server.use(
    http.get("*/api/auth/me", () => (loggedIn ? HttpResponse.json(ADMIN) : UNAUTHORIZED())),
    http.post("*/api/auth/login", async ({ request }) => {
      const body = (await request.json()) as { username: string; password: string };
      if (body.username === "admin" && body.password === "good-password") {
        loggedIn = true;
        return HttpResponse.json(ADMIN);
      }
      return HttpResponse.json(
        { detail: "Identifiant ou mot de passe incorrect." },
        { status: 401 },
      );
    }),
  );
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function submitLogin(username: string, password: string) {
  await screen.findByRole("heading", { name: "Connexion à Llamatch" });
  fill("Identifiant", username);
  fill("Mot de passe", password);
  fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));
}

describe("login", () => {
  it("redirects to /login without a session", async () => {
    loggedOut();
    renderAppAt("/");
    expect(await screen.findByRole("heading", { name: "Connexion à Llamatch" })).toBeVisible();
    expect(screen.getByTestId("location")).toHaveTextContent("/login");
  });

  it("shows the server message on wrong credentials", async () => {
    loggedOut();
    renderAppAt("/");
    await submitLogin("admin", "wrong");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Identifiant ou mot de passe incorrect.",
    );
  });

  it("returns to the requested page after logging in", async () => {
    loggedOut();
    renderAppAt("/account");
    await submitLogin("admin", "good-password");
    expect(await screen.findByRole("heading", { name: "Mon compte" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/account");
  });

  it("goes to /login when the session expires (401), then back to the same page", async () => {
    renderAppAt("/account");
    expect(await screen.findByRole("heading", { name: "Mon compte" })).toBeInTheDocument();

    // The session expires: the next API call answers 401.
    loggedOut();
    server.use(http.patch("*/api/auth/me", UNAUTHORIZED));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le nom" }));

    expect(await screen.findByRole("heading", { name: "Connexion à Llamatch" })).toBeVisible();
    await submitLogin("admin", "good-password");
    expect(await screen.findByRole("heading", { name: "Mon compte" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/account");
  });
});

describe("user menu", () => {
  it("shows the user's name and logs out", async () => {
    let loggedOutCalled = false;
    server.use(
      http.post("*/api/auth/logout", () => {
        loggedOutCalled = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderAppAt("/");
    const menuButton = await screen.findByRole("button", { name: /Camille/ });
    const user = userEvent.setup();
    await user.click(menuButton);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Paramètres" })).toHaveAttribute("href", "/account");
    await user.click(within(menu).getByRole("menuitem", { name: "Se déconnecter" }));

    expect(await screen.findByRole("heading", { name: "Connexion à Llamatch" })).toBeVisible();
    expect(loggedOutCalled).toBe(true);
  });
});

describe("account page", () => {
  it("lists sessions and closes a remote one", async () => {
    let closed: string | null = null;
    server.use(
      http.delete("*/api/auth/sessions/:id", ({ params }) => {
        closed = params.id as string;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderAppAt("/account");
    expect(await screen.findByText("Chrome (autre appareil)")).toBeInTheDocument();
    expect(screen.getByText("Cette session")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    const question = await screen.findByRole("dialog", { name: "Fermer cette session ?" });
    expect(closed).toBeNull();
    fireEvent.click(within(question).getByRole("button", { name: "Fermer la session" }));
    await waitFor(() => expect(closed).toBe("2"));
  });

  it("names the browsers, shows the current session first, closes all the others", async () => {
    const closed: string[] = [];
    let sessions = [
      { id: 2, created_at: "2026-11-01T10:00:00Z", last_seen_at: "2026-11-21T10:00:00Z", expires_at: "2026-12-01T10:00:00Z", ip: "10.0.0.2", user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", current: false },
      { id: 1, created_at: "2026-11-01T10:00:00Z", last_seen_at: "2026-11-20T10:00:00Z", expires_at: "2026-12-01T10:00:00Z", ip: "10.0.0.1", user_agent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36", current: true },
      { id: 3, created_at: "2026-11-01T10:00:00Z", last_seen_at: "2026-11-19T10:00:00Z", expires_at: "2026-12-01T10:00:00Z", ip: null, user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0", current: false },
    ];
    server.use(
      http.get("*/api/auth/sessions", () => HttpResponse.json(sessions)),
      http.delete("*/api/auth/sessions/:id", ({ params }) => {
        closed.push(params.id as string);
        sessions = sessions.filter((s) => String(s.id) !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderAppAt("/account");
    const list = await screen.findByRole("region", { name: "Sessions ouvertes" });
    const rows = await within(list).findAllByRole("listitem");
    expect(rows.map((row) => row.querySelector("p")?.textContent)).toEqual([
      "Chrome sur Linux",
      "Safari sur iPhone",
      "Firefox sur Windows",
    ]);
    expect(within(rows[0]).getByText("Cette session")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Fermer toutes les autres sessions" }));
    const question = await screen.findByRole("dialog", { name: "Fermer toutes les autres sessions ?" });
    expect(closed).toEqual([]);
    fireEvent.click(within(question).getByRole("button", { name: "Fermer les sessions" }));
    await waitFor(() => expect(closed).toEqual(["2", "3"]));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(1));
    expect(within(list).queryByRole("button", { name: "Fermer toutes les autres sessions" })).not.toBeInTheDocument();
  });

  it("changes the display name", async () => {
    server.use(
      http.patch("*/api/auth/me", async ({ request }) => {
        const body = (await request.json()) as { display_name: string };
        return HttpResponse.json({ ...ADMIN, display_name: body.display_name });
      }),
    );
    renderAppAt("/account");
    await screen.findByRole("heading", { name: "Mon compte" });
    fill("Nom affiché", "Dominique");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le nom" }));
    expect(await screen.findByText("Nom enregistré.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Dominique/ })).toBeInTheDocument();
  });

  it("changes the password", async () => {
    let sent: unknown = null;
    server.use(
      http.post("*/api/auth/me/password", async ({ request }) => {
        sent = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderAppAt("/account");
    await screen.findByRole("heading", { name: "Mon compte" });
    fill("Mot de passe actuel", "old-password-1");
    fill("Nouveau mot de passe", "new-password-12");
    fill("Confirmation du nouveau mot de passe", "new-password-12");
    fireEvent.click(screen.getByRole("button", { name: "Changer le mot de passe" }));
    expect(await screen.findByText(/Mot de passe changé/)).toBeInTheDocument();
    expect(sent).toEqual({ current_password: "old-password-1", new_password: "new-password-12" });
  });

  it("refuses different new passwords", async () => {
    renderAppAt("/account");
    await screen.findByRole("heading", { name: "Mon compte" });
    fill("Mot de passe actuel", "old-password-1");
    fill("Nouveau mot de passe", "new-password-12");
    fill("Confirmation du nouveau mot de passe", "other-password-12");
    fireEvent.click(screen.getByRole("button", { name: "Changer le mot de passe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("différents");
  });
});
